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

const FUTURES_WS = 'wss://contract.mexc.com/edge';
const REST_SPOT = 'https://api.mexc.com';
const REST_FUTURES = 'https://contract.mexc.com';
const PING_INTERVAL_MS = 15_000;
const RECONNECT_MAX_DELAY_MS = 30_000;
const SPOT_POLL_INTERVAL_MS = 2000;
const REQUEST_TIMEOUT_MS = 10_000;
const DEFAULT_FUNDING_INTERVAL_SEC = 28800;
const KLINE_SPOT_PAGE = 2000;
const KLINE_FUT_PAGE = 2000;

interface MexcFuturesConn {
  ws: WebSocket;
  callbacks: Map<string, Set<(u: PriceUpdate) => void>>;
  fundingCallbacks: Map<string, Set<(u: FundingUpdate) => void>>;
  pingInterval?: NodeJS.Timeout;
  reconnectAttempt: number;
}

@Injectable()
export class MexcAdapter implements ExchangeAdapter, OnModuleInit {
  readonly name = 'MEXC';
  readonly supportedTypes: MarketType[] = ['spot', 'futures'];
  private readonly logger = new Logger(MexcAdapter.name);
  private futuresConn!: MexcFuturesConn;
  private readonly spotPollers = new Map<string, { timer: NodeJS.Timeout; callbacks: Set<(u: PriceUpdate) => void> }>();

  constructor(private readonly exchangesService: ExchangesService) {}

  onModuleInit(): void {
    this.futuresConn = this.createFuturesConn();
    this.exchangesService.registerExchange('mexc', this);
  }

