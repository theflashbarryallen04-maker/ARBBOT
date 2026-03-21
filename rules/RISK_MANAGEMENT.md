# Risk Management — Full Reference

v1.0.0

## Capital Allocation

| Parameter | Default | Range | Description |
| --------- | ------- | ----- | ----------- |
| max_position_pct | 5% | 1-10% | Max capital per single arb pair |
| max_total_exposure_pct | 50% | 20-80% | Max total capital deployed |
| max_single_exchange_pct | 30% | 15-50% | Max capital on one exchange |
| reserve_pct | 20% | 10-50% | Capital reserved for emergencies |

## Risk Limits

| Limit | Default | Description |
| ----- | ------- | ----------- |
| max_daily_loss | 2% | Halt all trading if daily P&L < -2% |
| max_weekly_loss | 5% | Halt all trading if weekly P&L < -5% |
| max_position_loss | 1% | Close position if unrealized P&L < -1% of position |
| max_leverage | 3x | Maximum leverage on any single leg |
| min_margin_ratio | 15% | Close position if margin ratio drops below 15% |

## Circuit Breakers

### Level 1: WARNING (log + alert, continue trading)
- Single API failure
- Spread spike >2 standard deviations
- Balance drift >0.5% from tracked value

### Level 2: PAUSE (stop new entries, maintain existing positions)
- 3+ consecutive API failures on one exchange
- Spread spike >3 standard deviations
- Daily P&L down >1%
- Funding rate anomaly (>0.5% in one period)

### Level 3: HALT (close all positions, stop everything)
- Both exchanges unreachable
- Daily P&L down >2%
- Balance mismatch >2% from tracked value
- Manual emergency stop

## Pre-Trade Validation Checklist

Every order MUST pass ALL of these before execution:

```python
def validate_trade(order: OrderRequest) -> ValidationResult:
    checks = [
        check_position_size_limit(order),      # Within per-pair limit
        check_total_exposure_limit(order),      # Within total exposure limit
        check_single_exchange_limit(order),     # Within per-exchange limit
        check_available_margin(order),          # Sufficient margin on exchange
        check_leverage_limit(order),            # Within max leverage
        check_circuit_breakers(),               # No active circuit breakers
        check_exchange_health(order.exchange),  # Exchange API responsive
        check_counterpart_ready(order),         # Other leg can be placed
        check_order_book_depth(order),          # Sufficient liquidity
        check_daily_loss_limit(),               # Not at daily loss limit
    ]
    return ValidationResult(
        approved=all(c.passed for c in checks),
        failed_checks=[c for c in checks if not c.passed]
    )
```

## Position Monitoring

### Every 1 minute
- Check margin ratio on both exchanges
- Update unrealized P&L
- Check for liquidation proximity

### Every funding period (8h)
- Record actual funding payment
- Compare expected vs actual
- Update cumulative P&L

### Every 1 hour
- Reconcile tracked balance vs exchange balance
- Check for fee changes or announcements
- Evaluate spread trend (expanding or compressing)

## Emergency Procedures

### One Leg Liquidated
1. Immediately close the surviving leg
2. Record the loss
3. Trigger Level 3 circuit breaker
4. Alert operator

### Exchange Goes Down
1. Attempt reconnection with backoff
2. If down >5 minutes: hedge surviving leg on a third exchange (if available)
3. If down >30 minutes: close surviving leg at market
4. Alert operator

### Abnormal Funding Rate
1. Verify rate on exchange's website (not just API)
2. Check if other pairs show similar anomaly
3. If confirmed anomaly: do NOT enter, close existing positions
4. If false alarm: document and resume
