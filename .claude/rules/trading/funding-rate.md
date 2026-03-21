---
description: "Funding rate arbitrage mechanics and strategy rules"
globs: ["src/strategy/**", "src/models/**"]
---

# Funding Rate Arbitrage Rules

## Core Concept

Funding rate = periodic payment between long and short holders on perpetual futures.
- Positive rate → longs pay shorts
- Negative rate → shorts pay longs

**Arbitrage:** When Exchange A rate >> Exchange B rate (or vice versa), open:
- SHORT on the exchange with higher rate (receive funding)
- LONG on the exchange with lower rate (pay less funding)
- Net profit = |rate_high - rate_low| × position_size - fees

## Calculations — ALWAYS use Decimal

```python
from decimal import Decimal

spread = Decimal(str(rate_high)) - Decimal(str(rate_low))
net_profit = spread * position_size - total_fees
annualized_return = spread * Decimal("3") * Decimal("365")  # 3 funding periods/day × 365 days
```

## Entry Conditions (ALL must be true)

1. Spread > minimum threshold (configurable, e.g., 0.01%)
2. Spread persisted for N consecutive readings (not a spike)
3. Sufficient liquidity on both exchanges
4. Risk manager approves position size
5. No existing position in this pair already

## Exit Conditions (ANY triggers exit)

1. Spread compressed below exit threshold
2. Spread inverted (would now lose money)
3. Position age exceeded max holding period
4. Risk limit breached (drawdown, exposure)
5. Manual override / emergency shutdown

## Funding Rate Data

- Fetch from both exchanges via REST and/or WebSocket
- Store with timestamp for historical analysis
- Validate: rate must be within reasonable bounds (-1% to +1% per period)
- Cross-check: if rate suddenly jumps >0.5%, verify before acting

## NEVER

- Use float for rate calculations — always Decimal
- Enter a position based on a single rate reading — require persistence
- Ignore fees in profitability calculation
- Open one leg without confirming the other
- Assume funding rates are static — they change every period

Full reference: `rules/FUNDING_RATE_ARB.md`
