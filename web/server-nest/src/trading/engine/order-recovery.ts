import Decimal from 'decimal.js';
import { Logger } from '@nestjs/common';
import { FLATTEN_MAX_RETRIES, RETRY_OFFSET } from '../constants';
import { ChunkResult } from '../models/bot.interface';
import { CcxtExchange, NotifyCallback, StateCallback, sleep } from './types';
import {
  cancelAndVerify, cancelSafe, createOrderWithTimeout,
  isMarginError, waitForFill,
} from './order-helpers';

const ZERO = new Decimal('0');
const ONE = new Decimal('1');

export class FlattenOccurred extends Error {
  constructor(public readonly filled: Decimal) {
    super(`Flatten occurred: filled=${filled.toString()}`);
  }
}

export class FlattenFailedError extends Error {
  constructor(message = 'Flatten failed') { super(message); }
}

/** Handles leg-out recovery: retry, equalize, flatten. */
export class OrderRecovery {
  private readonly logger = new Logger(OrderRecovery.name);

  constructor(
    private readonly longEx: CcxtExchange,
    private readonly shortEx: CcxtExchange,
    private readonly symbol: string,
    private readonly notifyFn: NotifyCallback | null,
    private readonly stateFn: StateCallback | null,
  ) {}

  /** Handle when one or both order placements failed. */
  async handlePlacementFailure(
    lRes: Record<string, unknown> | Error, sRes: Record<string, unknown> | Error,
    lSide: string, sSide: string,
  ): Promise<ChunkResult> {
    if (lRes instanceof Error && sRes instanceof Error) {
      await this.notify(`Both orders failed:\nLong: ${lRes.message}\nShort: ${sRes.message}`);
      if (isMarginError(lRes) && isMarginError(sRes)) {
        return { filled: '0', haltRequired: true, haltReason: 'Insufficient balance on both exchanges.' };
      }
      return { filled: '0', haltRequired: false, haltReason: null };
    }

    const [sucEx, sucOrd, sucSide, failEx] = lRes instanceof Error
      ? [this.shortEx, sRes as Record<string, unknown>, sSide, this.longEx]
      : [this.longEx, lRes as Record<string, unknown>, lSide, this.shortEx];

    const [filled] = await waitForFill(sucEx, String(sucOrd['id']), this.symbol, this.logger);
    if (filled.gt(ZERO)) {
      await this.notify(`Leg failed on ${failEx.id}. Flattening ${filled} on ${sucEx.id}.`);
      try { await this.flatten(sucEx, sucSide, filled); }
      catch (err: unknown) {
        if (err instanceof FlattenOccurred) {
          return { filled: '0', haltRequired: true, haltReason: `Flatten filled ${err.filled}. Review required.` };
        }
        return { filled: '0', haltRequired: true, haltReason: 'CRITICAL: Flatten failed!' };
      }
    } else {
      await cancelSafe(sucEx, String(sucOrd['id']), sucSide, this.symbol, this.logger);
    }
    return { filled: '0', haltRequired: false, haltReason: null };
  }

  /** Equalize uneven fills between exchanges. */
  async equalize(
    moreEx: CcxtExchange, lessEx: CcxtExchange,
    moreFilled: Decimal, lessFilled: Decimal,
    lessSide: string, lessPrice: Decimal, diff: Decimal,
  ): Promise<Decimal> {
    await this.notify(`Partial fill: equalizing ${diff} on ${lessEx.id}`);
    const eqPrice = lessSide === 'buy'
      ? lessPrice.mul(ONE.plus(RETRY_OFFSET))
      : lessPrice.mul(ONE.minus(RETRY_OFFSET));
    const dF = parseFloat(lessEx.amountToPrecision(this.symbol, diff.toString()));
    const eF = parseFloat(lessEx.priceToPrecision(this.symbol, eqPrice.toString()));

    try {
      const ord = await createOrderWithTimeout(lessEx, this.symbol, lessSide, dF, eF);
      const [fi, co] = await waitForFill(lessEx, String(ord['id']), this.symbol, this.logger);
      if (fi.gt(ZERO)) {
        if (!co) { await sleep(500); await cancelAndVerify(lessEx, String(ord['id']), lessSide, this.symbol, this.logger); }
        return Decimal.min(moreFilled, lessFilled.plus(fi));
      }
      await sleep(500);
      await cancelAndVerify(lessEx, String(ord['id']), lessSide, this.symbol, this.logger);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.error(`Equalization failed: ${lessEx.id}: ${msg}`);
    }

    await this.notify(`Equalization failed. Flattening ${diff} on ${moreEx.id}`);
    await this.flatten(moreEx, lessSide, diff);
    return lessFilled;
  }

  /** Handle when one leg filled but other has zero. */
  async handleLegOut(
    filledEx: CcxtExchange, filledSide: string, filledAmt: Decimal,
    unfEx: CcxtExchange, unfOrdId: string, unfSide: string, unfPrice: Decimal,
  ): Promise<Decimal> {
    await cancelAndVerify(unfEx, unfOrdId, unfSide, this.symbol, this.logger);
    const retryFi = await this.retryWider(unfEx, unfSide, unfPrice, filledAmt);
    if (retryFi !== null && retryFi.gt(ZERO)) return Decimal.min(filledAmt, retryFi);
    await this.flatten(filledEx, filledSide, filledAmt);
    return ZERO;
  }

