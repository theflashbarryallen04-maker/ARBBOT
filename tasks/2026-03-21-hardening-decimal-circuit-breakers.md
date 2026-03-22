# Task: Hardening -- Decimal Migration, Circuit Breakers, Flatten Fix, Startup Reconciliation

**Created:** 2026-03-21
**Status:** AWAITING_REVIEW
**Complexity:** HIGH
**Estimated files:** 2 new, 8 modified
**Execution mode:** single (sequential phases -- each phase depends on the previous)

## Objective

Harden the arbitrage bot by (1) migrating all financial math from float to Decimal, (2) fixing the fire-and-forget flatten bug, (3) adding circuit breakers for open/close modes, (4) adding reactive margin-error handling, and (5) implementing full startup reconciliation. These are all safety-critical fixes -- no new features.

## Architecture Decisions

1. **Decimal everywhere for financial values** -- float arithmetic causes rounding errors that accumulate over many trades. All prices, amounts, sizes, spreads, and rates MUST use `Decimal`. CCXT returns floats, so conversion happens at the connector boundary (immediately on receiving data from CCXT). Display formatting continues to use float/string only at the final output step.

2. **Config file for circuit breaker thresholds** -- All tunable safety parameters (circuit breaker limits, order timeout, aggressive offset, retry offset) go into a new `src/config/constants.py` file. This keeps `settings.py` for env-loaded secrets/paths and `constants.py` for bot behavior parameters. Constants use `Decimal` where they represent financial values.

3. **Engine HALT state** -- When a critical failure occurs (flatten fails, circuit breaker trips, margin error on second leg), the engine enters a HALT state: `is_running = False`, state saved, loud notification sent. HALT is a terminal state -- engine does not auto-recover. User must manually review and restart via Telegram.

4. **Flatten must verify fill + HALT immediately after** -- The current `_flatten` method is fire-and-forget (creates order, does not check if it filled). Fix: flatten must wait for fill confirmation using the existing `_wait_for_fill` mechanism. If flatten order does not fill, retry once with the same RETRY_OFFSET (NOT wider). If retry fails, HALT engine. CRITICAL: after any flatten (success or failure), engine MUST HALT immediately and notify user with margin info -- do NOT retry opening the position.

5. **Startup reconciliation in ArbitrageEngine.start()** -- Before starting the trading loop, verify: (a) margin mode is cross, (b) leverage is 1x, (c) no unexpected open positions on either exchange for this symbol, (d) sufficient free balance. Report findings via notification. Do NOT block start on warnings -- only block on critical issues (wrong leverage).

6. **Phemex leverage sign** -- Phemex uses the sign of the leverage value to control margin mode: negative = cross, positive = isolated. `set_leverage(1, symbol)` sets ISOLATED mode. Fix: use `set_leverage(-1, symbol)` for Phemex to set cross margin + 1x leverage. For all other exchanges (Bybit, Binance): use `set_leverage(1, symbol)` as before.

## Data Sources

| Value | Source | Where used |
| ----- | ------ | ---------- |
| Circuit breaker thresholds | `src/config/constants.py` | `ArbitrageEngine`, `OrderExecutor` |
| Order timeout | `src/config/constants.py` | `OrderExecutor._wait_for_fill` |
| Aggressive/retry offsets | `src/config/constants.py` | `OrderExecutor` |
| Exchange positions | `exchange.fetch_positions()` | Startup reconciliation |
| Exchange balance | `exchange.fetch_balance()` | Startup reconciliation |
| Margin mode | `exchange.fetch_positions()` | Startup reconciliation |

## Files to Create

| # | File | Type | Purpose | Lines (est.) |
| - | ---- | ---- | ------- | ------------ |
| 1 | `src/config/constants.py` | config | All tunable bot constants: circuit breaker thresholds, order timeout, price offsets, reconciliation thresholds | ~50 |
| 2 | `src/connectors/reconciliation.py` | connector helper | Startup reconciliation logic: check margin mode, positions, balances, open orders. Returns a `ReconciliationReport` dataclass | ~120 |

## Files to Modify

