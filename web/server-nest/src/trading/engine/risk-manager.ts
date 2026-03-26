import Decimal from 'decimal.js';
import { Logger } from '@nestjs/common';
import {
  CLOSE_ZERO_FILL_CIRCUIT_BREAKER,
  DEFAULT_MIN_MARGIN,
  HEALTH_CHECK_TIMEOUT,
  OPEN_ZERO_FILL_CIRCUIT_BREAKER,
} from '../constants';
import { CcxtExchange, NotifyCallback } from './types';

/**
 * Pre-trade validation and circuit breaker logic.
 * Ported from src/risk/risk_manager.py.
 */
export class RiskManager {
  private readonly logger = new Logger(RiskManager.name);
  private consecutiveZeroOpen = 0;
  private consecutiveZeroClose = 0;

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

  /** Ping both exchanges via fetchTicker. */
  async checkExchangeHealth(): Promise<[boolean, string | null]> {
    for (const ex of [this.longExchange, this.shortExchange]) {
      try {
        await Promise.race([
          ex.fetchTicker(this.symbol),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('timeout')), HEALTH_CHECK_TIMEOUT),
          ),
        ]);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        const reason = `Exchange ${ex.id} health check failed: ${msg}`;
        this.logger.error(reason);
        return [false, reason];
      }
    }
    return [true, null];
  }

  /** Check both exchanges have sufficient USDT margin. */
  async checkAvailableMargin(
    minMargin: Decimal = DEFAULT_MIN_MARGIN,
  ): Promise<[boolean, string | null]> {
    for (const ex of [this.longExchange, this.shortExchange]) {
      try {
        const balance = await ex.fetchBalance();
        const usdtInfo = (balance['USDT'] ?? {}) as Record<string, unknown>;
        const free = new Decimal(String(usdtInfo['free'] ?? '0'));
        if (free.lt(minMargin)) {
          const reason = `Insufficient margin on ${ex.id}: ${free} USDT (min: ${minMargin})`;
          this.logger.warn(reason);
          return [false, reason];
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        const reason = `Balance check failed on ${ex.id}: ${msg}`;
        this.logger.error(reason);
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

  /** Reset all counters. */
  reset(): void {
    this.consecutiveZeroOpen = 0;
    this.consecutiveZeroClose = 0;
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
