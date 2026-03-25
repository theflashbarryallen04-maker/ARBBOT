import WebSocket from 'ws'
import { registerExchange, ExchangeAdapter, PriceUpdate, FundingUpdate, FundingPoint, KlinePoint } from './index'
import { logger } from '../logger'

const BASE_SPOT = 'wss://stream.binance.com:9443/ws'
const BASE_FUTURES = 'wss://fstream.binance.com/ws'
const REST_FUTURES = 'https://fapi.binance.com'

interface Connection {
  ws: WebSocket
  callbacks: Map<string, Set<(u: PriceUpdate) => void>>
  fundingCallbacks: Map<string, Set<(u: FundingUpdate) => void>>
  reconnectAttempt: number
  reconnectTimer?: NodeJS.Timeout
  blocked: boolean
}

function createConnection(url: string, type: 'spot' | 'futures'): Connection {
  const conn: Connection = { ws: null as any, callbacks: new Map(), fundingCallbacks: new Map(), reconnectAttempt: 0, blocked: false }

  function connect() {
    const ws = new WebSocket(url)
    conn.ws = ws

    ws.on('open', () => {
      conn.reconnectAttempt = 0
      logger.info(`[Binance] WS ${type} connected`)
      conn.callbacks.forEach((_, key) => {
        ws.send(JSON.stringify({ method: 'SUBSCRIBE', params: [`${key}@bookTicker`], id: Date.now() }))
      })
      conn.fundingCallbacks.forEach((_, sym) => {
        ws.send(JSON.stringify({ method: 'SUBSCRIBE', params: [`${sym}@markPrice`], id: Date.now() }))
      })
    })

    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(data.toString())
        if (msg.b && msg.a) {
          const symbol = (msg.s as string).toLowerCase()
          const update: PriceUpdate = { bid: parseFloat(msg.b), ask: parseFloat(msg.a) }
          conn.callbacks.get(symbol)?.forEach(cb => cb(update))
        }
        if (msg.e === 'markPriceUpdate' && msg.s) {
          const sym = (msg.s as string).toLowerCase()
          conn.fundingCallbacks.get(sym)?.forEach(cb =>
            cb({ rate: parseFloat(msg.r), nextTime: Math.floor(msg.T / 1000) })
          )
        }
      } catch (e: unknown) { logger.error(`[Binance] WS ${type} parse error:`, e) }
    })

    ws.on('close', () => {
      if (conn.blocked) return
      logger.warn(`[Binance] WS ${type} disconnected, reconnecting...`)
      scheduleReconnect()
    })
    ws.on('error', (err: Error) => {
      if (err.message?.includes('451')) {
        conn.blocked = true
        logger.warn(`[Binance] WS ${type} geo-blocked (451), will not reconnect`)
      } else {
        logger.error(`[Binance] WS ${type} error:`, err)
      }
      ws.terminate()
    })
  }

  function scheduleReconnect() {
    const delay = Math.min(1000 * Math.pow(2, conn.reconnectAttempt), 60000)
    conn.reconnectAttempt++
    // Stop after 5 consecutive failures to avoid log spam
    if (conn.reconnectAttempt > 5) {
      logger.warn(`[Binance] WS ${type} giving up after ${conn.reconnectAttempt} failures`)
      return
    }
    conn.reconnectTimer = setTimeout(connect, delay)
  }

  connect()
  return conn
}

const spotConn: Connection = createConnection(BASE_SPOT, 'spot')
const futuresConn: Connection = createConnection(BASE_FUTURES, 'futures')

