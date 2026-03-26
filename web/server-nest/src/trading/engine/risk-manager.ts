import Decimal from 'decimal.js';
import { Logger } from '@nestjs/common';
import {
  CLOSE_ZERO_FILL_CIRCUIT_BREAKER,
  DEFAULT_MIN_MARGIN,
  HEALTH_CHECK_TIMEOUT,
  OPEN_ZERO_FILL_CIRCUIT_BREAKER,
} from '../constants';
import { CcxtExchange, NotifyCallback } from './types';

/** TTL in ms for exchange health cache. */
const HEALTH_CACHE_TTL_MS = 10_000;
/** TTL in ms for balance cache. */
const BALANCE_CACHE_TTL_MS = 5_000;

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

/**
 * Pre-trade validation and circuit breaker logic.
 * Ported from src/risk/risk_manager.py.
 */
export class RiskManager {
  private readonly logger = new Logger(RiskManager.name);
  private consecutiveZeroOpen = 0;
  private consecutiveZeroClose = 0;
  private readonly healthCache = new Map<string, CacheEntry<boolean>>();
  private readonly balanceCache = new Map<string, CacheEntry<Decimal>>();

  constructor(
    private readonly longExchange: CcxtExchange,
    private readonly shortExchange: CcxtExchange,
    private readonly symbol: string,
    private readonly notifyCallback: NotifyCallback | null = null,
  ) {}

  /** Run all pre-trade checks. Returns [approved, reason]. */
  async preTradeCheck(
    chunkSize?: Decimal,
    leverage?: number,
  ): Promise<[boolean, string | null]> {
    const [healthOk, healthReason] = await this.checkExchangeHealth();
    if (!healthOk) return [false, healthReason];

    // If chunkSize provided, check that both exchanges have enough margin for this specific trade
    if (chunkSize && leverage && leverage > 0) {
      const requiredMargin = chunkSize.div(leverage);
      const [sizeOk, sizeReason] = await this.checkAvailableMargin(requiredMargin);
      if (!sizeOk) return [false, sizeReason];
    } else {
      const [marginOk, marginReason] = await this.checkAvailableMargin();
      if (!marginOk) return [false, marginReason];
    }

    return [true, null];
  }

  /** Ping both exchanges via fetchTicker (cached for 10s). */
  async checkExchangeHealth(): Promise<[boolean, string | null]> {
    const now = Date.now();
    for (const ex of [this.longExchange, this.shortExchange]) {
      const cached = this.healthCache.get(ex.id);
      if (cached && now < cached.expiresAt) {
        if (!cached.value) {
          return [false, `Exchange ${ex.id} health check failed (cached)`];
        }
        continue;
      }

      try {
        await Promise.race([
          ex.fetchTicker(this.symbol),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('timeout')), HEALTH_CHECK_TIMEOUT),
          ),
        ]);
        this.healthCache.set(ex.id, { value: true, expiresAt: now + HEALTH_CACHE_TTL_MS });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        const reason = `Exchange ${ex.id} health check failed: ${msg}`;
        this.logger.error(reason);
        this.healthCache.set(ex.id, { value: false, expiresAt: now + HEALTH_CACHE_TTL_MS });
        return [false, reason];
      }
    }
    return [true, null];
  }

  /** Check both exchanges have sufficient USDT margin (cached for 5s). */
  async checkAvailableMargin(
    minMargin: Decimal = DEFAULT_MIN_MARGIN,
  ): Promise<[boolean, string | null]> {
    const now = Date.now();
    for (const ex of [this.longExchange, this.shortExchange]) {
      let free: Decimal;

      const cached = this.balanceCache.get(ex.id);
      if (cached && now < cached.expiresAt) {
        free = cached.value;
      } else {
        try {
          const balance = await ex.fetchBalance();
          const usdtInfo = (balance['USDT'] ?? {}) as Record<string, unknown>;
          free = new Decimal(String(usdtInfo['free'] ?? '0'));
          this.balanceCache.set(ex.id, { value: free, expiresAt: now + BALANCE_CACHE_TTL_MS });
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err);
          const reason = `Balance check failed on ${ex.id}: ${msg}`;
          this.logger.error(reason);
          return [false, reason];
        }
      }

      if (free.lt(minMargin)) {
        const reason = `Insufficient margin on ${ex.id}: ${free} USDT (min: ${minMargin})`;
        this.logger.warn(reason);
        return [false, reason];
      }
    }
    return [true, null];
  }

  /** Record fill result and check circuit breaker. */
  async recordFill(filled: Decimal, mode: string): Promise<[boolean, string | null]> {
    if (mode === 'close') {
      if (filled.gt(0)) {
        this.consecutiveZeroClose = 0;
      } else {
        this.consecutiveZeroClose += 1;
        if (this.consecutiveZeroClose >= CLOSE_ZERO_FILL_CIRCUIT_BREAKER) {
          const reason = `Close: ${this.consecutiveZeroClose} consecutive zero-fills`;
          this.logger.error(`Circuit breaker: ${reason}`);
          await this.notify(reason);
          return [false, reason];
        }
      }
    } else {
      if (filled.gt(0)) {
        this.consecutiveZeroOpen = 0;
      } else {
        this.consecutiveZeroOpen += 1;
        if (this.consecutiveZeroOpen >= OPEN_ZERO_FILL_CIRCUIT_BREAKER) {
          const reason = `${this.consecutiveZeroOpen} consecutive zero fills (open)`;
          this.logger.error(`Circuit breaker: ${reason}`);
          await this.notify(reason);
          return [false, reason];
        }
      }
    }
    return [true, null];
  }

  /** Reset all counters and caches. */
  reset(): void {
    this.consecutiveZeroOpen = 0;
    this.consecutiveZeroClose = 0;
    this.healthCache.clear();
    this.balanceCache.clear();
  }

  private async notify(message: string): Promise<void> {
    if (!this.notifyCallback) return;
    try {
      await this.notifyCallback(`RISK: ${message}`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn(`RiskManager notify failed: ${msg}`);
    }
  }
}
