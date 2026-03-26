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

const WS_URL = 'wss://ws.okx.com:8443/ws/v5/public';
const REST = 'https://www.okx.com';
const PING_INTERVAL_MS = 25_000;
const RECONNECT_MAX_DELAY_MS = 30_000;
const REQUEST_TIMEOUT_MS = 10_000;
const KLINE_PAGE_SIZE = 300;
const DEFAULT_FUNDING_INTERVAL_SEC = 28800;

interface OkxConn {
  ws: WebSocket;
  priceCallbacks: Map<string, Set<(u: PriceUpdate) => void>>;
  fundingCallbacks: Map<string, Set<(u: FundingUpdate) => void>>;
  pingInterval?: NodeJS.Timeout;
  reconnectAttempt: number;
}

@Injectable()
export class OkxAdapter implements ExchangeAdapter, OnModuleInit {
  readonly name = 'OKX';
  readonly supportedTypes: MarketType[] = ['spot', 'futures'];
  private readonly logger = new Logger(OkxAdapter.name);
  private conn!: OkxConn;

  constructor(private readonly exchangesService: ExchangesService) {}

  onModuleInit(): void {
    this.conn = this.createConnection();
    this.exchangesService.registerExchange('okx', this);
  }

  private instId(coin: string, type: MarketType): string {
    return type === 'spot' ? `${coin.toUpperCase()}-USDT` : `${coin.toUpperCase()}-USDT-SWAP`;
  }

