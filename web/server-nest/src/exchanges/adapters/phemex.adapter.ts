import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import * as WebSocket from 'ws';
import {
  ExchangeAdapter,
  MarketType,
  PriceUpdate,
  FundingUpdate,
  FundingPoint,
  KlinePoint,
} from '../exchange.interface';
import { ExchangesService } from '../exchanges.service';

const WS_URL = 'wss://ws.phemex.com';
const REST = 'https://api.phemex.com';
const PING_INTERVAL_MS = 20_000;
const RECONNECT_MAX_DELAY_MS = 30_000;
const REQUEST_TIMEOUT_MS = 10_000;
const KLINE_PAGE_SIZE = 1000;
const DEFAULT_FUNDING_INTERVAL_SEC = 28800;

interface PhemexConn {
  ws: WebSocket;
  callbacks: Map<string, Set<(u: PriceUpdate) => void>>;
  fundingCallbacks: Map<string, Set<(u: FundingUpdate) => void>>;
  pingInterval?: NodeJS.Timeout;
  reconnectAttempt: number;
  id: number;
}

@Injectable()
export class PhemexAdapter implements ExchangeAdapter, OnModuleInit {
  readonly name = 'Phemex';
  readonly supportedTypes: MarketType[] = ['spot', 'futures'];
  private readonly logger = new Logger(PhemexAdapter.name);
  private conn!: PhemexConn;
  private readonly priceScales = new Map<string, number>();
  private readonly fundingInfoCache = new Map<string, { intervalSec: number; nextTime: number }>();

  constructor(private readonly exchangesService: ExchangesService) {}

  onModuleInit(): void {
    this.conn = this.createConnection();
    this.ensurePriceScale('BTCUSDT');
    this.exchangesService.registerExchange('phemex', this);
  }

