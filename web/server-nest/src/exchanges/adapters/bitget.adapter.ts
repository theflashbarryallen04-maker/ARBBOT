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

const WS_URL = 'wss://ws.bitget.com/v2/ws/public';
const REST = 'https://api.bitget.com';
const PING_INTERVAL_MS = 25_000;
const RECONNECT_MAX_DELAY_MS = 30_000;
const REQUEST_TIMEOUT_MS = 10_000;
const KLINE_PAGE_SIZE = 1000;
const DEFAULT_FUNDING_INTERVAL_SEC = 28800;

interface BitgetConn {
  ws: WebSocket;
  callbacks: Map<string, Set<(u: PriceUpdate) => void>>;
  fundingCallbacks: Map<string, Set<(u: FundingUpdate) => void>>;
  pingInterval?: NodeJS.Timeout;
  reconnectAttempt: number;
}

@Injectable()
export class BitgetAdapter implements ExchangeAdapter, OnModuleInit {
  readonly name = 'Bitget';
  readonly supportedTypes: MarketType[] = ['spot', 'futures'];
  private readonly logger = new Logger(BitgetAdapter.name);
  private conn!: BitgetConn;

  constructor(private readonly exchangesService: ExchangesService) {}

  onModuleInit(): void {
    this.conn = this.createConnection();
    this.exchangesService.registerExchange('bitget', this);
  }

  private createConnection(): BitgetConn {
    const conn: BitgetConn = {
      ws: null as unknown as WebSocket,
      callbacks: new Map(),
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
        conn.callbacks.forEach((_, key) => {
          const [instType, instId] = key.split(':');
          ws.send(JSON.stringify({ op: 'subscribe', args: [{ instType, channel: 'ticker', instId }] }));
        });
        conn.fundingCallbacks.forEach((_, instId) => {
          ws.send(JSON.stringify({ op: 'subscribe', args: [{ instType: 'USDT-FUTURES', channel: 'funding-rate', instId }] }));
        });
      });

