import { Injectable, Logger } from '@nestjs/common';
import { SupabaseService } from '../config/supabase.service';
import { ExchangesService } from '../exchanges/exchanges.service';
import {
  RadarPair,
  RadarFilters,
  ExchangeFundingInfo,
  TrendDirection,
} from './radar.types';
import { EXCHANGE_FETCHERS } from './exchange-fetchers';

const CACHE_TTL_MS = 30_000;
const HOURS_PER_DAY = 24;
const DAYS_PER_YEAR = 365;
const DEFAULT_PERIODS_PER_DAY = 3;
const SECONDS_PER_DAY = 86_400;
const TREND_THRESHOLD = 0.10;

interface CachedResult {
  data: RadarPair[];
  expiresAt: number;
}

/** Scans all exchanges for funding rate spreads between coin pairs. */
@Injectable()
export class RadarService {
  private readonly logger = new Logger(RadarService.name);
  private cache: CachedResult | null = null;

  constructor(
    private readonly supabaseService: SupabaseService,
    private readonly exchangesService: ExchangesService,
  ) {}

  /** Get available exchange names from the registry. */
  getExchangeNames(): string[] {
    return this.exchangesService.getAllExchanges();
  }

  /** Scan all exchange pairs, apply filters, return sorted results. */
  async scanPairs(filters: RadarFilters): Promise<RadarPair[]> {
    const allPairs = await this.getCachedOrScan();
    return this.applyFilters(allPairs, filters);
  }

  private async getCachedOrScan(): Promise<RadarPair[]> {
    if (this.cache && this.cache.expiresAt > Date.now()) {
      return this.cache.data;
    }
    const data = await this.fetchAndBuildPairs();
    this.cache = { data, expiresAt: Date.now() + CACHE_TTL_MS };
    return data;
  }

  private async fetchAndBuildPairs(): Promise<RadarPair[]> {
    const exchangeNames = this.exchangesService.getAllExchanges();
    const fundingMap = await this.fetchAllFundingRates(exchangeNames);
    const lookup = this.buildLookup(fundingMap);
    const coinExchanges = this.groupByCoins(fundingMap);
    const pairs = this.buildPairs(coinExchanges, lookup);
    await this.enrichTrends(pairs);
    return pairs;
  }

  /** Fetch funding rates from all exchanges in parallel. */
  private async fetchAllFundingRates(
    exchangeNames: string[],
  ): Promise<Map<string, ExchangeFundingInfo[]>> {
    const results = new Map<string, ExchangeFundingInfo[]>();
    const settled = await Promise.allSettled(
      exchangeNames.map((name) => {
        const fetcher = EXCHANGE_FETCHERS[name];
        if (!fetcher) {
          this.logger.debug(`No bulk fetcher for ${name}, skipping`);
          return Promise.resolve([]);
        }
        return fetcher(this.logger);
      }),
    );
    settled.forEach((result, idx) => {
      const name = exchangeNames[idx];
      if (result.status === 'fulfilled' && result.value.length > 0) {
        results.set(name, result.value);
        this.logger.log(`${name}: ${result.value.length} funding rates`);
      } else if (result.status === 'rejected') {
        this.logger.warn(`Failed to fetch from ${name}: ${result.reason}`);
      }
    });
    return results;
  }

  private buildLookup(
    fundingMap: Map<string, ExchangeFundingInfo[]>,
  ): Map<string, ExchangeFundingInfo> {
    const lookup = new Map<string, ExchangeFundingInfo>();
    for (const [exchange, infos] of fundingMap) {
      for (const info of infos) lookup.set(`${exchange}:${info.coin}`, info);
    }
    return lookup;
  }

  private groupByCoins(
    fundingMap: Map<string, ExchangeFundingInfo[]>,
  ): Map<string, string[]> {
    const coinSets = new Map<string, Set<string>>();
    for (const [exchange, infos] of fundingMap) {
      for (const info of infos) {
        if (!coinSets.has(info.coin)) coinSets.set(info.coin, new Set());
        coinSets.get(info.coin)!.add(exchange);
      }
    }
    const result = new Map<string, string[]>();
    for (const [coin, exSet] of coinSets) {
      if (exSet.size >= 2) result.set(coin, Array.from(exSet));
    }
    return result;
  }

  /** Build all exchange-pair combinations and sort by spread. */
  private buildPairs(
    coinExchanges: Map<string, string[]>,
    lookup: Map<string, ExchangeFundingInfo>,
  ): RadarPair[] {
    const pairs: RadarPair[] = [];
    for (const [coin, exchanges] of coinExchanges) {
      for (let i = 0; i < exchanges.length; i++) {
        for (let j = i + 1; j < exchanges.length; j++) {
          const a = lookup.get(`${exchanges[i]}:${coin}`);
          const b = lookup.get(`${exchanges[j]}:${coin}`);
          if (!a || !b) continue;

          const spread = Math.abs(a.rate - b.rate);
          const avgInterval = (a.intervalHours + b.intervalHours) / 2;
          const periodsPerDay = avgInterval > 0
            ? HOURS_PER_DAY / avgInterval
            : DEFAULT_PERIODS_PER_DAY;

          pairs.push({
            coin,
            exchangeA: exchanges[i],
            exchangeB: exchanges[j],
            fundingA: a.rate,
            fundingB: b.rate,
            spread,
            spreadApr: spread * periodsPerDay * DAYS_PER_YEAR,
            intervalA: a.intervalHours,
            intervalB: b.intervalHours,
            nextFundingA: a.nextFundingTime,
            nextFundingB: b.nextFundingTime,
            trendDay: 'flat',
            trendWeek: 'flat',
          });
        }
      }
    }
    return pairs.sort((a, b) => b.spread - a.spread);
  }

