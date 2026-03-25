import WebSocket from 'ws'
import { registerExchange, ExchangeAdapter, PriceUpdate, FundingUpdate, FundingPoint, KlinePoint } from './index'
import { logger } from '../logger'

const FUTURES_WS = 'wss://contract.mexc.com/edge'
const REST_SPOT = 'https://api.mexc.com'
const REST_FUTURES = 'https://contract.mexc.com'

interface MexcFuturesConn {
  ws: WebSocket
  callbacks: Map<string, Set<(u: PriceUpdate) => void>>
  fundingCallbacks: Map<string, Set<(u: FundingUpdate) => void>>
  pingInterval?: NodeJS.Timeout
  reconnectAttempt: number
}

function createFuturesConn(): MexcFuturesConn {
  const conn: MexcFuturesConn = { ws: null as any, callbacks: new Map(), fundingCallbacks: new Map(), reconnectAttempt: 0 }

  function connect() {
    const ws = new WebSocket(FUTURES_WS)
    conn.ws = ws

    ws.on('open', () => {
      conn.reconnectAttempt = 0
      logger.info(`[MEXC] WS futures connected`)
      conn.pingInterval = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ method: 'ping' }))
      }, 15000)
      conn.callbacks.forEach((_, sym) => {
        ws.send(JSON.stringify({ method: 'sub.ticker', param: { symbol: sym } }))
      })
      conn.fundingCallbacks.forEach((_, sym) => {
        ws.send(JSON.stringify({ method: 'sub.funding.rate', param: { symbol: sym } }))
      })
    })

    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(data.toString())
        if (msg.channel === 'push.ticker' && msg.data) {
          const d = msg.data
          const sym = d.symbol
          const update: PriceUpdate = { bid: parseFloat(d.bid1), ask: parseFloat(d.ask1) }
          conn.callbacks.get(sym)?.forEach(cb => cb(update))
        }
        if (msg.channel === 'push.funding.rate' && msg.data?.symbol) {
          const now = Math.floor(Date.now() / 1000)
          conn.fundingCallbacks.get(msg.data.symbol)?.forEach(cb =>
            cb({ rate: msg.data.rate, nextTime: msg.data.nextSettleTime ? Math.floor(msg.data.nextSettleTime / 1000) : Math.ceil(now / 28800) * 28800 })
          )
        }
      } catch (e: unknown) { logger.error(`[MEXC] WS futures parse error:`, e) }
    })

    ws.on('close', () => {
      clearInterval(conn.pingInterval)
      logger.warn(`[MEXC] WS futures disconnected, reconnecting...`)
      const delay = Math.min(1000 * Math.pow(2, conn.reconnectAttempt), 30000)
      conn.reconnectAttempt++
      setTimeout(connect, delay)
    })

    ws.on('error', (err: Error) => { logger.error(`[MEXC] WS error:`, err); ws.terminate() })
  }

  connect()
  return conn
}

const futuresConn = createFuturesConn()
const spotPollers = new Map<string, { timer: NodeJS.Timeout; callbacks: Set<(u: PriceUpdate) => void> }>()

function startSpotPoller(sym: string) {
  if (spotPollers.has(sym)) return
  const callbacks: Set<(u: PriceUpdate) => void> = new Set()
  const timer = setInterval(async () => {
    try {
      const res = await fetch(`${REST_SPOT}/api/v3/ticker/bookTicker?symbol=${sym}`)
      const d = await res.json() as any
      if (d.bidPrice && d.askPrice) {
        const update: PriceUpdate = { bid: parseFloat(d.bidPrice), ask: parseFloat(d.askPrice) }
        callbacks.forEach(cb => cb(update))
      }
    } catch (e: unknown) { logger.error(`[MEXC] spot poller error for ${sym}:`, e) }
  }, 2000)
  spotPollers.set(sym, { timer, callbacks })
}

