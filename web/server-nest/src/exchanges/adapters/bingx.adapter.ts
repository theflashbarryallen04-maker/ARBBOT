import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import * as WebSocket from 'ws';
import zlib from 'zlib';
import {
  ExchangeAdapter,
  MarketType,
  PriceUpdate,
  FundingUpdate,
  FundingPoint,
  KlinePoint,
} from '../exchange.interface';
import { ExchangesService } from '../exchanges.service';

const WS_URL = 'wss://open-api-ws.bingx.com/market';
const REST = 'https://open-api.bingx.com';
const PING_INTERVAL_MS = 5000;
const RECONNECT_MAX_DELAY_MS = 30_000;
const REQUEST_TIMEOUT_MS = 10_000;
const FUNDING_POLL_INTERVAL_MS = 60_000;
const KLINE_PAGE_SIZE = 1440;
const DEFAULT_FUNDING_INTERVAL_SEC = 28800;

interface BingxConn {
  ws: WebSocket;
  callbacks: Map<string, Set<(u: PriceUpdate) => void>>;
  pingInterval?: NodeJS.Timeout;
  reconnectAttempt: number;
}

@Injectable()
export class BingxAdapter implements ExchangeAdapter, OnModuleInit {
  readonly name = 'BingX';
  readonly supportedTypes: MarketType[] = ['spot', 'futures'];
  private readonly logger = new Logger(BingxAdapter.name);
  private conn!: BingxConn;
  private readonly fundingPollers = new Map<string, { callbacks: Set<(u: FundingUpdate) => void>; active: boolean }>();

  constructor(private readonly exchangesService: ExchangesService) {}

  onModuleInit(): void {
    this.conn = this.createConnection();
    this.exchangesService.registerExchange('bingx', this);
  }

  private toBingxSym(coin: string): string {
    return `${coin.toUpperCase()}-USDT`;
  }

