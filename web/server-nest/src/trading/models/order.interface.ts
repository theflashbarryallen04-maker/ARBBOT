/** Side of an exchange order. */
export type OrderSide = 'buy' | 'sell';

/** Order type supported by the engine. */
export type OrderType = 'limit' | 'market';

/** Request to place an order on an exchange. */
export interface OrderRequest {
  exchange: string;
  symbol: string;
  side: OrderSide;
  type: OrderType;
  amount: number;
  price: number;
}

/** Response from the exchange after order placement. */
export interface OrderResponse {
  orderId: string;
  status: string;
  filled: number;
  avgPrice: number | null;
  fees: number;
}

/** Fill status of an order. */
export enum FillStatus {
  FILLED = 'filled',
  PARTIAL = 'partial',
  CANCELLED = 'cancelled',
  TIMEOUT = 'timeout',
}
