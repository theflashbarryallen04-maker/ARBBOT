import WebSocket from 'ws'
import { registerExchange, ExchangeAdapter, PriceUpdate, FundingUpdate, FundingPoint, KlinePoint } from './index'
import { logger } from '../logger'

const REST_SPOT = 'https://api.kucoin.com'
const REST_FUTURES = 'https://api-futures.kucoin.com'

/** Convert coin to KuCoin futures symbol: BTC -> XBTUSDTM, others -> {COIN}USDTM */
function toKucoinFuturesSym(coin: string): string {
  const upper = coin.toUpperCase()
  return upper === 'BTC' ? 'XBTUSDTM' : `${upper}USDTM`
}

interface KucoinToken { endpoint: string; token: string; pingInterval: number }

async function getPublicToken(isSpot: boolean): Promise<KucoinToken | null> {
  try {
    const base = isSpot ? REST_SPOT : REST_FUTURES
    const res = await fetch(`${base}/api/v1/bullet-public`, { method: 'POST' })
    const data = await res.json() as any
    const server = data.data?.instanceServers?.[0]
    if (!server) return null
    return {
      endpoint: server.endpoint,
      token: data.data.token,
      pingInterval: server.pingInterval || 18000
    }
  } catch (err: unknown) {
    logger.error('[KuCoin] getPublicToken failed:', err)
    return null
  }
}

interface KucoinConn {
  ws: WebSocket | null
  callbacks: Map<string, Set<(u: PriceUpdate) => void>>
  pingInterval?: NodeJS.Timeout
  isSpot: boolean
  reconnectAttempt: number
}

function createKucoinConn(isSpot: boolean): KucoinConn {
  const conn: KucoinConn = { ws: null, callbacks: new Map(), isSpot, reconnectAttempt: 0 }
  let msgId = 1

  async function connect() {
    const token = await getPublicToken(isSpot)
    if (!token) {
      const delay = Math.min(5000 * Math.pow(2, conn.reconnectAttempt), 60000)
      conn.reconnectAttempt++
      setTimeout(connect, delay)
      return
    }

    const ws = new WebSocket(`${token.endpoint}?token=${token.token}`)
    conn.ws = ws

    ws.on('open', () => {
      conn.reconnectAttempt = 0
      logger.info(`[KuCoin] WS ${isSpot ? 'spot' : 'futures'} connected`)
      conn.pingInterval = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ id: msgId++, type: 'ping' }))
        }
      }, token.pingInterval)

      conn.callbacks.forEach((_, topic) => {
        ws.send(JSON.stringify({ id: msgId++, type: 'subscribe', topic, privateChannel: false, response: true }))
      })
    })

    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(data.toString())
        if (msg.type === 'message' && msg.topic && msg.data) {
          const d = msg.data
          if (isSpot && d.bestBid && d.bestAsk) {
            const update: PriceUpdate = { bid: parseFloat(d.bestBid), ask: parseFloat(d.bestAsk) }
            conn.callbacks.get(msg.topic)?.forEach(cb => cb(update))
          } else if (!isSpot && d.bestBidPrice && d.bestAskPrice) {
            const update: PriceUpdate = { bid: parseFloat(d.bestBidPrice), ask: parseFloat(d.bestAskPrice) }
            conn.callbacks.get(msg.topic)?.forEach(cb => cb(update))
          }
        }
      } catch (err: unknown) {
        logger.error('[KuCoin] WS message parse error:', err)
      }
    })

    ws.on('close', () => {
      clearInterval(conn.pingInterval)
      logger.warn(`[KuCoin] WS ${isSpot ? 'spot' : 'futures'} disconnected, reconnecting...`)
      const delay = Math.min(2000 * Math.pow(2, conn.reconnectAttempt), 30000)
      conn.reconnectAttempt++
      setTimeout(connect, delay)
    })

    ws.on('error', (err: Error) => { logger.error(`[KuCoin] WS error:`, err); ws.terminate() })
  }

  connect()
  return conn
}

const spotConn = createKucoinConn(true)
const futuresConn = createKucoinConn(false)
const fundingPollers = new Map<string, { callbacks: Set<(u: FundingUpdate) => void>; active: boolean }>()

