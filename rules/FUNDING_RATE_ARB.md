# Funding Rate Arbitrage — Full Reference

v1.0.0

## What is Funding Rate?

Perpetual futures don't expire, so exchanges use a **funding rate mechanism** to keep the perpetual price anchored to the spot price.

- **Positive funding rate:** Perpetual trades above spot → longs pay shorts
- **Negative funding rate:** Perpetual trades below spot → shorts pay longs
- **Payment frequency:** Typically every 8 hours (some exchanges: 4h or 1h)
- **Rate magnitude:** Usually -0.1% to +0.1% per period, but can spike to ±1%+ in volatile markets

## The Arbitrage

When funding rates differ between two exchanges for the same asset:

```
Exchange A: BTC-PERP funding rate = +0.05% (longs pay shorts)
Exchange B: BTC-PERP funding rate = +0.01% (longs pay shorts)
Spread: 0.04%

Strategy:
- SHORT on Exchange A (receive 0.05% funding)
- LONG on Exchange B (pay 0.01% funding)
- Net: receive 0.04% per funding period
- Market-neutral: price moves cancel out between legs
```

## Profitability Math

```
gross_profit_per_period = spread × position_size
daily_profit = gross_profit_per_period × periods_per_day
annual_profit = daily_profit × 365

costs_per_period = (
    trading_fee_exchange_A × position_size × 2 +  # entry + exit
    trading_fee_exchange_B × position_size × 2 +  # entry + exit
    slippage_A + slippage_B +
    funding_cost_on_losing_leg
)

net_profit_per_period = gross_profit - costs_per_period
```

### Break-even Spread

```
min_spread = (fee_A + fee_B) × 2 / holding_periods + margin_cost
```

If holding for 10 periods with 0.04% fees on each exchange:
```
min_spread = (0.04% + 0.04%) × 2 / 10 = 0.016% per period
```

## Risk Factors

### 1. Spread Convergence / Inversion
The spread can compress or flip. If funding rates equalize, you stop earning. If they invert, you lose money.

**Mitigation:** Exit threshold — close when spread drops below exit_threshold.

### 2. Liquidation Risk
Even though the position is market-neutral, each leg has independent margin. A large price move can liquidate one leg before the other profits.

**Mitigation:** Use low leverage (2-3x max), maintain sufficient margin on both exchanges, set stop-losses.

### 3. Execution Risk
Orders might not fill simultaneously. One leg fills, the other doesn't → temporary unhedged exposure.

**Mitigation:** Limit orders with tight timeouts, emergency hedge logic, position size within order book depth.

### 4. Exchange Risk
Exchange downtime, API failures, withdrawal freezes, or insolvency.

**Mitigation:** Don't over-allocate to any single exchange. Monitor exchange health. Have withdrawal plans.

### 5. Fee Changes
Exchanges can change fee structures, funding calculation methods, or payment frequencies.

**Mitigation:** Monitor for announcements. Recalculate profitability regularly.

## Funding Rate Calculation Methods

### Binance
```
Funding Rate = Average Premium Index + clamp(Interest Rate - Premium Index, -0.05%, 0.05%)
Interest Rate = 0.03% / day = 0.01% per 8h period
Payment: every 8 hours (00:00, 08:00, 16:00 UTC)
```

### Phemex
```
Funding Rate = clamp(Average Premium Index, -0.75%, 0.75%)
Payment: every 8 hours (00:00, 08:00, 16:00 UTC)
```
Further details: research actual calculation method via `/research Phemex funding rate calculation`.

## Position Management

### Entry Criteria
1. Spread > entry_threshold for >= N consecutive periods
2. Both exchanges have sufficient liquidity (order book depth > 2x position)
3. Risk manager approves
4. No existing position in this pair

### Exit Criteria
1. Spread < exit_threshold
2. Spread inverted
3. Max holding period reached
4. Risk limit breached
5. Manual override

### Rebalancing
If one leg's unrealized P&L causes margin imbalance:
1. Transfer funds between exchanges (slow — requires withdrawal/deposit)
2. OR adjust position sizes to equalize margin ratios
3. OR close the position if margin is critically low on either side

## Data Points to Track

| Metric | Source | Frequency |
| ------ | ------ | --------- |
| Current funding rate (both exchanges) | REST + WS | Real-time |
| Predicted next funding rate | REST | Every period |
| Funding rate history (30d+) | REST | Daily update |
| Order book depth | WS | Real-time |
| Our positions (both exchanges) | REST + WS | Real-time |
| Balances (both exchanges) | REST | Every minute |
| Fee rates | REST | Daily |
| Realized P&L | Internal | Per trade |
| Unrealized P&L | Calculated | Real-time |
