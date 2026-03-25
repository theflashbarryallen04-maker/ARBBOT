import WebSocket from 'ws'
import { registerExchange, ExchangeAdapter, PriceUpdate, FundingUpdate, FundingPoint, KlinePoint } from './index'
import { logger } from '../logger'

const SPOT_URL = 'wss://stream.bybit.com/v5/public/spot'
const FUTURES_URL = 'wss://stream.bybit.com/v5/public/linear'
const REST = 'https://api.bybit.com'

interface BybitConn {
  ws: WebSocket
  callbacks: Map<string, Set<(u: PriceUpdate) => void>>
  fundingCallbacks: Map<string, Set<(u: FundingUpdate) => void>>
  pingInterval?: NodeJS.Timeout
  reconnectAttempt: number
}

function createBybitConnection(url: string): BybitConn {
  const conn: BybitConn = { ws: null as any, callbacks: new Map(), fundingCallbacks: new Map(), reconnectAttempt: 0 }

  function connect() {
    const ws = new WebSocket(url)
    conn.ws = ws

    ws.on('open', () => {
      conn.reconnectAttempt = 0
      logger.info(`[Bybit] WS connected`)
      conn.pingInterval = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ op: 'ping' }))
      }, 20000)
      conn.callbacks.forEach((_, sym) => {
        ws.send(JSON.stringify({ op: 'subscribe', args: [`tickers.${sym}`] }))
      })
      conn.fundingCallbacks.forEach((_, sym) => {
        ws.send(JSON.stringify({ op: 'subscribe', args: [`tickers.${sym}`] }))
      })
    })

    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(data.toString())
        if (msg.topic?.startsWith('tickers.') && msg.data) {
          const sym = msg.topic.replace('tickers.', '')
          const d = msg.data
          if (d.bid1Price && d.ask1Price) {
            const update: PriceUpdate = { bid: parseFloat(d.bid1Price), ask: parseFloat(d.ask1Price) }
            conn.callbacks.get(sym)?.forEach(cb => cb(update))
          }
          if (d.fundingRate) {
            conn.fundingCallbacks.get(sym)?.forEach(cb =>
              cb({ rate: parseFloat(d.fundingRate), nextTime: Math.floor(parseInt(d.nextFundingTime) / 1000) })
            )
          }
        }
      } catch (e: unknown) { logger.error(`[Bybit] WS parse error:`, e) }
    })

    ws.on('close', () => {
      clearInterval(conn.pingInterval)
      logger.warn(`[Bybit] WS disconnected, reconnecting...`)
      const delay = Math.min(1000 * Math.pow(2, conn.reconnectAttempt), 30000)
      conn.reconnectAttempt++
      setTimeout(connect, delay)
    })

    ws.on('error', (err: Error) => { logger.error(`[Bybit] WS error:`, err); ws.terminate() })
  }

  connect()
  return conn
}

const spotConn = createBybitConnection(SPOT_URL)
const futuresConn = createBybitConnection(FUTURES_URL)