  private createConnection(): PhemexConn {
    const conn: PhemexConn = {
      ws: null as unknown as WebSocket,
      callbacks: new Map(),
      fundingCallbacks: new Map(),
      reconnectAttempt: 0,
      id: 1,
    };

    const connect = (): void => {
      const ws = new WebSocket(WS_URL);
      conn.ws = ws;

      ws.on('open', () => {
        conn.reconnectAttempt = 0;
        this.logger.log('WS connected');
        conn.pingInterval = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ id: conn.id++, method: 'server.ping', params: [] }));
          }
        }, PING_INTERVAL_MS);
        conn.callbacks.forEach((_, sym) => {
          const isSpot = sym.startsWith('s');
          const method = isSpot ? 'orderbook.subscribe' : 'orderbook_p.subscribe';
          const params = isSpot ? [sym, true] : [sym];
          ws.send(JSON.stringify({ id: conn.id++, method, params }));
        });
        if (conn.fundingCallbacks.size > 0) {
          ws.send(JSON.stringify({ id: conn.id++, method: 'perp_market24h_pack_p.subscribe', params: [] }));
        }
      });

      ws.on('message', (data: WebSocket.Data) => {
        try {
          const msg = JSON.parse(data.toString());
          this.handleOrderbookMessage(msg, conn);
          this.handleFundingMessage(msg, conn);
        } catch (err: unknown) {
          this.logger.error(`WS parse error: ${err}`);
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

  private handleOrderbookMessage(msg: Record<string, unknown>, conn: PhemexConn): void {
    if (msg.type !== 'snapshot' && msg.type !== 'incremental') return;
    const sym = msg.symbol as string;
    const obp = msg.orderbook_p as Record<string, unknown[][]> | undefined;
    if (obp) {
      const bestBid = Number(obp.bids?.[0]?.[0]); // TODO: migrate to string for Decimal precision
      const bestAsk = Number(obp.asks?.[0]?.[0]); // TODO: migrate to string for Decimal precision
      if (bestBid && bestAsk) {
        conn.callbacks.get(sym)?.forEach((cb) => cb({ bid: bestBid, ask: bestAsk }));
      }
    } else if (msg.book) {
      const book = msg.book as Record<string, number[][]>;
      const scale = Math.pow(10, this.priceScales.get(sym) || 8);
      const bestBid = book.bids?.[0]?.[0];
      const bestAsk = book.asks?.[0]?.[0];
      if (bestBid && bestAsk) {
        conn.callbacks.get(sym)?.forEach((cb) => cb({ bid: bestBid / scale, ask: bestAsk / scale }));
      }
    }
  }

  private handleFundingMessage(msg: Record<string, unknown>, conn: PhemexConn): void {
    if (msg.method !== 'perp_market24h_pack_p.update') return;
    const fields = msg.fields as string[] | undefined;
    const rows = msg.data as unknown[][] | undefined;
    if (!Array.isArray(fields) || !Array.isArray(rows)) return;
    const symIdx = fields.indexOf('symbol');
    const rateIdx = fields.indexOf('fundingRateRr');
    if (symIdx === -1 || rateIdx === -1) return;
    const now = Math.floor(Date.now() / 1000);
    for (const row of rows) {
      const sym = row[symIdx] as string;
      const cbs = conn.fundingCallbacks.get(sym);
      if (!cbs?.size) continue;
      const rate = Number(row[rateIdx]); // TODO: migrate to string for Decimal precision
      if (isNaN(rate)) continue;
      const cached = this.fundingInfoCache.get(sym);
      let nextTime: number;
      if (cached) {
        while (cached.nextTime <= now) cached.nextTime += cached.intervalSec;
        nextTime = cached.nextTime;
      } else {
        nextTime = Math.ceil(now / DEFAULT_FUNDING_INTERVAL_SEC) * DEFAULT_FUNDING_INTERVAL_SEC;
      }
      cbs.forEach((cb) => cb({ rate, nextTime }));
    }
  }

  private async ensurePriceScale(sym: string): Promise<void> {
    if (this.priceScales.has(sym)) return;
    try {
      const res = await fetch(`${REST}/public/products`);
      const data = (await res.json()) as Record<string, unknown> & { data?: { products?: Array<Record<string, unknown>>; perpProductsV2?: Array<Record<string, unknown>> } };
      const products = [...(data.data?.products || []), ...(data.data?.perpProductsV2 || [])];
      for (const p of products) {
        if (p.symbol && p.priceScale !== undefined) {
          this.priceScales.set(p.symbol as string, p.priceScale as number);
        }
      }
    } catch (err: unknown) {
      this.logger.error(`ensurePriceScale failed: ${err}`);
    }
  }

  private toPhemexSym(coin: string, type: MarketType): string {
    return type === 'spot' ? `s${coin.toUpperCase()}USDT` : `${coin.toUpperCase()}USDT`;
  }

  async checkSymbol(coin: string): Promise<{ spot: boolean; futures: boolean }> {
    await this.ensurePriceScale(this.toPhemexSym(coin, 'futures'));
    const spotSym = `s${coin.toUpperCase()}USDT`;
    const futSym = `${coin.toUpperCase()}USDT`;
    const spotOk = this.priceScales.has(spotSym);
    const futOk = this.priceScales.has(futSym);
    this.logger.log(`checkSymbol ${coin}: spot=${spotOk}, futures=${futOk}`);
    return { spot: spotOk, futures: futOk };
  }

  subscribePrice(coin: string, type: MarketType, callback: (u: PriceUpdate) => void): () => void {
    const sym = this.toPhemexSym(coin, type);
    if (!this.conn.callbacks.has(sym)) this.conn.callbacks.set(sym, new Set());
    this.conn.callbacks.get(sym)!.add(callback);

    const isSpot = type === 'spot';
    const method = isSpot ? 'orderbook.subscribe' : 'orderbook_p.subscribe';
    const params = isSpot ? [sym, true] : [sym];
    this.ensurePriceScale(sym).then(() => {
      if (this.conn.ws.readyState === WebSocket.OPEN) {
        this.conn.ws.send(JSON.stringify({ id: this.conn.id++, method, params }));
      }
    });

    return () => {
      const set = this.conn.callbacks.get(sym);
      if (set) {
        set.delete(callback);
        if (set.size === 0) this.conn.callbacks.delete(sym);
      }
    };
  }

  subscribeFunding(coin: string, callback: (u: FundingUpdate) => void): () => void {
    const sym = `${coin.toUpperCase()}USDT`;
    const isFirstSub = !this.conn.fundingCallbacks.has(sym);
    if (isFirstSub) this.conn.fundingCallbacks.set(sym, new Set());
    this.conn.fundingCallbacks.get(sym)!.add(callback);

    if (this.conn.ws.readyState === WebSocket.OPEN) {
      this.conn.ws.send(JSON.stringify({ id: this.conn.id++, method: 'perp_market24h_pack_p.subscribe', params: [] }));
    }

    if (isFirstSub && !this.fundingInfoCache.has(sym)) {
      this.loadFundingInfo(coin, sym);
    }

    return () => {
      const set = this.conn.fundingCallbacks.get(sym);
      if (set) {
        set.delete(callback);
        if (set.size === 0) this.conn.fundingCallbacks.delete(sym);
      }
    };
  }

  private loadFundingInfo(coin: string, sym: string): void {
    const frSym = `.${coin.toUpperCase()}USDTFR8H`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
    fetch(`${REST}/api-data/public/data/funding-rate-history?symbol=${frSym}&limit=5`, { signal: ctrl.signal })
      .then((r) => { clearTimeout(timer); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
      .then((data: Record<string, unknown>) => {
        const rows = Array.isArray((data as Record<string, unknown> & { data?: { rows?: unknown[] } }).data?.rows)
          ? ((data as Record<string, unknown> & { data: { rows: Array<Record<string, number>> } }).data.rows)
          : [];
        if (rows.length > 0) {
          const latest = rows[rows.length - 1];
          const intervalSec = latest.intervalSeconds || DEFAULT_FUNDING_INTERVAL_SEC;
          const lastSettleSec = Math.floor(latest.fundingTime / 1000);
          let nextTime = lastSettleSec + intervalSec;
          const now = Math.floor(Date.now() / 1000);
          while (nextTime <= now) nextTime += intervalSec;
          this.fundingInfoCache.set(sym, { intervalSec, nextTime });
          this.logger.log(`Loaded funding info for ${sym}: interval=${intervalSec}s, nextTime=${nextTime}`);
        }
      })
      .catch((err: unknown) => {
        clearTimeout(timer);
        this.logger.error(`Failed to load funding info for ${sym}: ${err}`);
      });
  }

  async getFundingHistory(coin: string, since: number): Promise<FundingPoint[]> {
    const frSym = `.${coin.toUpperCase()}USDTFR8H`;
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
      const res = await fetch(`${REST}/api-data/public/data/funding-rate-history?symbol=${frSym}&limit=100`, { signal: ctrl.signal });
      clearTimeout(timer);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as Record<string, unknown> & { data?: { rows?: Array<Record<string, number>> } };
      const rows = Array.isArray(data.data?.rows) ? data.data!.rows : [];
      this.logger.log(`getFundingHistory ${coin}: ${rows.length} records`);
      return rows
        .filter((d) => Math.floor(d.fundingTime / 1000) >= since)
        .map((d) => ({
          timestamp: Math.floor(d.fundingTime / 1000),
          rate: Number(d.fundingRate), // TODO: migrate to string for Decimal precision
          nextTime: Math.floor(d.fundingTime / 1000) + (d.intervalSeconds || DEFAULT_FUNDING_INTERVAL_SEC),
        }))
        .sort((a, b) => a.timestamp - b.timestamp);
    } catch (err: unknown) {
      this.logger.error(`getFundingHistory failed for ${coin}: ${err}`);
      return [];
    }
  }

  async getKlines(coin: string, _type: MarketType, since: number): Promise<KlinePoint[]> {
    const sym = `${coin.toUpperCase()}USDT`;
    const now = Math.floor(Date.now() / 1000);
    const MAX_PAGES = Math.ceil((2 * 24 * 60) / KLINE_PAGE_SIZE) + 1;
    const pageStarts: number[] = [];
    for (let t = since; t < now && pageStarts.length < MAX_PAGES; t += KLINE_PAGE_SIZE * 60) {
      pageStarts.push(t);
    }
    try {
      const pages = await Promise.all(
        pageStarts.map((from) => {
          const to = Math.min(from + KLINE_PAGE_SIZE * 60, now);
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
          return fetch(`${REST}/exchange/public/md/v2/kline/list?symbol=${sym}&resolution=60&from=${from}&to=${to}`, {
            signal: ctrl.signal,
            headers: { 'User-Agent': 'Mozilla/5.0' },
          })
            .then((r) => { clearTimeout(timer); return r.json() as Promise<Record<string, unknown>>; })
            .catch(() => { clearTimeout(timer); return null; });
        }),
      );
      const results: KlinePoint[] = [];
      for (const resp of pages) {
        const rows = (resp as Record<string, unknown> & { data?: { rows?: number[][] } })?.data?.rows;
        if (!Array.isArray(rows)) continue;
        for (const row of rows) {
          results.push({ time: row[0], close: Number(row[6]) });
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
