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

const SPOT_URL = 'wss://stream.bybit.com/v5/public/spot';
const FUTURES_URL = 'wss://stream.bybit.com/v5/public/linear';
const REST = 'https://api.bybit.com';
const PING_INTERVAL_MS = 20_000;
const RECONNECT_MAX_DELAY_MS = 30_000;
const REQUEST_TIMEOUT_MS = 10_000;
const KLINE_PAGE_SIZE = 200;

interface BybitConn {
  ws: WebSocket;
  callbacks: Map<string, Set<(u: PriceUpdate) => void>>;
  fundingCallbacks: Map<string, Set<(u: FundingUpdate) => void>>;
  pingInterval?: NodeJS.Timeout;
  reconnectAttempt: number;
}

@Injectable()
export class BybitAdapter implements ExchangeAdapter, OnModuleInit {
  readonly name = 'Bybit';
  readonly supportedTypes: MarketType[] = ['spot', 'futures'];
  private readonly logger = new Logger(BybitAdapter.name);
  private spotConn!: BybitConn;
  private futuresConn!: BybitConn;

  constructor(private readonly exchangesService: ExchangesService) {}

  onModuleInit(): void {
    this.spotConn = this.createConnection(SPOT_URL);
    this.futuresConn = this.createConnection(FUTURES_URL);
    this.exchangesService.registerExchange('bybit', this);
  }

