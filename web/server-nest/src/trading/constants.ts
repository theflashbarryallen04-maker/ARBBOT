import Decimal from 'decimal.js';

/** 2% aggressive limit order offset. */
export const AGGRESSIVE_OFFSET = new Decimal('0.02');

/** 3% retry/flatten order offset. */
export const RETRY_OFFSET = new Decimal('0.03');

/** Seconds to wait for fill before cancel. */
export const ORDER_TIMEOUT = 5;

/** Consecutive zero-fills before HALT in open mode. */
export const OPEN_ZERO_FILL_CIRCUIT_BREAKER = 5;

/** Consecutive zero-fills before HALT in close mode. */
export const CLOSE_ZERO_FILL_CIRCUIT_BREAKER = 10;

/** Flatten retry attempts at same RETRY_OFFSET. */
export const FLATTEN_MAX_RETRIES = 2;

/** Seconds before price is considered stale. */
export const STALE_PRICE_SECONDS = 30;

/** Max poll attempts to confirm cancel. */
export const CANCEL_VERIFY_ATTEMPTS = 5;

/** Seconds between cancel verify polls. */
export const CANCEL_VERIFY_DELAY = 500;

/** Maximum bots per user. */
export const MAX_BOTS_PER_USER = 3;

/** Health check timeout in milliseconds. */
export const HEALTH_CHECK_TIMEOUT = 10_000;

/** Default minimum margin in USDT. */
export const DEFAULT_MIN_MARGIN = new Decimal('10');

/** Minimum minutes before next funding to allow opening a new position. */
export const MIN_MINUTES_BEFORE_FUNDING = 10;
