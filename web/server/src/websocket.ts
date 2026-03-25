import { Server as HttpServer } from 'http'
import { WebSocketServer, WebSocket } from 'ws'
import jwt from 'jsonwebtoken'
import { db } from './db'
import { getExchange, Action } from './exchanges/index'
import { logger } from './logger'
import { detectIntervalHours, getIntervalHours } from './funding-utils'
import { registerNotify } from './server-log'

// Lazy import to avoid circular dependency (setup.ts imports from websocket.ts)
function getLoadFundingHistory(): typeof import('./routes/setup').loadFundingHistoryFromExchange {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const fn = require('./routes/setup').loadFundingHistoryFromExchange
  if (!fn) {
    logger.error('[funding] loadFundingHistoryFromExchange is not available (lazy require returned undefined)')
    return (() => Promise.resolve()) as any
  }
  return fn
}

// ── Spread calculation ────────────────────────────────────────────────────
export function computeSpread(
  actionA: Action, actionB: Action,
  bidA: number, askA: number,
  bidB: number, askB: number
): number {
  // Determine which leg is LONG (buyer) and which is SHORT (seller)
  const aIsLong = actionA === 'spot-buy' || actionA === 'long'
  const longBid = aIsLong ? bidA : bidB
  const longAsk = aIsLong ? askA : askB
  const shortBid = aIsLong ? bidB : bidA
  const shortAsk = aIsLong ? askB : askA

  const avg = (shortBid + longAsk) / 2
  if (avg === 0) return 0
  return ((shortBid - longAsk) / avg) * 100
}

export function computeExitSpread(
  actionA: Action, actionB: Action,
  bidA: number, askA: number,
  bidB: number, askB: number
): number {
  const aIsLong = actionA === 'spot-buy' || actionA === 'long'
  const longBid = aIsLong ? bidA : bidB
  const longAsk = aIsLong ? askA : askB
  const shortBid = aIsLong ? bidB : bidA
  const shortAsk = aIsLong ? askB : askA

  const avg = (longBid + shortAsk) / 2
  if (avg === 0) return 0
  return ((longBid - shortAsk) / avg) * 100
}

// ── Types ─────────────────────────────────────────────────────────────────
interface ClientState {
  ws: WebSocket
  userId: number | null
  setupId: number | null
  username: string | null
}

interface PriceState {
  bid: number
  ask: number
  updatedAt: number  // unix seconds, to detect stale data
}

interface SymbolSub {
  exchange: string
  symbol: string
  type: 'spot' | 'futures'
  unsubscribeFn: () => void
  price: PriceState
  clients: Set<WebSocket>
}

// ── State ─────────────────────────────────────────────────────────────────
const clients = new Map<WebSocket, ClientState>()
const subscriptions = new Map<string, SymbolSub>()
const onlineUsers = new Set<number>()
// Keys kept alive for background recording even with 0 WS clients
const backgroundSubKeys = new Set<string>()
const backgroundSetupIds = new Set<number>()

export function getOnlineUserIds(): Set<number> { return onlineUsers }

export function notifyUser(userId: number, msg: object) {
  clients.forEach((client, ws) => {
    if (client.userId === userId) send(ws, msg)
  })
}

function subKey(exchange: string, symbol: string, type: string) {
  return `${exchange}:${symbol}:${type}`
}

// ── Helpers ───────────────────────────────────────────────────────────────
function send(ws: WebSocket, msg: object) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg))
}

function broadcast(clients: Set<WebSocket>, msg: object) {
  const str = JSON.stringify(msg)
  clients.forEach(ws => { if (ws.readyState === WebSocket.OPEN) ws.send(str) })
}

function getSetupForClient(client: ClientState) {
  if (!client.setupId) return null
  return db.prepare('SELECT * FROM setups WHERE id = ?').get(client.setupId) as any
}

// ── Subscribe a client to their setup ────────────────────────────────────
function subscribeClient(ws: WebSocket, setupId: number) {
  const setup = db.prepare('SELECT * FROM setups WHERE id = ?').get(setupId) as any
  if (!setup || !setup.coin || !setup.exchange_a || !setup.exchange_b) return

  const client = clients.get(ws)!
  client.setupId = setupId

  const coin = setup.coin.toUpperCase()
  const typeA = setup.action_a === 'spot-buy' || setup.action_a === 'spot-sell' ? 'spot' : 'futures'
  const typeB = setup.action_b === 'spot-buy' || setup.action_b === 'spot-sell' ? 'spot' : 'futures'

  ensureSubscription(setup.exchange_a, coin, typeA, ws)
  ensureSubscription(setup.exchange_b, coin, typeB, ws)

  // Subscribe funding
  subscribeFunding(setup.exchange_a, coin)
  if (setup.exchange_b !== setup.exchange_a) subscribeFunding(setup.exchange_b, coin)

  // Send initial prices if available
  const keyA = subKey(setup.exchange_a, coin, typeA)
  const keyB = subKey(setup.exchange_b, coin, typeB)
  const subA = subscriptions.get(keyA)
  const subB = subscriptions.get(keyB)

  if (subA?.price.bid && subB?.price.bid) {
    const entry = computeSpread(setup.action_a, setup.action_b, subA.price.bid, subA.price.ask, subB.price.bid, subB.price.ask)
    const exit = computeExitSpread(setup.action_a, setup.action_b, subA.price.bid, subA.price.ask, subB.price.bid, subB.price.ask)
    send(ws, { type: 'spread_update', entrySpread: entry, exitSpread: exit })
  }
}

