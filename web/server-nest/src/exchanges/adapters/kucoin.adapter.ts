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

const REST_SPOT = 'https://api.kucoin.com';
const REST_FUTURES = 'https://api-futures.kucoin.com';
const RECONNECT_MAX_DELAY_MS = 30_000;
const REQUEST_TIMEOUT_MS = 10_000;
const FUNDING_POLL_INTERVAL_MS = 60_000;
const KLINE_PAGE_SIZE = 500;
const DEFAULT_FUNDING_INTERVAL_SEC = 28800;

interface KucoinToken {
  endpoint: string;
  token: string;
  pingInterval: number;
}

interface KucoinConn {
  ws: WebSocket | null;
  callbacks: Map<string, Set<(u: PriceUpdate) => void>>;
  pingInterval?: NodeJS.Timeout;
  isSpot: boolean;
  reconnectAttempt: number;
}

@Injectable()
export class KucoinAdapter implements ExchangeAdapter, OnModuleInit {
  readonly name = 'KuCoin';
  readonly supportedTypes: MarketType[] = ['spot', 'futures'];
  private readonly logger = new Logger(KucoinAdapter.name);
  private spotConn!: KucoinConn;
  private futuresConn!: KucoinConn;
  private readonly fundingPollers = new Map<string, { callbacks: Set<(u: FundingUpdate) => void>; active: boolean }>();

  constructor(private readonly exchangesService: ExchangesService) {}

  onModuleInit(): void {
    this.spotConn = this.createConnection(true);
    this.futuresConn = this.createConnection(false);
    this.exchangesService.registerExchange('kucoin', this);
  }

  private toFuturesSym(coin: string): string {
    const upper = coin.toUpperCase();
    return upper === 'BTC' ? 'XBTUSDTM' : `${upper}USDTM`;
  }

  private async getPublicToken(isSpot: boolean): Promise<KucoinToken | null> {
    try {
      const base = isSpot ? REST_SPOT : REST_FUTURES;
      const res = await fetch(`${base}/api/v1/bullet-public`, { method: 'POST' });
      const data = (await res.json()) as Record<string, unknown> & {
        data?: { instanceServers?: Array<Record<string, unknown>>; token?: string };
      };
      const server = data.data?.instanceServers?.[0];
      if (!server) return null;
      return {
        endpoint: server.endpoint as string,
        token: data.data!.token as string,
        pingInterval: (server.pingInterval as number) || 18000,
      };
    } catch (err: unknown) {
      this.logger.error(`getPublicToken failed: ${err}`);
      return null;
    }
  }