      ws.on('message', (data: WebSocket.Data) => {
        const raw = data.toString();
        if (raw === 'pong') return;
        try {
          const msg = JSON.parse(raw);
          if (msg.action === 'snapshot' && msg.arg?.channel === 'ticker' && msg.data?.[0]) {
            const d = msg.data[0];
            const key = `${msg.arg.instType}:${msg.arg.instId}`;
            const update: PriceUpdate = { bid: Number(d.bestBid || d.bidPr), ask: Number(d.bestAsk || d.askPr) }; // TODO: migrate to string for Decimal precision
            conn.callbacks.get(key)?.forEach((cb) => cb(update));
          }
          if (msg.action === 'snapshot' && msg.arg?.channel === 'funding-rate' && msg.data?.[0]) {
            const d = msg.data[0];
            const instId = msg.arg.instId as string;
            const now = Math.floor(Date.now() / 1000);
            conn.fundingCallbacks.get(instId)?.forEach((cb) =>
              cb({
                rate: Number(d.fundingRate), // TODO: migrate to string for Decimal precision
                nextTime: d.nextSettleTime
                  ? Math.floor(parseInt(d.nextSettleTime) / 1000)
                  : Math.ceil(now / DEFAULT_FUNDING_INTERVAL_SEC) * DEFAULT_FUNDING_INTERVAL_SEC,
              }),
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
    const sym = `${coin.toUpperCase()}USDT`;
    try {
      const [s, f] = await Promise.allSettled([
        fetch(`${REST}/api/v2/spot/market/tickers?symbol=${sym}`),
        fetch(`${REST}/api/v2/mix/market/ticker?symbol=${sym}&productType=USDT-FUTURES`),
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
    const instType = type === 'spot' ? 'SPOT' : 'USDT-FUTURES';
    const instId = `${coin.toUpperCase()}USDT`;
    const key = `${instType}:${instId}`;

    if (!this.conn.callbacks.has(key)) this.conn.callbacks.set(key, new Set());
    this.conn.callbacks.get(key)!.add(callback);

    if (this.conn.ws.readyState === WebSocket.OPEN) {
      this.conn.ws.send(JSON.stringify({ op: 'subscribe', args: [{ instType, channel: 'ticker', instId }] }));
    }

    return () => {
      const set = this.conn.callbacks.get(key);
      if (set) {
        set.delete(callback);
        if (set.size === 0) this.conn.callbacks.delete(key);
      }
    };
  }

  subscribeFunding(coin: string, callback: (u: FundingUpdate) => void): () => void {
    const instId = `${coin.toUpperCase()}USDT`;
    if (!this.conn.fundingCallbacks.has(instId)) this.conn.fundingCallbacks.set(instId, new Set());
    this.conn.fundingCallbacks.get(instId)!.add(callback);

    if (this.conn.ws.readyState === WebSocket.OPEN) {
      this.conn.ws.send(JSON.stringify({ op: 'subscribe', args: [{ instType: 'USDT-FUTURES', channel: 'funding-rate', instId }] }));
    }

    return () => {
      const set = this.conn.fundingCallbacks.get(instId);
      if (set) {
        set.delete(callback);
        if (set.size === 0) this.conn.fundingCallbacks.delete(instId);
      }
    };
  }

  async getFundingHistory(coin: string, since: number): Promise<FundingPoint[]> {
    const sym = `${coin.toUpperCase()}USDT`;
    try {
      const res = await fetch(`${REST}/api/v2/mix/market/history-fund-rate?symbol=${sym}&productType=usdt-futures&pageSize=100`);
      const data = (await res.json()) as Record<string, unknown> & { data?: Array<Record<string, string>> };
      const list = data.data || [];
      this.logger.log(`getFundingHistory ${coin}: ${list.length} records`);
      return list
        .filter((d) => Math.floor(parseInt(d.settleTime) / 1000) >= since)
        .map((d, i, arr) => ({
          timestamp: Math.floor(parseInt(d.settleTime) / 1000),
          rate: Number(d.fundingRate), // TODO: migrate to string for Decimal precision
          nextTime: arr[i - 1]
            ? Math.floor(parseInt(arr[i - 1].settleTime) / 1000)
            : Math.floor(parseInt(d.settleTime) / 1000) + DEFAULT_FUNDING_INTERVAL_SEC,
        }))
        .reverse();
    } catch (e: unknown) {
      this.logger.error(`getFundingHistory failed for ${coin}: ${e}`);
      return [];
    }
  }

  async getKlines(coin: string, _type: MarketType, since: number): Promise<KlinePoint[]> {
    const sym = `${coin.toUpperCase()}USDT`;
    const sinceMs = since * 1000;
    const nowMs = Date.now();
    const MAX_PAGES = Math.ceil((2 * 24 * 60) / KLINE_PAGE_SIZE) + 1;
    const pageMs = KLINE_PAGE_SIZE * 60000;
    const pageStarts: number[] = [];
    for (let t = sinceMs; t < nowMs && pageStarts.length < MAX_PAGES; t += pageMs) pageStarts.push(t);
    try {
      const pages = await Promise.all(
        pageStarts.map((startTime, idx) => {
          const endTime = Math.min(startTime + pageMs, nowMs);
          const endpoint = idx === 0 ? '/api/v2/mix/market/candles' : '/api/v2/mix/market/history-candles';
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
          return fetch(`${REST}${endpoint}?symbol=${sym}&productType=usdt-futures&granularity=1m&startTime=${startTime}&endTime=${endTime}&limit=${KLINE_PAGE_SIZE}`, {
            signal: ctrl.signal,
            headers: { 'User-Agent': 'Mozilla/5.0' },
          })
            .then((r) => { clearTimeout(timer); return r.json() as Promise<Record<string, unknown>>; })
            .catch(() => { clearTimeout(timer); return null; });
        }),
      );
      const results: KlinePoint[] = [];
      for (const resp of pages) {
        const list = (resp as Record<string, unknown> & { data?: string[][] } | null)?.data;
        if (!Array.isArray(list)) continue;
        for (const row of list) {
          results.push({ time: Math.floor(Number(row[0]) / 1000), close: Number(row[4]) });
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
