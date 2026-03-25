/** Balance for a single asset on an exchange. */
export interface AssetBalance {
  asset: string;
  free: string;
  locked: string;
  total: string;
  usdValue: string | null;
}

/** Aggregated balance for one exchange credential. */
export interface ExchangeBalance {
  exchange: string;
  label: string;
  assets: AssetBalance[];
}

/** An open position on an exchange. */
export interface ExchangePosition {
  exchange: string;
  label: string;
  symbol: string;
  side: string;
  size: string;
  entryPrice: string;
  markPrice: string;
  unrealizedPnl: string;
  leverage: string;
}

/** A single order record from the audit log. */
export interface OrderRecord {
  timestamp: string;
  exchange: string;
  symbol: string;
  side: string;
  type: string;
  price: string;
  amount: string;
  filled: string;
  status: string;
  fees: string;
}

/** P&L summary for a bot. */
export interface PnlSummary {
  realized: string;
  unrealized: string;
  funding: string;
  fees: string;
  net: string;
}
