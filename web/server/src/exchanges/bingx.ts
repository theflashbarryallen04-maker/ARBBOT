import WebSocket from 'ws'
import zlib from 'zlib'
import { registerExchange, ExchangeAdapter, PriceUpdate, FundingUpdate, FundingPoint, KlinePoint } from './index'
import { logger } from '../logger'

const WS_URL = 'wss://open-api-ws.bingx.com/market'
const REST = 'https://open-api.bingx.com'

interface BingxConn {
  ws: WebSocket
  callbacks: Map<string, Set<(u: PriceUpdate) => void>>
  pingInterval?: NodeJS.Timeout
  reconnectAttempt: number
}

function createBingxConn(): BingxConn {
  const conn: BingxConn = { ws: null as any, callbacks: new Map(), reconnectAttempt: 0 }

  function connect() {
    const ws = new WebSocket(WS_URL)
    conn.ws = ws

    ws.on('open', () => {
      conn.reconnectAttempt = 0
      logger.info(`[BingX] WS connected`)
      conn.pingInterval = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ ping: Date.now() }))
      }, 5000)
      conn.callbacks.forEach((_, sym) => {
        ws.send(JSON.stringify({ id: `sub-${sym}`, reqType: 'sub', dataType: `${sym}@bookTicker` }))
      })
    })

    ws.on('message', async (data: Buffer) => {
      try {
        // BingX compresses messages with gzip
        const decompressed = await new Promise<Buffer>((resolve, reject) => {
          zlib.gunzip(data, (err, result) => err ? reject(err) : resolve(result))
        }).catch(() => data) // fallback to raw if not compressed

        const text = decompressed.toString()
        if (text.includes('"pong"')) return
        const msg = JSON.parse(text)

        if (msg.pong) return

        if (msg.dataType?.includes('@bookTicker') && msg.data) {
          const d = msg.data
          const sym = d.symbol || msg.dataType.replace('@bookTicker', '')
          const update: PriceUpdate = { bid: parseFloat(d.bidPrice || d.b), ask: parseFloat(d.askPrice || d.a) }
          conn.callbacks.get(sym)?.forEach(cb => cb(update))
        }
      } catch (e: unknown) { logger.error(`[BingX] WS parse error:`, e) }
    })

    ws.on('close', () => {
      clearInterval(conn.pingInterval)
      logger.warn(`[BingX] WS disconnected, reconnecting...`)
      const delay = Math.min(1000 * Math.pow(2, conn.reconnectAttempt), 30000)
      conn.reconnectAttempt++
      setTimeout(connect, delay)
    })

    ws.on('error', (err: Error) => { logger.error(`[BingX] WS error:`, err); ws.terminate() })
  }

  connect()
  return conn
}

const conn = createBingxConn()

function toBingxSym(coin: string) { return `${coin.toUpperCase()}-USDT` }
const fundingPollers = new Map<string, { callbacks: Set<(u: FundingUpdate) => void>; active: boolean }>()

