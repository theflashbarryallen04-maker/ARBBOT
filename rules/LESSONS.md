# Lessons Log

v1.0.0

> Auto-maintained by Claude. Newest entries first.
> Contains both VIOLATION entries and GOOD PATTERN entries.
> Claude reads this at the start of every coding session.

---

### L-001: pre_trade_check exception must block execution, not fall through

- **Date:** 2026-03-24
- **File:** `src/execution/arbitrage.py`
- **Violation:** When `risk_manager.pre_trade_check()` threw an exception, the `except` block logged the error but did NOT `continue`/`return`. Execution fell through to `self._executing = True`, meaning orders were placed without risk validation.
- **Fix:** Added `continue` (in `_run_close_loop`) and `return` (in `_check_and_execute_open`) after logging the exception, so chunks are skipped when pre_trade_check fails.
- **Rule:** "Place an order without risk manager validation — NEVER" (rules/trading/risk-management.md)
- **Category:** EXECUTION