const adapter: ExchangeAdapter = {
  name: 'Binance',
  supportedTypes: ['spot', 'futures'],

  async checkSymbol(coin: string) {
    const sym = `${coin.toUpperCase()}USDT`
    const headers = { 'User-Agent': 'Mozilla/5.0' }
    const abort = (ms: number) => { const c = new AbortController(); setTimeout(() => c.abort(), ms); return c.signal }
    try {
      const [spotRes, futRes] = await Promise.allSettled([
        fetch(`https://api.binance.com/api/v3/ticker/price?symbol=${sym}`, { signal: abort(6000), headers }),
        fetch(`${REST_FUTURES}/fapi/v1/ticker/price?symbol=${sym}`, { signal: abort(6000), headers })
      ])
      const spotOk = spotRes.status === 'fulfilled' && spotRes.value.ok
      const futOk = futRes.status === 'fulfilled' && futRes.value.ok
      logger.info(`[Binance] ${sym} spot=${spotOk} futures=${futOk}`, spotRes.status === 'fulfilled' ? spotRes.value.status : 'failed')
      return { spot: spotOk, futures: futOk }
    } catch (e) {
      logger.error(`[Binance] checkSymbol error:`, e)
      return { spot: false, futures: false }
    }
  },

  subscribePrice(coin: string, type, callback) {
    const sym = `${coin.toUpperCase()}USDT`.toLowerCase()
    const conn = type === 'spot' ? spotConn : futuresConn

    if (!conn.callbacks.has(sym)) conn.callbacks.set(sym, new Set())
    conn.callbacks.get(sym)!.add(callback)

    if (conn.ws.readyState === WebSocket.OPEN) {
      conn.ws.send(JSON.stringify({ method: 'SUBSCRIBE', params: [`${sym}@bookTicker`], id: Date.now() }))
    }

    return () => {
      const set = conn.callbacks.get(sym)
      if (set) {
        set.delete(callback)
        if (set.size === 0) {
          conn.callbacks.delete(sym)
          if (conn.ws.readyState === WebSocket.OPEN) {
            conn.ws.send(JSON.stringify({ method: 'UNSUBSCRIBE', params: [`${sym}@bookTicker`], id: Date.now() }))
          }
        }
      }
    }
  },

  subscribeFunding(coin: string, callback) {
    const sym = `${coin.toUpperCase()}USDT`.toLowerCase()
    if (!futuresConn.fundingCallbacks.has(sym)) futuresConn.fundingCallbacks.set(sym, new Set())
    futuresConn.fundingCallbacks.get(sym)!.add(callback)

    if (futuresConn.ws.readyState === WebSocket.OPEN) {
      futuresConn.ws.send(JSON.stringify({ method: 'SUBSCRIBE', params: [`${sym}@markPrice`], id: Date.now() }))
    }

    return () => {
      const set = futuresConn.fundingCallbacks.get(sym)
      if (set) { set.delete(callback); if (set.size === 0) futuresConn.fundingCallbacks.delete(sym) }
    }
  },

  async getFundingHistory(coin: string, since: number) {
    const sym = `${coin.toUpperCase()}USDT`
    try {
      const res = await fetch(`${REST_FUTURES}/fapi/v1/fundingRate?symbol=${sym}&limit=100&startTime=${since * 1000}`)
      const data = await res.json() as Array<{ fundingTime: number; fundingRate: string }>
      logger.info(`[Binance] getFundingHistory ${coin}: ${data.length} records`)
      return data.map((d, i, arr) => ({
        timestamp: Math.floor(d.fundingTime / 1000),
        rate: parseFloat(d.fundingRate),
        nextTime: arr[i + 1] ? Math.floor(arr[i + 1].fundingTime / 1000) : Math.floor(d.fundingTime / 1000) + 28800
      }))
    } catch (e: unknown) { logger.error(`[Binance] getFundingHistory failed for ${coin}:`, e); return [] }
  },

  async getKlines(coin: string, type: 'spot' | 'futures', since: number): Promise<KlinePoint[]> {
    const sym = `${coin.toUpperCase()}USDT`
    const base = type === 'spot' ? 'https://api.binance.com' : REST_FUTURES
    const path = type === 'spot' ? '/api/v3/klines' : '/fapi/v1/klines'
    const PAGE = 1000
    const MAX_PAGES = Math.ceil(2 * 24 * 60 / PAGE) + 1
    const now = Date.now()
    const sinceMs = since * 1000
    const pageStarts: number[] = []
    for (let t = sinceMs; t < now && pageStarts.length < MAX_PAGES; t += PAGE * 60000) pageStarts.push(t)
    try {
      const pages: any[] = await Promise.all(pageStarts.map(startTime => {
        const ctrl = new AbortController()
        const timer = setTimeout(() => ctrl.abort(), 10000)
        return fetch(`${base}${path}?symbol=${sym}&interval=1m&startTime=${startTime}&limit=${PAGE}`, {
          signal: ctrl.signal, headers: { 'User-Agent': 'Mozilla/5.0' }
        }).then(r => { clearTimeout(timer); return r.json() }).catch(() => { clearTimeout(timer); return [] })
      }))
      const results: KlinePoint[] = []
      for (const data of pages) {
        if (!Array.isArray(data)) continue
        for (const c of data) results.push({ time: Math.floor(c[0] / 1000), close: parseFloat(c[4]) })
      }
      logger.info(`[Binance] getKlines ${coin} ${type}: ${results.length} candles`)
      return results.sort((a, b) => a.time - b.time)
    } catch (e: unknown) { logger.error(`[Binance] getKlines failed for ${coin}:`, e); return [] }
  }
}

registerExchange(adapter)
