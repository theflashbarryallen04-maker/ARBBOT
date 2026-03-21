---
description: "Code style and conventions for the arbitrage bot"
globs: ["src/**", "tests/**"]
---

# Code Style Rules

## Python

- Type hints on ALL function signatures (params + return)
- `from decimal import Decimal` for all financial math — NEVER float
- `logging` module for all output — NEVER `print()`
- Explicit exception types — NEVER bare `except:`
- Explicit imports — NEVER `from X import *`
- Docstrings on all public functions (one-liner or Google style)
- Max file length: 200 lines (utils/helpers: 100 lines)
- Constants in UPPER_SNAKE_CASE
- Classes in PascalCase, functions/variables in snake_case
- Use `dataclass` or `pydantic.BaseModel` for data models
- Use `asyncio` for concurrent operations (API calls, WebSocket)
- Use `enum.Enum` for fixed sets (OrderSide, OrderType, ExchangeId)

## TypeScript (if used)

- Strict types — no `any`
- `BigNumber` or equivalent for financial math
- Structured logger — no `console.log`
- Max file length: 200 lines
- Use interfaces for exchange abstractions
- Use `enum` for fixed sets

## Both

- One class/concern per file
- Functions under 30 lines (extract if longer)
- No magic numbers — use named constants from config
- Guard clauses over nested if/else
- Early return pattern

## NEVER

- `float()` for money/rates/prices — use `Decimal`
- Bare `except:` or `catch(e)` without specific type
- `print()` / `console.log` for logging
- Files over 200 lines
- Functions over 30 lines
- Hardcoded API keys, URLs, or credentials
- Magic numbers without named constants

Full reference: `rules/architecture/CODE_STYLE.md`
