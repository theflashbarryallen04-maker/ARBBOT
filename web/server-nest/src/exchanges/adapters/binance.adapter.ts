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

const BASE_SPOT = 'wss://stream.binance.com:9443/ws';
const BASE_FUTURES = 'wss://fstream.binance.com/ws';
const REST_FUTURES = 'https://fapi.binance.com';
const RECONNECT_MAX_DELAY_MS = 60_000;
const MAX_RECONNECT_ATTEMPTS = 5;
const KLINE_PAGE_SIZE = 1000;
const REQUEST_TIMEOUT_MS = 10_000;
const CHECK_TIMEOUT_MS = 6000;

interface Connection {
  ws: WebSocket;
  callbacks: Map<string, Set<(u: PriceUpdate) => void>>;
  fundingCallbacks: Map<string, Set<(u: FundingUpdate) => void>>;
  reconnectAttempt: number;
  reconnectTimer?: NodeJS.Timeout;
  blocked: boolean;
}

@Injectable()
export class BinanceAdapter implements ExchangeAdapter, OnModuleInit {
  readonly name = 'Binance';
  readonly supportedTypes: MarketType[] = ['spot', 'futures'];
  private readonly logger = new Logger(BinanceAdapter.name);
  private spotConn!: Connection;
  private futuresConn!: Connection;

  constructor(private readonly exchangesService: ExchangesService) {}

  onModuleInit(): void {
    this.spotConn = this.createConnection(BASE_SPOT, 'spot');
    this.futuresConn = this.createConnection(BASE_FUTURES, 'futures');
    this.exchangesService.registerExchange('binance', this);
  }

  private createConnection(url: string, type: MarketType): Connection {
    const conn: Connection = {
      ws: null as unknown as WebSocket,
      callbacks: new Map(),
      fundingCallbacks: new Map(),
      reconnectAttempt: 0,
      blocked: false,
    };

    const connect = (): void => {
      const ws = new WebSocket(url);
      conn.ws = ws;

      ws.on('open', () => {
        conn.reconnectAttempt = 0;
        this.logger.log(`WS ${type} connected`);
        conn.callbacks.forEach((_, key) => {
          ws.send(JSON.stringify({ method: 'SUBSCRIBE', params: [`${key}@bookTicker`], id: Date.now() }));
        });
        conn.fundingCallbacks.forEach((_, sym) => {
          ws.send(JSON.stringify({ method: 'SUBSCRIBE', params: [`${sym}@markPrice`], id: Date.now() }));
        });
      });

      ws.on('message', (data: WebSocket.Data) => {
        try {
          const msg = JSON.parse(data.toString());
          if (msg.b && msg.a) {
            const symbol = (msg.s as string).toLowerCase();
            const update: PriceUpdate = { bid: Number(msg.b), ask: Number(msg.a) }; // TODO: migrate to string for Decimal precision
            conn.callbacks.get(symbol)?.forEach((cb) => cb(update));
          }
          if (msg.e === 'markPriceUpdate' && msg.s) {
            const sym = (msg.s as string).toLowerCase();
            conn.fundingCallbacks.get(sym)?.forEach((cb) =>
              cb({ rate: Number(msg.r), nextTime: Math.floor(msg.T / 1000) }), // TODO: migrate to string for Decimal precision
            );
          }
        } catch (e: unknown) {
          this.logger.error(`WS ${type} parse error: ${e}`);
        }
      });

      ws.on('close', () => {
        if (conn.blocked) return;
        this.logger.warn(`WS ${type} disconnected, reconnecting...`);
        scheduleReconnect();
      });

      ws.on('error', (err: Error) => {
        if (err.message?.includes('451')) {
          conn.blocked = true;
          this.logger.warn(`WS ${type} geo-blocked (451), will not reconnect`);
        } else {
          this.logger.error(`WS ${type} error: ${err.message}`);
        }
        ws.terminate();
      });
    };

    const scheduleReconnect = (): void => {
      const delay = Math.min(1000 * Math.pow(2, conn.reconnectAttempt), RECONNECT_MAX_DELAY_MS);
      conn.reconnectAttempt++;
      if (conn.reconnectAttempt > MAX_RECONNECT_ATTEMPTS) {
        this.logger.warn(`WS ${type} giving up after ${conn.reconnectAttempt} failures`);
        return;
      }
      conn.reconnectTimer = setTimeout(connect, delay);
    };

    connect();
    return conn;
  }

