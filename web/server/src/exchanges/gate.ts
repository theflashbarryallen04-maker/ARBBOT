import WebSocket from 'ws'
import { registerExchange, ExchangeAdapter, PriceUpdate, FundingUpdate, FundingPoint, KlinePoint } from './index'
import { logger } from '../logger'

const SPOT_URL = 'wss://api.gateio.ws/ws/v4/'
const FUTURES_URL = 'wss://fx-ws.gateio.ws/v4/ws/usdt'
const REST_SPOT = 'https://api.gateio.ws/api/v4'
const REST_FUTURES = 'https://fx-api.gateio.ws/api/v4'

interface GateConn {
  ws: WebSocket
  callbacks: Map<string, Set<(u: PriceUpdate) => void>>
  fundingCallbacks: Map<string, Set<(u: FundingUpdate) => void>>
  type: 'spot' | 'futures'
  pingInterval?: NodeJS.Timeout
  reconnectAttempt: number
}

function toGateSym(coin: string) { return `${coin.toUpperCase()}_USDT` }

function createGateConnection(url: string, type: 'spot' | 'futures'): GateConn {
  const conn: GateConn = { ws: null as any, callbacks: new Map(), fundingCallbacks: new Map(), type, reconnectAttempt: 0 }

  function connect() {
    const ws = new WebSocket(url)
    conn.ws = ws

    ws.on('open', () => {
      conn.reconnectAttempt = 0
      logger.info(`[Gate] WS ${type} connected`)
      conn.pingInterval = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ time: Math.floor(Date.now() / 1000), channel: type === 'spot' ? 'spot.ping' : 'futures.ping' }))
        }
      }, 20000)
      conn.callbacks.forEach((_, sym) => {
        const channel = type === 'spot' ? 'spot.book_ticker' : 'futures.book_ticker'
        ws.send(JSON.stringify({ time: Math.floor(Date.now() / 1000), channel, event: 'subscribe', payload: [sym] }))
      })
      conn.fundingCallbacks.forEach((_, sym) => {
        ws.send(JSON.stringify({ time: Math.floor(Date.now() / 1000), channel: 'futures.tickers', event: 'subscribe', payload: [sym] }))
      })
    })

    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(data.toString())
        const result = msg.result
        if (!result) return
        if (type === 'spot' && msg.channel === 'spot.book_ticker' && result.b && result.a) {
          const sym = result.s || result.currency_pair
          const update: PriceUpdate = { bid: parseFloat(result.b), ask: parseFloat(result.a) }
          conn.callbacks.get(sym)?.forEach(cb => cb(update))
        }
        if (type === 'futures' && msg.channel === 'futures.book_ticker' && result.b && result.a) {
          const update: PriceUpdate = { bid: parseFloat(result.b), ask: parseFloat(result.a) }
          conn.callbacks.get(result.s)?.forEach(cb => cb(update))
        }
        if (type === 'futures' && msg.channel === 'futures.tickers' && result.contract && result.funding_rate) {
          const now = Math.floor(Date.now() / 1000)
          conn.fundingCallbacks.get(result.contract)?.forEach(cb =>
            cb({ rate: parseFloat(result.funding_rate), nextTime: result.funding_next_apply ? parseInt(result.funding_next_apply) : Math.ceil(now / 28800) * 28800 })
          )
        }
      } catch (e: unknown) { logger.error(`[Gate] WS ${type} parse error:`, e) }
    })

    ws.on('close', () => {
      clearInterval(conn.pingInterval)
      logger.warn(`[Gate] WS ${type} disconnected, reconnecting...`)
      const delay = Math.min(1000 * Math.pow(2, conn.reconnectAttempt), 30000)
      conn.reconnectAttempt++
      setTimeout(connect, delay)
    })

    ws.on('error', (err: Error) => { logger.error(`[Gate] WS error:`, err); ws.terminate() })
  }

  connect()
  return conn
}

const spotConn = createGateConnection(SPOT_URL, 'spot')
const futuresConn = createGateConnection(FUTURES_URL, 'futures')

