import WebSocket from 'ws'
import { registerExchange, ExchangeAdapter, PriceUpdate, FundingUpdate, FundingPoint, KlinePoint } from './index'
import { logger } from '../logger'

const WS_URL = 'wss://ws.bitget.com/v2/ws/public'
const REST = 'https://api.bitget.com'

interface BitgetConn {
  ws: WebSocket
  callbacks: Map<string, Set<(u: PriceUpdate) => void>>
  fundingCallbacks: Map<string, Set<(u: FundingUpdate) => void>>
  pingInterval?: NodeJS.Timeout
  reconnectAttempt: number
}

function createBitgetConn(): BitgetConn {
  const conn: BitgetConn = { ws: null as any, callbacks: new Map(), fundingCallbacks: new Map(), reconnectAttempt: 0 }

  function connect() {
    const ws = new WebSocket(WS_URL)
    conn.ws = ws

    ws.on('open', () => {
      conn.reconnectAttempt = 0
      logger.info(`[Bitget] WS connected`)
      conn.pingInterval = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) ws.send('ping')
      }, 25000)
      conn.callbacks.forEach((_, key) => {
        const [instType, instId] = key.split(':')
        ws.send(JSON.stringify({ op: 'subscribe', args: [{ instType, channel: 'ticker', instId }] }))
      })
      conn.fundingCallbacks.forEach((_, instId) => {
        ws.send(JSON.stringify({ op: 'subscribe', args: [{ instType: 'USDT-FUTURES', channel: 'funding-rate', instId }] }))
      })
    })

    ws.on('message', (data) => {
      const raw = data.toString()
      if (raw === 'pong') return
      try {
        const msg = JSON.parse(raw)
        if (msg.action === 'snapshot' && msg.arg?.channel === 'ticker' && msg.data?.[0]) {
          const d = msg.data[0]
          const key = `${msg.arg.instType}:${msg.arg.instId}`
          const update: PriceUpdate = { bid: parseFloat(d.bestBid || d.bidPr), ask: parseFloat(d.bestAsk || d.askPr) }
          conn.callbacks.get(key)?.forEach(cb => cb(update))
        }
        if (msg.action === 'snapshot' && msg.arg?.channel === 'funding-rate' && msg.data?.[0]) {
          const d = msg.data[0]
          const instId = msg.arg.instId as string
          const now = Math.floor(Date.now() / 1000)
          conn.fundingCallbacks.get(instId)?.forEach(cb =>
            cb({ rate: parseFloat(d.fundingRate), nextTime: d.nextSettleTime ? Math.floor(parseInt(d.nextSettleTime) / 1000) : Math.ceil(now / 28800) * 28800 })
          )
        }
      } catch (e: unknown) { logger.error(`[Bitget] WS parse error:`, e) }
    })

    ws.on('close', () => {
      clearInterval(conn.pingInterval)
      logger.warn(`[Bitget] WS disconnected, reconnecting...`)
      const delay = Math.min(1000 * Math.pow(2, conn.reconnectAttempt), 30000)
      conn.reconnectAttempt++
      setTimeout(connect, delay)
    })

    ws.on('error', (err: Error) => { logger.error(`[Bitget] WS error:`, err); ws.terminate() })
  }

  connect()
  return conn
}

const conn = createBitgetConn()