const adapter: ExchangeAdapter = {
  name: 'BingX',
  supportedTypes: ['spot', 'futures'],

  async checkSymbol(coin: string) {
    const sym = toBingxSym(coin)
    try {
      const [s, f] = await Promise.allSettled([
        fetch(`${REST}/openApi/spot/v1/common/symbols?symbol=${sym}`),
        fetch(`${REST}/openApi/swap/v2/quote/ticker?symbol=${sym}`)
      ])
      const spotOk = s.status === 'fulfilled' && s.value.ok && (await s.value.json() as any).data?.symbols?.length > 0
      const futOk = f.status === 'fulfilled' && f.value.ok && (await f.value.json() as any).data !== null
      logger.info(`[BingX] checkSymbol ${coin}: spot=${spotOk}, futures=${futOk}`)
      return { spot: spotOk, futures: futOk }
    } catch (e: unknown) { logger.error(`[BingX] checkSymbol failed for ${coin}:`, e); return { spot: false, futures: false } }
  },

  subscribePrice(coin: string, _type, callback) {
    const sym = toBingxSym(coin)
    if (!conn.callbacks.has(sym)) conn.callbacks.set(sym, new Set())
    conn.callbacks.get(sym)!.add(callback)

    if (conn.ws.readyState === WebSocket.OPEN) {
      conn.ws.send(JSON.stringify({ id: `sub-${sym}`, reqType: 'sub', dataType: `${sym}@bookTicker` }))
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
    const sym = toBingxSym(coin)
    if (!fundingPollers.has(sym)) {
      const entry = { callbacks: new Set<(u: FundingUpdate) => void>(), active: true }
      fundingPollers.set(sym, entry)
      const poll = async () => {
        if (!entry.active) return
        try {
          const res = await fetch(`${REST}/openApi/swap/v2/quote/premiumIndex?symbol=${sym}`)
          const data = await res.json() as any
          if (data.data) {
            const u: FundingUpdate = { rate: parseFloat(data.data.lastFundingRate), nextTime: Math.floor(data.data.nextFundingTime / 1000) }
            entry.callbacks.forEach(cb => cb(u))
          }
        } catch (e: unknown) { logger.error(`[BingX] funding poll error for ${sym}:`, e) }
        if (entry.active) setTimeout(poll, 60000)
      }
      poll()
    }
    fundingPollers.get(sym)!.callbacks.add(callback)

    return () => {
      const entry = fundingPollers.get(sym)
      if (entry) {
        entry.callbacks.delete(callback)
        if (entry.callbacks.size === 0) { entry.active = false; fundingPollers.delete(sym) }
      }
    }
  },

  async getFundingHistory(coin: string, since: number) {
    const sym = toBingxSym(coin)
    try {
      const res = await fetch(`${REST}/openApi/swap/v2/quote/fundingRate?symbol=${sym}&limit=100`)
      const data = await res.json() as any
      const list = data.data || []
      logger.info(`[BingX] getFundingHistory ${coin}: ${list.length} records`)
      return list
        .filter((d: any) => Math.floor(d.fundingTime / 1000) >= since)
        .map((d: any, i: number, arr: any[]) => ({
          timestamp: Math.floor(d.fundingTime / 1000),
          rate: parseFloat(d.fundingRate),
          nextTime: arr[i - 1] ? Math.floor(arr[i - 1].fundingTime / 1000) : Math.floor(d.fundingTime / 1000) + 28800
        }))
        .reverse()
    } catch (e: unknown) { logger.error(`[BingX] getFundingHistory failed for ${coin}:`, e); return [] }
  },

  async getKlines(coin: string, _type: 'spot' | 'futures', since: number): Promise<KlinePoint[]> {
    const sym = toBingxSym(coin)
    const sinceMs = since * 1000
    const nowMs = Date.now()
    const PAGE = 1440
    const MAX_PAGES = Math.ceil(2 * 24 * 60 / PAGE) + 1
    const pageMs = PAGE * 60000
    const pageStarts: number[] = []
    for (let t = sinceMs; t < nowMs && pageStarts.length < MAX_PAGES; t += pageMs) pageStarts.push(t)
    try {
      const pages: any[] = await Promise.all(pageStarts.map(startTime => {
        const endTime = Math.min(startTime + pageMs, nowMs)
        const ctrl = new AbortController()
        const timer = setTimeout(() => ctrl.abort(), 10000)
        return fetch(`${REST}/openApi/swap/v2/quote/klines?symbol=${sym}&interval=1m&startTime=${startTime}&endTime=${endTime}&limit=${PAGE}`, {
          signal: ctrl.signal, headers: { 'User-Agent': 'Mozilla/5.0' }
        }).then(r => { clearTimeout(timer); return r.json() }).catch(() => { clearTimeout(timer); return null })
      }))
      const results: KlinePoint[] = []
      for (const resp of pages) {
        const list = resp?.data
        if (!Array.isArray(list)) continue
        for (const c of list) {
          results.push({ time: Math.floor(parseFloat(c.time) / 1000), close: parseFloat(c.close) })
        }
      }
      logger.info(`[BingX] getKlines ${coin}: ${results.length} candles`)
      return results.sort((a, b) => a.time - b.time)
    } catch (e: unknown) { logger.error(`[BingX] getKlines failed for ${coin}:`, e); return [] }
  }
}

registerExchange(adapter)