  async checkSymbol(coin: string): Promise<{ spot: boolean; futures: boolean }> {
    const sym = `${coin.toUpperCase()}USDT`;
    const headers = { 'User-Agent': 'Mozilla/5.0' };
    const abort = (ms: number): AbortSignal => {
      const c = new AbortController();
      setTimeout(() => c.abort(), ms);
      return c.signal;
    };
    try {
      const [spotRes, futRes] = await Promise.allSettled([
        fetch(`https://api.binance.com/api/v3/ticker/price?symbol=${sym}`, { signal: abort(CHECK_TIMEOUT_MS), headers }),
        fetch(`${REST_FUTURES}/fapi/v1/ticker/price?symbol=${sym}`, { signal: abort(CHECK_TIMEOUT_MS), headers }),
      ]);
      const spotOk = spotRes.status === 'fulfilled' && spotRes.value.ok;
      const futOk = futRes.status === 'fulfilled' && futRes.value.ok;
      this.logger.log(`${sym} spot=${spotOk} futures=${futOk}`);
      return { spot: spotOk, futures: futOk };
    } catch (e: unknown) {
      this.logger.error(`checkSymbol error: ${e}`);
      return { spot: false, futures: false };
    }
  }

  subscribePrice(coin: string, type: MarketType, callback: (u: PriceUpdate) => void): () => void {
    const sym = `${coin.toUpperCase()}USDT`.toLowerCase();
    const conn = type === 'spot' ? this.spotConn : this.futuresConn;

    if (!conn.callbacks.has(sym)) conn.callbacks.set(sym, new Set());
    conn.callbacks.get(sym)!.add(callback);

    if (conn.ws.readyState === WebSocket.OPEN) {
      conn.ws.send(JSON.stringify({ method: 'SUBSCRIBE', params: [`${sym}@bookTicker`], id: Date.now() }));
    }

    return () => {
      const set = conn.callbacks.get(sym);
      if (set) {
        set.delete(callback);
        if (set.size === 0) {
          conn.callbacks.delete(sym);
          if (conn.ws.readyState === WebSocket.OPEN) {
            conn.ws.send(JSON.stringify({ method: 'UNSUBSCRIBE', params: [`${sym}@bookTicker`], id: Date.now() }));
          }
        }
      }
    };
  }

  subscribeFunding(coin: string, callback: (u: FundingUpdate) => void): () => void {
    const sym = `${coin.toUpperCase()}USDT`.toLowerCase();
    if (!this.futuresConn.fundingCallbacks.has(sym)) this.futuresConn.fundingCallbacks.set(sym, new Set());
    this.futuresConn.fundingCallbacks.get(sym)!.add(callback);

    if (this.futuresConn.ws.readyState === WebSocket.OPEN) {
      this.futuresConn.ws.send(JSON.stringify({ method: 'SUBSCRIBE', params: [`${sym}@markPrice`], id: Date.now() }));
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
      const res = await fetch(`${REST_FUTURES}/fapi/v1/fundingRate?symbol=${sym}&limit=100&startTime=${since * 1000}`);
      const data = (await res.json()) as Array<{ fundingTime: number; fundingRate: string }>;
      this.logger.log(`getFundingHistory ${coin}: ${data.length} records`);
      return data.map((d, i, arr) => ({
        timestamp: Math.floor(d.fundingTime / 1000),
        rate: Number(d.fundingRate), // TODO: migrate to string for Decimal precision
        nextTime: arr[i + 1]
          ? Math.floor(arr[i + 1].fundingTime / 1000)
          : Math.floor(d.fundingTime / 1000) + 28800,
      }));
    } catch (e: unknown) {
      this.logger.error(`getFundingHistory failed for ${coin}: ${e}`);
      return [];
    }
  }

  async getKlines(coin: string, type: MarketType, since: number): Promise<KlinePoint[]> {
    const sym = `${coin.toUpperCase()}USDT`;
    const base = type === 'spot' ? 'https://api.binance.com' : REST_FUTURES;
    const path = type === 'spot' ? '/api/v3/klines' : '/fapi/v1/klines';
    const MAX_PAGES = Math.ceil((2 * 24 * 60) / KLINE_PAGE_SIZE) + 1;
    const now = Date.now();
    const sinceMs = since * 1000;
    const pageStarts: number[] = [];
    for (let t = sinceMs; t < now && pageStarts.length < MAX_PAGES; t += KLINE_PAGE_SIZE * 60000) {
      pageStarts.push(t);
    }
    try {
      const pages = await Promise.all(
        pageStarts.map((startTime) => {
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
          return fetch(`${base}${path}?symbol=${sym}&interval=1m&startTime=${startTime}&limit=${KLINE_PAGE_SIZE}`, {
            signal: ctrl.signal,
            headers: { 'User-Agent': 'Mozilla/5.0' },
          })
            .then((r) => { clearTimeout(timer); return r.json() as Promise<unknown>; })
            .catch(() => { clearTimeout(timer); return []; });
        }),
      );
      const results: KlinePoint[] = [];
      for (const data of pages) {
        if (!Array.isArray(data)) continue;
        for (const c of data) results.push({ time: Math.floor(c[0] / 1000), close: Number(c[4]) });
      }
      this.logger.log(`getKlines ${coin} ${type}: ${results.length} candles`);
      return results.sort((a, b) => a.time - b.time);
    } catch (e: unknown) {
      this.logger.error(`getKlines failed for ${coin}: ${e}`);
      return [];
    }
  }
}