const adapter: ExchangeAdapter = {
  name: 'MEXC',
  supportedTypes: ['spot', 'futures'],
  async checkSymbol(coin: string) {
    const spotSym = `${coin.toUpperCase()}USDT`
    const futSym = `${coin.toUpperCase()}_USDT`
    try {
      const [s, f] = await Promise.allSettled([
        fetch(`${REST_SPOT}/api/v3/ticker/price?symbol=${spotSym}`),
        fetch(`${REST_FUTURES}/api/v1/contract/detail?symbol=${futSym}`)
      ])
      const spotOk = s.status === 'fulfilled' && s.value.ok
      const futOk = f.status === 'fulfilled' && f.value.ok && (await f.value.json() as any).success === true
      logger.info(`[MEXC] checkSymbol ${coin}: spot=${spotOk}, futures=${futOk}`)
      return { spot: spotOk, futures: futOk }
    } catch (e: unknown) { logger.error(`[MEXC] checkSymbol failed for ${coin}:`, e); return { spot: false, futures: false } }
  },

  subscribePrice(coin: string, type, callback) {
    if (type === 'spot') {
      const sym = `${coin.toUpperCase()}USDT`
      startSpotPoller(sym)
      spotPollers.get(sym)!.callbacks.add(callback)
      return () => {
        const poller = spotPollers.get(sym)
        if (poller) {
          poller.callbacks.delete(callback)
          if (poller.callbacks.size === 0) {
            clearInterval(poller.timer)
            spotPollers.delete(sym)
          }
        }
      }
    } else {
      const sym = `${coin.toUpperCase()}_USDT`
      if (!futuresConn.callbacks.has(sym)) futuresConn.callbacks.set(sym, new Set())
      futuresConn.callbacks.get(sym)!.add(callback)
      if (futuresConn.ws.readyState === WebSocket.OPEN) {
        futuresConn.ws.send(JSON.stringify({ method: 'sub.ticker', param: { symbol: sym } }))
      }
      return () => {
        const set = futuresConn.callbacks.get(sym)
        if (set) {
          set.delete(callback)
          if (set.size === 0) futuresConn.callbacks.delete(sym)
        }
      }
    }
  },

  subscribeFunding(coin: string, callback) {
    const sym = `${coin.toUpperCase()}_USDT`
    if (!futuresConn.fundingCallbacks.has(sym)) futuresConn.fundingCallbacks.set(sym, new Set())
    futuresConn.fundingCallbacks.get(sym)!.add(callback)

    if (futuresConn.ws.readyState === WebSocket.OPEN) {
      futuresConn.ws.send(JSON.stringify({ method: 'sub.funding.rate', param: { symbol: sym } }))
    }

    return () => {
      const set = futuresConn.fundingCallbacks.get(sym)
      if (set) { set.delete(callback); if (set.size === 0) futuresConn.fundingCallbacks.delete(sym) }
    }
  },

  async getFundingHistory(coin: string, since: number) {
    const sym = `${coin.toUpperCase()}_USDT`
    try {
      const res = await fetch(`${REST_FUTURES}/api/v1/contract/funding_rate/${sym}?page_size=100`)
      const data = await res.json() as any
      const list = data.data?.resultList || []
      logger.info(`[MEXC] getFundingHistory ${coin}: ${list.length} records`)
      return list
        .filter((d: any) => Math.floor(d.settleTime / 1000) >= since)
        .map((d: any, i: number, arr: any[]) => ({
          timestamp: Math.floor(d.settleTime / 1000),
          rate: d.fundingRate,
          nextTime: arr[i - 1] ? Math.floor(arr[i - 1].settleTime / 1000) : Math.floor(d.settleTime / 1000) + 28800
        }))
    } catch (e: unknown) { logger.error(`[MEXC] getFundingHistory failed for ${coin}:`, e); return [] }
  },

  async getKlines(coin: string, type: 'spot' | 'futures', since: number): Promise<KlinePoint[]> {
    const PAGE = 2000
    const fetchPage = (url: string, fallback: any = null) => {
      const ctrl = new AbortController()
      const t = setTimeout(() => ctrl.abort(), 10000)
      return fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': 'Mozilla/5.0' } })
        .then(r => { clearTimeout(t); return r.json() })
        .catch(() => { clearTimeout(t); return fallback })
    }
    const MAX_PAGES = Math.ceil(2 * 24 * 60 / PAGE) + 1
    if (type === 'spot') {
      const sym = `${coin.toUpperCase()}USDT`
      const starts: number[] = []
      for (let t = since * 1000; t < Date.now() && starts.length < MAX_PAGES; t += PAGE * 60000) starts.push(t)
      try {
        const pages: any[] = await Promise.all(starts.map(s =>
          fetchPage(`${REST_SPOT}/api/v3/klines?symbol=${sym}&interval=1m&startTime=${s}&limit=${PAGE}`, [])
        ))
        const r: KlinePoint[] = []
        for (const d of pages) { if (Array.isArray(d)) for (const c of d) r.push({ time: Math.floor(c[0] / 1000), close: parseFloat(c[4]) }) }
        return r.sort((a, b) => a.time - b.time)
      } catch (e) { logger.error(`[mexc] getKlines spot error:`, e); return [] }
    }
    const sym = `${coin.toUpperCase()}_USDT`
    const now = Math.floor(Date.now() / 1000)
    const starts: number[] = []
    for (let t = since; t < now && starts.length < MAX_PAGES; t += PAGE * 60) starts.push(t)
    try {
      const pages: any[] = await Promise.all(starts.map(s =>
        fetchPage(`${REST_FUTURES}/api/v1/contract/kline/${sym}?interval=Min1&start=${s}&end=${Math.min(s + PAGE * 60, now)}`)
      ))
      const r: KlinePoint[] = []
      for (const resp of pages) {
        if (!resp?.data?.time) continue
        for (let i = 0; i < resp.data.time.length; i++) r.push({ time: resp.data.time[i], close: resp.data.close[i] })
      }
      return r.sort((a, b) => a.time - b.time)
    } catch (e) { logger.error(`[mexc] getKlines futures error:`, e); return [] }
  }
}

registerExchange(adapter)