  /** Retry order with wider offset. Fetches fresh price instead of using stale refPrice. */
  async retryWider(
    ex: CcxtExchange, side: string, _refPrice: Decimal, amount: Decimal,
  ): Promise<Decimal | null> {
    // Fetch current market price — refPrice may be stale after failed leg
    let currentPrice: Decimal;
    try {
      const ticker = await ex.fetchTicker(this.symbol);
      currentPrice = new Decimal(String(ticker['last'] ?? '0'));
      if (currentPrice.lte(ZERO)) {
        this.logger.error(`Invalid ticker price from ${ex.id}: ${currentPrice}`);
        return null;
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.error(`Failed to fetch fresh price for retry on ${ex.id}: ${msg}`);
      return null;
    }
    const price = side === 'buy' ? currentPrice.mul(ONE.plus(RETRY_OFFSET)) : currentPrice.mul(ONE.minus(RETRY_OFFSET));
    const aF = parseFloat(ex.amountToPrecision(this.symbol, amount.toString()));
    const pF = parseFloat(ex.priceToPrecision(this.symbol, price.toString()));
    try {
      const order = await createOrderWithTimeout(ex, this.symbol, side, aF, pF);
      const [filled, complete] = await waitForFill(ex, String(order['id']), this.symbol, this.logger);
      if (filled.gt(ZERO)) {
        if (!complete) await cancelSafe(ex, String(order['id']), side, this.symbol, this.logger);
        return filled;
      }
      await sleep(500);
      await cancelAndVerify(ex, String(order['id']), side, this.symbol, this.logger);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.error(`Retry failed: ${ex.id} ${side}: ${msg}`);
    }
    return null;
  }

  /** Flatten: close filled leg. Always throws FlattenOccurred or FlattenFailedError. */
  async flatten(ex: CcxtExchange, side: string, amount: Decimal): Promise<never> {
    const opp = side === 'buy' ? 'sell' : 'buy';
    this.logger.warn(`FLATTEN: ${ex.id} ${side} ${amount} -> ${opp}`);
    await this.notify(`LEG-OUT: Flattening ${amount} on ${ex.id} (${opp.toUpperCase()})`);

    try {
      const ticker = await ex.fetchTicker(this.symbol);
      const last = new Decimal(String(ticker['last']));
      const price = opp === 'buy' ? last.mul(ONE.plus(RETRY_OFFSET)) : last.mul(ONE.minus(RETRY_OFFSET));
      const aF = parseFloat(ex.amountToPrecision(this.symbol, amount.toString()));
      const pF = parseFloat(ex.priceToPrecision(this.symbol, price.toString()));

      if (this.stateFn) await this.stateFn(null, ex.id);
      const order = await createOrderWithTimeout(ex, this.symbol, opp, aF, pF);
      let lastId = String(order['id']);
      if (this.stateFn) await this.stateFn(lastId, ex.id);

      const [filled] = await waitForFill(ex, lastId, this.symbol, this.logger);
      if (filled.gt(ZERO)) throw new FlattenOccurred(filled);

      for (let i = 0; i < FLATTEN_MAX_RETRIES; i++) {
        await sleep(500);
        await cancelAndVerify(ex, lastId, opp, this.symbol, this.logger);
        // Re-fetch ticker on each retry — price may have moved significantly
        const retryTicker = await ex.fetchTicker(this.symbol);
        const retryLast = new Decimal(String(retryTicker['last'] ?? '0'));
        const retryPrice = opp === 'buy'
          ? retryLast.mul(ONE.plus(RETRY_OFFSET))
          : retryLast.mul(ONE.minus(RETRY_OFFSET));
        const retryPF = parseFloat(ex.priceToPrecision(this.symbol, retryPrice.toString()));
        const retry = await createOrderWithTimeout(ex, this.symbol, opp, aF, retryPF);
        lastId = String(retry['id']);
        if (this.stateFn) await this.stateFn(lastId, ex.id);
        const [rf] = await waitForFill(ex, lastId, this.symbol, this.logger);
        if (rf.gt(ZERO)) throw new FlattenOccurred(rf);
      }

      await sleep(500);
      await cancelAndVerify(ex, lastId, opp, this.symbol, this.logger);
      await this.notify(`FLATTEN FAILED on ${ex.id}: all attempts zero fill.`);
      throw new FlattenFailedError();
    } catch (err: unknown) {
      if (err instanceof FlattenOccurred || err instanceof FlattenFailedError) throw err;
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.error(`FLATTEN ERROR: ${ex.id}: ${msg}`);
      await this.notify(`FLATTEN FAILED on ${ex.id}: ${msg}`);
      throw new FlattenFailedError(msg);
    }
  }

  private async notify(message: string): Promise<void> {
    if (!this.notifyFn) return;
    try { await this.notifyFn(message); }
    catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn(`notify failed: ${msg}`);
    }
  }
}
