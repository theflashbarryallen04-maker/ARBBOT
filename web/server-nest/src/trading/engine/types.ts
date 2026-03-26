/** CCXT exchange interface used by the trading engine. */
export type CcxtExchange = {
  id: string;
  setLeverage: (leverage: number, symbol: string) => Promise<unknown>;
  setMarginMode: (mode: string, symbol: string) => Promise<unknown>;
  setPositionMode: (hedged: boolean, symbol: string) => Promise<unknown>;
  fetchTicker: (symbol: string) => Promise<Record<string, unknown>>;
  fetchFundingRate: (symbol: string) => Promise<Record<string, unknown>>;
  fetchBalance: () => Promise<Record<string, Record<string, unknown>>>;
  createOrder: (
    symbol: string, type: string, side: string,
    amount: number, price: number,
  ) => Promise<Record<string, unknown>>;
  fetchOrder: (
    id: string, symbol: string, params?: Record<string, unknown>,
  ) => Promise<Record<string, unknown>>;
  cancelOrder: (
    id: string, symbol: string, params?: Record<string, unknown>,
  ) => Promise<unknown>;
  amountToPrecision: (symbol: string, amount: string) => string;
  priceToPrecision: (symbol: string, price: string) => string;
};

export type NotifyCallback = (message: string) => Promise<void>;
export type StateCallback = (orderId: string | null, exchangeId: string) => Promise<void>;
export type LogCallback = (botId: string, level: string, message: string) => Promise<void>;

/** Callback fired after each chunk execution with progress data. */
export interface ProgressUpdate {
  botId: string;
  status: string;
  filledSize: string;
  currentSpread: string | null;
}
export type ProgressCallback = (update: ProgressUpdate) => void;

/** Delay helper. */
export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
