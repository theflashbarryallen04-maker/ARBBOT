---
description: "Order execution rules for simultaneous cross-exchange trading"
globs: ["src/execution/**"]
---

# Order Execution Rules

## Simultaneous Execution

Funding rate arb requires placing orders on TWO exchanges near-simultaneously.

### Execution Flow

```
1. Risk manager validates both legs
2. Place leg 1 (exchange with better liquidity first)
3. Immediately place leg 2
4. Confirm both fills
5. If leg 2 fails → emergency: decide to hedge or close leg 1
```

### Order Types

- **Entry:** Use limit orders with short expiry (IOC or GTT 30s) to control slippage
- **Exit:** Use limit orders; fall back to market if limit doesn't fill within timeout
- **Emergency:** Market orders acceptable for emergency hedging

## Fill Management

- Track fill status for both legs independently
- Partial fill on one leg → wait up to timeout, then:
  - If >80% filled: accept and adjust other leg
  - If <80% filled: cancel and close the filled portion

## Slippage Protection

- Max slippage per leg: configurable (e.g., 0.05%)
- Limit order price = market price ± max_slippage
- If order book depth < required position size → reduce size or skip

## Post-Execution

- Confirm positions on both exchanges via GET
- Record: entry prices, sizes, fees, timestamps, order IDs
- Calculate actual spread vs expected spread
- If actual spread < minimum threshold after fees → flag for review

## NEVER

- Place market orders for entry (always limit with slippage bound)
- Place leg 2 if leg 1 was rejected (not failed — rejected means invalid)
- Leave an unhedged position open without emergency logic
- Update internal state before exchange confirms the fill
- Assume fill price = order price — always use actual fill data

Full reference: `rules/ORDER_EXECUTION.md`
