---
description: "Project structure and module boundaries for the arbitrage bot"
globs: ["src/**"]
---

# Project Structure Rules

## Module Layout

```
src/
├── config/          # All configuration (env loading, constants, parameters)
├── connectors/      # Exchange API integrations (Binance, Phemex, Bybit)
│   ├── manager.py   # Exchange instance management (CCXT)
│   ├── executor.py  # Dual-leg order execution
│   └── price_feed.py # WebSocket price streaming
├── strategy/        # Strategy engine (signal detection, entry/exit logic)
├── risk/            # Risk management (position sizing, exposure limits)
├── execution/       # Order execution (simultaneous placement, confirmation)
├── portfolio/       # Portfolio tracking (P&L, positions, balances)
├── monitoring/      # Logging, alerting, metrics
├── models/          # Data models (Position, Order, FundingRate, etc.)
└── utils/           # Shared utilities (time, math, formatting)
```

## NEVER

- Put config outside `src/config/`
- Put tests inside `src/` — tests go in `tests/`
- Import from strategy → connectors directly — use the exchange interface
- Create circular imports between modules
- Put business logic in `utils/` — it's for pure helpers only

## Module Dependencies (allowed direction →)

```
config → (no imports from other src modules)
models → config
utils → config, models
connectors → config, models, utils
risk → config, models, utils
strategy → config, models, utils, risk (NOT connectors)
execution → config, models, utils, connectors, risk
portfolio → config, models, utils, connectors
monitoring → config, models, utils
```

Strategy MUST NOT import connectors. It works with abstract interfaces so strategies are testable without real API calls.

Full reference: `rules/architecture/PROJECT_STRUCTURE.md`