  /** Enrich pairs with day/week trend from funding_history. */
  private async enrichTrends(pairs: RadarPair[]): Promise<void> {
    if (pairs.length === 0) return;

    try {
      if (!this.supabaseService.isInitialized()) return;

      const nowSec = Math.floor(Date.now() / 1000);
      const weekAgoSec = nowSec - 7 * SECONDS_PER_DAY;

      const supabase = this.supabaseService.getClient();
      const { data: rows, error } = await supabase
        .from('funding_history')
        .select('exchange, symbol, timestamp, funding_rate')
        .gte('timestamp', weekAgoSec)
        .order('timestamp', { ascending: true });

      if (error || !rows || rows.length === 0) return;

      // Build lookup: "exchange:COIN" -> array of { timestamp, rate }
      const history = new Map<string, { timestamp: number; rate: number }[]>();
      for (const row of rows as { exchange: string; symbol: string; timestamp: number; funding_rate: number }[]) {
        const coin = row.symbol.replace(/USDT$/i, '').toUpperCase();
        const key = `${row.exchange}:${coin}`;
        if (!history.has(key)) history.set(key, []);
        history.get(key)!.push({ timestamp: row.timestamp, rate: row.funding_rate });
      }

      const dayAgoSec = nowSec - SECONDS_PER_DAY;

      for (const pair of pairs) {
        const histA = history.get(`${pair.exchangeA}:${pair.coin}`) ?? [];
        const histB = history.get(`${pair.exchangeB}:${pair.coin}`) ?? [];
        if (histA.length === 0 || histB.length === 0) continue;

        pair.trendDay = this.computeTrend(histA, histB, pair.spread, dayAgoSec);
        pair.trendWeek = this.computeTrend(histA, histB, pair.spread, weekAgoSec);
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn(`Trend enrichment failed (fallback to flat): ${message}`);
    }
  }

  /** Compute trend by comparing current spread to historical average since cutoff. */
  private computeTrend(
    histA: { timestamp: number; rate: number }[],
    histB: { timestamp: number; rate: number }[],
    currentSpread: number,
    sinceSec: number,
  ): TrendDirection {
    const ratesA = histA.filter((h) => h.timestamp >= sinceSec);
    const ratesB = histB.filter((h) => h.timestamp >= sinceSec);
    if (ratesA.length === 0 || ratesB.length === 0) return 'flat';

    const avgA = ratesA.reduce((s, r) => s + r.rate, 0) / ratesA.length;
    const avgB = ratesB.reduce((s, r) => s + r.rate, 0) / ratesB.length;
    const avgSpread = Math.abs(avgA - avgB);

    if (avgSpread === 0) return currentSpread > 0 ? 'up' : 'flat';
    const ratio = (currentSpread - avgSpread) / avgSpread;

    if (ratio > TREND_THRESHOLD) return 'up';
    if (ratio < -TREND_THRESHOLD) return 'down';
    return 'flat';
  }

  private applyFilters(pairs: RadarPair[], f: RadarFilters): RadarPair[] {
    let r = pairs;
    if (f.minSpread !== undefined) r = r.filter((p) => p.spread >= f.minSpread!);
    if (f.maxSpread !== undefined) r = r.filter((p) => p.spread <= f.maxSpread!);
    if (f.exchanges && f.exchanges.length > 0) {
      const set = new Set(f.exchanges.map((e) => e.toLowerCase()));
      r = r.filter((p) => set.has(p.exchangeA.toLowerCase()) || set.has(p.exchangeB.toLowerCase()));
    }
    if (f.minFunding !== undefined) {
      r = r.filter((p) => Math.abs(p.fundingA) >= f.minFunding! || Math.abs(p.fundingB) >= f.minFunding!);
    }
    if (f.interval !== undefined) {
      r = r.filter((p) => p.intervalA === f.interval || p.intervalB === f.interval);
    }
    r = this.sortPairs(r, f.sortBy);
    if (f.limit !== undefined && f.limit > 0) r = r.slice(0, f.limit);
    return r;
  }

  private sortPairs(pairs: RadarPair[], sortBy?: string): RadarPair[] {
    const s = [...pairs];
    if (sortBy === 'apr') return s.sort((a, b) => b.spreadApr - a.spreadApr);
    if (sortBy === 'funding') {
      return s.sort((a, b) =>
        Math.max(Math.abs(b.fundingA), Math.abs(b.fundingB)) -
        Math.max(Math.abs(a.fundingA), Math.abs(a.fundingB)));
    }
    return s.sort((a, b) => b.spread - a.spread);
  }
}