function ensureSubscription(exchange: string, coin: string, type: 'spot' | 'futures', ws?: WebSocket) {
  const key = subKey(exchange, coin, type)

  if (!subscriptions.has(key)) {
    const adapter = getExchange(exchange)
    if (!adapter) return

    const sub: SymbolSub = {
      exchange, symbol: coin, type,
      price: { bid: 0, ask: 0, updatedAt: 0 },
      clients: new Set(),
      unsubscribeFn: adapter.subscribePrice(coin, type, (update) => {
        sub.price = { ...update, updatedAt: Math.floor(Date.now() / 1000) }
        const msg = { type: 'price_update', exchange, symbol: coin, marketType: type, bid: update.bid, ask: update.ask }
        broadcast(sub.clients, msg)
        notifySpreadUpdate(exchange, coin, type)
      })
    }
    subscriptions.set(key, sub)
  }

  if (ws) {
    const sub = subscriptions.get(key)!
    sub.clients.add(ws)
  }
}

export function registerBackgroundSetup(setup: any) {
  if (!setup?.coin || !setup.exchange_a || !setup.exchange_b || !setup.action_a || !setup.action_b) return
  const coin = setup.coin.toUpperCase()
  const typeA = setup.action_a === 'spot-buy' || setup.action_a === 'spot-sell' ? 'spot' : 'futures'
  const typeB = setup.action_b === 'spot-buy' || setup.action_b === 'spot-sell' ? 'spot' : 'futures'
  const keyA = subKey(setup.exchange_a, coin, typeA)
  const keyB = subKey(setup.exchange_b, coin, typeB)
  backgroundSubKeys.add(keyA)
  backgroundSubKeys.add(keyB)
  backgroundSetupIds.add(setup.id)
  ensureSubscription(setup.exchange_a, coin, typeA)
  ensureSubscription(setup.exchange_b, coin, typeB)
  subscribeFunding(setup.exchange_a, coin)
  if (setup.exchange_b !== setup.exchange_a) subscribeFunding(setup.exchange_b, coin)
}

export function initBackgroundSubscriptions() {
  const setups = db.prepare('SELECT * FROM setups WHERE coin IS NOT NULL AND exchange_a IS NOT NULL AND exchange_b IS NOT NULL AND action_a IS NOT NULL AND action_b IS NOT NULL').all() as any[]
  for (const setup of setups) registerBackgroundSetup(setup)
  logger.info(`[bg] Monitoring ${setups.length} setup(s) for background spread recording`)

  // Backfill spread history for setups that have thin data (< 120h coverage)
  const fiveDaysAgo = Math.floor(Date.now() / 1000) - 5 * 24 * 3600
  for (const setup of setups) {
    const history = db.prepare(
      'SELECT timestamp FROM spread_history WHERE setup_id = ? AND timestamp > ? ORDER BY timestamp ASC LIMIT 1'
    ).get(setup.id, fiveDaysAgo) as { timestamp: number } | undefined
    const oldest = history?.timestamp ?? Math.floor(Date.now() / 1000)
    const spanH = (Math.floor(Date.now() / 1000) - oldest) / 3600
    if (spanH < 120) {
      logger.info(`[bg] Backfill needed for setup ${setup.id} (${setup.coin}): spread spans ${spanH.toFixed(1)}h`)
      getLoadFundingHistory()(setup.exchange_a, setup.coin).catch(() => {})
      if (setup.exchange_b !== setup.exchange_a) getLoadFundingHistory()(setup.exchange_b, setup.coin).catch(() => {})
      // Dynamic import to avoid circular dep — backfillSpreadHistory is in setup.ts
      const doBackfill = async () => {
        const { backfillSpreadHistory } = require('./routes/setup')
        if (typeof backfillSpreadHistory === 'function') {
          await backfillSpreadHistory(setup)
        }
      }
      doBackfill().catch(err => logger.error(`[bg] Startup backfill failed for setup ${setup.id}:`, err))
    }
  }
}

// ── Funding subscriptions (global, not per client) ────────────────────────
const fundingSubscriptions = new Map<string, { unsub: () => void; refreshId: NodeJS.Timeout }>()