| # | File | What changes | Risk |
| - | ---- | ------------ | ---- |
| 3 | `src/strategy/models.py` | Migrate `OperationConfig` and `OperationState` fields from float to Decimal. Add `EngineStatus` enum (RUNNING, HALTED, STOPPED). Update `to_dict`/`from_dict` for Decimal serialization. | MEDIUM -- all consumers of these models must handle Decimal. Serialization to JSON requires `str()` conversion. |
| 4 | `src/connectors/executor.py` | Full Decimal migration of all price/amount calculations. Move constants to import from `constants.py`. Fix `_flatten` to await fill + retry + HALT on failure. Add margin-error detection in `_handle_placement_failure` (detect margin rejection on second leg -> flatten first leg -> HALT). Return structured result instead of bare float. | HIGH -- this is the core execution engine. Every calculation changes. Test thoroughly. |
| 5 | `src/strategy/arbitrage.py` | Decimal migration for spread calculation and fill tracking. Add `_consecutive_close_zero` counter + circuit breaker for close mode (10 consecutive zero-fills -> HALT). Import thresholds from `constants.py`. Add `_halt` and `_complete` methods. Add `cleanup_callback` parameter to `__init__`. Wire startup reconciliation into `start()`. Handle HALT status from executor. Fix margin mode check: for Bybit use `/v5/account/info` → `marginMode` field (not deprecated `tradeMode`). If isolated detected on any exchange → automatically switch to cross before starting. If switch fails and position exists → HALT. | HIGH -- core engine loop. Must preserve existing behavior while adding safety. |
| 6 | `src/connectors/price_feed.py` | Convert `last_price` from `float` to `Decimal`. Update `_on_price` to convert CCXT float to Decimal at boundary. | LOW -- isolated change, 3 lines. |
| 7 | `src/config/settings.py` | No changes needed -- settings.py stays for env vars. | NONE |
| 8 | `src/bot/handlers/open_position.py` | Convert user input (total_size, chunk_size, target_spread) from `float()` to `Decimal()`. Update `OperationConfig` construction. Pass `cleanup_callback` to `ArbitrageEngine`. | LOW -- input parsing only. |
| 9 | `src/bot/handlers/close_position.py` | Convert chunk_size from `float()` to `Decimal()`. Update `OperationConfig` construction. Validate `pos_total > 0` before starting engine. Pass `cleanup_callback` to `ArbitrageEngine`. | LOW -- input parsing only. |
| 10 | `src/utils/helpers.py` | Update `format_spread`, `format_price`, `format_size` to accept `Decimal`. They already return `str`, so the change is minimal (type hints + ensure `float()` cast at format boundary if needed). | LOW -- display helpers only. |
| 11 | `src/storage/state_store.py` | Migrate from single-file storage to per-symbol files: `state_{symbol_safe}.json` (e.g. `state_WAXP-USDT.json`). Remove race condition between concurrent engines. Before every write: copy current file to `state_{symbol_safe}.backup.json`. On load: if main file is corrupted (JSON parse fails), restore from backup + log warning. If backup also corrupted: start with empty state + log error. Reconciliation at startup will detect open positions on exchanges regardless. | MEDIUM -- all callers use same StateStore interface, but file naming changes. Migration: on first load, check for old single-file format and migrate automatically. |
| 12 | `src/bot/handlers/stop.py` | Upgrade /stop to show ALL active items (running engines + scheduled tasks) and ask user which to cancel. Show inline buttons: one per running engine, one per scheduled task, plus "Cancel All". Each button stops/cancels only the selected item. | MEDIUM -- changes UX of /stop which is a critical safety command. |
| 13 | `src/bot/handlers/schedule.py` (new) | New /schedule command: shows list of all scheduled tasks with task id, action (open/close), symbol, start time. Each row has an "Отменить" inline button. Cancels only that specific task. | LOW -- new handler, no impact on existing logic. |
| 14 | `main.py` | Replace `FileHandler` with `RotatingFileHandler`: fixed filename `bot.log`, maxBytes=10MB, backupCount=4 (max 5 files = 50MB total). Remove timestamp-based filename generation. | LOW -- logging config only, no business logic. |
| 15 | `src/utils/helpers.py` (parse_start_time) | Fix timezone: user always enters UTC time, bot converts to correct delay regardless of server timezone. | LOW -- isolated change in one function. |
| 16 | `src/strategy/scheduler.py` | Use `datetime.now(timezone.utc)` instead of `datetime.now()` to compare with UTC-aware start_time. | LOW -- one-line change. |

## Implementation Phases

### Phase 1: Config and Models (files: 1, 3)

**Dependencies:** none
**Can parallelize:** no (Phase 2 depends on these)

- [ ] Create `src/config/constants.py` with all tunable constants as Decimal values:
  - `AGGRESSIVE_OFFSET = Decimal("0.02")` (2%)
  - `RETRY_OFFSET = Decimal("0.03")` (3%)
  - `ORDER_TIMEOUT = 5` (seconds, int -- not financial)
  - `OPEN_ZERO_FILL_CIRCUIT_BREAKER = 5` (consecutive zero-fills before HALT in open mode)
  - `CLOSE_ZERO_FILL_CIRCUIT_BREAKER = 10` (consecutive zero-fills before HALT in close mode)
  - `FLATTEN_MAX_RETRIES = 2` (flatten retry attempts, both at same RETRY_OFFSET -- NOT wider)
  - `STALE_PRICE_SECONDS = 30`
  - `ZERO_FILL_PAUSE_SECONDS = 30`
  - `CANCEL_VERIFY_ATTEMPTS = 5` (max poll attempts to confirm cancel, 0.5s each = 2.5s max wait)
  - `CANCEL_VERIFY_DELAY = 0.5` (seconds between cancel verify polls, int)
  - Acceptance: all constants are Decimal where they represent financial values, int where they represent counts/seconds. File is under 60 lines. No business logic.

- [ ] Migrate `src/strategy/models.py` to Decimal:
  - `OperationConfig.total_size`, `chunk_size`, `target_spread` -> `Decimal`
  - `OperationState.filled_total`, `base_position` -> `Decimal`
  - Properties `remaining`, `position_total`, `progress_pct` -> return `Decimal`
  - `to_dict`: serialize Decimal fields as `str` (JSON-safe)
  - `from_dict`: deserialize using `Decimal(str(value))`
  - Add `EngineStatus` enum: `RUNNING = "running"`, `HALTED = "halted"`, `STOPPED = "stopped"`
  - Add `pending_flatten_order_id: str | None = None` and `pending_flatten_exchange: str | None = None` to `OperationState` -- saved to state when flatten order is placed, cleared when fill is confirmed
  - `to_dict` / `from_dict` must include these two new fields
  - Acceptance: no `float` in any model field that represents money/size/rate. JSON serialization round-trips correctly. Flatten order ID survives HALT and is visible to reconciliation on next startup.

