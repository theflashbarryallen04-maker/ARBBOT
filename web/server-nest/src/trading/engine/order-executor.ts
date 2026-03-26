import Decimal from 'decimal.js';
import { Logger } from '@nestjs/common';
import { AGGRESSIVE_OFFSET } from '../constants';
import { ChunkResult } from '../models/bot.interface';
import { CcxtExchange, NotifyCallback, StateCallback, sleep } from './types';
import { cancelAndVerify, createOrderWithTimeout, waitForFill } from './order-helpers';
import { FlattenFailedError, FlattenOccurred, OrderRecovery } from './order-recovery';

const ZERO = new Decimal('0');
const ONE = new Decimal('1');

/**
 * Places aggressive limit orders on two exchanges with leg-out protection.
 * Ported from src/connectors/executor.py.
 */
export class OrderExecutor {
  private readonly logger = new Logger(OrderExecutor.name);
  private readonly recovery: OrderRecovery;

  constructor(
    private readonly longEx: CcxtExchange,
    private readonly shortEx: CcxtExchange,
    private readonly symbol: string,
    notifyCallback: NotifyCallback | null = null,
    stateCallback: StateCallback | null = null,
  ) {
    this.recovery = new OrderRecovery(longEx, shortEx, symbol, notifyCallback, stateCallback);
  }

  /** Execute a chunk order on both exchanges. */
  async executeChunk(
    chunkSize: Decimal, longPrice: Decimal,
    shortPrice: Decimal, mode: string,
  ): Promise<ChunkResult> {
    const isOpen = mode === 'open';
    const lSide = isOpen ? 'buy' : 'sell';
    const sSide = isOpen ? 'sell' : 'buy';
    const lOrdP = isOpen
      ? longPrice.mul(ONE.plus(AGGRESSIVE_OFFSET))
      : longPrice.mul(ONE.minus(AGGRESSIVE_OFFSET));
    const sOrdP = isOpen
      ? shortPrice.mul(ONE.minus(AGGRESSIVE_OFFSET))
      : shortPrice.mul(ONE.plus(AGGRESSIVE_OFFSET));

    const lAmtD = new Decimal(this.longEx.amountToPrecision(this.symbol, chunkSize.toString()));
    const sAmtD = new Decimal(this.shortEx.amountToPrecision(this.symbol, chunkSize.toString()));
    const minAmt = Decimal.min(lAmtD, sAmtD);

    if (minAmt.lte(ZERO)) {
      this.logger.error(`Precision-adjusted amount zero: l=${lAmtD} s=${sAmtD}`);
      return { filled: '0', haltRequired: false, haltReason: null };
    }

    const lPF = parseFloat(this.longEx.priceToPrecision(this.symbol, lOrdP.toString()));
    const sPF = parseFloat(this.shortEx.priceToPrecision(this.symbol, sOrdP.toString()));
    const aF = minAmt.toNumber();

    this.logger.log(`Placing ${mode}: ${this.symbol} amt=${minAmt} lp=${lPF} sp=${sPF}`);

    const results = await Promise.allSettled([
      createOrderWithTimeout(this.longEx, this.symbol, lSide, aF, lPF),
      createOrderWithTimeout(this.shortEx, this.symbol, sSide, aF, sPF),
    ]);
    const lOrd = results[0].status === 'fulfilled' ? results[0].value : results[0].reason;
    const sOrd = results[1].status === 'fulfilled' ? results[1].value : results[1].reason;

    if (lOrd instanceof Error || sOrd instanceof Error) {
      return this.recovery.handlePlacementFailure(lOrd, sOrd, lSide, sSide);
    }

    const [lFill, sFill] = await Promise.all([
      this.fillAndCancel(this.longEx, String(lOrd['id']), lSide),
      this.fillAndCancel(this.shortEx, String(sOrd['id']), sSide),
    ]);

    if (lFill[1] && sFill[1]) {
      const filled = Decimal.min(lFill[0], sFill[0]);
      return { filled: filled.toString(), haltRequired: false, haltReason: null };
    }
    if (lFill[0].eq(ZERO) && sFill[0].eq(ZERO)) {
      return { filled: '0', haltRequired: false, haltReason: null };
    }

    try {
      const eq = await this.resolveUnevenFills(
        lOrd, sOrd, lFill, sFill, lSide, sSide, longPrice, shortPrice,
      );
      return { filled: eq.toString(), haltRequired: false, haltReason: null };
    } catch (err: unknown) {
      if (err instanceof FlattenOccurred) {
        return { filled: '0', haltRequired: true,
          haltReason: `Leg-out: flatten filled ${err.filled}. Manual review required.` };
      }
      if (err instanceof FlattenFailedError) {
        return { filled: '0', haltRequired: true,
          haltReason: 'Flatten failed. Manual intervention required!' };
      }
      throw err;
    }
  }

  private async fillAndCancel(
    ex: CcxtExchange, id: string, side: string,
  ): Promise<[Decimal, boolean]> {
    let [filled, complete] = await waitForFill(ex, id, this.symbol, this.logger);
    if (!complete) {
      await sleep(500);
      [filled, complete] = await cancelAndVerify(ex, id, side, this.symbol, this.logger);
    }
    return [filled, complete];
  }

  private async resolveUnevenFills(
    lOrd: Record<string, unknown>, sOrd: Record<string, unknown>,
    lFill: [Decimal, boolean], sFill: [Decimal, boolean],
    lSide: string, sSide: string,
    lPrice: Decimal, sPrice: Decimal,
  ): Promise<Decimal> {
    const lMore = lFill[0].gt(sFill[0]);
    const moreEx = lMore ? this.longEx : this.shortEx;
    const lessEx = lMore ? this.shortEx : this.longEx;
    const lessOrd = lMore ? sOrd : lOrd;
    const lessSide = lMore ? sSide : lSide;
    const lessPrice = lMore ? sPrice : lPrice;
    const moreFilled = lMore ? lFill[0] : sFill[0];
    let lessFilled = lMore ? sFill[0] : lFill[0];
    const lessComp = lMore ? sFill[1] : lFill[1];

    if (!lessComp) {
      const [fa] = await cancelAndVerify(lessEx, String(lessOrd['id']), lessSide, this.symbol, this.logger);
      await sleep(500);
      lessFilled = fa;
    }

    const diff = moreFilled.minus(lessFilled);
    if (diff.lte(ZERO)) return Decimal.min(moreFilled, lessFilled);

    if (lessFilled.eq(ZERO)) {
      // Full leg-out: one side has zero
      const filledMore = lMore;
      const fEx = filledMore ? this.longEx : this.shortEx;
      const fSide = filledMore ? lSide : sSide;
      const fAmt = moreFilled;
      const uEx = filledMore ? this.shortEx : this.longEx;
      const uOrd = filledMore ? sOrd : lOrd;
      const uSide = filledMore ? sSide : lSide;
      const uPrice = filledMore ? sPrice : lPrice;
      return this.recovery.handleLegOut(fEx, fSide, fAmt, uEx, String(uOrd['id']), uSide, uPrice);
    }

    return this.recovery.equalize(moreEx, lessEx, moreFilled, lessFilled, lessSide, lessPrice, diff);
  }
}