  private createFuturesConn(): MexcFuturesConn {
    const conn: MexcFuturesConn = {
      ws: null as unknown as WebSocket,
      callbacks: new Map(),
      fundingCallbacks: new Map(),
      reconnectAttempt: 0,
    };

    const connect = (): void => {
      const ws = new WebSocket(FUTURES_WS);
      conn.ws = ws;

      ws.on('open', () => {
        conn.reconnectAttempt = 0;
        this.logger.log('WS futures connected');
        conn.pingInterval = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ method: 'ping' }));
        }, PING_INTERVAL_MS);
        conn.callbacks.forEach((_, sym) => {
          ws.send(JSON.stringify({ method: 'sub.ticker', param: { symbol: sym } }));
        });
        conn.fundingCallbacks.forEach((_, sym) => {
          ws.send(JSON.stringify({ method: 'sub.funding.rate', param: { symbol: sym } }));
        });
      });

      ws.on('message', (data: WebSocket.Data) => {
        try {
          const msg = JSON.parse(data.toString());
          if (msg.channel === 'push.ticker' && msg.data) {
            const d = msg.data;
            const sym = d.symbol as string;
            const update: PriceUpdate = { bid: Number(d.bid1), ask: Number(d.ask1) }; // TODO: migrate to string for Decimal precision
            conn.callbacks.get(sym)?.forEach((cb) => cb(update));
          }
          if (msg.channel === 'push.funding.rate' && msg.data?.symbol) {
            const now = Math.floor(Date.now() / 1000);
            conn.fundingCallbacks.get(msg.data.symbol)?.forEach((cb) =>
              cb({
                rate: msg.data.rate,
                nextTime: msg.data.nextSettleTime
                  ? Math.floor(msg.data.nextSettleTime / 1000)
                  : Math.ceil(now / DEFAULT_FUNDING_INTERVAL_SEC) * DEFAULT_FUNDING_INTERVAL_SEC,
              }),
            );
          }
        } catch (e: unknown) {
          this.logger.error(`WS futures parse error: ${e}`);
        }
      });

      ws.on('close', () => {
        clearInterval(conn.pingInterval);
        this.logger.warn('WS futures disconnected, reconnecting...');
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

  private startSpotPoller(sym: string): void {
    if (this.spotPollers.has(sym)) return;
    const callbacks = new Set<(u: PriceUpdate) => void>();
    const timer = setInterval(async () => {
      try {
        const res = await fetch(`${REST_SPOT}/api/v3/ticker/bookTicker?symbol=${sym}`);
        const d = (await res.json()) as Record<string, string>;
        if (d.bidPrice && d.askPrice) {
          const update: PriceUpdate = { bid: Number(d.bidPrice), ask: Number(d.askPrice) }; // TODO: migrate to string for Decimal precision
          callbacks.forEach((cb) => cb(update));
        }
      } catch (e: unknown) {
        this.logger.error(`spot poller error for ${sym}: ${e}`);
      }
    }, SPOT_POLL_INTERVAL_MS);
    this.spotPollers.set(sym, { timer, callbacks });
  }

  async checkSymbol(coin: string): Promise<{ spot: boolean; futures: boolean }> {
    const spotSym = `${coin.toUpperCase()}USDT`;
    const futSym = `${coin.toUpperCase()}_USDT`;
    try {
      const [s, f] = await Promise.allSettled([
        fetch(`${REST_SPOT}/api/v3/ticker/price?symbol=${spotSym}`),
        fetch(`${REST_FUTURES}/api/v1/contract/detail?symbol=${futSym}`),
      ]);
      const spotOk = s.status === 'fulfilled' && s.value.ok;
      const futOk = f.status === 'fulfilled' && f.value.ok && ((await f.value.json()) as Record<string, unknown>).success === true;
      this.logger.log(`checkSymbol ${coin}: spot=${spotOk}, futures=${futOk}`);
      return { spot: spotOk, futures: futOk };
    } catch (e: unknown) {
      this.logger.error(`checkSymbol failed for ${coin}: ${e}`);
      return { spot: false, futures: false };
    }
  }

  subscribePrice(coin: string, type: MarketType, callback: (u: PriceUpdate) => void): () => void {
    if (type === 'spot') {
      const sym = `${coin.toUpperCase()}USDT`;
      this.startSpotPoller(sym);
      this.spotPollers.get(sym)!.callbacks.add(callback);
      return () => {
        const poller = this.spotPollers.get(sym);
        if (poller) {
          poller.callbacks.delete(callback);
          if (poller.callbacks.size === 0) {
            clearInterval(poller.timer);
            this.spotPollers.delete(sym);
          }
        }
      };
    }
    const sym = `${coin.toUpperCase()}_USDT`;
    if (!this.futuresConn.callbacks.has(sym)) this.futuresConn.callbacks.set(sym, new Set());
    this.futuresConn.callbacks.get(sym)!.add(callback);
    if (this.futuresConn.ws.readyState === WebSocket.OPEN) {
      this.futuresConn.ws.send(JSON.stringify({ method: 'sub.ticker', param: { symbol: sym } }));
    }
    return () => {
      const set = this.futuresConn.callbacks.get(sym);
      if (set) {
        set.delete(callback);
        if (set.size === 0) this.futuresConn.callbacks.delete(sym);
      }
    };
  }

  subscribeFunding(coin: string, callback: (u: FundingUpdate) => void): () => void {
    const sym = `${coin.toUpperCase()}_USDT`;
    if (!this.futuresConn.fundingCallbacks.has(sym)) this.futuresConn.fundingCallbacks.set(sym, new Set());
    this.futuresConn.fundingCallbacks.get(sym)!.add(callback);

    if (this.futuresConn.ws.readyState === WebSocket.OPEN) {
      this.futuresConn.ws.send(JSON.stringify({ method: 'sub.funding.rate', param: { symbol: sym } }));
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
    const sym = `${coin.toUpperCase()}_USDT`;
    try {
      const res = await fetch(`${REST_FUTURES}/api/v1/contract/funding_rate/${sym}?page_size=100`);
      const data = (await res.json()) as Record<string, unknown> & { data?: { resultList?: Array<Record<string, number>> } };
      const list = data.data?.resultList || [];
      this.logger.log(`getFundingHistory ${coin}: ${list.length} records`);
      return list
        .filter((d) => Math.floor(d.settleTime / 1000) >= since)
        .map((d, i, arr) => ({
          timestamp: Math.floor(d.settleTime / 1000),
          rate: d.fundingRate,
          nextTime: arr[i - 1]
            ? Math.floor(arr[i - 1].settleTime / 1000)
            : Math.floor(d.settleTime / 1000) + DEFAULT_FUNDING_INTERVAL_SEC,
        }));
    } catch (e: unknown) {
      this.logger.error(`getFundingHistory failed for ${coin}: ${e}`);
      return [];
    }
  }

  async getKlines(coin: string, type: MarketType, since: number): Promise<KlinePoint[]> {
    const fetchPage = (url: string, fallback: unknown = null): Promise<unknown> => {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
      return fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': 'Mozilla/5.0' } })
        .then((r) => { clearTimeout(t); return r.json(); })
        .catch(() => { clearTimeout(t); return fallback; });
    };
    const MAX_PAGES = Math.ceil((2 * 24 * 60) / KLINE_SPOT_PAGE) + 1;
    if (type === 'spot') {
      const sym = `${coin.toUpperCase()}USDT`;
      const starts: number[] = [];
      for (let t = since * 1000; t < Date.now() && starts.length < MAX_PAGES; t += KLINE_SPOT_PAGE * 60000) starts.push(t);
      try {
        const pages = await Promise.all(starts.map((s) =>
          fetchPage(`${REST_SPOT}/api/v3/klines?symbol=${sym}&interval=1m&startTime=${s}&limit=${KLINE_SPOT_PAGE}`, []),
        ));
        const r: KlinePoint[] = [];
        for (const d of pages) {
          if (Array.isArray(d)) for (const c of d) r.push({ time: Math.floor(c[0] / 1000), close: Number(c[4]) });
        }
        return r.sort((a, b) => a.time - b.time);
      } catch (e: unknown) {
        this.logger.error(`getKlines spot error: ${e}`);
        return [];
      }
    }
    const sym = `${coin.toUpperCase()}_USDT`;
    const now = Math.floor(Date.now() / 1000);
    const starts: number[] = [];
    for (let t = since; t < now && starts.length < MAX_PAGES; t += KLINE_FUT_PAGE * 60) starts.push(t);
    try {
      const pages = await Promise.all(starts.map((s) =>
        fetchPage(`${REST_FUTURES}/api/v1/contract/kline/${sym}?interval=Min1&start=${s}&end=${Math.min(s + KLINE_FUT_PAGE * 60, now)}`),
      ));
      const r: KlinePoint[] = [];
      for (const resp of pages) {
        const d = resp as Record<string, unknown> & { data?: { time?: number[]; close?: number[] } } | null;
        if (!d?.data?.time) continue;
        for (let i = 0; i < d.data.time.length; i++) r.push({ time: d.data.time[i], close: d.data.close![i] });
      }
      return r.sort((a, b) => a.time - b.time);
    } catch (e: unknown) {
      this.logger.error(`getKlines futures error: ${e}`);
      return [];
    }
  }
}
