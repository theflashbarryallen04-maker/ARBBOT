/** Input for creating/updating a trading setup. */
export interface SetupInput {
  coin: string;
  exchange_a: string;
  action_a: string;
  exchange_b: string;
  action_b: string;
}

/** Setup row as stored in Supabase. */
export interface SetupRow {
  id: string;
  user_id: string;
  coin: string;
  exchange_a: string;
  action_a: string;
  exchange_b: string;
  action_b: string;
  entry_price_a: number | null;
  entry_price_b: number | null;
  entry_spread: number | null;
  confirmed_at: string | null;
}

/** Valid action pair combinations for arbitrage setup. */
export const VALID_COMBOS: [string, string][] = [
  ['spot-buy', 'short'],
  ['spot-sell', 'long'],
  ['long', 'short'],
  ['spot-buy', 'spot-sell'],
];

export const FIVE_DAYS_SEC = 5 * 24 * 3600;

/** Determine market type from action string. */
export function marketType(action: string): 'spot' | 'futures' {
  return action === 'spot-buy' || action === 'spot-sell' ? 'spot' : 'futures';
}
