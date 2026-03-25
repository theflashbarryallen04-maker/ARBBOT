import WebSocket from 'ws'
import { registerExchange, ExchangeAdapter, PriceUpdate, FundingUpdate, FundingPoint, KlinePoint } from './index'
import { logger } from '../logger'

const WS_URL = 'wss://ws.phemex.com'
const REST = 'https://api.phemex.com'

// Phemex uses scaled prices - must fetch price scale per symbol
const priceScales = new Map<string, number>()

async function ensurePriceScale(sym: string) {
  if (priceScales.has(sym)) return
  try {
    const res = await fetch(`${REST}/public/products`)
    const data = await res.json() as any
    const products = [...(data.data?.products || []), ...(data.data?.perpProductsV2 || [])]
    for (const p of products) {
      if (p.symbol && p.priceScale !== undefined) {
        priceScales.set(p.symbol, p.priceScale)
      }
    }
  } catch (err: unknown) {
    logger.error('[Phemex] ensurePriceScale failed:', err)
  }
}

/** Cache per-symbol funding info (intervalSec, nextTime) loaded from REST */
const fundingInfoCache = new Map<string, { intervalSec: number; nextTime: number }>()

interface PhemexConn {
  ws: WebSocket
  callbacks: Map<string, Set<(u: PriceUpdate) => void>>
  fundingCallbacks: Map<string, Set<(u: FundingUpdate) => void>>
  pingInterval?: NodeJS.Timeout
  reconnectAttempt: number
  id: number
}

function createPhemexConn(): PhemexConn {
  const conn: PhemexConn = { ws: null as any, callbacks: new Map(), fundingCallbacks: new Map(), reconnectAttempt: 0, id: 1 }

  function connect() {
    const ws = new WebSocket(WS_URL)
    conn.ws = ws

    ws.on('open', () => {
      conn.reconnectAttempt = 0
      logger.info(`[Phemex] WS connected`)
      conn.pingInterval = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ id: conn.id++, method: 'server.ping', params: [] }))
        }
      }, 20000)
      conn.callbacks.forEach((_, sym) => {
        // Spot symbols start with 's' and use orderbook.subscribe (scaled integers)
        // USDT-settled perps use orderbook_p.subscribe (decimal string prices)
        const isSpot = sym.startsWith('s')
        const method = isSpot ? 'orderbook.subscribe' : 'orderbook_p.subscribe'
        const params = isSpot ? [sym, true] : [sym]
        ws.send(JSON.stringify({ id: conn.id++, method, params }))
      })
      // Subscribe to USDT perp market data for funding rates (covers all symbols at once)
      if (conn.fundingCallbacks.size > 0) {
        ws.send(JSON.stringify({ id: conn.id++, method: 'perp_market24h_pack_p.subscribe', params: [] }))
      }
    })

    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(data.toString())

        // Orderbook price updates
        if (msg.type === 'snapshot' || msg.type === 'incremental') {
          const sym = msg.symbol
          if (msg.orderbook_p) {
            // USDT-settled perp (hedged model): prices are decimal strings, no scaling needed
            const bestBid = parseFloat(msg.orderbook_p.bids?.[0]?.[0])
            const bestAsk = parseFloat(msg.orderbook_p.asks?.[0]?.[0])
            if (bestBid && bestAsk) {
              conn.callbacks.get(sym)?.forEach(cb => cb({ bid: bestBid, ask: bestAsk }))
            }
          } else if (msg.book) {
            // Spot or USD-settled inverse: scaled integer prices
            const scale = Math.pow(10, priceScales.get(sym) || 8)
            const bestBid = msg.book.bids?.[0]?.[0]
            const bestAsk = msg.book.asks?.[0]?.[0]
            if (bestBid && bestAsk) {
              conn.callbacks.get(sym)?.forEach(cb => cb({ bid: bestBid / scale, ask: bestAsk / scale }))
            }
          }
        }

        // USDT perp funding rate updates (perp_market24h_pack_p channel)
        if (msg.method === 'perp_market24h_pack_p.update' && Array.isArray(msg.data) && Array.isArray(msg.fields)) {
          const symIdx = (msg.fields as string[]).indexOf('symbol')
          const rateIdx = (msg.fields as string[]).indexOf('fundingRateRr')
          if (symIdx === -1 || rateIdx === -1) return
          const now = Math.floor(Date.now() / 1000)
          for (const row of msg.data as any[][]) {
            const sym = row[symIdx] as string
            const cbs = conn.fundingCallbacks.get(sym)
            if (!cbs?.size) continue
            const rate = parseFloat(row[rateIdx])
            if (isNaN(rate)) continue
            const cached = fundingInfoCache.get(sym)
            let nextTime: number
            if (cached) {
              while (cached.nextTime <= now) cached.nextTime += cached.intervalSec
              nextTime = cached.nextTime
            } else {
              nextTime = Math.ceil(now / 28800) * 28800
            }
            cbs.forEach(cb => cb({ rate, nextTime }))
          }
        }
      } catch (err: unknown) {
        logger.error('[Phemex] WS parse error:', err)
      }
    })

    ws.on('close', () => {
      clearInterval(conn.pingInterval)
      logger.warn(`[Phemex] WS disconnected, reconnecting...`)
      const delay = Math.min(1000 * Math.pow(2, conn.reconnectAttempt), 30000)
      conn.reconnectAttempt++
      setTimeout(connect, delay)
    })

    ws.on('error', (err: Error) => { logger.error(`[Phemex] WS error:`, err); ws.terminate() })
  }

  connect()
  return conn
}

