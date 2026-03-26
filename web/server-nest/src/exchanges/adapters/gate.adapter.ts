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

const SPOT_URL = 'wss://api.gateio.ws/ws/v4/';
const FUTURES_URL = 'wss://fx-ws.gateio.ws/v4/ws/usdt';
const REST_SPOT = 'https://api.gateio.ws/api/v4';
const REST_FUTURES = 'https://fx-api.gateio.ws/api/v4';
const PING_INTERVAL_MS = 20_000;
const RECONNECT_MAX_DELAY_MS = 30_000;
const REQUEST_TIMEOUT_MS = 10_000;
const DEFAULT_FUNDING_INTERVAL_SEC = 28800;

interface GateConn {
  ws: WebSocket;
  callbacks: Map<string, Set<(u: PriceUpdate) => void>>;
  fundingCallbacks: Map<string, Set<(u: FundingUpdate) => void>>;
  type: MarketType;
  pingInterval?: NodeJS.Timeout;
  reconnectAttempt: number;
}

@Injectable()
export class GateAdapter implements ExchangeAdapter, OnModuleInit {
  readonly name = 'Gate';
  readonly supportedTypes: MarketType[] = ['spot', 'futures'];
  private readonly logger = new Logger(GateAdapter.name);
  private spotConn!: GateConn;
  private futuresConn!: GateConn;

  constructor(private readonly exchangesService: ExchangesService) {}

  onModuleInit(): void {
    this.spotConn = this.createConnection(SPOT_URL, 'spot');
    this.futuresConn = this.createConnection(FUTURES_URL, 'futures');
    this.exchangesService.registerExchange('gate', this);
  }

  private toGateSym(coin: string): string {
    return `${coin.toUpperCase()}_USDT`;
  }