  private createConnection(isSpot: boolean): KucoinConn {
    const conn: KucoinConn = { ws: null, callbacks: new Map(), isSpot, reconnectAttempt: 0 };
    let msgId = 1;

    const connect = async (): Promise<void> => {
      const token = await this.getPublicToken(isSpot);
      if (!token) {
        const delay = Math.min(5000 * Math.pow(2, conn.reconnectAttempt), 60000);
        conn.reconnectAttempt++;
        setTimeout(connect, delay);
        return;
      }

      const ws = new WebSocket(`${token.endpoint}?token=${token.token}`);
      conn.ws = ws;

      ws.on('open', () => {
        conn.reconnectAttempt = 0;
        this.logger.log(`WS ${isSpot ? 'spot' : 'futures'} connected`);
        conn.pingInterval = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ id: msgId++, type: 'ping' }));
          }
        }, token.pingInterval);
        conn.callbacks.forEach((_, topic) => {
          ws.send(JSON.stringify({ id: msgId++, type: 'subscribe', topic, privateChannel: false, response: true }));
        });
      });

      ws.on('message', (data: WebSocket.Data) => {
        try {
          const msg = JSON.parse(data.toString());
          if (msg.type === 'message' && msg.topic && msg.data) {
            const d = msg.data;
            if (isSpot && d.bestBid && d.bestAsk) {
              const update: PriceUpdate = { bid: Number(d.bestBid), ask: Number(d.bestAsk) }; // TODO: migrate to string for Decimal precision
              conn.callbacks.get(msg.topic)?.forEach((cb) => cb(update));
            } else if (!isSpot && d.bestBidPrice && d.bestAskPrice) {
              const update: PriceUpdate = { bid: Number(d.bestBidPrice), ask: Number(d.bestAskPrice) }; // TODO: migrate to string for Decimal precision
              conn.callbacks.get(msg.topic)?.forEach((cb) => cb(update));
            }
          }
        } catch (err: unknown) {
          this.logger.error(`WS message parse error: ${err}`);
        }
      });

      ws.on('close', () => {
        clearInterval(conn.pingInterval);
        this.logger.warn(`WS ${isSpot ? 'spot' : 'futures'} disconnected, reconnecting...`);
        const delay = Math.min(2000 * Math.pow(2, conn.reconnectAttempt), RECONNECT_MAX_DELAY_MS);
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
    const sym = `${coin.toUpperCase()}-USDT`;
    const futSym = this.toFuturesSym(coin);
    try {
      const [s, f] = await Promise.allSettled([
        fetch(`${REST_SPOT}/api/v1/market/orderbook/level1?symbol=${sym}`),
        fetch(`${REST_FUTURES}/api/v1/ticker?symbol=${futSym}`),
      ]);
      const spotOk = s.status === 'fulfilled' && s.value.ok && ((await s.value.json()) as Record<string, unknown>).data !== null;
      const futOk = f.status === 'fulfilled' && f.value.ok && ((await f.value.json()) as Record<string, unknown>).data !== null;
      this.logger.log(`checkSymbol ${coin}: spot=${spotOk}, futures=${futOk}`);
      return { spot: spotOk, futures: futOk };
    } catch (err: unknown) {
      this.logger.error(`checkSymbol failed for ${coin}: ${err}`);
      return { spot: false, futures: false };
    }
  }

  subscribePrice(coin: string, type: MarketType, callback: (u: PriceUpdate) => void): () => void {
    const conn = type === 'spot' ? this.spotConn : this.futuresConn;
    const sym = `${coin.toUpperCase()}-USDT`;
    const futSym = this.toFuturesSym(coin);
    const topic = type === 'spot' ? `/market/ticker:${sym}` : `/contractMarket/ticker:${futSym}`;

    if (!conn.callbacks.has(topic)) conn.callbacks.set(topic, new Set());
    conn.callbacks.get(topic)!.add(callback);

    if (conn.ws?.readyState === WebSocket.OPEN) {
      conn.ws.send(JSON.stringify({ id: Date.now(), type: 'subscribe', topic, privateChannel: false, response: true }));
    }

    return () => {
      const set = conn.callbacks.get(topic);
      if (set) {
        set.delete(callback);
        if (set.size === 0) conn.callbacks.delete(topic);
      }
    };
  }

  subscribeFunding(coin: string, callback: (u: FundingUpdate) => void): () => void {
    const key = coin.toUpperCase();
    const futSym = this.toFuturesSym(coin);
    if (!this.fundingPollers.has(key)) {
      const entry = { callbacks: new Set<(u: FundingUpdate) => void>(), active: true };
      this.fundingPollers.set(key, entry);
      const poll = async (): Promise<void> => {
        if (!entry.active) return;
        try {
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
          const res = await fetch(`${REST_FUTURES}/api/v1/funding-rate/${futSym}/current`, { signal: ctrl.signal });
          clearTimeout(timer);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const data = (await res.json()) as Record<string, unknown> & { data?: Record<string, number> };
          if (data.data) {
            const now = Math.floor(Date.now() / 1000);
            const nextTime = data.data.fundingTime
              ? Math.floor(data.data.fundingTime / 1000)
              : Math.ceil(now / DEFAULT_FUNDING_INTERVAL_SEC) * DEFAULT_FUNDING_INTERVAL_SEC;
            const u: FundingUpdate = { rate: data.data.value, nextTime };
            entry.callbacks.forEach((cb) => cb(u));
          }
        } catch (err: unknown) {
          this.logger.error(`funding poll error for ${futSym}: ${err}`);
        }
        if (entry.active) setTimeout(poll, FUNDING_POLL_INTERVAL_MS);
      };
      poll();
    }
    this.fundingPollers.get(key)!.callbacks.add(callback);

    return () => {
      const entry = this.fundingPollers.get(key);
      if (entry) {
        entry.callbacks.delete(callback);
        if (entry.callbacks.size === 0) {
          entry.active = false;
          this.fundingPollers.delete(key);
        }
      }
    };
  }

  async getFundingHistory(coin: string, since: number): Promise<FundingPoint[]> {
    const futSym = this.toFuturesSym(coin);
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
      const res = await fetch(`${REST_FUTURES}/api/v1/contract/funding-rates?symbol=${futSym}&from=${since * 1000}&to=${Date.now()}`, { signal: ctrl.signal });
      clearTimeout(timer);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as Record<string, unknown> & { data?: Array<Record<string, number>> };
      const arr = Array.isArray(data.data) ? data.data : [];
      this.logger.log(`getFundingHistory ${coin}: ${arr.length} records`);
      return arr.map((d, i) => ({
        timestamp: Math.floor(d.timepoint / 1000),
        rate: d.fundingRate,
        nextTime: arr[i + 1]
          ? Math.floor(arr[i + 1].timepoint / 1000)
          : Math.floor(d.timepoint / 1000) + DEFAULT_FUNDING_INTERVAL_SEC,
      }));
    } catch (err: unknown) {
      this.logger.error(`getFundingHistory failed for ${coin}: ${err}`);
      return [];
    }
  }

  async getKlines(coin: string, type: MarketType, since: number): Promise<KlinePoint[]> {
    const fetchPage = (url: string): Promise<Record<string, unknown> | null> => {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
      return fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': 'Mozilla/5.0' } })
        .then((r) => { clearTimeout(t); return r.json() as Promise<Record<string, unknown>>; })
        .catch(() => { clearTimeout(t); return null; });
    };
    const MAX_PAGES = Math.ceil((2 * 24 * 60) / KLINE_PAGE_SIZE) + 1;
    if (type === 'spot') {
      const sym = `${coin.toUpperCase()}-USDT`;
      const nowSec = Math.floor(Date.now() / 1000);
      const starts: number[] = [];
      for (let t = since; t < nowSec && starts.length < MAX_PAGES; t += KLINE_PAGE_SIZE * 60) starts.push(t);
      try {
        const pages = await Promise.all(starts.map((s) =>
          fetchPage(`${REST_SPOT}/api/v1/market/candles?type=1min&symbol=${sym}&startAt=${s}&endAt=${Math.min(s + KLINE_PAGE_SIZE * 60, nowSec)}`),
        ));
        const r: KlinePoint[] = [];
        for (const p of pages) {
          if (Array.isArray(p?.data)) for (const row of (p!.data as string[][])) r.push({ time: parseInt(row[0]), close: Number(row[2]) });
        }
        this.logger.log(`getKlines ${coin} spot: ${r.length} candles`);
        return r.sort((a, b) => a.time - b.time);
      } catch (e: unknown) {
        this.logger.error(`getKlines spot failed for ${coin}: ${e}`);
        return [];
      }
    }
    const futSym = this.toFuturesSym(coin);
    const nowMs = Date.now();
    const starts: number[] = [];
    for (let t = since * 1000; t < nowMs && starts.length < MAX_PAGES; t += KLINE_PAGE_SIZE * 60000) starts.push(t);
    try {
      const pages = await Promise.all(starts.map((s) =>
        fetchPage(`${REST_FUTURES}/api/v1/kline/query?symbol=${futSym}&granularity=1&from=${s}&to=${Math.min(s + KLINE_PAGE_SIZE * 60000, nowMs)}`),
      ));
      const r: KlinePoint[] = [];
      for (const p of pages) {
        if (Array.isArray(p?.data)) for (const row of (p!.data as number[][])) r.push({ time: Math.floor(row[0] / 1000), close: Number(row[4]) });
      }
      this.logger.log(`getKlines ${coin} futures: ${r.length} candles`);
      return r.sort((a, b) => a.time - b.time);
    } catch (e: unknown) {
      this.logger.error(`getKlines futures failed for ${coin}: ${e}`);
      return [];
    }
  }
}