const conn = createPhemexConn()

// Load price scales at startup
ensurePriceScale('BTCUSDT')

function toPhemexSym(coin: string, type: 'spot' | 'futures') {
  return type === 'spot' ? `s${coin.toUpperCase()}USDT` : `${coin.toUpperCase()}USDT`
}

const adapter: ExchangeAdapter = {
  name: 'Phemex',
  supportedTypes: ['spot', 'futures'],

  async checkSymbol(coin: string) {
    await ensurePriceScale(toPhemexSym(coin, 'futures'))
    const spotSym = `s${coin.toUpperCase()}USDT`
    const futSym = `${coin.toUpperCase()}USDT`
    const spotOk = priceScales.has(spotSym)
    const futOk = priceScales.has(futSym)
    logger.info(`[Phemex] checkSymbol ${coin}: spot=${spotOk}, futures=${futOk}`)
    return { spot: spotOk, futures: futOk }
  },

  subscribePrice(coin: string, type, callback) {
    const sym = toPhemexSym(coin, type)
    if (!conn.callbacks.has(sym)) conn.callbacks.set(sym, new Set())
    conn.callbacks.get(sym)!.add(callback)

    const isSpot = type === 'spot'
    const method = isSpot ? 'orderbook.subscribe' : 'orderbook_p.subscribe'
    const params = isSpot ? [sym, true] : [sym]
    ensurePriceScale(sym).then(() => {
      if (conn.ws.readyState === WebSocket.OPEN) {
        conn.ws.send(JSON.stringify({ id: conn.id++, method, params }))
      }
    })

    return () => {
      const set = conn.callbacks.get(sym)
      if (set) {
        set.delete(callback)
        if (set.size === 0) conn.callbacks.delete(sym)
      }
    }
  },

  subscribeFunding(coin: string, callback) {
    const sym = `${coin.toUpperCase()}USDT`
    const isFirstSub = !conn.fundingCallbacks.has(sym)
    if (isFirstSub) conn.fundingCallbacks.set(sym, new Set())
    conn.fundingCallbacks.get(sym)!.add(callback)

    // Subscribe to the USDT perp 24h pack channel if WS is open
    if (conn.ws.readyState === WebSocket.OPEN) {
      conn.ws.send(JSON.stringify({ id: conn.id++, method: 'perp_market24h_pack_p.subscribe', params: [] }))
    }

    // On first subscription for this symbol, load REST history to populate fundingInfoCache
    if (isFirstSub && !fundingInfoCache.has(sym)) {
      const frSym = `.${coin.toUpperCase()}USDTFR8H`
      const ctrl = new AbortController()
      const timer = setTimeout(() => ctrl.abort(), 10000)
      fetch(`${REST}/api-data/public/data/funding-rate-history?symbol=${frSym}&limit=5`, { signal: ctrl.signal })
        .then(r => { clearTimeout(timer); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json() })
        .then((data: any) => {
          const rows = Array.isArray(data?.data?.rows) ? data.data.rows : []
          if (rows.length > 0) {
            const latest = rows[rows.length - 1]
            const intervalSec = latest.intervalSeconds || 28800
            const lastSettleSec = Math.floor(latest.fundingTime / 1000)
            let nextTime = lastSettleSec + intervalSec
            const now = Math.floor(Date.now() / 1000)
            while (nextTime <= now) nextTime += intervalSec
            fundingInfoCache.set(sym, { intervalSec, nextTime })
            logger.info(`[Phemex] Loaded funding info for ${sym}: interval=${intervalSec}s, nextTime=${nextTime}`)
          }
        })
        .catch((err: unknown) => {
          clearTimeout(timer)
          logger.error(`[Phemex] Failed to load funding info for ${sym}:`, err)
        })
    }

    return () => {
      const set = conn.fundingCallbacks.get(sym)
      if (set) { set.delete(callback); if (set.size === 0) conn.fundingCallbacks.delete(sym) }
    }
  },

  async getFundingHistory(coin: string, since: number) {
    const frSym = `.${coin.toUpperCase()}USDTFR8H`
    try {
      const ctrl = new AbortController()
      const timer = setTimeout(() => ctrl.abort(), 10000)
      const res = await fetch(`${REST}/api-data/public/data/funding-rate-history?symbol=${frSym}&limit=100`, { signal: ctrl.signal })
      clearTimeout(timer)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = await res.json() as any
      const rows = Array.isArray(data?.data?.rows) ? data.data.rows : []
      logger.info(`[Phemex] getFundingHistory ${coin}: ${rows.length} records`)
      return rows
        .filter((d: any) => Math.floor(d.fundingTime / 1000) >= since)
        .map((d: any) => ({
          timestamp: Math.floor(d.fundingTime / 1000),
          rate: parseFloat(d.fundingRate),
          nextTime: Math.floor(d.fundingTime / 1000) + (d.intervalSeconds || 28800)
        }))
        .sort((a: FundingPoint, b: FundingPoint) => a.timestamp - b.timestamp)
    } catch (err: unknown) {
      logger.error(`[Phemex] getFundingHistory failed for ${coin}:`, err)
      return []
    }
  },

  async getKlines(coin: string, _type: 'spot' | 'futures', since: number): Promise<KlinePoint[]> {
    const sym = `${coin.toUpperCase()}USDT`
    const now = Math.floor(Date.now() / 1000)
    const PAGE = 1000
    // Build page ranges (timestamps in seconds, resolution=60s)
    const MAX_PAGES = Math.ceil(2 * 24 * 60 / PAGE) + 1
    const pageStarts: number[] = []
    for (let t = since; t < now && pageStarts.length < MAX_PAGES; t += PAGE * 60) pageStarts.push(t)
    try {
      const pages: any[] = await Promise.all(pageStarts.map(from => {
        const to = Math.min(from + PAGE * 60, now)
        const ctrl = new AbortController()
        const timer = setTimeout(() => ctrl.abort(), 10000)
        return fetch(`${REST}/exchange/public/md/v2/kline/list?symbol=${sym}&resolution=60&from=${from}&to=${to}`, {
          signal: ctrl.signal, headers: { 'User-Agent': 'Mozilla/5.0' }
        }).then(r => { clearTimeout(timer); return r.json() }).catch(() => { clearTimeout(timer); return null })
      }))
      const results: KlinePoint[] = []
      for (const resp of pages) {
        const rows = resp?.data?.rows
        if (!Array.isArray(rows)) continue
        for (const row of rows) {
          // [0]=timestamp(sec), [3]=open, [4]=high, [5]=low, [6]=close (string from API)
          results.push({ time: row[0], close: parseFloat(row[6]) })
        }
      }
      logger.info(`[Phemex] getKlines ${coin}: ${results.length} candles`)
      return results.sort((a, b) => a.time - b.time)
    } catch (e: unknown) { logger.error(`[Phemex] getKlines failed for ${coin}:`, e); return [] }
  }
}

registerExchange(adapter)