const adapter: ExchangeAdapter = {
  name: 'Gate',
  supportedTypes: ['spot', 'futures'],

  async checkSymbol(coin: string) {
    const sym = toGateSym(coin)
    try {
      const [s, f] = await Promise.allSettled([
        fetch(`${REST_SPOT}/spot/currency_pairs/${sym}`),
        fetch(`${REST_FUTURES}/futures/usdt/contracts/${sym}`)
      ])
      const spotOk = s.status === 'fulfilled' && s.value.ok
      const futOk = f.status === 'fulfilled' && f.value.ok
      logger.info(`[Gate] checkSymbol ${coin}: spot=${spotOk}, futures=${futOk}`)
      return { spot: spotOk, futures: futOk }
    } catch (e: unknown) { logger.error(`[Gate] checkSymbol failed for ${coin}:`, e); return { spot: false, futures: false } }
  },

  subscribePrice(coin: string, type, callback) {
    const sym = toGateSym(coin)
    const conn = type === 'spot' ? spotConn : futuresConn
    const channel = type === 'spot' ? 'spot.book_ticker' : 'futures.book_ticker'

    if (!conn.callbacks.has(sym)) conn.callbacks.set(sym, new Set())
    conn.callbacks.get(sym)!.add(callback)

    if (conn.ws.readyState === WebSocket.OPEN) {
      conn.ws.send(JSON.stringify({ time: Math.floor(Date.now() / 1000), channel, event: 'subscribe', payload: [sym] }))
    }

    return () => {
      const set = conn.callbacks.get(sym)
      if (set) {
        set.delete(callback)
        if (set.size === 0) conn.callbacks.delete(sym)
      }
    }
  },

  subscribeFunding(coin: string, callback) {
    const sym = toGateSym(coin)
    if (!futuresConn.fundingCallbacks.has(sym)) futuresConn.fundingCallbacks.set(sym, new Set())
    futuresConn.fundingCallbacks.get(sym)!.add(callback)

    if (futuresConn.ws.readyState === WebSocket.OPEN) {
      futuresConn.ws.send(JSON.stringify({ time: Math.floor(Date.now() / 1000), channel: 'futures.tickers', event: 'subscribe', payload: [sym] }))
    }

    return () => {
      const set = futuresConn.fundingCallbacks.get(sym)
      if (set) { set.delete(callback); if (set.size === 0) futuresConn.fundingCallbacks.delete(sym) }
    }
  },

  async getFundingHistory(coin: string, since: number) {
    const sym = toGateSym(coin)
    try {
      const res = await fetch(`${REST_FUTURES}/futures/usdt/funding_rate?contract=${sym}&limit=100`)
      const data = await res.json() as Array<{ t: number; r: string }>
      const filtered = data.filter(d => d.t >= since)
      logger.info(`[Gate] getFundingHistory ${coin}: ${filtered.length} records`)
      return filtered
        .map((d, i, arr) => ({
          timestamp: d.t,
          rate: parseFloat(d.r),
          nextTime: arr[i - 1]?.t || d.t + 28800
        }))
        .reverse()
    } catch (e: unknown) { logger.error(`[Gate] getFundingHistory failed for ${coin}:`, e); return [] }
  },

  async getKlines(coin: string, type: 'spot' | 'futures', since: number): Promise<KlinePoint[]> {
    const sym = toGateSym(coin)
    const results: KlinePoint[] = []
    const MAX_PAGES = Math.ceil(2 * 24 * 60 / 1000) + 1
    try {
      if (type === 'spot') {
        const ctrl = new AbortController()
        const timer = setTimeout(() => ctrl.abort(), 10000)
        const res = await fetch(`${REST_SPOT}/spot/candlesticks?currency_pair=${sym}&interval=1m&from=${since}&limit=1000`, {
          signal: ctrl.signal
        }).catch(() => { clearTimeout(timer); return null })
        clearTimeout(timer)
        if (res) {
          const data = await res.json() as any[]
          if (Array.isArray(data)) for (const c of data) results.push({ time: parseInt(c[0]), close: parseFloat(c[2]) })
        }
      } else {
        let from = since
        for (let page = 0; page < MAX_PAGES; page++) {
          const ctrl = new AbortController()
          const timer = setTimeout(() => ctrl.abort(), 10000)
          const res = await fetch(`${REST_FUTURES}/futures/usdt/candlesticks?contract=${sym}&interval=1m&from=${from}&limit=1000`, {
            signal: ctrl.signal
          }).catch(() => { clearTimeout(timer); return null })
          clearTimeout(timer)
          if (!res) break
          const data = await res.json() as any[]
          if (!Array.isArray(data) || !data.length) break
          for (const c of data) results.push({ time: c.t, close: parseFloat(c.c) })
          if (data.length < 1000) break
          from = data[data.length - 1].t + 60
        }
      }
    } catch (e: unknown) { logger.error(`[Gate] getKlines failed for ${coin}:`, e) }
    logger.info(`[Gate] getKlines ${coin} ${type}: ${results.length} candles`)
    return results
  }
}

registerExchange(adapter)