  private createConnection(url: string): BybitConn {
    const conn: BybitConn = {
      ws: null as unknown as WebSocket,
      callbacks: new Map(),
      fundingCallbacks: new Map(),
      reconnectAttempt: 0,
    };

    const connect = (): void => {
      const ws = new WebSocket(url);
      conn.ws = ws;

      ws.on('open', () => {
        conn.reconnectAttempt = 0;
        this.logger.log('WS connected');
        conn.pingInterval = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ op: 'ping' }));
        }, PING_INTERVAL_MS);
        conn.callbacks.forEach((_, sym) => {
          ws.send(JSON.stringify({ op: 'subscribe', args: [`tickers.${sym}`] }));
        });
        conn.fundingCallbacks.forEach((_, sym) => {
          ws.send(JSON.stringify({ op: 'subscribe', args: [`tickers.${sym}`] }));
        });
      });

      ws.on('message', (data: WebSocket.Data) => {
        try {
          const msg = JSON.parse(data.toString());
          if (msg.topic?.startsWith('tickers.') && msg.data) {
            const sym = msg.topic.replace('tickers.', '');
            const d = msg.data;
            if (d.bid1Price && d.ask1Price) {
              const update: PriceUpdate = { bid: Number(d.bid1Price), ask: Number(d.ask1Price) }; // TODO: migrate to string for Decimal precision
              conn.callbacks.get(sym)?.forEach((cb) => cb(update));
            }
            if (d.fundingRate) {
              conn.fundingCallbacks.get(sym)?.forEach((cb) =>
                cb({ rate: Number(d.fundingRate), nextTime: Math.floor(parseInt(d.nextFundingTime) / 1000) }), // TODO: migrate to string for Decimal precision
              );
            }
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
    const sym = `${coin.toUpperCase()}USDT`;
    try {
      const [s, f] = await Promise.allSettled([
        fetch(`${REST}/v5/market/tickers?category=spot&symbol=${sym}`),
        fetch(`${REST}/v5/market/tickers?category=linear&symbol=${sym}`),
      ]);
      const spotOk = s.status === 'fulfilled' && s.value.ok && ((await s.value.json()) as Record<string, unknown> & { result?: { list?: unknown[] } }).result?.list?.length! > 0;
      const futOk = f.status === 'fulfilled' && f.value.ok && ((await f.value.json()) as Record<string, unknown> & { result?: { list?: unknown[] } }).result?.list?.length! > 0;
      this.logger.log(`checkSymbol ${coin}: spot=${spotOk}, futures=${futOk}`);
      return { spot: spotOk, futures: futOk };
    } catch (e: unknown) {
      this.logger.error(`checkSymbol failed for ${coin}: ${e}`);
      return { spot: false, futures: false };
    }
  }

  subscribePrice(coin: string, type: MarketType, callback: (u: PriceUpdate) => void): () => void {
    const sym = `${coin.toUpperCase()}USDT`;
    const conn = type === 'spot' ? this.spotConn : this.futuresConn;

    if (!conn.callbacks.has(sym)) conn.callbacks.set(sym, new Set());
    conn.callbacks.get(sym)!.add(callback);

    if (conn.ws.readyState === WebSocket.OPEN) {
      conn.ws.send(JSON.stringify({ op: 'subscribe', args: [`tickers.${sym}`] }));
    }

    return () => {
      const set = conn.callbacks.get(sym);
      if (set) {
        set.delete(callback);
        if (set.size === 0) {
          conn.callbacks.delete(sym);
          if (conn.ws.readyState === WebSocket.OPEN) {
            conn.ws.send(JSON.stringify({ op: 'unsubscribe', args: [`tickers.${sym}`] }));
          }
        }
      }
    };
  }

  subscribeFunding(coin: string, callback: (u: FundingUpdate) => void): () => void {
    const sym = `${coin.toUpperCase()}USDT`;
    if (!this.futuresConn.fundingCallbacks.has(sym)) this.futuresConn.fundingCallbacks.set(sym, new Set());
    this.futuresConn.fundingCallbacks.get(sym)!.add(callback);

    if (this.futuresConn.ws.readyState === WebSocket.OPEN) {
      this.futuresConn.ws.send(JSON.stringify({ op: 'subscribe', args: [`tickers.${sym}`] }));
    }

    return () => {
      const set = this.futuresConn.fundingCallbacks.get(sym);
      if (set) {
        set.delete(callback);
        if (set.size === 0) this.futuresConn.fundingCallbacks.delete(sym);
      }
    };
  }

  async getFundingHistory(coin: string, since: number): Promise<FundingPoint[]> {
    const sym = `${coin.toUpperCase()}USDT`;
    try {
      const res = await fetch(`${REST}/v5/market/funding/history?category=linear&symbol=${sym}&limit=100&startTime=${since * 1000}`);
      const data = (await res.json()) as Record<string, unknown> & { result?: { list?: Array<Record<string, string>> } };
      const list = data.result?.list || [];
      this.logger.log(`getFundingHistory ${coin}: ${list.length} records`);
      return list
        .map((d, i, arr) => ({
          timestamp: Math.floor(parseInt(d.fundingRateTimestamp) / 1000),
          rate: Number(d.fundingRate), // TODO: migrate to string for Decimal precision
          nextTime: arr[i - 1]
            ? Math.floor(parseInt(arr[i - 1].fundingRateTimestamp) / 1000)
            : Math.floor(parseInt(d.fundingRateTimestamp) / 1000) + 28800,
        }))
        .reverse();
    } catch (e: unknown) {
      this.logger.error(`getFundingHistory failed for ${coin}: ${e}`);
      return [];
    }
  }

  async getKlines(coin: string, type: MarketType, since: number): Promise<KlinePoint[]> {
    const sym = `${coin.toUpperCase()}USDT`;
    const category = type === 'spot' ? 'spot' : 'linear';
    const MAX_PAGES = Math.ceil((2 * 24 * 60) / KLINE_PAGE_SIZE) + 1;
    const now = Date.now();
    const sinceMs = since * 1000;
    const pageStarts: number[] = [];
    for (let t = sinceMs; t < now && pageStarts.length < MAX_PAGES; t += KLINE_PAGE_SIZE * 60000) {
      pageStarts.push(t);
    }
    try {
      const pages = await Promise.all(
        pageStarts.map((start) => {
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
          return fetch(`${REST}/v5/market/kline?category=${category}&symbol=${sym}&interval=1&start=${start}&limit=${KLINE_PAGE_SIZE}`, {
            signal: ctrl.signal,
          })
            .then((r) => { clearTimeout(timer); return r.json() as Promise<Record<string, unknown>>; })
            .catch(() => { clearTimeout(timer); return {} as Record<string, unknown>; });
        }),
      );
      const results: KlinePoint[] = [];
      for (const data of pages) {
        const list = ((data as Record<string, unknown>).result as Record<string, unknown> | undefined)?.list;
        if (!Array.isArray(list)) continue;
        for (const c of list) results.push({ time: Math.floor(parseInt(c[0]) / 1000), close: Number(c[4]) });
      }
      this.logger.log(`getKlines ${coin} ${type}: ${results.length} candles`);
      return results.sort((a, b) => a.time - b.time);
    } catch (e: unknown) {
      this.logger.error(`getKlines failed for ${coin}: ${e}`);
      return [];
    }
  }
}
