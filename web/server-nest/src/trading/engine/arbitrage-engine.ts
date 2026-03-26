import Decimal from 'decimal.js';
import { Logger } from '@nestjs/common';
import { BotMode, BotStatus } from '../models/bot.interface';
import { OrderExecutor } from './order-executor';
import { RiskManager } from './risk-manager';
import { CcxtExchange, LogCallback, ProgressCallback, sleep } from './types';
import { MIN_MINUTES_BEFORE_FUNDING } from '../constants';

const ZERO = new Decimal('0');

export interface EngineConfig {
  botId: string;
  symbol: string;
  mode: BotMode;
  totalSize: Decimal;
  chunkSize: Decimal;
  targetSpread: Decimal;
  leverage: number;
}

/** Core arbitrage engine. Monitors spread, triggers chunk execution. Ported from arbitrage.py. */
export class ArbitrageEngine {
  private readonly logger = new Logger(ArbitrageEngine.name);
  private executor: OrderExecutor | null = null;
  private riskManager: RiskManager;
  private filledTotal = ZERO;
  private status: BotStatus = BotStatus.STOPPED;
  private stopRequested = false;
  private executing = false;
  private longPrice: Decimal | null = null;
  private shortPrice: Decimal | null = null;

  constructor(
    private readonly longEx: CcxtExchange,
    private readonly shortEx: CcxtExchange,
    private readonly config: EngineConfig,
    private readonly logCallback: LogCallback | null = null,
    private readonly progressCallback: ProgressCallback | null = null,
  ) {
    this.riskManager = new RiskManager(
      longEx, shortEx, config.symbol,
      logCallback ? (msg) => logCallback(config.botId, 'warn', msg) : null,
    );
  }

  /** Start the engine. */
  async start(): Promise<void> {
    await this.setupExchanges();
    this.executor = new OrderExecutor(
      this.longEx, this.shortEx, this.config.symbol,
      this.logCallback ? (msg) => this.log('info', msg) : null,
    );
    this.status = BotStatus.RUNNING;
    this.stopRequested = false;
    this.filledTotal = ZERO;
    await this.log('info',
      `Engine started: ${this.config.mode} ${this.config.symbol} ` +
      `total=${this.config.totalSize} chunk=${this.config.chunkSize} spread=${this.config.targetSpread}%`,
    );
    this.emitProgress();
    await this.runLoop();
  }

  /** Stop the engine gracefully. */
  async stop(): Promise<void> {
    this.stopRequested = true;
    let waitCount = 0;
    while (this.executing && waitCount < 300) {
      await sleep(100);
      waitCount++;
    }
    this.status = BotStatus.STOPPED;
    await this.log('info', 'Engine stopped.');
    this.emitProgress();
  }

  getStatus(): BotStatus { return this.status; }
  getFilledTotal(): Decimal { return this.filledTotal; }
  getSpread(): Decimal | null {
    if (!this.longPrice || !this.shortPrice || this.longPrice.eq(ZERO)) return null;
    return this.shortPrice.minus(this.longPrice).div(this.longPrice).mul(new Decimal('100'));
  }
  private async setupExchanges(): Promise<void> {
    for (const ex of [this.longEx, this.shortEx]) {
      try {
        if (ex.id === 'phemex') {
          await ex.setLeverage(-1, this.config.symbol);
          try { await ex.setPositionMode(false, this.config.symbol); } catch { /* ok */ }
        } else {
          try { await ex.setMarginMode('cross', this.config.symbol); } catch { /* ok */ }
          await ex.setLeverage(this.config.leverage, this.config.symbol);
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        if (/not modified|no change|already/i.test(msg)) continue;
        throw new Error(`Cannot configure ${ex.id}: ${msg}`);
      }
    }
  }

  private async runLoop(): Promise<void> {
    await this.waitForPrices();
    if (this.stopRequested) return;

    if (this.config.mode === BotMode.CLOSE) {
      await this.runCloseLoop();
    } else if (this.config.mode === BotMode.DUAL) {
      await this.runDualLoop();
    } else {
      await this.runOpenLoop();
    }
  }

  /**
   * Dual mode: first run open loop until totalSize is filled,
   * then automatically switch to close loop to unwind the position.
   */
  private async runDualLoop(): Promise<void> {
    await this.log('info', 'Dual mode: starting open phase');
    await this.runOpenLoop();

    // If user requested stop or engine halted with error — do not proceed to close
    if (this.stopRequested || this.status === BotStatus.ERROR) return;

    // Open phase sets status to STOPPED via complete() — restore to RUNNING for close phase
    this.status = BotStatus.RUNNING;
    this.filledTotal = ZERO;
    await this.log('info', 'Dual mode: open phase complete, switching to close phase');
    this.emitProgress();
    await this.runCloseLoop();
  }
  private async waitForPrices(): Promise<void> {
    await this.log('info', 'Waiting for price data...');
    const deadline = Date.now() + 20_000;
    while (!this.stopRequested) {
      await this.refreshPrices();
      if (this.longPrice !== null && this.shortPrice !== null) return;
      if (Date.now() >= deadline) {
        this.status = BotStatus.ERROR;
        await this.log('error', 'Price feed timeout after 20s');
        this.emitProgress();
        return;
      }
      await sleep(1000);
    }
  }

  private async refreshPrices(): Promise<void> {
    try {
      const [lt, st] = await Promise.all([
        this.longEx.fetchTicker(this.config.symbol),
        this.shortEx.fetchTicker(this.config.symbol),
      ]);
      this.longPrice = new Decimal(String(lt['last'] ?? '0'));
      this.shortPrice = new Decimal(String(st['last'] ?? '0'));
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn(`Price refresh error: ${msg}`);
    }
  }

  private async runOpenLoop(): Promise<void> {
    while (!this.stopRequested && this.status === BotStatus.RUNNING) {
      try {
        await this.refreshPrices();
        await this.checkAndExecuteOpen();
        if (this.stopRequested) break;
        await sleep(2000);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        await this.log('error', `Open loop error: ${msg}`);
        await sleep(1000);
      }
    }
  }

  private async runCloseLoop(): Promise<void> {
    while (!this.stopRequested && this.status === BotStatus.RUNNING) {
      try {
        const remaining = this.config.totalSize.minus(this.filledTotal);
        if (remaining.lte(ZERO)) { await this.complete('close'); return; }
        if (this.executing) { await sleep(500); continue; }
        await this.refreshPrices();

        // Pre-trade check MUST pass before execution (L-001, D-001)
        try {
          const [ok, reason] = await this.riskManager.preTradeCheck(this.config.chunkSize, this.config.leverage);
          if (!ok) {
            await this.log('warn', `Pre-trade check failed: ${reason}`);
            await sleep(1000);
            continue;
          }
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err);
          this.logger.error(`Pre-trade check error: ${msg}`);
          await sleep(1000);
          continue;
        }

        this.executing = true;
        try { await this.executeChunk('close', remaining); }
        finally { this.executing = false; }
        if (this.stopRequested) break;
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        await this.log('error', `Close loop error: ${msg}`);
        await sleep(1000);
      }
    }
  }