  private createConnection(): OkxConn {
    const conn: OkxConn = {
      ws: null as unknown as WebSocket,
      priceCallbacks: new Map(),
      fundingCallbacks: new Map(),
      reconnectAttempt: 0,
    };

    const connect = (): void => {
      const ws = new WebSocket(WS_URL);
      conn.ws = ws;

      ws.on('open', () => {
        conn.reconnectAttempt = 0;
        this.logger.log('WS connected');
        conn.pingInterval = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) ws.send('ping');
        }, PING_INTERVAL_MS);
        conn.priceCallbacks.forEach((_, instId) => {
          ws.send(JSON.stringify({ op: 'subscribe', args: [{ channel: 'tickers', instId }] }));
        });
        conn.fundingCallbacks.forEach((_, instId) => {
          ws.send(JSON.stringify({ op: 'subscribe', args: [{ channel: 'funding-rate', instId }] }));
        });
      });

      ws.on('message', (data: WebSocket.Data) => {
        const raw = data.toString();
        if (raw === 'pong') return;
        try {
          const msg = JSON.parse(raw);
          if (msg.arg?.channel === 'tickers' && msg.data?.[0]) {
            const d = msg.data[0];
            const update: PriceUpdate = { bid: Number(d.bidPx), ask: Number(d.askPx) }; // TODO: migrate to string for Decimal precision
            conn.priceCallbacks.get(msg.arg.instId)?.forEach((cb) => cb(update));
          }
          if (msg.arg?.channel === 'funding-rate' && msg.data?.[0]) {
            const d = msg.data[0];
            conn.fundingCallbacks.get(msg.arg.instId)?.forEach((cb) =>
              cb({ rate: Number(d.fundingRate), nextTime: Math.floor(parseInt(d.fundingTime) / 1000) }), // TODO: migrate to string for Decimal precision
            );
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
    try {
      const [s, f] = await Promise.allSettled([
        fetch(`${REST}/api/v5/market/ticker?instId=${this.instId(coin, 'spot')}`),
        fetch(`${REST}/api/v5/market/ticker?instId=${this.instId(coin, 'futures')}`),
      ]);
      const spotOk = s.status === 'fulfilled' && s.value.ok && ((await s.value.json()) as Record<string, unknown> & { data?: unknown[] }).data?.length! > 0;
      const futOk = f.status === 'fulfilled' && f.value.ok && ((await f.value.json()) as Record<string, unknown> & { data?: unknown[] }).data?.length! > 0;
      this.logger.log(`checkSymbol ${coin}: spot=${spotOk}, futures=${futOk}`);
      return { spot: spotOk, futures: futOk };
    } catch (e: unknown) {
      this.logger.error(`checkSymbol failed for ${coin}: ${e}`);
      return { spot: false, futures: false };
    }
  }

  subscribePrice(coin: string, type: MarketType, callback: (u: PriceUpdate) => void): () => void {
    const id = this.instId(coin, type);
    if (!this.conn.priceCallbacks.has(id)) this.conn.priceCallbacks.set(id, new Set());
    this.conn.priceCallbacks.get(id)!.add(callback);

    if (this.conn.ws.readyState === WebSocket.OPEN) {
      this.conn.ws.send(JSON.stringify({ op: 'subscribe', args: [{ channel: 'tickers', instId: id }] }));
    }

    return () => {
      const set = this.conn.priceCallbacks.get(id);
      if (set) {
        set.delete(callback);
        if (set.size === 0) {
          this.conn.priceCallbacks.delete(id);
          if (this.conn.ws.readyState === WebSocket.OPEN) {
            this.conn.ws.send(JSON.stringify({ op: 'unsubscribe', args: [{ channel: 'tickers', instId: id }] }));
          }
        }
      }
    };
  }

  subscribeFunding(coin: string, callback: (u: FundingUpdate) => void): () => void {
    const id = this.instId(coin, 'futures');
    if (!this.conn.fundingCallbacks.has(id)) this.conn.fundingCallbacks.set(id, new Set());
    this.conn.fundingCallbacks.get(id)!.add(callback);

    if (this.conn.ws.readyState === WebSocket.OPEN) {
      this.conn.ws.send(JSON.stringify({ op: 'subscribe', args: [{ channel: 'funding-rate', instId: id }] }));
    }

    return () => {
      const set = this.conn.fundingCallbacks.get(id);
      if (set) {
        set.delete(callback);
        if (set.size === 0) this.conn.fundingCallbacks.delete(id);
      }
    };
  }

  async getFundingHistory(coin: string, since: number): Promise<FundingPoint[]> {
    const id = this.instId(coin, 'futures');
    try {
      const res = await fetch(`${REST}/api/v5/public/funding-rate-history?instId=${id}&limit=100`);
      const data = (await res.json()) as Record<string, unknown> & { data?: Array<Record<string, string>> };
      const list = data.data || [];
      this.logger.log(`getFundingHistory ${coin}: ${list.length} records`);
      return list
        .map((d, i, arr) => ({
          timestamp: Math.floor(parseInt(d.fundingTime) / 1000),
          rate: Number(d.fundingRate), // TODO: migrate to string for Decimal precision
          nextTime: i > 0
            ? Math.floor(parseInt(arr[i - 1].fundingTime) / 1000)
            : Math.floor(parseInt(d.fundingTime) / 1000) + DEFAULT_FUNDING_INTERVAL_SEC,
        }))
        .filter((d) => d.timestamp >= since)
        .reverse();
    } catch (e: unknown) {
      this.logger.error(`getFundingHistory failed for ${coin}: ${e}`);
      return [];
    }
  }

  async getKlines(coin: string, type: MarketType, since: number): Promise<KlinePoint[]> {
    const id = this.instId(coin, type);
    const now = Date.now();
    const sinceMs = since * 1000;
    const MAX_PAGES = Math.ceil((2 * 24 * 60) / KLINE_PAGE_SIZE) + 1;
    const afterParams: number[] = [];
    for (let t = now; t > sinceMs && afterParams.length < MAX_PAGES; t -= KLINE_PAGE_SIZE * 60000) {
      afterParams.push(t);
    }
    try {
      const pages = await Promise.all(
        afterParams.map((after) => {
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
          return fetch(`${REST}/api/v5/market/history-candles?instId=${id}&bar=1m&limit=${KLINE_PAGE_SIZE}&after=${after}`, {
            signal: ctrl.signal,
          })
            .then((r) => { clearTimeout(timer); return r.json() as Promise<Record<string, unknown>>; })
            .catch(() => { clearTimeout(timer); return { data: [] } as Record<string, unknown>; });
        }),
      );
      const results: KlinePoint[] = [];
      for (const data of pages) {
        for (const c of ((data as Record<string, unknown> & { data?: string[][] }).data || [])) {
          const ts = parseInt(c[0]);
          if (ts < sinceMs) continue;
          results.push({ time: Math.floor(ts / 1000), close: Number(c[4]) });
        }
      }
      this.logger.log(`getKlines ${coin} ${type}: ${results.length} candles`);
      return results.sort((a, b) => a.time - b.time);
    } catch (e: unknown) {
      this.logger.error(`getKlines failed for ${coin}: ${e}`);
      return [];
    }
  }
}
