/** Trend direction based on historical average comparison. */
export type TrendDirection = 'up' | 'down' | 'flat';

/** A single exchange-pair radar result. */
export interface RadarPair {
  coin: string;
  exchangeA: string;
  exchangeB: string;
  fundingA: number;
  fundingB: number;
  spread: number;
  spreadApr: number;
  intervalA: number;
  intervalB: number;
  nextFundingA: number;
  nextFundingB: number;
  trendDay: TrendDirection;
  trendWeek: TrendDirection;
  volume24h?: number;
}

/** Query filters for the radar endpoint. */
export interface RadarFilters {
  minSpread?: number;
  maxSpread?: number;
  exchanges?: string[];
  minFunding?: number;
  interval?: number;
  sortBy?: 'spread' | 'apr' | 'funding';
  limit?: number;
}

/** Raw funding info fetched from an exchange. */
export interface ExchangeFundingInfo {
  coin: string;
  rate: number;
  nextFundingTime: number;
  intervalHours: number;
}