  private async checkAndExecuteOpen(): Promise<void> {
    if (this.executing) return;
    const spread = this.getSpread();
    if (spread === null) return;
    const remaining = this.config.totalSize.minus(this.filledTotal);
    if (remaining.lte(ZERO)) { await this.complete('open'); return; }
    if (spread.lt(this.config.targetSpread.neg())) return;

    // Pre-trade check MUST pass (L-001, D-001)
    try {
      const [ok, reason] = await this.riskManager.preTradeCheck(this.config.chunkSize, this.config.leverage);
      if (!ok) { await this.log('warn', `Pre-trade check failed: ${reason}`); return; }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.error(`Pre-trade check error: ${msg}`);
      return;
    }

    // Check time until next funding period — skip entry if too close
    if (await this.isTooCloseToFunding()) {
      await this.log('info', `Skipping entry: less than ${MIN_MINUTES_BEFORE_FUNDING} min until funding`);
      return;
    }

    this.executing = true;
    try {
      await this.log('info', `Spread: ${spread.toFixed(4)}% (target: ${this.config.targetSpread}%)`);
      await this.executeChunk('open', remaining);
    } finally { this.executing = false; }
  }

  private async executeChunk(mode: string, remaining: Decimal): Promise<void> {
    if (!this.executor || !this.longPrice || !this.shortPrice) return;
    const chunk = Decimal.min(this.config.chunkSize, remaining);
    const result = await this.executor.executeChunk(chunk, this.longPrice, this.shortPrice, mode);

    if (result.haltRequired) { await this.halt(result.haltReason ?? 'Unknown'); return; }

    const filled = new Decimal(result.filled);
    if (filled.gt(ZERO)) {
      this.filledTotal = this.filledTotal.plus(filled);
      const pct = this.config.totalSize.gt(ZERO)
        ? this.filledTotal.div(this.config.totalSize).mul(new Decimal('100')) : ZERO;
      await this.log('info',
        `${mode === 'open' ? 'Opened' : 'Closed'}: ${filled} | ${this.filledTotal}/${this.config.totalSize} (${pct.toFixed(1)}%)`,
      );
      this.emitProgress();
    }

    const [ok, reason] = await this.riskManager.recordFill(filled, mode);
    if (!ok) await this.halt(reason ?? 'Circuit breaker');
  }

  private async halt(reason: string): Promise<void> {
    this.status = BotStatus.ERROR;
    await this.log('error', `ENGINE HALTED: ${reason}`);
    this.emitProgress();
  }

  private async complete(mode: string): Promise<void> {
    this.status = BotStatus.STOPPED;
    await this.log('info', mode === 'open'
      ? `Complete! Total filled: ${this.filledTotal}`
      : `Close complete! Total: ${this.filledTotal}`);
    this.emitProgress();
  }

  /** Notify listeners about current progress (status, filled, spread). */
  private emitProgress(): void {
    if (!this.progressCallback) return;
    const spread = this.getSpread();
    this.progressCallback({
      botId: this.config.botId,
      status: this.status,
      filledSize: this.filledTotal.toString(),
      currentSpread: spread !== null ? spread.toFixed(4) : null,
    });
  }

  /**
   * Check if the next funding period is too close to safely open a position.
   * Returns true if less than MIN_MINUTES_BEFORE_FUNDING minutes remain.
   */
  private async isTooCloseToFunding(): Promise<boolean> {
    try {
      const rate = await this.longEx.fetchFundingRate(this.config.symbol);
      const nextTs = rate['fundingTimestamp'] as number | undefined;
      if (!nextTs) return false; // Can't determine — allow entry
      const minutesUntilFunding = (nextTs - Date.now()) / 60_000;
      return minutesUntilFunding >= 0 && minutesUntilFunding < MIN_MINUTES_BEFORE_FUNDING;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn(`Failed to check funding time: ${msg}`);
      return false; // On error, allow entry rather than blocking indefinitely
    }
  }

  private async log(level: string, message: string): Promise<void> {
    if (level === 'error') this.logger.error(message);
    else if (level === 'warn') this.logger.warn(message);
    else this.logger.log(message);
    if (this.logCallback) {
      try { await this.logCallback(this.config.botId, level, message); } catch { /* ok */ }
    }
  }
}