const adapter: ExchangeAdapter = {
  name: 'Bybit',
  supportedTypes: ['spot', 'futures'],

  async checkSymbol(coin: string) {
    const sym = `${coin.toUpperCase()}USDT`
    try {
      const [s, f] = await Promise.allSettled([
        fetch(`${REST}/v5/market/tickers?category=spot&symbol=${sym}`),
        fetch(`${REST}/v5/market/tickers?category=linear&symbol=${sym}`)
      ])
      const spotOk = s.status === 'fulfilled' && s.value.ok && (await s.value.json() as any).result?.list?.length > 0
      const futOk = f.status === 'fulfilled' && f.value.ok && (await f.value.json() as any).result?.list?.length > 0
      logger.info(`[Bybit] checkSymbol ${coin}: spot=${spotOk}, futures=${futOk}`)
      return { spot: spotOk, futures: futOk }
    } catch (e: unknown) { logger.error(`[Bybit] checkSymbol failed for ${coin}:`, e); return { spot: false, futures: false } }
  },

  subscribePrice(coin: string, type, callback) {
    const sym = `${coin.toUpperCase()}USDT`
    const conn = type === 'spot' ? spotConn : futuresConn

    if (!conn.callbacks.has(sym)) conn.callbacks.set(sym, new Set())
    conn.callbacks.get(sym)!.add(callback)

    if (conn.ws.readyState === WebSocket.OPEN) {
      conn.ws.send(JSON.stringify({ op: 'subscribe', args: [`tickers.${sym}`] }))
    }

    return () => {
      const set = conn.callbacks.get(sym)
      if (set) {
        set.delete(callback)
        if (set.size === 0) {
          conn.callbacks.delete(sym)
          if (conn.ws.readyState === WebSocket.OPEN) {
            conn.ws.send(JSON.stringify({ op: 'unsubscribe', args: [`tickers.${sym}`] }))
          }
        }
      }
    }
  },

  subscribeFunding(coin: string, callback) {
    const sym = `${coin.toUpperCase()}USDT`
    if (!futuresConn.fundingCallbacks.has(sym)) futuresConn.fundingCallbacks.set(sym, new Set())
    futuresConn.fundingCallbacks.get(sym)!.add(callback)

    if (futuresConn.ws.readyState === WebSocket.OPEN) {
      futuresConn.ws.send(JSON.stringify({ op: 'subscribe', args: [`tickers.${sym}`] }))
    }

    return () => {
      const set = futuresConn.fundingCallbacks.get(sym)
      if (set) { set.delete(callback); if (set.size === 0) futuresConn.fundingCallbacks.delete(sym) }
    }
  },

  async getFundingHistory(coin: string, since: number) {
    const sym = `${coin.toUpperCase()}USDT`
    try {
      const res = await fetch(`${REST}/v5/market/funding/history?category=linear&symbol=${sym}&limit=100&startTime=${since * 1000}`)
      const data = await res.json() as any
      const list = data.result?.list || []
      logger.info(`[Bybit] getFundingHistory ${coin}: ${list.length} records`)
      return list.map((d: any, i: number, arr: any[]) => ({
        timestamp: Math.floor(parseInt(d.fundingRateTimestamp) / 1000),
        rate: parseFloat(d.fundingRate),
        nextTime: arr[i - 1] ? Math.floor(parseInt(arr[i - 1].fundingRateTimestamp) / 1000) : Math.floor(parseInt(d.fundingRateTimestamp) / 1000) + 28800
      })).reverse()
    } catch (e: unknown) { logger.error(`[Bybit] getFundingHistory failed for ${coin}:`, e); return [] }
  },

  async getKlines(coin: string, type: 'spot' | 'futures', since: number): Promise<KlinePoint[]> {
    const sym = `${coin.toUpperCase()}USDT`
    const category = type === 'spot' ? 'spot' : 'linear'
    const PAGE = 200
    const MAX_PAGES = Math.ceil(2 * 24 * 60 / PAGE) + 1
    const now = Date.now()
    const sinceMs = since * 1000
    const pageStarts: number[] = []
    for (let t = sinceMs; t < now && pageStarts.length < MAX_PAGES; t += PAGE * 60000) pageStarts.push(t)
    try {
      const pages: any[] = await Promise.all(pageStarts.map(start => {
        const ctrl = new AbortController()
        const timer = setTimeout(() => ctrl.abort(), 10000)
        return fetch(`${REST}/v5/market/kline?category=${category}&symbol=${sym}&interval=1&start=${start}&limit=${PAGE}`, {
          signal: ctrl.signal
        }).then(r => { clearTimeout(timer); return r.json() }).catch(() => { clearTimeout(timer); return {} })
      }))
      const results: KlinePoint[] = []
      for (const data of pages) {
        const list: any[] = data.result?.list || []
        for (const c of list) results.push({ time: Math.floor(parseInt(c[0]) / 1000), close: parseFloat(c[4]) })
      }
      logger.info(`[Bybit] getKlines ${coin} ${type}: ${results.length} candles`)
      return results.sort((a, b) => a.time - b.time)
    } catch (e: unknown) { logger.error(`[Bybit] getKlines failed for ${coin}:`, e); return [] }
  }
}

registerExchange(adapter)
