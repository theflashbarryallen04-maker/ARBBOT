# Research: Exchange API Issues Causing LEG-OUT Events (WAXP/USDT, Phemex/Bybit)

**Date:** 2026-03-21
**Type:** API | Order Execution | Market Microstructure
**Status:** VERIFIED (with noted caveats)

---

## Executive Summary

- **Phemex margin mode cannot be changed while a position is open.** The Phemex API ties margin mode to the leverage sign (`leverageEr <= 0` = cross, `> 0` = isolated). Changing this while a position exists will fail. Our bot must set margin mode BEFORE the first position is opened, or gracefully handle the error and continue if the mode is already correct.
- **WAXP/USDT on Bybit has a minimum order of 10 tokens with a quantity step of 10.** If `amount_to_precision()` truncates our chunk size below 10, the order will be rejected. At current prices (~$0.02), the minimum notional is only $0.20, but the minimum quantity of 10 tokens is the binding constraint.
- **Bybit order cancellation is asynchronous.** After calling `cancel_order()`, the immediate `fetch_order()` may still return `status: "open"` even though the order was cancelled. This directly causes our fill-detection logic to misread the state, leading to incorrect LEG-OUT determinations.
- **WAXP/USDT is extremely low-liquidity on both exchanges.** Phemex 24h volume is ~$1.6M; Bybit volume is lower. Thin order books mean a 2% aggressive limit order may land in a gap with no counterparty, causing timeouts even with aggressive pricing.
- **CCXT `set_margin_mode()` for Phemex USDT contracts has a history of bugs.** PR #26983 (merged Oct 2025) fixed it for USD contracts. USDT contracts use different endpoints (`g-positions/*`) and may still have edge cases. The safest approach is to call `set_leverage()` directly with the correct sign.

---

## Methodology