const adapter: ExchangeAdapter = {
  name: 'Bitget',
  supportedTypes: ['spot', 'futures'],

  async checkSymbol(coin: string) {
    const sym = `${coin.toUpperCase()}USDT`
    try {
      const [s, f] = await Promise.allSettled([
        fetch(`${REST}/api/v2/spot/market/tickers?symbol=${sym}`),
        fetch(`${REST}/api/v2/mix/market/ticker?symbol=${sym}&productType=USDT-FUTURES`)
      ])
      const spotOk = s.status === 'fulfilled' && s.value.ok && (await s.value.json() as any).data?.length > 0
      const futOk = f.status === 'fulfilled' && f.value.ok && (await f.value.json() as any).data?.length > 0
      logger.info(`[Bitget] checkSymbol ${coin}: spot=${spotOk}, futures=${futOk}`)
      return { spot: spotOk, futures: futOk }
    } catch (e: unknown) { logger.error(`[Bitget] checkSymbol failed for ${coin}:`, e); return { spot: false, futures: false } }
  },

  subscribePrice(coin: string, type, callback) {
    const instType = type === 'spot' ? 'SPOT' : 'USDT-FUTURES'
    const instId = type === 'spot' ? `${coin.toUpperCase()}USDT` : `${coin.toUpperCase()}USDT`
    const key = `${instType}:${instId}`

    if (!conn.callbacks.has(key)) conn.callbacks.set(key, new Set())
    conn.callbacks.get(key)!.add(callback)

    if (conn.ws.readyState === WebSocket.OPEN) {
      conn.ws.send(JSON.stringify({ op: 'subscribe', args: [{ instType, channel: 'ticker', instId }] }))
    }

    return () => {
      const set = conn.callbacks.get(key)
      if (set) {
        set.delete(callback)
        if (set.size === 0) conn.callbacks.delete(key)
      }
    }
  },

  subscribeFunding(coin: string, callback) {
    const instId = `${coin.toUpperCase()}USDT`
    if (!conn.fundingCallbacks.has(instId)) conn.fundingCallbacks.set(instId, new Set())
    conn.fundingCallbacks.get(instId)!.add(callback)

    if (conn.ws.readyState === WebSocket.OPEN) {
      conn.ws.send(JSON.stringify({ op: 'subscribe', args: [{ instType: 'USDT-FUTURES', channel: 'funding-rate', instId }] }))
    }

    return () => {
      const set = conn.fundingCallbacks.get(instId)
      if (set) { set.delete(callback); if (set.size === 0) conn.fundingCallbacks.delete(instId) }
    }
  },

  async getFundingHistory(coin: string, since: number) {
    const sym = `${coin.toUpperCase()}USDT`
    try {
      const res = await fetch(`${REST}/api/v2/mix/market/history-fund-rate?symbol=${sym}&productType=usdt-futures&pageSize=100`)
      const data = await res.json() as any
      const list = data.data || []
      logger.info(`[Bitget] getFundingHistory ${coin}: ${list.length} records`)
      return list
        .filter((d: any) => Math.floor(parseInt(d.settleTime) / 1000) >= since)
        .map((d: any, i: number, arr: any[]) => ({
          timestamp: Math.floor(parseInt(d.settleTime) / 1000),
          rate: parseFloat(d.fundingRate),
          nextTime: arr[i - 1] ? Math.floor(parseInt(arr[i - 1].settleTime) / 1000) : Math.floor(parseInt(d.settleTime) / 1000) + 28800
        }))
        .reverse()
    } catch (e: unknown) { logger.error(`[Bitget] getFundingHistory failed for ${coin}:`, e); return [] }
  },

  async getKlines(coin: string, _type: 'spot' | 'futures', since: number): Promise<KlinePoint[]> {
    const sym = `${coin.toUpperCase()}USDT`
    const sinceMs = since * 1000
    const nowMs = Date.now()
    const PAGE = 1000
    const MAX_PAGES = Math.ceil(2 * 24 * 60 / PAGE) + 1
    const pageMs = PAGE * 60000
    const pageStarts: number[] = []
    for (let t = sinceMs; t < nowMs && pageStarts.length < MAX_PAGES; t += pageMs) pageStarts.push(t)
    try {
      const pages: any[] = await Promise.all(pageStarts.map((startTime, idx) => {
        const endTime = Math.min(startTime + pageMs, nowMs)
        const endpoint = idx === 0
          ? `/api/v2/mix/market/candles`
          : `/api/v2/mix/market/history-candles`
        const ctrl = new AbortController()
        const timer = setTimeout(() => ctrl.abort(), 10000)
        return fetch(`${REST}${endpoint}?symbol=${sym}&productType=usdt-futures&granularity=1m&startTime=${startTime}&endTime=${endTime}&limit=${PAGE}`, {
          signal: ctrl.signal, headers: { 'User-Agent': 'Mozilla/5.0' }
        }).then(r => { clearTimeout(timer); return r.json() }).catch(() => { clearTimeout(timer); return null })
      }))
      const results: KlinePoint[] = []
      for (const resp of pages) {
        const list = resp?.data
        if (!Array.isArray(list)) continue
        for (const row of list) {
          // [0]=timestamp(ms), [1]=open, [2]=high, [3]=low, [4]=close
          results.push({ time: Math.floor(parseFloat(row[0]) / 1000), close: parseFloat(row[4]) })
        }
      }
      logger.info(`[Bitget] getKlines ${coin}: ${results.length} candles`)
      return results.sort((a, b) => a.time - b.time)
    } catch (e: unknown) { logger.error(`[Bitget] getKlines failed for ${coin}:`, e); return [] }
  }
}

registerExchange(adapter)
