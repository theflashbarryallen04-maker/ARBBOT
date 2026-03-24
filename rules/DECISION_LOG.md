# Decision Log v1.0.0

Bad architectural/trading decisions caught during implementation. The `/architect` reads this during planning, and `/build` reads it before implementing — so the same mistake doesn't repeat.

## Format

```markdown
### D-{NNN}: {Short title}

- **Date:** YYYY-MM-DD
- **Component:** {filepath}
- **What happened:** {What the agent did}
- **Why it was wrong:** {Why it broke the bot or violated safety rules}
- **Correct approach:** {What should have been done instead}
- **Category:** {FINANCIAL | EXECUTION | API | STATE | ARCHITECTURE}
```

## Categories

| Category       | Meaning                                        | Example                                                    |
| -------------- | ---------------------------------------------- | ---------------------------------------------------------- |
| FINANCIAL      | Calculation error or precision issue            | Using float for funding rate calculation                    |
| EXECUTION      | Order execution safety violation                | Placing leg 2 without confirming leg 1                     |
| API            | Exchange API misuse                             | Retrying POST order without checking status                |
| STATE          | Inconsistent internal state                     | Marking position closed before exchange confirmation       |
| ARCHITECTURE   | Wrong module boundary or dependency direction   | Strategy importing directly from connector implementation  |

## Entries

### D-001: pre_trade_check exception fall-through allows unvalidated order execution

- **Date:** 2026-03-24
- **Component:** `src/execution/arbitrage.py`
- **What happened:** The `except Exception` block in both `_run_close_loop` (line 283) and `_check_and_execute_open` (line 396) only logged the error. Without `continue`/`return`, execution fell through to `self._executing = True` and then `execute_chunk()`.
- **Why it was wrong:** Orders were placed without risk manager validation when `pre_trade_check()` raised an exception. This violates the NEVER rule: "Place an order without risk manager validation."
- **Correct approach:** Always `continue` (in loops) or `return` (in functions) after catching a `pre_trade_check` exception, so execution never reaches order placement without successful risk validation.
- **Category:** EXECUTION
