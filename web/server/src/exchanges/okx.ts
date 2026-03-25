import WebSocket from 'ws'
import { registerExchange, ExchangeAdapter, PriceUpdate, FundingUpdate, FundingPoint, KlinePoint } from './index'
import { logger } from '../logger'

const WS_URL = 'wss://ws.okx.com:8443/ws/v5/public'
const REST = 'https://www.okx.com'

interface OkxConn {
  ws: WebSocket
  priceCallbacks: Map<string, Set<(u: PriceUpdate) => void>>
  fundingCallbacks: Map<string, Set<(u: FundingUpdate) => void>>
  pingInterval?: NodeJS.Timeout
  reconnectAttempt: number
}

function createOkxConnection(): OkxConn {
  const conn: OkxConn = { ws: null as any, priceCallbacks: new Map(), fundingCallbacks: new Map(), reconnectAttempt: 0 }

  function connect() {
    const ws = new WebSocket(WS_URL)
    conn.ws = ws

    ws.on('open', () => {
      conn.reconnectAttempt = 0
      logger.info(`[OKX] WS connected`)
      conn.pingInterval = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) ws.send('ping')
      }, 25000)
      conn.priceCallbacks.forEach((_, instId) => {
        ws.send(JSON.stringify({ op: 'subscribe', args: [{ channel: 'tickers', instId }] }))
      })
      conn.fundingCallbacks.forEach((_, instId) => {
        ws.send(JSON.stringify({ op: 'subscribe', args: [{ channel: 'funding-rate', instId }] }))
      })
    })

    ws.on('message', (data) => {
      const raw = data.toString()
      if (raw === 'pong') return
      try {
        const msg = JSON.parse(raw)
        if (msg.arg?.channel === 'tickers' && msg.data?.[0]) {
          const d = msg.data[0]
          const update: PriceUpdate = { bid: parseFloat(d.bidPx), ask: parseFloat(d.askPx) }
          conn.priceCallbacks.get(msg.arg.instId)?.forEach(cb => cb(update))
        }
        if (msg.arg?.channel === 'funding-rate' && msg.data?.[0]) {
          const d = msg.data[0]
          conn.fundingCallbacks.get(msg.arg.instId)?.forEach(cb =>
            cb({ rate: parseFloat(d.fundingRate), nextTime: Math.floor(parseInt(d.fundingTime) / 1000) })
          )
        }
      } catch (e: unknown) { logger.error(`[OKX] WS parse error:`, e) }
    })

    ws.on('close', () => {
      clearInterval(conn.pingInterval)
      logger.warn(`[OKX] WS disconnected, reconnecting...`)
      const delay = Math.min(1000 * Math.pow(2, conn.reconnectAttempt), 30000)
      conn.reconnectAttempt++
      setTimeout(connect, delay)
    })

    ws.on('error', (err: Error) => { logger.error(`[OKX] WS error:`, err); ws.terminate() })
  }

  connect()
  return conn
}

const conn = createOkxConnection()

function instId(coin: string, type: 'spot' | 'futures') {
  return type === 'spot' ? `${coin.toUpperCase()}-USDT` : `${coin.toUpperCase()}-USDT-SWAP`
}

