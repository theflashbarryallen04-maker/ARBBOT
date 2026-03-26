/** Market type for exchange operations. */
export type MarketType = 'spot' | 'futures';

/** Action type for trading operations. */
export type Action = 'spot-buy' | 'spot-sell' | 'long' | 'short';

/** Real-time price update from WebSocket. */
// TODO: migrate bid/ask to string for Decimal precision in financial calculations
export interface PriceUpdate {
  bid: number;
  ask: number;
}

/** Funding rate update from WebSocket or REST polling. */
// TODO: migrate rate to string for Decimal precision in financial calculations
export interface FundingUpdate {
  rate: number;
  nextTime: number;
}

/** Historical funding rate data point. */
export interface FundingPoint {
  timestamp: number;
  rate: number;
  nextTime: number;
}

/** Kline (candlestick) data point. */
export interface KlinePoint {
  time: number;
  close: number;
}

/** Exchange adapter interface — read-only operations for price/funding/kline data. */
export interface ExchangeAdapter {
  /** Exchange display name. */
  readonly name: string;

  /** Supported market types for this exchange. */
  readonly supportedTypes: MarketType[];

  /** Check if a coin symbol exists on spot and/or futures markets. */
  checkSymbol(coin: string): Promise<{ spot: boolean; futures: boolean }>;

  /** Subscribe to real-time price updates. Returns unsubscribe function. */
  subscribePrice(
    symbol: string,
    type: MarketType,
    callback: (update: PriceUpdate) => void,
  ): () => void;

  /** Subscribe to funding rate updates. Returns unsubscribe function. */
  subscribeFunding(
    symbol: string,
    callback: (update: FundingUpdate) => void,
  ): () => void;

  /** Get historical funding rate data since a given unix timestamp. */
  getFundingHistory(symbol: string, since: number): Promise<FundingPoint[]>;

  /** Get kline (candlestick) data since a given unix timestamp. Optional. */
  getKlines?(
    coin: string,
    type: MarketType,
    since: number,
  ): Promise<KlinePoint[]>;
}