### Phase 2: Executor Hardening (file: 4)

**Dependencies:** Phase 1
**Can parallelize:** no (Phase 3 depends on executor)

- [ ] Decimal migration in `src/connectors/executor.py`:
  - All internal calculations use Decimal (price offsets, amount comparisons, diff calculations)
  - CCXT `amount_to_precision` and `price_to_precision` return strings -- keep as strings when passing to CCXT, convert result to Decimal for internal use
  - CCXT `create_order` amount/price params: pass as `float()` at the CCXT boundary only (CCXT expects float)
  - CCXT `fetch_order` returns float `filled` -- convert to `Decimal(str(value))` immediately
  - Import all constants from `src/config/constants.py`
  - Remove module-level `AGGRESSIVE_OFFSET`, `RETRY_OFFSET`, `ORDER_TIMEOUT` constants
  - Acceptance: no bare `float` arithmetic anywhere in the file. All `float()` calls are only at CCXT API boundary.

- [ ] Fix precision asymmetry between exchanges (BUG-4):
  - After `amount_to_precision` on both exchanges, take `min(long_amount, short_amount)` so both legs have identical size
  - Guard check: if min_amount <= 0, log error + return zero fill (do NOT place orders)
  - Acceptance: both legs always have the same amount. Zero-amount orders are never sent.

