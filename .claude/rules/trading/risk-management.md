---
description: "Risk management rules for position sizing, exposure limits, and circuit breakers"
globs: ["src/risk/**", "src/strategy/**", "src/execution/**"]
---

# Risk Management Rules

## Position Sizing

- Max position per pair: configurable (e.g., 5% of total capital)
- Max total exposure: configurable (e.g., 50% of total capital)
- Position size = f(available_margin, spread, confidence, volatility)
- ALWAYS round down to exchange's lot size

## Exposure Limits

- Max single-exchange exposure: configurable (e.g., 30% of capital)
- Max correlated exposure: pairs with >0.8 correlation count as one position
- Track net exposure (long - short) per exchange — should be near zero

## Stop-Loss

- Per-position stop-loss: max loss before closing (e.g., 2% of position)
- Portfolio stop-loss: max daily/weekly drawdown (e.g., 5% daily)
- When stop-loss triggers → close BOTH legs, not just the losing one

## Circuit Breakers

- Rate anomaly: funding rate moves >0.5% in one period → pause new entries
- Exchange error: >3 consecutive API failures → pause trading on that exchange
- Balance mismatch: tracked balance differs from exchange balance by >1% → halt and reconcile
- Spread spike: spread moves >3 standard deviations → flag as suspicious, don't enter

## Pre-Trade Validation (MANDATORY)

Before EVERY order:

1. ✅ Position within size limits
2. ✅ Total exposure within limits
3. ✅ Sufficient margin on both exchanges
4. ✅ No active circuit breakers
5. ✅ Both legs can be placed (both exchanges responsive)

## NEVER

- Place an order without risk manager validation
- Override position limits programmatically — only manual override by operator
- Remove or weaken circuit breakers without explicit user approval
- Calculate position size with float — use Decimal
- Ignore margin requirements — always check before placing

Full reference: `rules/RISK_MANAGEMENT.md`
