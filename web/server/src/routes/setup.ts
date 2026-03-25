import { Router, Request, Response } from 'express'
import { db } from '../db'
import { verifyToken } from './auth'
import { computeSpread, registerBackgroundSetup, notifyUser } from '../websocket'
import { getExchange } from '../exchanges/index'
import { logger } from '../logger'
import { detectIntervalHours } from '../funding-utils'

export async function backfillSpreadHistory(setup: any) {
  if (!setup?.coin || !setup.exchange_a || !setup.exchange_b) {
    logger.warn(`[setup] Backfill skipped: missing coin/exchange fields`)
    return
  }
  const adapterA = getExchange(setup.exchange_a)
  const adapterB = getExchange(setup.exchange_b)
  if (!adapterA?.getKlines || !adapterB?.getKlines) {
    logger.warn(`[setup] Backfill skipped: ${setup.exchange_a} or ${setup.exchange_b} missing getKlines`)
    return
  }

  const fiveDaysAgo = Math.floor(Date.now() / 1000) - 5 * 24 * 3600
  const coin = setup.coin.toUpperCase()
  const typeA = setup.action_a === 'spot-buy' || setup.action_a === 'spot-sell' ? 'spot' : 'futures'
  const typeB = setup.action_b === 'spot-buy' || setup.action_b === 'spot-sell' ? 'spot' : 'futures'

  try {
    logger.info(`[setup] Backfill starting for ${coin} ${setup.exchange_a}(${typeA}) / ${setup.exchange_b}(${typeB})`)
    const [klinesA, klinesB] = await Promise.all([
      adapterA.getKlines!(coin, typeA, fiveDaysAgo),
      adapterB.getKlines!(coin, typeB, fiveDaysAgo)
    ])
    if (!klinesA.length || !klinesB.length) {
      logger.warn(`[setup] Backfill: no klines — ${setup.exchange_a}:${klinesA.length}, ${setup.exchange_b}:${klinesB.length}`)
      return
    }

    // Debug: log time ranges and sample timestamps to diagnose matching issues
    const sortedA = [...klinesA].sort((a, b) => a.time - b.time)
    const sortedB = [...klinesB].sort((a, b) => a.time - b.time)
    const alignedA0 = Math.floor(sortedA[0].time / 60) * 60
    const alignedA1 = Math.floor(sortedA[sortedA.length - 1].time / 60) * 60
    const alignedB0 = Math.floor(sortedB[0].time / 60) * 60
    const alignedB1 = Math.floor(sortedB[sortedB.length - 1].time / 60) * 60
    logger.info(`[setup] Backfill A: ${klinesA.length} candles, range ${alignedA0}..${alignedA1}, raw sample: ${sortedA[0].time}, ${sortedA[1]?.time}`)
    logger.info(`[setup] Backfill B: ${klinesB.length} candles, range ${alignedB0}..${alignedB1}, raw sample: ${sortedB[0].time}, ${sortedB[1]?.time}`)

    const mapB = new Map(klinesB.map(k => [Math.floor(k.time / 60) * 60, k.close]))
    const aIsLong = setup.action_a === 'spot-buy' || setup.action_a === 'long'

    const insert = db.prepare(
      'INSERT OR IGNORE INTO spread_history (setup_id, timestamp, entry_spread, exit_spread) VALUES (?, ?, ?, ?)'
    )
    let count = 0
    db.transaction(() => {
      for (const kA of klinesA) {
        const ts = Math.floor(kA.time / 60) * 60
        const closeB = mapB.get(ts)
        if (!closeB) continue
        const longClose = aIsLong ? kA.close : closeB
        const shortClose = aIsLong ? closeB : kA.close
        const avg = (shortClose + longClose) / 2
        if (!avg) continue
        const entry = parseFloat((((shortClose - longClose) / avg) * 100).toFixed(6))
        const exit = parseFloat((((longClose - shortClose) / avg) * 100).toFixed(6))
        insert.run(setup.id, ts, entry, exit)
        count++
      }
    })()
    logger.info(`[setup] Backfilled ${count} spread points for setup ${setup.id}`)
  } catch (e: unknown) {
    logger.error(`[setup] Backfill failed for setup ${setup.id}:`, e)
  }
}

export const router = Router()