function removeFundingSub(key: string): void {
  const entry = fundingSubscriptions.get(key)
  if (!entry) return
  entry.unsub()
  clearInterval(entry.refreshId)
  fundingSubscriptions.delete(key)
}

function subscribeFunding(exchange: string, coin: string) {
  const key = `funding:${exchange}:${coin}`
  if (fundingSubscriptions.has(key)) return

  const adapter = getExchange(exchange)
  if (!adapter) return

  const unsub = adapter.subscribeFunding(coin, (update) => {
    const sym = `${coin.toUpperCase()}USDT`

    let intervalHours = getIntervalHours(exchange)
    try {
      const recent = db.prepare(
        'SELECT timestamp FROM funding_history WHERE exchange = ? AND symbol = ? ORDER BY timestamp DESC LIMIT 20'
      ).all(exchange, sym) as { timestamp: number }[]
      intervalHours = detectIntervalHours(recent, exchange)
    } catch (err: unknown) {
      logger.error(`[funding] interval calc error for ${exchange}:${coin}:`, err)
    }

    const msg = {
      type: 'funding_update', exchange, symbol: coin,
      rate: update.rate, nextTime: update.nextTime, intervalHours
    }
    clients.forEach((client, ws) => {
      const setup = getSetupForClient(client)
      if (!setup || setup.coin?.toUpperCase() !== coin.toUpperCase()) return
      if (setup.exchange_a === exchange || setup.exchange_b === exchange) {
        send(ws, msg)
      }
    })
  })

  // Load funding history from REST immediately, then refresh every 60 minutes
  getLoadFundingHistory()(exchange, coin).catch((err: unknown) => {
    logger.error(`[funding] Initial REST load failed for ${exchange}:${coin}:`, err)
  })
  const refreshId = setInterval(() => {
    getLoadFundingHistory()(exchange, coin).catch((err: unknown) => {
      logger.error(`[funding] Periodic REST refresh failed for ${exchange}:${coin}:`, err)
    })
  }, 60 * 60 * 1000)

  fundingSubscriptions.set(key, { unsub, refreshId })
}

// ── Notify spread update to all clients watching this pair ────────────────
function notifySpreadUpdate(exchange: string, coin: string, type: 'spot' | 'futures') {
  clients.forEach((client, ws) => {
    if (!client.setupId) return
    const setup = getSetupForClient(client)
    if (!setup || setup.coin?.toUpperCase() !== coin) return

    const typeA = setup.action_a === 'spot-buy' || setup.action_a === 'spot-sell' ? 'spot' : 'futures'
    const typeB = setup.action_b === 'spot-buy' || setup.action_b === 'spot-sell' ? 'spot' : 'futures'
    const keyA = subKey(setup.exchange_a, coin, typeA)
    const keyB = subKey(setup.exchange_b, coin, typeB)
    const subA = subscriptions.get(keyA)
    const subB = subscriptions.get(keyB)

    if (!subA || !subB || !subA.price.bid || !subB.price.bid) return

    const entry = computeSpread(setup.action_a, setup.action_b, subA.price.bid, subA.price.ask, subB.price.bid, subB.price.ask)
    const exit = computeExitSpread(setup.action_a, setup.action_b, subA.price.bid, subA.price.ask, subB.price.bid, subB.price.ask)
    send(ws, { type: 'spread_update', entrySpread: entry, exitSpread: exit })
  })
}

// ── Record spread history every 2 seconds (active clients + background setups) ──
setInterval(() => {
  try {
    const setupIdsToRecord = new Set<number>()
    clients.forEach((client) => { if (client.setupId) setupIdsToRecord.add(client.setupId) })
    backgroundSetupIds.forEach(id => setupIdsToRecord.add(id))

    const now = Math.floor(Date.now() / 1000)

    for (const setupId of setupIdsToRecord) {
      try {
        const setup = db.prepare('SELECT * FROM setups WHERE id = ?').get(setupId) as any
        if (!setup?.coin) continue

        const coin = setup.coin.toUpperCase()
        const typeA = setup.action_a === 'spot-buy' || setup.action_a === 'spot-sell' ? 'spot' : 'futures'
        const typeB = setup.action_b === 'spot-buy' || setup.action_b === 'spot-sell' ? 'spot' : 'futures'
        const keyA = subKey(setup.exchange_a, coin, typeA)
        const keyB = subKey(setup.exchange_b, coin, typeB)
        const subA = subscriptions.get(keyA)
        const subB = subscriptions.get(keyB)

        if (!subA?.price.bid || !subB?.price.bid) continue

        // Skip stale prices — if a price hasn't updated in 30s, data is unreliable
        const staleThreshold = now - 30
        if ((subA.price.updatedAt ?? 0) < staleThreshold || (subB.price.updatedAt ?? 0) < staleThreshold) continue

        const entry = parseFloat(computeSpread(setup.action_a, setup.action_b, subA.price.bid, subA.price.ask, subB.price.bid, subB.price.ask).toFixed(6))
        const exit = parseFloat(computeExitSpread(setup.action_a, setup.action_b, subA.price.bid, subA.price.ask, subB.price.bid, subB.price.ask).toFixed(6))

        db.prepare('INSERT INTO spread_history (setup_id, timestamp, entry_spread, exit_spread) VALUES (?, ?, ?, ?)')
          .run(setupId, now, entry, exit)
      } catch (err) {
        logger.error(`[spread-record] Error recording setup ${setupId}:`, err)
      }
    }
  } catch (err) {
    logger.error('[spread-record] Interval error:', err)
  }
}, 2000)