  private createConnection(): BingxConn {
    const conn: BingxConn = {
      ws: null as unknown as WebSocket,
      callbacks: new Map(),
      reconnectAttempt: 0,
    };

    const connect = (): void => {
      const ws = new WebSocket(WS_URL);
      conn.ws = ws;

      ws.on('open', () => {
        conn.reconnectAttempt = 0;
        this.logger.log('WS connected');
        conn.pingInterval = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ ping: Date.now() }));
        }, PING_INTERVAL_MS);
        conn.callbacks.forEach((_, sym) => {
          ws.send(JSON.stringify({ id: `sub-${sym}`, reqType: 'sub', dataType: `${sym}@bookTicker` }));
        });
      });

      ws.on('message', async (data: Buffer) => {
        try {
          const decompressed = await new Promise<Buffer>((resolve, reject) => {
            zlib.gunzip(data, (err, result) => (err ? reject(err) : resolve(result)));
          }).catch(() => data);

          const text = decompressed.toString();
          if (text.includes('"pong"')) return;
          const msg = JSON.parse(text);
          if (msg.pong) return;

          if (msg.dataType?.includes('@bookTicker') && msg.data) {
            const d = msg.data;
            const sym = d.symbol || (msg.dataType as string).replace('@bookTicker', '');
            const update: PriceUpdate = { bid: Number(d.bidPrice || d.b), ask: Number(d.askPrice || d.a) }; // TODO: migrate to string for Decimal precision
            conn.callbacks.get(sym)?.forEach((cb) => cb(update));
          }
        } catch (e: unknown) {
          this.logger.error(`WS parse error: ${e}`);
        }
      });

      ws.on('close', () => {
        clearInterval(conn.pingInterval);
        this.logger.warn('WS disconnected, reconnecting...');
        const delay = Math.min(1000 * Math.pow(2, conn.reconnectAttempt), RECONNECT_MAX_DELAY_MS);
        conn.reconnectAttempt++;
        setTimeout(connect, delay);
      });

      ws.on('error', (err: Error) => {
        this.logger.error(`WS error: ${err.message}`);
        ws.terminate();
      });
    };

    connect();
    return conn;
  }

  async checkSymbol(coin: string): Promise<{ spot: boolean; futures: boolean }> {
    const sym = this.toBingxSym(coin);
    try {
      const [s, f] = await Promise.allSettled([
        fetch(`${REST}/openApi/spot/v1/common/symbols?symbol=${sym}`),
        fetch(`${REST}/openApi/swap/v2/quote/ticker?symbol=${sym}`),
      ]);
      const spotOk = s.status === 'fulfilled' && s.value.ok && ((await s.value.json()) as Record<string, unknown> & { data?: { symbols?: unknown[] } }).data?.symbols?.length! > 0;
      const futOk = f.status === 'fulfilled' && f.value.ok && ((await f.value.json()) as Record<string, unknown> & { data?: unknown }).data !== null;
      this.logger.log(`checkSymbol ${coin}: spot=${spotOk}, futures=${futOk}`);
      return { spot: spotOk, futures: futOk };
    } catch (e: unknown) {
      this.logger.error(`checkSymbol failed for ${coin}: ${e}`);
      return { spot: false, futures: false };
    }
  }

  subscribePrice(coin: string, _type: MarketType, callback: (u: PriceUpdate) => void): () => void {
    const sym = this.toBingxSym(coin);
    if (!this.conn.callbacks.has(sym)) this.conn.callbacks.set(sym, new Set());
    this.conn.callbacks.get(sym)!.add(callback);

    if (this.conn.ws.readyState === WebSocket.OPEN) {
      this.conn.ws.send(JSON.stringify({ id: `sub-${sym}`, reqType: 'sub', dataType: `${sym}@bookTicker` }));
    }

    return () => {
      const set = this.conn.callbacks.get(sym);
      if (set) {
        set.delete(callback);
        if (set.size === 0) this.conn.callbacks.delete(sym);
      }
    };
  }

  subscribeFunding(coin: string, callback: (u: FundingUpdate) => void): () => void {
    const sym = this.toBingxSym(coin);
    if (!this.fundingPollers.has(sym)) {
      const entry = { callbacks: new Set<(u: FundingUpdate) => void>(), active: true };
      this.fundingPollers.set(sym, entry);
      const poll = async (): Promise<void> => {
        if (!entry.active) return;
        try {
          const res = await fetch(`${REST}/openApi/swap/v2/quote/premiumIndex?symbol=${sym}`);
          const data = (await res.json()) as Record<string, unknown> & { data?: Record<string, string | number> };
          if (data.data) {
            const u: FundingUpdate = {
              rate: Number(data.data.lastFundingRate), // TODO: migrate to string for Decimal precision
              nextTime: Math.floor(Number(data.data.nextFundingTime) / 1000),
            };
            entry.callbacks.forEach((cb) => cb(u));
          }
        } catch (e: unknown) {
          this.logger.error(`funding poll error for ${sym}: ${e}`);
        }
        if (entry.active) setTimeout(poll, FUNDING_POLL_INTERVAL_MS);
      };
      poll();
    }
    this.fundingPollers.get(sym)!.callbacks.add(callback);

    return () => {
      const entry = this.fundingPollers.get(sym);
      if (entry) {
        entry.callbacks.delete(callback);
        if (entry.callbacks.size === 0) {
          entry.active = false;
          this.fundingPollers.delete(sym);
        }
      }
    };
  }

  async getFundingHistory(coin: string, since: number): Promise<FundingPoint[]> {
    const sym = this.toBingxSym(coin);
    try {
      const res = await fetch(`${REST}/openApi/swap/v2/quote/fundingRate?symbol=${sym}&limit=100`);
      const data = (await res.json()) as Record<string, unknown> & { data?: Array<Record<string, string>> };
      const list = data.data || [];
      this.logger.log(`getFundingHistory ${coin}: ${list.length} records`);
      return list
        .filter((d) => Math.floor(parseInt(d.fundingTime) / 1000) >= since)
        .map((d, i, arr) => ({
          timestamp: Math.floor(parseInt(d.fundingTime) / 1000),
          rate: Number(d.fundingRate), // TODO: migrate to string for Decimal precision
          nextTime: arr[i - 1]
            ? Math.floor(parseInt(arr[i - 1].fundingTime) / 1000)
            : Math.floor(parseInt(d.fundingTime) / 1000) + DEFAULT_FUNDING_INTERVAL_SEC,
        }))
        .reverse();
    } catch (e: unknown) {
      this.logger.error(`getFundingHistory failed for ${coin}: ${e}`);
      return [];
    }
  }

  async getKlines(coin: string, _type: MarketType, since: number): Promise<KlinePoint[]> {
    const sym = this.toBingxSym(coin);
    const sinceMs = since * 1000;
    const nowMs = Date.now();
    const MAX_PAGES = Math.ceil((2 * 24 * 60) / KLINE_PAGE_SIZE) + 1;
    const pageMs = KLINE_PAGE_SIZE * 60000;
    const pageStarts: number[] = [];
    for (let t = sinceMs; t < nowMs && pageStarts.length < MAX_PAGES; t += pageMs) pageStarts.push(t);
    try {
      const pages = await Promise.all(
        pageStarts.map((startTime) => {
          const endTime = Math.min(startTime + pageMs, nowMs);
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
          return fetch(`${REST}/openApi/swap/v2/quote/klines?symbol=${sym}&interval=1m&startTime=${startTime}&endTime=${endTime}&limit=${KLINE_PAGE_SIZE}`, {
            signal: ctrl.signal,
            headers: { 'User-Agent': 'Mozilla/5.0' },
          })
            .then((r) => { clearTimeout(timer); return r.json() as Promise<Record<string, unknown>>; })
            .catch(() => { clearTimeout(timer); return null; });
        }),
      );
      const results: KlinePoint[] = [];
      for (const resp of pages) {
        const list = (resp as Record<string, unknown> & { data?: Array<Record<string, string>> } | null)?.data;
        if (!Array.isArray(list)) continue;
        for (const c of list) {
          results.push({ time: Math.floor(Number(c.time) / 1000), close: Number(c.close) });
        }
      }
      this.logger.log(`getKlines ${coin}: ${results.length} candles`);
      return results.sort((a, b) => a.time - b.time);
    } catch (e: unknown) {
      this.logger.error(`getKlines failed for ${coin}: ${e}`);
      return [];
    }
  }
}