router.get('/', verifyToken, (req: Request, res: Response) => {
  const userId = (req as any).userId
  const setup = db.prepare('SELECT * FROM setups WHERE user_id = ?').get(userId) as any
  if (!setup) return void res.json(null)

  const fiveDaysAgo = Math.floor(Date.now() / 1000) - 5 * 24 * 3600
  const history = db.prepare(
    'SELECT timestamp, entry_spread, exit_spread FROM spread_history WHERE setup_id = ? AND timestamp > ? ORDER BY timestamp ASC'
  ).all(setup.id, fiveDaysAgo) as any[]

  const fundingA = setup.exchange_a ? getDbFundingHistory(setup.exchange_a, setup.coin, fiveDaysAgo) : []
  const fundingB = (setup.exchange_b && setup.exchange_b !== setup.exchange_a)
    ? getDbFundingHistory(setup.exchange_b, setup.coin, fiveDaysAgo)
    : []

  const intervalHoursA = detectIntervalHours(fundingA as { timestamp: number }[], setup.exchange_a)
  const intervalHoursB = detectIntervalHours(fundingB as { timestamp: number }[], setup.exchange_b)

  res.json({ setup, spreadHistory: history, fundingA, fundingB, intervalHoursA, intervalHoursB })

  // Auto-backfill: if spread history covers less than 120 hours (5 days), backfill from klines
  const now = Math.floor(Date.now() / 1000)
  const oldestPoint = history.length > 0 ? history[0].timestamp : now
  const historySpanHours = (now - oldestPoint) / 3600
  if (historySpanHours < 120 && setup.coin && setup.exchange_a && setup.exchange_b && setup.action_a && setup.action_b) {
    logger.info(`[setup] Auto-backfill triggered: spread history spans only ${historySpanHours.toFixed(1)}h for setup ${setup.id}`)
    backfillSpreadHistory(setup)
      .then(() => notifyUser(userId, { type: 'backfill_done', setupId: setup.id }))
      .catch(() => notifyUser(userId, { type: 'backfill_done', setupId: setup.id }))
  }
})

function getDbFundingHistory(exchange: string, coin: string, since: number) {
  if (!coin) return []
  const sym = `${coin.toUpperCase()}USDT`
  return db.prepare(
    'SELECT timestamp, funding_rate, next_funding_time FROM funding_history WHERE exchange = ? AND symbol = ? AND timestamp > ? ORDER BY timestamp ASC'
  ).all(exchange, sym, since) as any[]
}

export async function loadFundingHistoryFromExchange(exchange: string, coin: string) {
  const adapter = getExchange(exchange)
  if (!adapter) return
  const fiveDaysAgo = Math.floor(Date.now() / 1000) - 5 * 24 * 3600
  try {
    const history = await adapter.getFundingHistory(coin, fiveDaysAgo)
    const sym = `${coin.toUpperCase()}USDT`
    // Clear all old entries before inserting fresh REST data (removes stale WS-tick entries)
    db.prepare('DELETE FROM funding_history WHERE exchange = ? AND symbol = ?')
      .run(exchange, sym)
    const insert = db.prepare(`
      INSERT OR REPLACE INTO funding_history (exchange, symbol, timestamp, funding_rate, next_funding_time)
      VALUES (?, ?, ?, ?, ?)
    `)
    for (const point of history) {
      insert.run(exchange, sym, point.timestamp, point.rate, point.nextTime)
    }
    logger.info(`[setup] Loaded ${history.length} funding points for ${exchange}/${coin}`)
  } catch (e: unknown) {
    logger.error(`[setup] Failed to load funding history for ${exchange}/${coin}:`, e)
  }
}

const VALID_COMBOS: [string, string][] = [
  ['spot-buy', 'short'], ['spot-sell', 'long'],
  ['long', 'short'], ['spot-buy', 'spot-sell']
]
function isValidCombo(a: string, b: string) {
  return VALID_COMBOS.some(([x, y]) => (x === a && y === b) || (x === b && y === a))
}
function marketType(action: string) {
  return action === 'spot-buy' || action === 'spot-sell' ? 'spot' : 'futures'
}