- [ ] Add `_cancel_and_verify` method to `OrderExecutor`:
  - New method: `async def _cancel_and_verify(self, exchange, order_id, side) -> tuple[Decimal, bool]`
  - Returns `(filled, cancelled)` where `cancelled=True` means order is confirmed cancelled or closed
  - Flow:
    1. Call `_cancel_safe(exchange, order_id, side)` to send cancel request
    2. Poll order status up to `CANCEL_VERIFY_ATTEMPTS` times with `CANCEL_VERIFY_DELAY` between polls:
       - Fetch order: `await exchange.fetch_order(order_id, self.symbol, {"acknowledged": True})`
       - If status is `cancelled`: return `(filled, True)`
       - If status is `closed` (filled while we were cancelling): return `(filled, True)` — treat as cancelled, caller uses filled amount
       - If status is still `open` or `partial`: retry cancel via `_cancel_safe`, continue polling
    3. If after all attempts order is still not cancelled: log ERROR "Could not confirm cancel for order {id} on {exchange} after {N} attempts. Skipping new order placement." Return `(filled, False)`
  - `_cancel_and_verify` replaces `_cancel_safe` in ALL places where a new order is placed immediately after cancel:
    - `_handle_leg_out:229` — before `_retry_wider`
    - `_equalize_fills:153` — before `fetch_order` in equalize flow
    - `_equalize_fills:192` — before returning partial fill result
    - `_equalize_fills:196` — before flatten
    - `execute_chunk:77,81` — before `_verify_fill` after timeout
  - If `cancelled=False` (could not confirm): do NOT place new order. Log error. Return 0 fill to caller.
  - Keep `_cancel_safe` for cases where cancel is best-effort and no subsequent action depends on it (e.g., cleanup cancels where we don't care about the result)
  - Acceptance: bot never places a new order on an exchange while the previous order on the same symbol may still be active. Double-order scenario on Bybit eliminated.

- [ ] Fix `_cancel_safe` to log errors + pass posSide for Phemex (BUG-8):
  - Replace bare `except Exception: pass` with specific error handling
  - Log the exception at WARNING level: exchange id, order id, error type, error message
  - Distinguish "order already filled" (expected, log at DEBUG) from "network error" (WARNING) from "order not found" (WARNING)
  - Add `side` parameter to `_cancel_safe(exchange, order_id, side)` -- required for Phemex USDT perpetual
  - For Phemex: pass `params={"posSide": "Long" if side == "buy" else "Short"}` to `cancel_order`
  - For other exchanges: call without extra params (CCXT handles it)
  - Update all callers of `_cancel_safe` to pass the correct side
  - Acceptance: no silent error swallowing. Phemex cancel orders actually work.

- [ ] Add delay after cancel for Bybit (BUG-9):
  - After `_cancel_safe`, before `_verify_fill`: add `await asyncio.sleep(0.5)` delay
  - This accounts for Bybit's asynchronous cancel processing (documented in freqtrade #9273)
  - Apply same delay in `_equalize_fills` in ALL three places where cancel is followed by fetch:
    1. Line 153-159: after `_cancel_safe(less_exchange)` → add 0.5s delay before `fetch_order`
    2. Line 191-194: after `_cancel_safe(less_exchange, eq_order["id"])` for partial eq fill → add 0.5s delay + call `_verify_fill` to get accurate filled amount before returning
    3. Line 196: after `_cancel_safe` when eq_filled==0 → add 0.5s delay before moving to flatten
  - Replace `except Exception: pass` in `_equalize_fills` fetch_order (line 159) with: log WARNING + treat as 0 filled
  - Acceptance: verify_fill always runs after cancel has been processed by exchange. No silent fetch_order failures. Accurate fill counts in all code paths.

- [ ] Fix equalization retry logic in `_equalize_fills`:
  - Current behavior: equalization fails → immediately flatten excess on more_exchange (Bybit)
  - New behavior: if equalization order partially fills → calculate remaining diff → retry equalization on less_exchange (Phemex) ONCE MORE for the remaining amount → only flatten on Bybit if retry also fails
  - Example: Bybit=670, Phemex=500, diff=170 → equalize 170 on Phemex → partial fill 50 → remaining diff=120 → retry equalize 120 on Phemex → if fills: done. If fails: flatten 120 on Bybit
  - If equalization order fills 0 (not partial): do NOT retry equalization -- go directly to flatten (already confirmed no liquidity)
  - Acceptance: partial fills on equalization trigger one more attempt on the same exchange before falling back to flatten. Minimises unnecessary flatten operations.

- [ ] Fix deprecated `asyncio.get_event_loop()` in `_wait_for_fill`:
  - Replace `asyncio.get_event_loop().time()` (×2) with `asyncio.get_running_loop().time()`
  - Reason: `get_event_loop()` is deprecated in Python 3.10+ and raises DeprecationWarning from within a coroutine; becomes an error in Python 3.12
  - Acceptance: no DeprecationWarning in logs during normal operation.

- [ ] Wrap `create_order` with timeout (BUG-13):
  - All `create_order` calls wrapped in `asyncio.wait_for(exchange.create_order(...), timeout=ORDER_TIMEOUT * 2)`
  - On timeout: log ERROR with exchange, symbol, side, amount, price + notify user
  - Acceptance: no CCXT call can hang indefinitely.

- [ ] Detailed logging throughout executor:
  - Log EVERY order placement: exchange, symbol, side, amount, price, order_id (at INFO level)
  - Log EVERY fill check: order_id, status, filled amount (at DEBUG level)
  - Log EVERY cancel attempt: order_id, exchange, reason (at INFO level)
  - Log EVERY flatten: exchange, amount, opposite_side, price, fill_result (at WARNING level)
  - Log EVERY error with full context: exchange, symbol, operation, error type, error message, traceback (at ERROR level)
  - All logs go to the standard logging module (which writes to logs/ via main.py config)
  - Acceptance: every operation in executor can be traced in log files for post-mortem debugging.

- [ ] Fix `_flatten` to verify fill:
  - Add two exception classes at module level in `executor.py`:
    - `class FlattenOccurred(Exception)` — flatten placed and filled successfully. Carries `filled: Decimal` attribute.
    - `class FlattenFailedError(Exception): pass` — flatten placed but did not fill after retry.
  - After placing the flatten order, call `_wait_for_fill` to confirm execution
  - If fill amount > 0: **raise `FlattenOccurred(filled)`** — success, but engine must still HALT (leg-out occurred, user must review)
  - If fill amount is zero after timeout: cancel via `_cancel_and_verify`. Then retry once with the same `RETRY_OFFSET` (3%) — NOT a wider offset
  - If retry also fills: **raise `FlattenOccurred(filled)`**
  - If retry also fails: **raise `FlattenFailedError`**
  - `_flatten` never returns normally — it always raises one of the two exceptions
  - In `execute_chunk`: wrap calls to `_equalize_fills` and `_handle_leg_out` in try/except for BOTH exceptions:
    - `except FlattenOccurred as e` → `ChunkResult(filled=Decimal("0"), halt_required=True, halt_reason="Leg-out: flatten filled {e.filled} tokens. Manual review required.")`
    - `except FlattenFailedError` → `ChunkResult(filled=Decimal("0"), halt_required=True, halt_reason="Flatten failed after retry. Manual intervention required!")`
  - `_equalize_fills` and `_handle_leg_out` do NOT need to change — exceptions propagate automatically
  - Acceptance: engine HALTS after the FIRST flatten regardless of whether it succeeded or failed. No death spiral possible. User notified immediately after first leg-out.

- [ ] Add margin-error detection in `_handle_placement_failure`:
  - When one order succeeds and the other raises an exception, check if the exception indicates insufficient margin using exact error codes:
    - Bybit: `110007`, `110012`, `110014`, `110006` or strings "Available balance is insufficient", "Insufficient available balance"
    - Phemex: `11001` or string "TE_NO_ENOUGH_AVAILABLE_BALANCE"
    - Fallback: check for "insufficient margin", "not enough margin", "Insufficient balance", "ReduceOnly" in error message
  - For the successful leg: ALWAYS verify fill status before deciding action (cancel or flatten):
    - Call `_verify_fill(exchange, order_id)` to get actual filled amount
    - If filled > 0: do NOT cancel -- call `_flatten` instead (cancel would fail silently on filled order)
    - If filled == 0: cancel is safe
  - If margin error detected on the failed leg AND the other leg is filled: immediately flatten the filled leg
  - If flatten succeeds: notify user "Margin insufficient on {exchange}, position flattened on {other_exchange}" + HALT
  - If flatten fails: notify user "CRITICAL: Margin error + flatten failed. Manual intervention required" + HALT
  - If both legs failed (both exceptions): notify user, return zero fill, do NOT HALT (no position exposure)
  - Return value from `_handle_placement_failure` should indicate whether a HALT is needed
  - Acceptance: filled orders are never silently abandoned. Every unhedged position triggers flatten + HALT.

- [ ] Make `execute_chunk` return a structured result:
  - Create a `@dataclass ChunkResult` with fields: `filled: Decimal`, `halt_required: bool`, `halt_reason: str | None`
  - `halt_required=True` when: flatten occurred (success or failure), margin error + flatten
  - All callers check `halt_required` and stop the engine
  - Acceptance: caller can distinguish "zero fill, try again" from "critical failure, must stop"

- [ ] Harden `_notify` with retry + file fallback (both `executor.py` and `arbitrage.py`):
  - Replace `except Exception: pass` with retry logic: attempt send up to 3 times with 5s pause between attempts
  - If all 3 attempts fail: write message to `logs/alerts.log` with timestamp (plain text append, no logging module -- must work even if logging is broken)
  - Format: `[2026-03-21 14:35:02] ALERT: {message}`
  - Critical messages (HALT, flatten failed, margin error) must always reach the user -- either via Telegram or via file
  - Acceptance: no critical notification is silently dropped. If Telegram is down, message appears in `logs/alerts.log`.

### Phase 3: Engine Hardening (files: 5, 6)

**Dependencies:** Phase 2
**Can parallelize:** no (Phase 4 depends on engine)

- [ ] Decimal migration in `src/connectors/price_feed.py`:
  - `last_price: Decimal | None` (was `float | None`)
  - `_on_price` converts CCXT ticker `["last"]` (float) to `Decimal(str(value))`
  - Acceptance: `last_price` is always `Decimal` or `None`, never `float`.

- [ ] Decimal migration in `src/strategy/arbitrage.py`:
  - `get_spread()` returns `Decimal | None` instead of `float | None`
  - Spread calculation: `(short_price - long_price) / long_price * Decimal("100")`
  - `filled_total` accumulation uses Decimal
  - `_consecutive_zero` comparison uses Decimal zero
  - Import thresholds from `src/config/constants.py`
  - Remove any hardcoded magic numbers (30 for sleep, 5 for zero-fill threshold)
  - Acceptance: no `float` arithmetic on financial values.

- [ ] Fix leverage setup in `ArbitrageEngine.start()` for Phemex:
  - Replace `await ex.set_leverage(1, symbol)` with exchange-aware call:
    - Phemex: `await ex.set_leverage(-1, symbol)` (negative = cross margin + 1x)
    - Bybit, Binance: `await ex.set_leverage(1, symbol)` (unchanged)
  - Remove the separate `set_margin_mode("cross", symbol)` call for Phemex -- `set_leverage(-1)` handles both margin mode and leverage in one call
  - Keep `set_margin_mode("cross", symbol)` for Bybit and Binance
  - Acceptance: Phemex always starts in cross margin mode. No more isolated margin at startup.

- [ ] Set position mode on Phemex at startup in `ArbitrageEngine.start()`:
  - For Phemex only: call `await phemex_ex.set_position_mode(False, symbol)` (False = one-way mode) before placing any orders
  - If call fails with "already set" or "no change" error: ignore (already correct)
  - If call fails with other error: log WARNING + notify user "Could not set one-way mode on Phemex: {error}. Check position mode manually."
  - Do NOT block start on this failure -- user may already be in correct mode
  - Acceptance: Phemex is always in one-way mode before trading starts. `TE_ERR_INCONSISTENT_POS_MODE` errors eliminated.

- [ ] Add circuit breaker for CLOSE mode:
  - Add `_consecutive_close_zero: int = 0` counter in `__init__`
  - In `_run_close_loop`: if `filled == 0`, increment counter. If counter reaches `CLOSE_ZERO_FILL_CIRCUIT_BREAKER` (10), call `_halt("Close mode: {N} consecutive zero-fill attempts")`
  - If `filled > 0`, reset counter to 0
  - Acceptance: close mode halts after 10 consecutive zero fills with notification.

- [ ] Upgrade OPEN mode circuit breaker:
  - Current behavior: 5 consecutive zero fills -> pause 30s -> reset counter (bot continues)
  - New behavior: 5 consecutive zero fills -> HALT engine (do not auto-continue)
  - Import threshold from `OPEN_ZERO_FILL_CIRCUIT_BREAKER`
  - Acceptance: open mode halts after 5 consecutive zero fills instead of just pausing.

- [ ] Add `cleanup_callback` to `ArbitrageEngine.__init__`:
  - New parameter: `cleanup_callback=None` (async callable, no arguments)
  - Store as `self.cleanup_callback`
  - Called in `_halt` and `_complete` to remove engine from `engines` dict
  - Defined in `open_position.py` and `close_position.py` as a closure: `async def cleanup(): context.bot_data["engines"].pop(symbol, None)`
  - Reason: `ArbitrageEngine` has no access to `bot_data` -- the cleanup callback is the clean way to decouple the engine from the Telegram layer
  - Acceptance: engine can remove itself from `engines` dict without importing or knowing about Telegram context.

- [ ] Add `_halt` method to `ArbitrageEngine`:
  - Set `self.state.is_running = False`
  - Save state via `self.state_store.save(...)`
  - Stop price feeds: `self.long_feed.stop()`, `self.short_feed.stop()`
  - Call `self.cleanup_callback()` if set -- removes engine from `engines` dict
  - Send notification: "ENGINE HALTED: {reason}. Manual review required. Use /open or /close to restart."
  - Log at ERROR level
  - Acceptance: engine fully stops, price feeds stopped, engine removed from registry, state preserved, user notified. `/open` can be called immediately after HALT without leftover connections.

- [ ] Handle `ChunkResult.halt_required` from executor:
  - In both `_check_and_execute_open` and `_run_close_loop`: after calling `executor.execute_chunk`, check `result.halt_required`
  - If True: call `_halt(result.halt_reason)`
  - Acceptance: any HALT signal from executor propagates to engine stop.

- [ ] Add `_complete` method to `ArbitrageEngine` for natural completion cleanup:
  - Called when OPEN is fully filled (`remaining <= 0` in `_check_and_execute_open`) and when CLOSE is fully closed (`remaining <= 0` in `_run_close_loop`)
  - Steps:
    1. Set `self.state.is_running = False`
    2. Stop price feeds: `self.long_feed.stop()`, `self.short_feed.stop()`
    3. Remove engine from `engines` dict in bot_data (same as `_halt`)
    4. For OPEN: call `self.state_store.save(...)` to persist final state
    5. For CLOSE: call `self.state_store.clear(...)` to remove state (position fully closed)
    6. Send notification: OPEN → "Операция завершена! Всего заполнено: {filled_total}". CLOSE → "Закрытие завершено! Всего закрыто: {filled_total}"
  - Replace the current inline cleanup in both `_check_and_execute_open` (lines 231-236) and `_run_close_loop` (lines 160-165) with a call to `_complete(mode)`
  - Also calls `self.cleanup_callback()` if set
  - Acceptance: after natural completion, all WebSocket connections are closed, engine removed from registry. No zombie tasks remain regardless of how the engine stopped.

- [ ] Handle `/stop` during active flatten in `ArbitrageEngine.stop()`:
  - Before cancelling `_task`, check if `self._executing` is True
  - If True: set a `_stop_requested` flag, do NOT cancel task immediately
  - The running loop checks `_stop_requested` after each `execute_chunk` call and exits cleanly
  - If `pending_flatten_order_id` is set in state at the moment of stop: notify user "Бот остановлен во время flatten. Ордер {order_id} на {exchange} может быть не исполнен. Проверь позицию вручную." and save state with the pending flatten fields populated
  - Acceptance: `/stop` never interrupts an in-flight flatten mid-execution. User is always notified if a flatten order may be in an unknown state.

### Phase 4: Startup Reconciliation (file: 2, modify 5)

**Dependencies:** Phase 3
**Can parallelize:** no

- [ ] Create `src/connectors/reconciliation.py`:
  - `@dataclass ReconciliationReport`:
    - `margin_modes: dict[str, str]` -- exchange_id -> margin mode
    - `leverages: dict[str, int | None]` -- exchange_id -> leverage
    - `open_positions: dict[str, list]` -- exchange_id -> list of open positions for this symbol
    - `balances: dict[str, Decimal]` -- exchange_id -> free USDT balance
    - `open_orders: dict[str, list]` -- exchange_id -> list of open orders for this symbol
    - `warnings: list[str]`
    - `errors: list[str]` -- critical issues that should block start
  - `async def reconcile(long_exchange, short_exchange, symbol: str) -> ReconciliationReport`:
    - Fetch positions from both exchanges: Bybit — `fetch_positions([symbol], params={'limit': 200})` (default limit=20 is too low, issue #21625); Phemex — `fetch_positions([symbol])` (no known limit issue)
    - Check margin mode per exchange:
      - Bybit: use `fetch_account_info()` or direct call to `/v5/account/info` → field `marginMode` (`ISOLATED_MARGIN` / `REGULAR_MARGIN` / `PORTFOLIO_MARGIN`) -- NOT `tradeMode` which is deprecated and always returns 0
      - Phemex: sign of `leverageEr` in position data (`<= 0` = cross, `> 0` = isolated)
    - If isolated detected on any exchange → attempt to switch to cross automatically via `set_margin_mode("cross", symbol)`
    - If switch succeeds → log info + add to report warnings: "Switched {exchange} from isolated to cross margin"
    - If switch fails AND open position exists → add to report errors (blocks start)
    - If switch fails AND no open position → retry once, then add to errors
    - Fetch balance from both exchanges (`fetch_balance()`) -- extract USDT free
    - Fetch open orders from both exchanges (`fetch_open_orders(symbol)`)
    - Populate warnings for: unexpected positions found, low balance (<100 USDT), open orders exist
    - Populate errors for: isolated margin that could not be switched with open position
  - `def format_report(report: ReconciliationReport) -> str` -- human-readable summary for Telegram notification
  - Acceptance: pure data-fetching, no side effects. All exceptions caught per-exchange (one exchange failing does not prevent checking the other). Under 120 lines.

- [ ] Wire reconciliation into `ArbitrageEngine.start()`:
  - After margin/leverage setup, before starting price feeds
  - Call `reconcile(self.long_ex, self.short_ex, symbol)`
  - Send formatted report via `_notify`
  - If `report.open_positions` is non-empty for either exchange: add to notification "WARNING: Found existing positions on {exchange}" (informational, does not block)
  - If `report.open_orders` is non-empty: add to notification "WARNING: Found {N} open orders on {exchange}" (informational, does not block)
  - If `report.errors` is non-empty: raise RuntimeError (blocks start)
  - If saved state contains `pending_flatten_order_id`: fetch that order from `pending_flatten_exchange`, check its status. Use `{"acknowledged": True}` param for ALL exchanges (required for Bybit — without it fetch_order returns empty object).
    - If fetch succeeds: notify user "Найден незакрытый flatten ордер {order_id} на {exchange}: статус={status}, заполнено={filled}. Проверь позицию вручную."
    - If fetch raises `OrderNotFound` (Bybit deletes cancelled order history after 24h): notify user "Flatten ордер {order_id} на {exchange} не найден в истории (прошло >24h). Статус неизвестен — проверь позицию на бирже вручную."
    - In both cases: clear `pending_flatten_order_id` and `pending_flatten_exchange` from state, allow engine to start. Do NOT block start — user has been warned.
  - Acceptance: user sees a reconciliation report in Telegram before the engine starts trading. Pending flatten orders from previous HALT are surfaced and resolved before trading resumes.

### Phase 5: Input Layer + Display + Logging (files: 8, 9, 10, 14)

**Dependencies:** Phase 1 (needs Decimal models)
**Can parallelize:** yes (all three files are independent)

- [ ] Update `src/bot/handlers/open_position.py`:
  - `enter_total`: `Decimal(update.message.text.strip().replace(",", "."))` instead of `float()`
  - `enter_chunk`: same Decimal conversion, THEN validate against both exchanges:
  - Pass `cleanup_callback` to `ArbitrageEngine` in `_start_open_engine`: `async def cleanup(): context.bot_data["engines"].pop(symbol, None)`
    - Load market info from both exchanges: `long_ex.markets[symbol]` and `short_ex.markets[symbol]`
    - Calculate minimum valid chunk: `max(long_min_qty, short_min_qty)` rounded up to the larger step size
    - If user chunk < minimum: reply "Минимальный чанк для {symbol} на {exchange} — {min_qty} токенов. Введи {suggested} или больше:" and return to CHUNK_SIZE state
    - If exchanges not yet loaded (market info unavailable): skip validation, log warning
  - `enter_spread`: same Decimal conversion
  - `OperationConfig` construction already expects Decimal after Phase 1
  - Acceptance: user cannot start engine with chunk_size that would round to 0 on either exchange. Bot suggests correct value.

- [ ] Update `src/bot/handlers/close_position.py`:
  - `enter_chunk`: Decimal conversion, same chunk validation as open_position (validate against both exchanges for the selected symbol)
  - `OperationConfig` construction in `_start_close_engines`: `total_size`, `chunk_size` as Decimal
  - `pos_total` calculation: always read from raw state dict via `Decimal(str(s.get("position_total") or s["total_size"]))` — raw dict values after JSON round-trip are strings ("800"), and `:.4f` format spec raises `TypeError` on strings. Both display sites: `close_cmd` (line ~42, symbol display) and `select_symbol` (line ~81, pagination) must use this conversion.
  - Validate `pos_total > 0` in `_start_close_engines` before creating engine: if `pos_total <= Decimal("0")`, send message "Позиция в state равна 0 для {symbol}. Закрывать нечего. Проверь позицию на бирже вручную." and skip that symbol (continue to next if closing all)
  - Pass `cleanup_callback` to each `ArbitrageEngine`: `async def cleanup(): context.bot_data["engines"].pop(symbol, None)`
  - Cross-check `pos_total` against reconciliation: after reconciliation runs in `ArbitrageEngine.start()`, if the engine detects that `report.open_positions` total differs from `state.config.total_size` by more than 1 token, send notification: "ВНИМАНИЕ: в state {state_total} токенов, на бирже {exchange_total}. Закрываю {state_total}. Если неверно — останови бот и скорректируй вручную." Do NOT auto-correct — user decides.
  - Acceptance: no `float()` for financial user input. Invalid chunk size rejected before engine starts. User is always warned if state amount differs from real exchange position.

- [ ] Update `src/utils/helpers.py`:
  - Type hints: `format_spread(spread: Decimal | float) -> str`, `format_price(price: Decimal | float) -> str`, `format_size(size: Decimal | float) -> str`
  - Internal: cast to `float()` for formatting only (f-string formatting with Decimal works but explicit cast is cleaner)
  - Acceptance: functions accept both Decimal and float gracefully.

- [ ] Fix log rotation in `main.py`:
  - Replace `FileHandler(log_filename)` with `RotatingFileHandler(log_dir / "bot.log", maxBytes=10_000_000, backupCount=4, encoding="utf-8")`
  - Remove timestamp-based `log_filename` variable and its `datetime` import if unused
  - Result: max 5 files (`bot.log` + `bot.log.1..4`) = 50MB total. Old logs auto-rotated when file hits 10MB.
  - Acceptance: `logs/` directory never grows beyond 50MB regardless of number of restarts.

- [ ] Fix UTC timezone in `src/utils/helpers.py:parse_start_time`:
  - User always enters time in UTC. Server may be in any timezone.
  - Replace `datetime.now()` with `datetime.now(timezone.utc)`
  - Parse user input as UTC: `target = now.replace(hour=hours, minute=minutes, second=sec_int, microsecond=microsecond)` — result is UTC-aware datetime
  - If `target <= now`: add 1 day (unchanged logic)
  - Return UTC-aware datetime (not naive)
  - Update prompt text in `open_position.py` and `close_position.py`: `"Start time in UTC (e.g. \`18:00:00.5\` or \`now\`):"`
  - Update summary display: append " UTC" to time_display string
  - Acceptance: user enters "16:00:00", server in UTC+3, bot starts at exactly 16:00 UTC.

- [ ] Fix scheduler to use UTC in `src/strategy/scheduler.py`:
  - Replace `datetime.now()` with `datetime.now(timezone.utc)`
  - `task.start_time` is now UTC-aware, `datetime.now(timezone.utc)` is also UTC-aware — subtraction works correctly
  - Acceptance: scheduled delay is correct regardless of server timezone.

- [ ] Fix "Stop All" dict mutation in `src/bot/handlers/stop.py`:
  - In `select_engine`, the `__ALL__` branch iterates `engines.items()` directly: `for symbol, engine in engines.items()`
  - After cleanup_callback is added (Phase 3), `engine.stop()` calls `cleanup_callback()` which does `engines.pop(symbol)` — modifying the dict during iteration throws `RuntimeError: dictionary changed size during iteration`
  - Fix: copy the dict before iterating — `for symbol, engine in list(engines.items()):`
  - `stopall.py` already does this correctly at line 15 — use the same pattern
  - Acceptance: `/stop` → "Stop All" stops all engines reliably. No RuntimeError. No engine left running silently.

## Edge Cases

| Case | Expected behavior |
| ---- | ----------------- |
| Flatten order times out (no fill) | Retry once with same RETRY_OFFSET (3%, NOT wider). If retry also fails, HALT engine + notify. |
| Flatten order partially fills | Accept partial fill as success (position partially reduced). Log remaining exposure. HALT and notify so user can handle manually. |
| Margin error on second leg, first leg filled | Immediately flatten first leg. HALT engine + notify with margin info regardless of flatten result. Message: "Недостаточно маржи на {exchange}. Flatten {'выполнен' if success else 'не выполнен'}. Проверь баланс." |
| Margin error on second leg, first leg also failed | Both failed -- no position exposure. Notify, return zero fill. Do NOT HALT (no risk). |
| 5 consecutive zero fills in OPEN mode | HALT engine. User must review why orders are not filling (price moved? exchange issue? chunk too large?). |
| 10 consecutive zero fills in CLOSE mode | HALT engine. Higher threshold because close mode is more urgent and transient failures are expected. |
| Startup finds existing positions | Warn via notification but allow start. User may be resuming after a crash. |
| Startup finds open orders | Warn via notification but allow start. User may have manual orders. |
| Startup cannot fetch balance | Warn (not error). Exchange might have temporary API issue. |
| CCXT returns `None` for filled amount | Treat as `Decimal("0")`. Already handled by `or 0` pattern, update to `Decimal("0")`. |
| JSON deserialization of old float-based state | `from_dict` uses `Decimal(str(value))` which handles both float and string source values. Backwards compatible. |
| `amount_to_precision` / `price_to_precision` returns string | Already true for CCXT. Convert to Decimal for internal use, convert to float only when passing back to CCXT `create_order`. |

## Risk Scenarios

| Scenario | Max loss | Mitigation |
| -------- | -------- | ---------- |
| Flatten fails (order not filled + retry fails) | One unhedged leg exposure (1 chunk size worth of directional risk) | HALT engine immediately. Loud CRITICAL notification. User must manually close on exchange. |
| Margin error on second leg after first leg fills | One unhedged leg for the time it takes to flatten (~10 seconds) | Flatten uses aggressive price offset (3-5%). Market would need to move >5% in 10s to cause meaningful loss. |
| Circuit breaker triggers incorrectly (transient API issues) | Missed trading opportunity (not financial loss) | User can restart via Telegram. Thresholds are configurable. 5/10 consecutive failures is a strong signal of a real problem. |
| Decimal precision causes order rejection | Order rejected by exchange (no position opened) | CCXT `amount_to_precision` / `price_to_precision` handles exchange-specific precision. Convert to float only at CCXT boundary. |
| Old state file with float values loaded | None (backwards compatible) | `Decimal(str(value))` works for both `Decimal(str(0.001))` and `Decimal(str("0.001"))` |

## Rules to Enforce

1. `rules/architecture/CODE_STYLE.md` -- `Decimal` for all financial math, no bare `except:`, no `print()`, type hints everywhere
2. `rules/trading/FUNDING_RATE_ARB.md` -- Decimal calculations, entry/exit conditions
3. `rules/trading/ORDER_EXECUTION.md` -- Fill management, slippage protection, never leave unhedged position
4. `rules/trading/RISK_MANAGEMENT.md` -- Circuit breakers, pre-trade validation
5. `rules/architecture/ERROR_HANDLING.md` -- Specific exceptions, no silent failures, retry patterns
6. `rules/architecture/PROJECT_STRUCTURE.md` -- Module layout, dependency direction (strategy must NOT import connectors directly)

## Dependency Direction Compliance

Note: `src/strategy/arbitrage.py` currently imports from `src/connectors/executor.py` and `src/connectors/price_feed.py`. This violates `rules/architecture/PROJECT_STRUCTURE.md` ("Strategy MUST NOT import connectors"). However, `ArbitrageEngine` is not a pure strategy -- it is an orchestrator that wires connectors to strategy logic. This is an existing architectural decision and is OUT OF SCOPE for this task. The reconciliation module goes in `src/connectors/` (correct -- it uses exchange APIs directly).

## NOT in Scope

- P&L tracking or reporting
- Order book depth analysis (user manages chunk sizing manually)
- Margin ratio monitoring during runtime
- Slippage tracking or reporting
- Commission/fee tracking
- Funding rate monitoring or funding rate arbitrage signal detection
- New Telegram commands
- Tests (separate task)
- Refactoring ArbitrageEngine out of strategy/ (architectural decision for later)
- WebSocket reconnection improvements
- Rate limit tracking
