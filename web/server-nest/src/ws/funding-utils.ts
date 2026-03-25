/** Known funding interval (hours) per exchange. Used as fallback when detection fails. */
const KNOWN_INTERVALS: Record<string, number> = {
  binance: 8, bybit: 8, okx: 8, gate: 8, mexc: 8,
  phemex: 8, bingx: 8, bitget: 8, kucoin: 8, aster: 8,
};

const DEFAULT_INTERVAL_HOURS = 8;

/** Return the known funding interval for an exchange, or 8h default. */
export function getIntervalHours(exchange: string): number {
  return KNOWN_INTERVALS[exchange.toLowerCase()] ?? DEFAULT_INTERVAL_HOURS;
}

/** Detect funding interval in hours from rows with `timestamp` (seconds). */
export function detectIntervalHours(
  rows: { timestamp: number }[],
  exchange?: string,
): number {
  const fallback = exchange ? getIntervalHours(exchange) : DEFAULT_INTERVAL_HOURS;
  if (rows.length < 2) return fallback;

  const sorted = [...rows].sort((a, b) => a.timestamp - b.timestamp);
  const diffs: number[] = [];
  const MIN_DIFF_SECONDS = 1800;
  const MAX_DIFF_SECONDS = 100_000;

  for (let i = 1; i < sorted.length; i++) {
    const d = sorted[i].timestamp - sorted[i - 1].timestamp;
    if (d >= MIN_DIFF_SECONDS && d <= MAX_DIFF_SECONDS) diffs.push(d);
  }

  if (diffs.length === 0) return fallback;
  diffs.sort((a, b) => a - b);

  const SECONDS_PER_HOUR = 3600;
  const median = diffs[Math.floor(diffs.length / 2)];
  const h = Math.round(median / SECONDS_PER_HOUR);
  if (h < 1 || h > 24) return fallback;
  return h;
}
