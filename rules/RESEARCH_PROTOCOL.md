# Research Protocol — Full Reference

v1.0.0

## Purpose

Structured research is critical for this project because:
1. **Exchange APIs change** — endpoints, rate limits, and fees are not static
2. **Market conditions shift** — what worked last month may not work now
3. **Funding rate mechanics differ** — each exchange has its own calculation method
4. **Bad data kills profits** — decisions based on stale or incorrect data lose money

## Research Types

### Type 1: Exchange API Research
**Goal:** Document everything needed to build a connector for a new exchange.

**Checklist:**
- [ ] Official API documentation URL
- [ ] REST base URL (production + testnet)
- [ ] WebSocket URL (production + testnet)
- [ ] Authentication method and headers
- [ ] Rate limits (IP-based and account-based)
- [ ] Funding rate endpoint (current + historical)
- [ ] Order placement endpoint
- [ ] Position query endpoint
- [ ] Balance query endpoint
- [ ] Order book endpoint
- [ ] WebSocket streams for: funding rates, orders, positions
- [ ] Testnet availability and how to get test credentials
- [ ] Known quirks, bugs, or undocumented behavior
- [ ] API client libraries (official + community)
- [ ] Fee structure (maker, taker, funding)

### Type 2: Funding Rate Research
**Goal:** Understand funding rate behavior for specific pairs across exchanges.

**Checklist:**
- [ ] Current funding rates on all target exchanges
- [ ] Funding payment schedule (every 8h? 4h? 1h?)
- [ ] Funding rate calculation formula
- [ ] Historical funding rate data (30d minimum)
- [ ] Average spread between exchanges
- [ ] Maximum observed spread
- [ ] How long spreads typically persist
- [ ] Correlation between exchanges' rates
- [ ] Seasonal patterns (do rates spike at certain times?)
- [ ] Impact of market events on rates

### Type 3: Market Microstructure Research
**Goal:** Understand trading conditions and costs.

**Checklist:**
- [ ] Order book depth at various price levels
- [ ] Typical bid-ask spread
- [ ] Expected slippage at target position sizes
- [ ] Minimum order size and lot size
- [ ] Margin requirements (initial + maintenance)
- [ ] Maximum leverage
- [ ] Maximum position size
- [ ] Withdrawal/deposit times and fees between exchanges
- [ ] Mark price vs last price behavior

### Type 4: Strategy Research
**Goal:** Evaluate and compare arbitrage approaches.

**Checklist:**
- [ ] Existing open-source implementations (GitHub search)
- [ ] Academic papers on the topic
- [ ] Known variations of the strategy
- [ ] Historical backtest results (if available)
- [ ] Known failure modes
- [ ] How competitive is this strategy? (crowded or niche)
- [ ] Capital requirements for meaningful returns

### Type 5: Risk & Regulatory Research
**Goal:** Understand risks and compliance requirements.

**Checklist:**
- [ ] Exchange regulatory status (licensed? where?)
- [ ] Historical exchange incidents (downtime, hacks, freezes)
- [ ] Insurance fund details
- [ ] Withdrawal limits and KYC requirements
- [ ] Jurisdictional restrictions
- [ ] Tax implications of funding rate payments

## Research Quality Standards

### Source Hierarchy (most → least trustworthy)
1. Official exchange API documentation
2. Official exchange blog/announcements
3. Verified API responses (you fetched it yourself)
4. Reputable crypto data aggregators (CoinGlass, Coinalyze)
5. Community forums / developer discussions
6. Blog posts / articles (check date and author credibility)
7. Social media (treat as rumors — verify before using)

### Data Requirements
- All rates: 4+ decimal places, as percentages
- All timestamps: UTC, ISO-8601
- All prices: full exchange precision
- All fees: both percentage and absolute example
- Collection time: always noted
- Source: always linked

### Verification
- Every factual claim needs ≥2 independent sources
- API endpoints need to be tested (read-only GET requests)
- Fee structures need to match official fee page
- Unverifiable claims marked `[UNVERIFIED]`

## Report Template

```markdown
# Research: {Topic}

**Date:** YYYY-MM-DD
**Researcher:** Claude (/research agent)
**Type:** API | Funding Rate | Market | Strategy | Risk
**Status:** DRAFT | VERIFIED | OUTDATED
**Confidence:** HIGH | MEDIUM | LOW

## Executive Summary
- Bullet 1
- Bullet 2
- Bullet 3

## Methodology
- Sources: {list}
- Data collection: {how}
- Verification: {what was cross-checked}

## Findings

### {Sub-topic 1}
{Finding with data tables, numbers, and sources}

### {Sub-topic 2}
...

## Data Tables

| Metric | Value | Source | Date |
| ------ | ----- | ------ | ---- |

## Risks & Limitations
- {What could be wrong}
- {What couldn't be verified}
- {What might change soon}

## Recommendations
1. **{Action}** — {why, priority}
2. ...

## Open Questions
- {Things that need further investigation}

## Sources
1. {URL} — {what it provided}
2. ...
```

## When to Research

- **Before building a new connector:** Full API research
- **Before adding a new trading pair:** Funding rate + market microstructure
- **Before changing strategy parameters:** Strategy + risk research
- **Monthly:** Re-verify fee structures, rate limits, API changes
- **After an incident:** Post-mortem research on what happened
