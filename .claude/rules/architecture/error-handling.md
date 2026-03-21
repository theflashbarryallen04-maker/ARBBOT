---
description: "Error handling patterns for the arbitrage bot"
globs: ["src/**"]
---

# Error Handling Rules

## Exchange API Errors

- ALWAYS handle: timeout, rate limit (429), server error (5xx), network error
- Retry with exponential backoff: 1s → 2s → 4s → 8s → give up
- Max 3 retries for idempotent operations (GET requests)
- Max 1 retry for non-idempotent operations (POST orders) — only if no response received
- Log every error with: exchange, endpoint, status code, response body, timestamp

## Order Execution Errors

- Partial fill → track filled amount, decide: wait, cancel remainder, or adjust
- Rejected order → log reason, notify, do NOT retry blindly
- One leg filled, other failed → CRITICAL: activate emergency hedge logic
- Timeout waiting for fill → check order status on exchange before assuming failure

## WebSocket Errors

- Disconnection → reconnect with backoff, resubscribe to streams
- Stale data (no update for >30s) → flag as potentially stale, fall back to REST
- Invalid message → log and skip, do NOT crash

## General Patterns

```python
# GOOD: Specific exceptions with context
try:
    response = await exchange.get_funding_rate(symbol)
except RateLimitError:
    await asyncio.sleep(retry_delay)
    # retry logic
except TimeoutError:
    logger.error("Timeout fetching funding rate", extra={"exchange": exchange.id, "symbol": symbol})
    raise
except ExchangeError as e:
    logger.error("Exchange error", extra={"exchange": exchange.id, "error": str(e)})
    raise

# BAD: Silent failure
try:
    response = await exchange.get_funding_rate(symbol)
except:
    pass  # NEVER DO THIS
```

## NEVER

- Bare `except:` or `except Exception:` without re-raising or specific handling
- Silent failure (catch and ignore)
- Retry order placement without checking if original order was actually placed
- Assume an order failed just because the API call timed out
- Crash the entire bot on a single API error — isolate and recover

Full reference: `rules/architecture/ERROR_HANDLING.md`