router.put('/', verifyToken, async (req: Request, res: Response) => {
  const userId = (req as any).userId
  const { coin, exchange_a, action_a, exchange_b, action_b } = req.body
  const now = Math.floor(Date.now() / 1000)

  if (!coin || !exchange_a || !action_a || !exchange_b || !action_b) {
    return void res.status(400).json({ error: 'All fields required' })
  }
  if (!/^[A-Z0-9]{1,20}$/i.test(coin)) {
    return void res.status(400).json({ error: 'Invalid coin symbol' })
  }
  if (!getExchange(exchange_a) || !getExchange(exchange_b)) {
    return void res.status(400).json({ error: 'Unknown exchange' })
  }
  if (!isValidCombo(action_a, action_b)) {
    return void res.status(400).json({ error: 'Invalid action combination' })
  }
  if (exchange_a === exchange_b && marketType(action_a) === marketType(action_b)) {
    return void res.status(400).json({ error: 'Same exchange + same market type always produces zero spread' })
  }

  // If coin or exchanges changed, delete stale spread_history before UPSERT
  const existing = db.prepare('SELECT * FROM setups WHERE user_id = ?').get(userId) as any
  if (existing && (existing.coin !== coin || existing.exchange_a !== exchange_a || existing.exchange_b !== exchange_b ||
      existing.action_a !== action_a || existing.action_b !== action_b)) {
    db.prepare('DELETE FROM spread_history WHERE setup_id = ?').run(existing.id)
    logger.info(`[setup] Cleared spread_history for setup ${existing.id} (coin/exchange/action changed)`)
  }

  db.prepare(`
    INSERT INTO setups (user_id, coin, exchange_a, action_a, exchange_b, action_b, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      coin = excluded.coin, exchange_a = excluded.exchange_a, action_a = excluded.action_a,
      exchange_b = excluded.exchange_b, action_b = excluded.action_b,
      entry_price_a = NULL, entry_price_b = NULL, entry_spread = NULL, confirmed_at = NULL,
      updated_at = excluded.updated_at
  `).run(userId, coin, exchange_a, action_a, exchange_b, action_b, now)

  const setup = db.prepare('SELECT * FROM setups WHERE user_id = ?').get(userId) as any
  res.json(setup)

  // Register for background spread recording
  registerBackgroundSetup(setup)

  // Backfill 5 days of spread history from exchange klines, notify client when done
  backfillSpreadHistory(setup)
    .then(() => notifyUser(userId, { type: 'backfill_done', setupId: setup.id }))
    .catch(() => notifyUser(userId, { type: 'backfill_done', setupId: setup.id }))

  // Load funding history in background (don't await - respond first)
  loadFundingHistoryFromExchange(exchange_a, coin).catch(() => {})
  if (exchange_b !== exchange_a) {
    loadFundingHistoryFromExchange(exchange_b, coin).catch(() => {})
  }
})

router.post('/confirm', verifyToken, (req: Request, res: Response) => {
  const userId = (req as any).userId
  const { entry_price_a, entry_price_b } = req.body

  if (!entry_price_a || !entry_price_b) {
    return void res.status(400).json({ error: 'Both prices required' })
  }

  const setup = db.prepare('SELECT * FROM setups WHERE user_id = ?').get(userId) as any
  if (!setup) return void res.status(404).json({ error: 'No setup found' })

  const a = parseFloat(entry_price_a)
  const b = parseFloat(entry_price_b)
  if (!Number.isFinite(a) || a <= 0 || !Number.isFinite(b) || b <= 0) {
    return void res.status(400).json({ error: 'Prices must be positive finite numbers' })
  }
  const entrySpread = parseFloat(computeSpread(setup.action_a, setup.action_b, a, a, b, b).toFixed(6))
  const now = Math.floor(Date.now() / 1000)

  db.prepare(
    'UPDATE setups SET entry_price_a = ?, entry_price_b = ?, entry_spread = ?, confirmed_at = ?, updated_at = ? WHERE user_id = ?'
  ).run(a, b, entrySpread, now, now, userId)

  res.json({ entry_spread: entrySpread })
})

router.delete('/confirm', verifyToken, (req: Request, res: Response) => {
  const userId = (req as any).userId
  const now = Math.floor(Date.now() / 1000)
  db.prepare(
    'UPDATE setups SET entry_price_a = NULL, entry_price_b = NULL, entry_spread = NULL, confirmed_at = NULL, updated_at = ? WHERE user_id = ?'
  ).run(now, userId)
  res.json({ ok: true })
})
