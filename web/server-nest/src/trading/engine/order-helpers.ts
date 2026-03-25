import Decimal from 'decimal.js';
import { Logger } from '@nestjs/common';
import {
  CANCEL_VERIFY_ATTEMPTS,
  CANCEL_VERIFY_DELAY,
  ORDER_TIMEOUT,
} from '../constants';
import { CcxtExchange, sleep } from './types';

const ZERO = new Decimal('0');

/** Wait for order to fill. Returns [filled_amount, fully_complete]. */
export async function waitForFill(
  exchange: CcxtExchange,
  orderId: string,
  symbol: string,
  logger: Logger,
): Promise<[Decimal, boolean]> {
  const deadline = Date.now() + ORDER_TIMEOUT * 1000;
  const params = { acknowledged: true };

  while (Date.now() < deadline) {
    try {
      const order = await exchange.fetchOrder(orderId, symbol, params);
      const filled = new Decimal(String(order['filled'] ?? '0'));
      if (order['status'] === 'closed') return [filled, true];
      if (order['status'] === 'canceled') return [filled, false];
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      logger.warn(`fetch_order error: ${orderId} on ${exchange.id}: ${msg}`);
    }
    await sleep(300);
  }

  try {
    const order = await exchange.fetchOrder(orderId, symbol, params);
    const filled = new Decimal(String(order['filled'] ?? '0'));
    return [filled, order['status'] === 'closed'];
  } catch {
    return [ZERO, false];
  }
}

/** Cancel order and poll until confirmed. Returns [filled, confirmed]. */
export async function cancelAndVerify(
  exchange: CcxtExchange,
  orderId: string,
  side: string,
  symbol: string,
  logger: Logger,
): Promise<[Decimal, boolean]> {
  await cancelSafe(exchange, orderId, side, symbol, logger);

  for (let i = 0; i < CANCEL_VERIFY_ATTEMPTS; i++) {
    await sleep(CANCEL_VERIFY_DELAY);
    try {
      const order = await exchange.fetchOrder(orderId, symbol, { acknowledged: true });
      const filled = new Decimal(String(order['filled'] ?? '0'));
      const status = String(order['status']);
      if (['cancelled', 'canceled', 'closed'].includes(status)) {
        return [filled, true];
      }
      if (['open', 'partial'].includes(status)) {
        await cancelSafe(exchange, orderId, side, symbol, logger);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      logger.warn(`cancel_verify error: ${orderId} on ${exchange.id}: ${msg}`);
    }
  }

  try {
    const order = await exchange.fetchOrder(orderId, symbol, { acknowledged: true });
    return [new Decimal(String(order['filled'] ?? '0')), false];
  } catch {
    return [ZERO, false];
  }
}

/** Best-effort cancel. Logs errors but does not throw. */
export async function cancelSafe(
  exchange: CcxtExchange,
  orderId: string,
  side: string,
  symbol: string,
  logger: Logger,
): Promise<void> {
  try {
    if (exchange.id === 'phemex') {
      await exchange.cancelOrder(orderId, symbol, {
        posSide: side === 'buy' ? 'Long' : 'Short',
      });
    } else {
      await exchange.cancelOrder(orderId, symbol);
    }
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    const lower = msg.toLowerCase();
    if (lower.includes('already') || lower.includes('filled') || lower.includes('not found')) {
      return;
    }
    logger.warn(`cancel_safe error: ${orderId} on ${exchange.id}: ${msg}`);
  }
}

/** Create limit order with timeout. */
export async function createOrderWithTimeout(
  exchange: CcxtExchange,
  symbol: string,
  side: string,
  amount: number,
  price: number,
): Promise<Record<string, unknown>> {
  const timeoutMs = ORDER_TIMEOUT * 2 * 1000;
  return Promise.race([
    exchange.createOrder(symbol, 'limit', side, amount, price),
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error(`Order timeout on ${exchange.id}`)), timeoutMs),
    ),
  ]);
}

/** Check if an exception indicates insufficient margin. */
export function isMarginError(err: Error): boolean {
  const msg = err.message;
  const codes = ['110007', '110012', '110014', '110006', '11001'];
  for (const code of codes) {
    if (msg.includes(code)) return true;
  }
  const markers = [
    'TE_NO_ENOUGH_AVAILABLE_BALANCE', 'insufficient margin',
    'not enough margin', 'Insufficient balance',
    'Available balance is insufficient', 'Insufficient available balance',
    'ReduceOnly',
  ];
  const lower = msg.toLowerCase();
  return markers.some((m) => lower.includes(m.toLowerCase()));
}