const adapter: ExchangeAdapter = {
  name: 'OKX',
  supportedTypes: ['spot', 'futures'],

  async checkSymbol(coin: string) {
    try {
      const [s, f] = await Promise.allSettled([
        fetch(`${REST}/api/v5/market/ticker?instId=${instId(coin, 'spot')}`),
        fetch(`${REST}/api/v5/market/ticker?instId=${instId(coin, 'futures')}`)
      ])
      const spotOk = s.status === 'fulfilled' && s.value.ok && (await s.value.json() as any).data?.length > 0
      const futOk = f.status === 'fulfilled' && f.value.ok && (await f.value.json() as any).data?.length > 0
      logger.info(`[OKX] checkSymbol ${coin}: spot=${spotOk}, futures=${futOk}`)
      return { spot: spotOk, futures: futOk }
    } catch (e: unknown) { logger.error(`[OKX] checkSymbol failed for ${coin}:`, e); return { spot: false, futures: false } }
  },

  subscribePrice(coin: string, type, callback) {
    const id = instId(coin, type)
    if (!conn.priceCallbacks.has(id)) conn.priceCallbacks.set(id, new Set())
    conn.priceCallbacks.get(id)!.add(callback)

    if (conn.ws.readyState === WebSocket.OPEN) {
      conn.ws.send(JSON.stringify({ op: 'subscribe', args: [{ channel: 'tickers', instId: id }] }))
    }

    return () => {
      const set = conn.priceCallbacks.get(id)
      if (set) {
        set.delete(callback)
        if (set.size === 0) {
          conn.priceCallbacks.delete(id)
          if (conn.ws.readyState === WebSocket.OPEN) {
            conn.ws.send(JSON.stringify({ op: 'unsubscribe', args: [{ channel: 'tickers', instId: id }] }))
          }
        }
      }
    }
  },

  subscribeFunding(coin: string, callback) {
    const id = instId(coin, 'futures')
    if (!conn.fundingCallbacks.has(id)) conn.fundingCallbacks.set(id, new Set())
    conn.fundingCallbacks.get(id)!.add(callback)

    if (conn.ws.readyState === WebSocket.OPEN) {
      conn.ws.send(JSON.stringify({ op: 'subscribe', args: [{ channel: 'funding-rate', instId: id }] }))
    }

    return () => {
      const set = conn.fundingCallbacks.get(id)
      if (set) {
        set.delete(callback)
        if (set.size === 0) conn.fundingCallbacks.delete(id)
      }
    }
  },

  async getKlines(coin: string, type: 'spot' | 'futures', since: number): Promise<KlinePoint[]> {
    const id = instId(coin, type)
    const PAGE = 300
    const now = Date.now()
    const sinceMs = since * 1000
    // OKX uses `after` = oldest timestamp of page (ms). Pre-calculate page boundaries.
    // Pages go newest→oldest, each covering PAGE*60s. We fetch all in parallel.
    const MAX_PAGES = Math.ceil(2 * 24 * 60 / PAGE) + 1
    const afterParams: number[] = []
    for (let t = now; t > sinceMs && afterParams.length < MAX_PAGES; t -= PAGE * 60000) afterParams.push(t)
    try {
      const pages: any[] = await Promise.all(afterParams.map(after => {
        const ctrl = new AbortController()
        const timer = setTimeout(() => ctrl.abort(), 10000)
        return fetch(`${REST}/api/v5/market/history-candles?instId=${id}&bar=1m&limit=${PAGE}&after=${after}`, {
          signal: ctrl.signal
        }).then(r => { clearTimeout(timer); return r.json() }).catch(() => { clearTimeout(timer); return { data: [] } })
      }))
      const results: KlinePoint[] = []
      for (const data of pages) {
        for (const c of (data.data || [])) {
          const ts = parseInt(c[0])
          if (ts < sinceMs) continue
          results.push({ time: Math.floor(ts / 1000), close: parseFloat(c[4]) })
        }
      }
      logger.info(`[OKX] getKlines ${coin} ${type}: ${results.length} candles`)
      return results.sort((a, b) => a.time - b.time)
    } catch (e: unknown) { logger.error(`[OKX] getKlines failed for ${coin}:`, e); return [] }
  },

  async getFundingHistory(coin: string, since: number) {
    const id = instId(coin, 'futures')
    try {
      const res = await fetch(`${REST}/api/v5/public/funding-rate-history?instId=${id}&limit=100`)
      const data = await res.json() as any
      const list = data.data || []
      logger.info(`[OKX] getFundingHistory ${coin}: ${list.length} records`)
      return list.map((d: any, i: number, arr: any[]) => ({
        timestamp: Math.floor(parseInt(d.fundingTime) / 1000),
        rate: parseFloat(d.fundingRate),
        nextTime: i > 0 ? Math.floor(parseInt(arr[i - 1].fundingTime) / 1000) : Math.floor(parseInt(d.fundingTime) / 1000) + 28800
      })).filter((d: any) => d.timestamp >= since).reverse()
    } catch (e: unknown) { logger.error(`[OKX] getFundingHistory failed for ${coin}:`, e); return [] }
  }
}

registerExchange(adapter)