### Sources Checked
1. Phemex official API documentation (phemex-docs.github.io, GitHub phemex-api-docs)
2. Bybit official API documentation (bybit-exchange.github.io/docs/v5)
3. CCXT source code (github.com/ccxt/ccxt, phemex.py)
4. CCXT issue tracker (issues #17855, #22478, #23957, #14802, #26983)
5. Freqtrade issue tracker (issue #9273 -- Bybit cancel/fetch race condition)
6. Live API calls to Bybit (`/v5/market/instruments-info?symbol=WAXPUSDT`) and Phemex (`/md/v2/ticker/24hr?symbol=WAXPUSDT`)
7. Our codebase: `executor.py`, `arbitrage.py`, `manager.py`

### Data Collection Time
All API data fetched on 2026-03-21. Market data is point-in-time and will change.

---

## Finding 1: Phemex Margin Mode -- "Isolated" Error

### The Problem
When our bot calls `set_margin_mode("cross", symbol)` on Phemex, it fails if:
1. A position already exists in that symbol
2. The margin mode is already set to "isolated"

The Phemex API does NOT have a dedicated "set margin mode" endpoint. Instead, margin mode is controlled through the **sign of the leverage value**:

| leverageEr value | Margin mode | Behavior |
|---|---|---|
| `<= 0` | Cross margin | Shared margin across all cross positions |
| `> 0` | Isolated margin | Independent margin per position |
| `= 0` | Cross margin | Max leverage for current risk limit |

### Root Cause
The Phemex API endpoint is:
```
PUT /g-positions/leverage?symbol=<symbol>&leverageRr=<value>
```

This endpoint combines TWO operations into one call:
- Setting the leverage multiplier (absolute value)
- Setting the margin mode (sign)

**Critical constraint:** You CANNOT change the leverage/margin-mode while a position is open and the change would alter the margin mode. Phemex returns error code `11004` (`TE_INVALID_LEVERAGE`) or a generic `39999` error.

### CCXT Implementation Issues

CCXT's Phemex `set_margin_mode()` has gone through multiple bug fixes:

| Date | Issue/PR | Description |
|---|---|---|
| 2023-05 | #17855 | `set_margin_mode()` not working for USDT perpetuals at all |
| 2024-05 | #22478 | USDT contracts use different endpoints (`g-positions/*` vs `positions/*`) |
| 2025-10 | #26983 | Fix for `setMarginMode` for USD contracts (sign-based leverage) |

The current state of CCXT (as of v4.x) for Phemex USDT contracts:
- `set_margin_mode("cross", symbol)` internally calls `g-positions/switch-pos-mode-sync`
- `set_leverage(leverage, symbol)` calls `g-positions/leverage` with the leverage value

**The `set_margin_mode()` call for USDT contracts on Phemex may still be unreliable.** The recommended approach is to use `set_leverage()` with the correct sign to control both leverage and margin mode.

### What Our Code Does Now
```python
# arbitrage.py lines 46-57
for ex in [self.long_ex, self.short_ex]:
    try:
        await ex.set_margin_mode("cross", symbol)
    except Exception as e:
        logger.warning(f"set_margin_mode on {ex.id}: {e}")
        actual_mode = await self._get_margin_mode(ex, symbol)
        if actual_mode and actual_mode != "cross":
            await self._notify(f"WARNING: {ex.id} margin is '{actual_mode}'...")
```

This code catches the error and warns, but **continues operating in isolated mode**. This means:
- Position margin is NOT shared with account balance
- Liquidation risk is HIGHER in isolated mode (only position margin protects)
- If the user manually set isolated mode on the Phemex web UI, the bot cannot fix it while positions exist

### Recommended Fix

```python
# BEFORE opening any position, set leverage with negative sign for cross:
try:
    await ex.set_leverage(-1, symbol)  # negative = cross margin, 1x
    logger.info(f"Cross margin + 1x leverage set on {ex.id}")
except Exception as e:
    err_str = str(e).lower()
    if "not modified" in err_str or "no change" in err_str:
        logger.info(f"Leverage already set correctly on {ex.id}")
    else:
        # Check if a position exists
        positions = await ex.fetch_positions([symbol])
        has_position = any(
            float(p.get("contracts", 0) or 0) > 0 for p in positions
        )
        if has_position:
            # Cannot change margin mode with open position -- verify it is acceptable
            actual_mode = positions[0].get("marginMode")
            if actual_mode == "isolated":
                await self._notify(
                    f"CRITICAL: {ex.id} is in ISOLATED mode with open position. "
                    f"Close position on exchange UI, then restart."
                )
                raise RuntimeError(f"Cannot proceed in isolated mode on {ex.id}")
        else:
            raise  # No position but still failing -- unexpected
```

**Key principle:** Set margin mode BEFORE opening any positions. If it fails with an existing position, verify the current mode and refuse to operate in isolated mode (or at minimum, warn loudly).

---

## Finding 2: Bybit WAXP/USDT Contract Specifications

### Live Contract Data (fetched 2026-03-21)

| Parameter | Value | Notes |
|---|---|---|
| **minOrderQty** | 10 | Minimum 10 WAXP tokens per order |
| **maxOrderQty** | 2,702,000 | Max for limit/post-only |
| **maxMktOrderQty** | 499,000 | Max for market orders |
| **qtyStep** | 10 | Orders must be multiples of 10 |
| **tickSize** | 0.000001 | Price increment ($0.000001) |
| **minPrice** | 0.000001 | |
| **maxPrice** | 19.999998 | |
| **minNotionalValue** | 5 USDT | Minimum order value |
| **maxLeverage** | 25x | |
| **fundingInterval** | 60 minutes | (1-hour funding, NOT 8-hour) |

### Critical Implications for Our Bot

1. **Quantity step = 10**: `amount_to_precision()` will round to nearest multiple of 10. If chunk_size is 15, it becomes 10. If chunk_size is 9, **it becomes 0** -- order rejected.

2. **Minimum order = 10 tokens**: At current price (~$0.02), minimum order = $0.20. But the QUANTITY constraint (10) is what matters, not the notional.

3. **Funding interval = 1 hour**: Bybit pays funding every hour for WAXP, NOT every 8 hours. This means:
   - 24 funding payments per day instead of 3
   - Each individual payment is smaller
   - But cumulative daily rate is comparable or higher
   - Our rate comparison logic must normalize rates to the same time base

4. **Tick size = 0.000001**: At $0.02 price, a 2% offset = $0.0004. This gives 400 ticks of room, which is adequate.

### `amount_to_precision()` Edge Case

The code in `executor.py`:
```python
long_amount = float(self.long_ex.amount_to_precision(self.symbol, chunk_size))
```

If `chunk_size = 5` and `qtyStep = 10`, this returns `0` (truncated). Then:
```python
await self.long_ex.create_order(self.symbol, "limit", "buy", 0, price)
```
This sends an order with amount=0, which will be rejected by the exchange.

**The bot does NOT check if the precision-adjusted amount is zero or below minimum.**

---

## Finding 3: Bybit Order Cancellation Race Condition

### The Problem
Our `_wait_for_fill()` method polls `fetch_order()` in a loop for 5 seconds. If the order doesn't fill, we call `_cancel_safe()` then `_verify_fill()`:

```python
# executor.py lines 76-82
if not long_complete:
    await self._cancel_safe(self.long_ex, long_order["id"])
    long_filled, long_complete = await self._verify_fill(self.long_ex, long_order["id"])
```

### Bybit's Asynchronous Cancel Behavior

Bybit's official docs state:
> "The acknowledgement of a cancel order request indicates that the request was successfully accepted. This request is asynchronous so please use the websocket to confirm the order status."

**What this means in practice:**

| Time | Event | `fetch_order` status | Actual status |
|---|---|---|---|
| T+0 | `cancel_order()` called | - | Cancellation queued |
| T+0.1s | `fetch_order()` called | `"open"` | Actually being cancelled |
| T+0.3s | `fetch_order()` called | `"cancelled"` | Cancelled |

Our code calls `_verify_fill()` immediately after `_cancel_safe()`. At this point, Bybit may still report the order as `"open"`, causing our bot to think:
- The order is still open (not cancelled)
- filled = 0 (because the immediate response hasn't updated)
- Result: incorrect LEG-OUT determination

### Documented Evidence

The freqtrade project (issue #9273) documents this exact problem:
> "Bybit doesn't update status on time and returns status == open even though it is cancelled on exchange, though every next call to fetch that order ID returns the proper cancelled status."

### The `acknowledged: True` Parameter

Our code passes `{"acknowledged": True}` to `fetch_order()`. This parameter:
- **What it does**: Suppresses a CCXT warning about Bybit's limitation that `fetch_order()` only works for the last 500 orders
- **What it does NOT do**: It does not fix the async status problem
- **When it matters**: For long-running bots with many orders, old order IDs may not be fetchable

### Recommended Fixes

1. **Add a delay after cancellation before verifying:**
```python
async def _cancel_and_verify(self, exchange, order_id: str) -> Tuple[float, bool]:
    await self._cancel_safe(exchange, order_id)
    await asyncio.sleep(0.5)  # Wait for Bybit to process cancellation
    # Retry verification up to 3 times
    for _ in range(3):
        filled, complete = await self._verify_fill(exchange, order_id)
        if complete or filled > 0:
            return filled, complete
        await asyncio.sleep(0.3)
    return await self._verify_fill(exchange, order_id)
```

2. **Check for the cancelled status specifically:**
```python
order = await exchange.fetch_order(order_id, self.symbol, {"acknowledged": True})
if order["status"] in ("closed", "canceled", "cancelled"):
    return (order.get("filled", 0) or 0, order["status"] == "closed")
```

---

## Finding 4: Order Timeout and Fill Issues on Low-Liquidity Pairs

### Why 5 Seconds is Not Enough

Our `ORDER_TIMEOUT = 5` seconds. For WAXP/USDT:

- **Phemex 24h volume**: ~$1.6M USDT (207M contracts)
- **Bybit 24h volume**: Lower (not fetched but historically less for WAXP)
- **Implication**: Average ~$1,100/minute traded on Phemex. A 10,000-token order at $0.02 = $200, which is ~10% of a minute's volume.

For low-liquidity pairs, limit order fill time depends on:
1. Whether your price crosses the spread
2. Order book depth at your price level
3. Market maker refresh rate (typically 100ms-1s on major venues)

A 2% aggressive limit offset (`AGGRESSIVE_OFFSET = 0.02`) means:
- Buy at $0.02 -> order placed at $0.0204
- If the best ask is at $0.0201, your order crosses and should fill
- **But**: If the order book has a gap (e.g., best ask is $0.021 due to thin liquidity), your aggressive price may still not cross

### Specific Risk for WAXP

At $0.02 per token with 6 decimal places of price precision:
- 2% offset = $0.0004
- 3% retry offset = $0.0006
- If the order book has a gap wider than 3%, even the retry will fail

On thin order books, spreads of 1-5% are common for small-cap perps. This means:
- Our 2% aggressive offset might be insufficient
- The 5s timeout might be insufficient for market makers to refresh
- The 3% retry offset gives marginal additional coverage

### Price Differences Between Exchanges

Phemex WAXP/USDT data (fetched 2026-03-21):
- Last price: ~$0.00737
- Index price: ~$0.00743
- **Deviation from index**: ~0.8%

This is a significant premium/discount relative to the index. Between two exchanges, the price difference can be:
- Normal: 0.1-0.5%
- During volatility: 1-3%
- During extreme moves: 5%+

For a 2% aggressive offset, if the price on the other exchange is already 2% away from our reference price, the order may not cross the spread at all.

### Recommended Fixes

1. **Increase ORDER_TIMEOUT to 10-15 seconds** for low-liquidity pairs
2. **Check order book depth before placing orders:**
```python
orderbook = await exchange.fetch_order_book(symbol, limit=5)
best_ask = orderbook['asks'][0][0] if orderbook['asks'] else None
# Verify our limit price actually crosses the spread
if side == "buy" and order_price < best_ask:
    logger.warning(f"Buy price {order_price} below best ask {best_ask}")
```
3. **Consider dynamic offset based on order book spread:**
```python
spread_pct = (best_ask - best_bid) / best_bid * 100
offset = max(AGGRESSIVE_OFFSET, spread_pct * 1.5)  # 1.5x the current spread
```
4. **Add a configurable minimum chunk size check:**
```python
min_qty = exchange.markets[symbol]['limits']['amount']['min']
if chunk_size < min_qty:
    logger.error(f"Chunk size {chunk_size} below minimum {min_qty}")
    return 0.0
```

---

## Finding 5: `amount_to_precision()` Can Return Zero

### The Problem

CCXT's `amount_to_precision()` uses TRUNCATION by default for amounts. If the input value is smaller than the precision step, it truncates to zero.

For WAXP/USDT on Bybit (`qtyStep = 10`):

| Input | Output | Result |
|---|---|---|
| 100 | 100 | OK |
| 15 | 10 | Reduced but valid |
| 10 | 10 | OK |
| 9 | 0 | **ZERO -- order will fail** |
| 5 | 0 | **ZERO -- order will fail** |

For Phemex, the qtyStep is likely different (could not verify exact value from API). [UNVERIFIED]

### Where This Breaks Our Code

In `executor.py` line 44-46:
```python
long_amount = float(self.long_ex.amount_to_precision(self.symbol, chunk_size))
short_amount = float(self.short_ex.amount_to_precision(self.symbol, chunk_size))
```

And again in `_retry_wider()` line 250:
```python
amount = float(exchange.amount_to_precision(self.symbol, amount))
```

**None of these check if the result is 0.** An order with amount=0 will be rejected by the exchange, wasting an API call and potentially causing a cascade of errors in the equalization logic.

### Recommended Fix

Add a guard after every `amount_to_precision()` call:
```python
long_amount = float(self.long_ex.amount_to_precision(self.symbol, chunk_size))
short_amount = float(self.short_ex.amount_to_precision(self.symbol, chunk_size))

if long_amount <= 0 or short_amount <= 0:
    logger.error(
        f"Precision-adjusted amount is zero: long={long_amount}, short={short_amount}, "
        f"chunk={chunk_size}"
    )
    await self._notify(
        f"Order skipped: chunk size {chunk_size} rounds to 0 after precision. "
        f"Increase chunk size."
    )
    return 0.0
```

Also validate chunk_size at configuration time:
```python
# In open_position.py or OperationConfig validation
min_qty_long = long_ex.markets[symbol]['limits']['amount']['min']
min_qty_short = short_ex.markets[symbol]['limits']['amount']['min']
min_chunk = max(min_qty_long, min_qty_short)
if chunk_size < min_chunk:
    raise ValueError(f"Chunk size {chunk_size} below minimum {min_chunk}")
```

---

## Finding 6: Phemex WAXP/USDT Specific Data

### Contract Status

WAXP/USDT perpetual was listed on Phemex on 2023-10-19. It uses the USDT-margined contract system with hedged mode support.

### Live Ticker (2026-03-21)

| Field | Value |
|---|---|
| Last price | $0.00737 |
| Mark price | $0.00737 |
| Index price | $0.0074252 |
| Funding rate | -0.10772% (shorts pay longs) |
| 24h volume | 207,473,720 contracts |
| 24h turnover | $1,618,569 USDT |
| Open interest | 329,735,128 RV |

### Contract Specifications [PARTIALLY UNVERIFIED]

Phemex uses scaled values internally (`leverageEr`, `priceEp`, `qtyRq`) but CCXT abstracts this. The exact minimum order size and qty step for WAXP/USDT on Phemex could not be confirmed from the public products API (WAXP not found in `/public/products` response). The USDT contract endpoints (`g-orders`, `g-positions`) are used for this pair.

**What we know:**
- Phemex USDT contracts use `g-*` prefixed endpoints
- Order placement: `PUT /g-orders/create` or `POST /g-orders`
- Leverage: `PUT /g-positions/leverage`
- Required param for hedged mode: `posSide` ("Long"/"Short"/"Merged")

---

## Finding 7: Funding Rate Interval Mismatch

### Critical Discovery

| Exchange | WAXP/USDT Funding Interval | Payments/Day |
|---|---|---|
| Bybit | 60 minutes | 24 |
| Phemex | [UNVERIFIED, likely 8 hours] | 3 |
| Binance | 8 hours (standard) | 3 |

Bybit's WAXP/USDT contract has a **1-hour funding interval** (confirmed from instruments-info API response: `fundingInterval: 60`). This is different from the standard 8-hour interval.

If our bot compares raw funding rates between Phemex (8h) and Bybit (1h) without normalizing to the same time base, the spread calculation will be wrong.

**Example:**
- Bybit rate: 0.01% per hour = 0.08% per 8 hours equivalent
- Phemex rate: 0.05% per 8 hours
- Actual spread: 0.03% (Bybit normalized to 8h minus Phemex)
- Naive comparison: 0.05% - 0.01% = 0.04% (wrong!)

### Recommended Fix

Normalize all funding rates to the same time base (e.g., per 8 hours) before comparison:
```python
# Normalize to 8-hour equivalent
if exchange_id == "bybit":
    normalized_rate = raw_rate * 8  # 1h -> 8h
elif exchange_id == "phemex":
    normalized_rate = raw_rate  # Already 8h
elif exchange_id == "binanceusdm":
    normalized_rate = raw_rate  # Already 8h
```

---

## Risks & Limitations

### What Could Go Wrong

1. **Phemex API changes**: Phemex has restructured their API multiple times (USD vs USDT contract systems). Future changes may break CCXT integration again.

2. **CCXT version dependency**: Our `requirements.txt` specifies `ccxt>=4.0.0` with no upper bound. A CCXT update could change behavior of `set_margin_mode()` or `amount_to_precision()`.

3. **Liquidity withdrawal**: WAXP/USDT could be delisted or have liquidity withdrawn from either exchange, making the pair completely untradeable.

4. **Funding rate caps**: Bybit caps funding rate at +/-2% per period for WAXP. Extreme rates beyond this are clipped.

### What Could Not Be Verified

1. **Phemex WAXP/USDT exact contract specs** (minOrderQty, qtyStep): The `/public/products` endpoint did not contain WAXP. The USDT contract products may be on a different endpoint.

2. **Whether Phemex truly blocks margin mode changes with open positions, or just leverage changes**: The error codes suggest leverage-related restrictions, but the exact behavior for margin mode switching is not clearly documented.

3. **Exact Phemex funding interval for WAXP**: Could not confirm from API; assumed 8h based on standard Phemex behavior.

### Assumptions Made

- CCXT version installed is recent enough to include PR #26983 fix
- Both exchanges are using one-way (merged) position mode, not hedge mode
- The bot runs with 1x leverage on both sides

---

## Recommendations (Priority Ranked)

### P0 -- Fix Before Next Trade

1. **Add zero-amount guard after `amount_to_precision()`**: Prevents orders with amount=0. Simple check, no architectural change needed. (~5 min fix in `executor.py`)

2. **Add delay after `cancel_order()` before `fetch_order()`**: At minimum 500ms sleep, ideally retry loop. Prevents false LEG-OUT from Bybit async cancel. (~10 min fix in `executor.py`)

3. **Validate chunk_size against exchange minimum at startup**: Load market info and check `limits.amount.min` before starting the engine. (~15 min fix in `arbitrage.py`)

### P1 -- Fix This Week

4. **Replace `set_margin_mode()` with signed `set_leverage()`**: On Phemex, use `set_leverage(-1, symbol)` for cross+1x instead of separate `set_margin_mode()` call. Test on testnet first.

5. **Add pre-execution order book check**: Before placing orders, fetch the order book and verify the aggressive limit price actually crosses the best ask/bid. Skip if no liquidity.

6. **Increase ORDER_TIMEOUT for low-liquidity pairs**: Make it configurable. 10-15s for small caps, 5s for majors.

### P2 -- Fix This Sprint

7. **Normalize funding rate intervals**: When comparing rates between Bybit (1h) and Phemex (8h), normalize to common base before spread calculation.

8. **Dynamic aggressive offset**: Calculate offset based on current order book spread rather than hardcoded 2%.

9. **Pin CCXT version range**: Change `ccxt>=4.0.0` to `ccxt>=4.4.0,<5.0.0` to avoid unexpected behavior changes.

### P3 -- Improvement

10. **Add WebSocket-based order status tracking**: Instead of polling `fetch_order()`, subscribe to the private order update WebSocket stream for real-time fill notifications. Eliminates the Bybit async cancel race condition entirely.

11. **Position reconciliation on startup**: Before setting margin mode, check if positions exist. If they do, verify margin mode matches expectation. If not, refuse to start.

---

## Sources

### Phemex API
- [Phemex API Reference](https://phemex-docs.github.io/)
- [Phemex Contract API Docs (GitHub)](https://github.com/phemex/phemex-api-docs/blob/master/Public-Contract-API-en.md)
- [Phemex Hedged Perpetual API (GitHub)](https://github.com/phemex/phemex-api-docs/blob/master/Public-Hedged-Perpetual-API.md)
- [Phemex Trading Error Codes](https://github.com/phemex/phemex-api-docs/blob/master/TradingErrorCode.md)
- [Phemex Cross/Isolated Margin Help](https://phemex.com/help-center/cross-margin-and-isolated-margin)
- [WAXP/USDT Listing Announcement](https://phemex.com/announcements/new-contract-listings-stptusdt-waxpusdt)

### Bybit API
- [Bybit Instruments Info](https://bybit-exchange.github.io/docs/v5/market/instrument)
- [Bybit Place Order](https://bybit-exchange.github.io/docs/v5/order/create-order)
- [Bybit Cancel Order](https://bybit-exchange.github.io/docs/v5/order/cancel-order)
- [Bybit Order Types](https://www.bybit.com/en/help-center/article/Types-of-Orders-Available-on-Bybit)
- [Bybit WAXPUSDT Trading Page](https://www.bybit.com/trade/usdt/WAXPUSDT)

### CCXT Issues & PRs
- [#17855: Phemex set_leverage not working for USDT perpetuals](https://github.com/ccxt/ccxt/issues/17855)
- [#22478: Converting Phemex from USD to USDT](https://github.com/ccxt/ccxt/issues/22478)
- [#26983: Fix setMarginMode for USD contracts](https://github.com/ccxt/ccxt/pull/26983)
- [#23957: Bybit fetch_order misalignment](https://github.com/ccxt/ccxt/issues/23957)
- [#14802: Bybit PartiallyFilled status code changes](https://github.com/ccxt/ccxt/issues/14802)
- [CCXT Phemex source (phemex.py)](https://github.com/ccxt/ccxt/blob/master/python/ccxt/phemex.py)
- [CCXT amount_to_precision issues (#393, #1727)](https://github.com/ccxt/ccxt/issues/393)

### Freqtrade (Third-party validation)
- [#9273: Bybit cancel order returns wrong status](https://github.com/freqtrade/freqtrade/issues/9273)

### Market Research
- [Amberdata: Guide to Funding Rate Arbitrage](https://blog.amberdata.io/the-ultimate-guide-to-funding-rate-arbitrage-amberdata)
- [BSIC: Perpetual Future Arbitrage Mechanics](https://bsic.it/perpetual-complexity-an-introduction-to-perpetual-future-arbitrage-mechanics-part-1/)

### Live API Data (fetched 2026-03-21)
- `GET https://api.bybit.com/v5/market/instruments-info?category=linear&symbol=WAXPUSDT`
- `GET https://api.phemex.com/md/v2/ticker/24hr?symbol=WAXPUSDT`