const adapter: ExchangeAdapter = {
  name: 'KuCoin',
  supportedTypes: ['spot', 'futures'],
  async checkSymbol(coin: string) {
    const sym = `${coin.toUpperCase()}-USDT`
    const futSym = toKucoinFuturesSym(coin)
    try {
      const [s, f] = await Promise.allSettled([
        fetch(`${REST_SPOT}/api/v1/market/orderbook/level1?symbol=${sym}`),
        fetch(`${REST_FUTURES}/api/v1/ticker?symbol=${futSym}`)
      ])
      const spotOk = s.status === 'fulfilled' && s.value.ok && (await s.value.json() as any).data !== null
      const futOk = f.status === 'fulfilled' && f.value.ok && (await f.value.json() as any).data !== null
      logger.info(`[KuCoin] checkSymbol ${coin}: spot=${spotOk}, futures=${futOk}`)
      return { spot: spotOk, futures: futOk }
    } catch (err: unknown) {
      logger.error('[KuCoin] checkSymbol failed for ' + coin + ':', err)
      return { spot: false, futures: false }
    }
  },

  subscribePrice(coin: string, type, callback) {
    const conn = type === 'spot' ? spotConn : futuresConn
    const sym = `${coin.toUpperCase()}-USDT`
    const futSym = toKucoinFuturesSym(coin)
    const topic = type === 'spot' ? `/market/ticker:${sym}` : `/contractMarket/ticker:${futSym}`

    if (!conn.callbacks.has(topic)) conn.callbacks.set(topic, new Set())
    conn.callbacks.get(topic)!.add(callback)

    if (conn.ws?.readyState === WebSocket.OPEN) {
      conn.ws.send(JSON.stringify({ id: Date.now(), type: 'subscribe', topic, privateChannel: false, response: true }))
    }

    return () => {
      const set = conn.callbacks.get(topic)
      if (set) {
        set.delete(callback)
        if (set.size === 0) conn.callbacks.delete(topic)
      }
    }
  },

  subscribeFunding(coin: string, callback) {
    const key = coin.toUpperCase()
    const futSym = toKucoinFuturesSym(coin)
    if (!fundingPollers.has(key)) {
      const entry = { callbacks: new Set<(u: FundingUpdate) => void>(), active: true }
      fundingPollers.set(key, entry)
      const poll = async () => {
        if (!entry.active) return
        try {
          const ctrl = new AbortController()
          const timer = setTimeout(() => ctrl.abort(), 10000)
          const res = await fetch(`${REST_FUTURES}/api/v1/funding-rate/${futSym}/current`, { signal: ctrl.signal })
          clearTimeout(timer)
          if (!res.ok) throw new Error(`HTTP ${res.status}`)
          const data = await res.json() as any
          if (data.data) {
            const now = Math.floor(Date.now() / 1000)
            const nextTime = data.data.fundingTime
              ? Math.floor(data.data.fundingTime / 1000)
              : Math.ceil(now / 28800) * 28800
            const u: FundingUpdate = { rate: data.data.value, nextTime }
            entry.callbacks.forEach(cb => cb(u))
          }
        } catch (err: unknown) {
          logger.error(`[KuCoin] funding poll error for ${futSym}:`, err)
        }
        if (entry.active) setTimeout(poll, 60000)
      }
      poll()
    }
    fundingPollers.get(key)!.callbacks.add(callback)

    return () => {
      const entry = fundingPollers.get(key)
      if (entry) {
        entry.callbacks.delete(callback)
        if (entry.callbacks.size === 0) { entry.active = false; fundingPollers.delete(key) }
      }
    }
  },

  async getFundingHistory(coin: string, since: number) {
    const futSym = toKucoinFuturesSym(coin)
    try {
      const ctrl = new AbortController()
      const timer = setTimeout(() => ctrl.abort(), 10000)
      const res = await fetch(`${REST_FUTURES}/api/v1/contract/funding-rates?symbol=${futSym}&from=${since * 1000}&to=${Date.now()}`, { signal: ctrl.signal })
      clearTimeout(timer)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = await res.json() as any
      const arr = Array.isArray(data.data) ? data.data : []
      logger.info(`[KuCoin] getFundingHistory ${coin}: ${arr.length} records`)
      return arr.map((d: any, i: number) => ({
        timestamp: Math.floor(d.timepoint / 1000),
        rate: d.fundingRate,
        nextTime: arr[i + 1] ? Math.floor(arr[i + 1].timepoint / 1000) : Math.floor(d.timepoint / 1000) + 28800
      }))
    } catch (err: unknown) {
      logger.error(`[KuCoin] getFundingHistory failed for ${coin}:`, err)
      return []
    }
  },

  async getKlines(coin: string, type: 'spot' | 'futures', since: number): Promise<KlinePoint[]> {
    const PAGE = 500
    const fetchPage = (url: string) => {
      const ctrl = new AbortController()
      const t = setTimeout(() => ctrl.abort(), 10000)
      return fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': 'Mozilla/5.0' } })
        .then(r => { clearTimeout(t); return r.json() }).catch(() => { clearTimeout(t); return null })
    }
    const MAX_PAGES = Math.ceil(2 * 24 * 60 / PAGE) + 1
    if (type === 'spot') {
      const sym = `${coin.toUpperCase()}-USDT`
      const nowSec = Math.floor(Date.now() / 1000)
      const starts: number[] = []
      for (let t = since; t < nowSec && starts.length < MAX_PAGES; t += PAGE * 60) starts.push(t)
      try {
        const pages: any[] = await Promise.all(starts.map(s =>
          fetchPage(`${REST_SPOT}/api/v1/market/candles?type=1min&symbol=${sym}&startAt=${s}&endAt=${Math.min(s + PAGE * 60, nowSec)}`)
        ))
        const r: KlinePoint[] = []
        for (const p of pages) { if (Array.isArray(p?.data)) for (const row of p.data) r.push({ time: parseInt(row[0]), close: parseFloat(row[2]) }) }
        logger.info(`[KuCoin] getKlines ${coin} spot: ${r.length} candles`)
        return r.sort((a, b) => a.time - b.time)
      } catch (e: unknown) { logger.error(`[KuCoin] getKlines spot failed for ${coin}:`, e); return [] }
    }
    const futSym = toKucoinFuturesSym(coin)
    const nowMs = Date.now()
    const starts: number[] = []
    for (let t = since * 1000; t < nowMs && starts.length < MAX_PAGES; t += PAGE * 60000) starts.push(t)
    try {
      const pages: any[] = await Promise.all(starts.map(s =>
        fetchPage(`${REST_FUTURES}/api/v1/kline/query?symbol=${futSym}&granularity=1&from=${s}&to=${Math.min(s + PAGE * 60000, nowMs)}`)
      ))
      const r: KlinePoint[] = []
      for (const p of pages) { if (Array.isArray(p?.data)) for (const row of p.data) r.push({ time: Math.floor(row[0] / 1000), close: parseFloat(row[4]) }) }
      logger.info(`[KuCoin] getKlines ${coin} futures: ${r.length} candles`)
      return r.sort((a, b) => a.time - b.time)
    } catch (e: unknown) { logger.error(`[KuCoin] getKlines futures failed for ${coin}:`, e); return [] }
  }
}

registerExchange(adapter)