  private createConnection(url: string, type: MarketType): GateConn {
    const conn: GateConn = {
      ws: null as unknown as WebSocket,
      callbacks: new Map(),
      fundingCallbacks: new Map(),
      type,
      reconnectAttempt: 0,
    };

    const connect = (): void => {
      const ws = new WebSocket(url);
      conn.ws = ws;

      ws.on('open', () => {
        conn.reconnectAttempt = 0;
        this.logger.log(`WS ${type} connected`);
        conn.pingInterval = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ time: Math.floor(Date.now() / 1000), channel: type === 'spot' ? 'spot.ping' : 'futures.ping' }));
          }
        }, PING_INTERVAL_MS);
        conn.callbacks.forEach((_, sym) => {
          const channel = type === 'spot' ? 'spot.book_ticker' : 'futures.book_ticker';
          ws.send(JSON.stringify({ time: Math.floor(Date.now() / 1000), channel, event: 'subscribe', payload: [sym] }));
        });
        conn.fundingCallbacks.forEach((_, sym) => {
          ws.send(JSON.stringify({ time: Math.floor(Date.now() / 1000), channel: 'futures.tickers', event: 'subscribe', payload: [sym] }));
        });
      });

      ws.on('message', (data: WebSocket.Data) => {
        try {
          const msg = JSON.parse(data.toString());
          const result = msg.result;
          if (!result) return;
          if (type === 'spot' && msg.channel === 'spot.book_ticker' && result.b && result.a) {
            const sym = result.s || result.currency_pair;
            const update: PriceUpdate = { bid: Number(result.b), ask: Number(result.a) }; // TODO: migrate to string for Decimal precision
            conn.callbacks.get(sym)?.forEach((cb) => cb(update));
          }
          if (type === 'futures' && msg.channel === 'futures.book_ticker' && result.b && result.a) {
            const update: PriceUpdate = { bid: Number(result.b), ask: Number(result.a) }; // TODO: migrate to string for Decimal precision
            conn.callbacks.get(result.s)?.forEach((cb) => cb(update));
          }
          if (type === 'futures' && msg.channel === 'futures.tickers' && result.contract && result.funding_rate) {
            const now = Math.floor(Date.now() / 1000);
            conn.fundingCallbacks.get(result.contract)?.forEach((cb) =>
              cb({
                rate: Number(result.funding_rate), // TODO: migrate to string for Decimal precision
                nextTime: result.funding_next_apply
                  ? parseInt(result.funding_next_apply)
                  : Math.ceil(now / DEFAULT_FUNDING_INTERVAL_SEC) * DEFAULT_FUNDING_INTERVAL_SEC,
              }),
            );
          }
        } catch (e: unknown) {
          this.logger.error(`WS ${type} parse error: ${e}`);
        }
      });

      ws.on('close', () => {
        clearInterval(conn.pingInterval);
        this.logger.warn(`WS ${type} disconnected, reconnecting...`);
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
    const sym = this.toGateSym(coin);
    try {
      const [s, f] = await Promise.allSettled([
        fetch(`${REST_SPOT}/spot/currency_pairs/${sym}`),
        fetch(`${REST_FUTURES}/futures/usdt/contracts/${sym}`),
      ]);
      const spotOk = s.status === 'fulfilled' && s.value.ok;
      const futOk = f.status === 'fulfilled' && f.value.ok;
      this.logger.log(`checkSymbol ${coin}: spot=${spotOk}, futures=${futOk}`);
      return { spot: spotOk, futures: futOk };
    } catch (e: unknown) {
      this.logger.error(`checkSymbol failed for ${coin}: ${e}`);
      return { spot: false, futures: false };
    }
  }

  subscribePrice(coin: string, type: MarketType, callback: (u: PriceUpdate) => void): () => void {
    const sym = this.toGateSym(coin);
    const conn = type === 'spot' ? this.spotConn : this.futuresConn;
    const channel = type === 'spot' ? 'spot.book_ticker' : 'futures.book_ticker';

    if (!conn.callbacks.has(sym)) conn.callbacks.set(sym, new Set());
    conn.callbacks.get(sym)!.add(callback);

    if (conn.ws.readyState === WebSocket.OPEN) {
      conn.ws.send(JSON.stringify({ time: Math.floor(Date.now() / 1000), channel, event: 'subscribe', payload: [sym] }));
    }

    return () => {
      const set = conn.callbacks.get(sym);
      if (set) {
        set.delete(callback);
        if (set.size === 0) conn.callbacks.delete(sym);
      }
    };
  }

  subscribeFunding(coin: string, callback: (u: FundingUpdate) => void): () => void {
    const sym = this.toGateSym(coin);
    if (!this.futuresConn.fundingCallbacks.has(sym)) this.futuresConn.fundingCallbacks.set(sym, new Set());
    this.futuresConn.fundingCallbacks.get(sym)!.add(callback);

    if (this.futuresConn.ws.readyState === WebSocket.OPEN) {
      this.futuresConn.ws.send(JSON.stringify({ time: Math.floor(Date.now() / 1000), channel: 'futures.tickers', event: 'subscribe', payload: [sym] }));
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
    const sym = this.toGateSym(coin);
    try {
      const res = await fetch(`${REST_FUTURES}/futures/usdt/funding_rate?contract=${sym}&limit=100`);
      const data = (await res.json()) as Array<{ t: number; r: string }>;
      const filtered = data.filter((d) => d.t >= since);
      this.logger.log(`getFundingHistory ${coin}: ${filtered.length} records`);
      return filtered
        .map((d, i, arr) => ({
          timestamp: d.t,
          rate: Number(d.r), // TODO: migrate to string for Decimal precision
          nextTime: arr[i - 1]?.t || d.t + DEFAULT_FUNDING_INTERVAL_SEC,
        }))
        .reverse();
    } catch (e: unknown) {
      this.logger.error(`getFundingHistory failed for ${coin}: ${e}`);
      return [];
    }
  }

  async getKlines(coin: string, type: MarketType, since: number): Promise<KlinePoint[]> {
    const sym = this.toGateSym(coin);
    const results: KlinePoint[] = [];
    const MAX_PAGES = Math.ceil((2 * 24 * 60) / 1000) + 1;
    try {
      if (type === 'spot') {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
        const res = await fetch(`${REST_SPOT}/spot/candlesticks?currency_pair=${sym}&interval=1m&from=${since}&limit=1000`, {
          signal: ctrl.signal,
        }).catch(() => { clearTimeout(timer); return null; });
        clearTimeout(timer);
        if (res) {
          const data = (await res.json()) as string[][];
          if (Array.isArray(data)) for (const c of data) results.push({ time: parseInt(c[0]), close: Number(c[2]) });
        }
      } else {
        let from = since;
        for (let page = 0; page < MAX_PAGES; page++) {
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
          const res = await fetch(`${REST_FUTURES}/futures/usdt/candlesticks?contract=${sym}&interval=1m&from=${from}&limit=1000`, {
            signal: ctrl.signal,
          }).catch(() => { clearTimeout(timer); return null; });
          clearTimeout(timer);
          if (!res) break;
          const data = (await res.json()) as Array<Record<string, string | number>>;
          if (!Array.isArray(data) || data.length === 0) break;
          for (const c of data) results.push({ time: c.t as number, close: Number(c.c) });
          if (data.length < 1000) break;
          from = (data[data.length - 1].t as number) + 60;
        }
      }
    } catch (e: unknown) {
      this.logger.error(`getKlines failed for ${coin}: ${e}`);
    }
    this.logger.log(`getKlines ${coin} ${type}: ${results.length} candles`);
    return results;
  }
}