// ── JWT verification ──────────────────────────────────────────────────────
function verifyTokenWS(token: string): { userId: number; username: string } | null {
  try {
    const secret = process.env.JWT_SECRET!
    const payload = jwt.verify(token, secret) as { userId: number }
    const now = Math.floor(Date.now() / 1000)
    const session = db.prepare('SELECT user_id FROM sessions WHERE token = ? AND expires_at > ?').get(token, now) as any
    if (!session) return null
    const user = db.prepare('SELECT username FROM users WHERE id = ?').get(payload.userId) as any
    return { userId: payload.userId, username: user?.username }
  } catch { return null }
}

// ── Init ──────────────────────────────────────────────────────────────────
export function initWebSocket(server: HttpServer) {
  // Register WS notify so server-log.ts can send error_events without circular import
  registerNotify((userId, msg) => notifyUser(userId, msg))

  const wss = new WebSocketServer({ noServer: true })

  server.on('upgrade', (req, socket, head) => {
    if (req.url === '/ws') {
      wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req))
    } else {
      socket.destroy()
    }
  })

  wss.on('connection', (ws: WebSocket) => {
    const client: ClientState = { ws, userId: null, setupId: null, username: null }
    clients.set(ws, client)
    send(ws, { type: 'ready' })

    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(data.toString())

        if (msg.type === 'auth') {
          const result = verifyTokenWS(msg.token)
          if (!result) return void send(ws, { type: 'auth_error', message: 'Invalid token' })
          client.userId = result.userId
          client.username = result.username
          onlineUsers.add(result.userId)
          send(ws, { type: 'auth_ok', userId: result.userId })

          // Auto-subscribe to saved setup
          const setup = db.prepare('SELECT id FROM setups WHERE user_id = ?').get(result.userId) as any
          if (setup) subscribeClient(ws, setup.id)
        }

        if (msg.type === 'subscribe' && client.userId && msg.setupId) {
          const owned = db.prepare('SELECT id FROM setups WHERE id = ? AND user_id = ?').get(msg.setupId, client.userId) as any
          if (owned) subscribeClient(ws, msg.setupId)
        }

        if (msg.type === 'unsubscribe') {
          client.setupId = null
        }
      } catch (e: unknown) {
        logger.error('[ws] Error parsing client message:', e)
      }
    })

    ws.on('close', () => {
      if (client.userId) {
        // Only remove from online set if no other connections for this user
        let hasOther = false
        clients.forEach((c, w) => { if (w !== ws && c.userId === client.userId) hasOther = true })
        if (!hasOther) onlineUsers.delete(client.userId)
      }
      // Remove client from all subscriptions (keep background ones alive)
      subscriptions.forEach((sub, key) => {
        sub.clients.delete(ws)
        if (sub.clients.size === 0 && !backgroundSubKeys.has(key)) {
          sub.unsubscribeFn()
          subscriptions.delete(key)
        }
      })
      // Clean up funding subscriptions that have no remaining clients or background setups
      fundingSubscriptions.forEach((_entry, key) => {
        // key format: "funding:{exchange}:{coin}"
        const [, exch, coin] = key.split(':')
        const hasClient = Array.from(clients.values()).some(c => {
          if (!c.setupId) return false
          const s = getSetupForClient(c)
          return s && s.coin?.toUpperCase() === coin.toUpperCase() &&
            (s.exchange_a === exch || s.exchange_b === exch)
        })
        const hasBg = Array.from(backgroundSetupIds).some(id => {
          const s = db.prepare('SELECT * FROM setups WHERE id = ?').get(id) as any
          return s && s.coin?.toUpperCase() === coin.toUpperCase() &&
            (s.exchange_a === exch || s.exchange_b === exch)
        })
        if (!hasClient && !hasBg) removeFundingSub(key)
      })
      clients.delete(ws)
    })

    ws.on('error', (err: Error) => {
      logger.error('[ws] Client socket error:', err)
      ws.terminate()
    })
  })
}
