import { Action, MarketType } from '../exchanges/exchange.interface';

/** Per-client state tracked by the gateway. */
export interface ClientState {
  ws: import('ws').WebSocket;
  userId: string | null;
  setupId: number | null;
  username: string | null;
  /** Cached setup row to avoid repeated DB queries on every tick. */
  cachedSetup: Record<string, unknown> | null;
}

/** Live price snapshot for a subscription key. */
export interface PriceState {
  bid: number;
  ask: number;
  updatedAt: number;
}

/** Active symbol subscription with its price feed and listeners. */
export interface SymbolSub {
  exchange: string;
  symbol: string;
  type: MarketType;
  unsubscribeFn: () => void;
  price: PriceState;
  clients: Set<import('ws').WebSocket>;
}

/** Build a unique key for exchange:symbol:type subscription. */
export function subKey(exchange: string, symbol: string, type: string): string {
  return `${exchange}:${symbol}:${type}`;
}

/** Derive market type from action string. */
export function marketTypeFromAction(action: string): MarketType {
  return action === 'spot-buy' || action === 'spot-sell' ? 'spot' : 'futures';
}

/** Compute entry spread: (short_bid - long_ask) / avg * 100. */
export function computeSpread(
  actionA: Action, actionB: Action,
  bidA: number, askA: number, bidB: number, askB: number,
): number {
  const aIsLong = actionA === 'spot-buy' || actionA === 'long';
  const longAsk = aIsLong ? askA : askB;
  const shortBid = aIsLong ? bidB : bidA;
  const avg = (shortBid + longAsk) / 2;
  if (avg === 0) return 0;
  return ((shortBid - longAsk) / avg) * 100;
}

/** Compute exit spread: (long_bid - short_ask) / avg * 100. */
export function computeExitSpread(
  actionA: Action, actionB: Action,
  bidA: number, askA: number, bidB: number, askB: number,
): number {
  const aIsLong = actionA === 'spot-buy' || actionA === 'long';
  const longBid = aIsLong ? bidA : bidB;
  const shortAsk = aIsLong ? askB : askA;
  const avg = (longBid + shortAsk) / 2;
  if (avg === 0) return 0;
  return ((longBid - shortAsk) / avg) * 100;
}
