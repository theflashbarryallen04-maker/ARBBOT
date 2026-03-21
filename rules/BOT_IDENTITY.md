# Bot Identity — Funding Rate & Spread Arbitrage Bot

v1.0.0

## What This Bot Is

A **cross-exchange perpetual futures arbitrage bot** controlled via Telegram. It captures price differentials between centralized exchanges by simultaneously opening opposing positions (long on one exchange, short on another), then closing both legs to lock in the spread profit.

**Primary strategy:** Spread-based arbitrage between perpetual futures markets on different exchanges.
**Future strategy:** Funding rate arbitrage (capturing funding rate differentials while remaining market-neutral).

## Supported Exchanges

| Exchange | CCXT ID | Type | Status |
| -------- | ------- | ---- | ------ |
| Binance | `binanceusdm` | USDT-M Perpetuals | Active |
| Phemex | `phemex` | USDT Perpetuals (swap) | Active |
| Bybit | `bybit` | USDT Perpetuals (swap) | Active |

## Architecture Overview

```
┌─────────────────────────────────────────────────┐
│                  TELEGRAM BOT                    │
│  (User interface — commands, conversations)      │
├─────────────────────────────────────────────────┤
│                                                  │
│  /open    → Multi-step dialog → ArbitrageEngine │
│  /close   → Load saved state → CloseEngine      │
│  /status  → Query engines + saved states         │
│  /balance → Query exchange balances              │
│  /stop    → Graceful stop, save state            │
│  /stopall → Emergency stop all                   │
│                                                  │
├─────────────────────────────────────────────────┤
│              STRATEGY LAYER                       │
│                                                  │
│  ArbitrageEngine                                 │
│  ├── PriceFeed (WebSocket + REST fallback)       │
│  ├── OrderExecutor (concurrent dual-leg orders)  │
│  ├── Spread Monitor (real-time calculation)      │
│  └── Modes: OPEN (spread-conditional)            │
│              CLOSE (greedy, no conditions)        │
│                                                  │
├─────────────────────────────────────────────────┤
│              EXCHANGE LAYER                       │
│                                                  │
│  ExchangeManager (CCXT async instance cache)     │
│  ├── Binance connector                           │
│  ├── Phemex connector                            │
│  └── Bybit connector                             │
│                                                  │
├─────────────────────────────────────────────────┤
│              STORAGE LAYER                        │
│                                                  │
│  StateStore (multi-position JSON persistence)    │
│  KeyStore (encrypted API credential storage)     │
│  Encryption (Fernet + PBKDF2, 480k iterations)   │
│                                                  │
├─────────────────────────────────────────────────┤
│              CONFIG                               │
│                                                  │
│  .env → Telegram token, user ID, exchange keys   │
│  settings.py → Centralized configuration         │
│                                                  │
└─────────────────────────────────────────────────┘
```

## Core Concepts

### Spread Arbitrage (Current)

```
spread = (short_price - long_price) / long_price × 100

OPEN: When spread >= -target_spread
  → BUY on long_exchange (aggressive limit order)
  → SELL on short_exchange (aggressive limit order)
  → Both placed concurrently

CLOSE: No spread check
  → SELL on long_exchange
  → BUY on short_exchange
  → Execute immediately in chunks
```

**Why it works:** Captures the price differential between exchanges. Profitable when the spread at close is tighter (or inverted) compared to the spread at open, minus fees and slippage.

### Funding Rate Arbitrage (Planned)

```
spread = funding_rate_exchange_A - funding_rate_exchange_B

When spread > min_threshold (sustained):
  → SHORT on exchange with higher funding rate (receive funding)
  → LONG on exchange with lower funding rate (pay less funding)
  → Net profit = spread × position_size per funding period
  → Market-neutral: price moves cancel out
```

**Why it works:** Funding rate payments are periodic (every 8h). By holding opposing positions, you collect the funding differential while price exposure cancels out.

## Execution Model

### Chunked Execution

Large positions are split into chunks to manage slippage and fill risk:

```
total_size = 10 BTC
chunk_size = 2 BTC
→ Execute 5 chunks of 2 BTC each
→ Each chunk: concurrent BUY + SELL
→ State saved after each chunk
```

### Aggressive Pricing

Orders use limit prices with aggressive offset for fast fills:

| Stage | Offset | Purpose |
| ----- | ------ | ------- |
| Initial | 2% from mid | Fast fill without market order |
| Retry | 3% from mid | Wider for difficult fills |
| Flatten | 2% from mid | Emergency close of naked leg |

### Leg-Out Protection

The most critical safety mechanism:

```
Both legs placed concurrently
  ├── Both fill → Success, save state
  ├── One fills, other doesn't → LEG-OUT
  │   ├── Retry unfilled leg at 3% wider offset
  │   │   ├── Retry succeeds → Both matched, save state
  │   │   └── Retry fails → FLATTEN filled leg immediately
  │   └── Result: Never left with naked exposure
  └── Neither fills → No action, retry next cycle
```

### Unequal Fill Handling

```
Leg A fills 2.0, Leg B fills 1.5 → Mismatch
  ├── Cancel smaller (Leg B)
  ├── Retry to fill remaining 0.5 on Leg B
  │   ├── Succeeds → Both at 2.0
  │   └── Fails → Flatten extra 0.5 on Leg A
  └── State tracks actual filled amounts
```

## Risk Controls

| Control | Implementation | Purpose |
| ------- | -------------- | ------- |
| Cross margin | Set on engine start | Pool collateral, prevent per-position liquidation |
| 1x leverage | Set on engine start | No amplification, minimal liquidation risk |
| Leg-out protection | OrderExecutor | Never leave naked single-leg exposure |
| Stale price detection | PriceFeed (30s timeout) | Pause on stale data |
| Zero-fill detection | ArbitrageEngine (5 consecutive) | Alert on liquidity issues |
| State persistence | StateStore (after each fill) | Crash recovery, resume capability |
| Single-user auth | Telegram middleware | Prevent unauthorized access |

## State Management

### Position Lifecycle

```
1. User /open BTC/USDT
2. Engine starts, executes chunks
3. After each chunk: state saved to disk
   { filled_total: 4.0, position_total: 4.0 }
4. User /stop → state persisted
5. User /open BTC/USDT again → loads position_total=4.0 as base
6. New fills accumulate on top of base
7. User /close → closes entire position_total
8. Completion → state cleared
```

### State File Format

```json
{
  "BTC/USDT:USDT": {
    "symbol": "BTC/USDT:USDT",
    "long_exchange": "binanceusdm",
    "short_exchange": "phemex",
    "total_size": 10.0,
    "chunk_size": 2.0,
    "target_spread": 0.5,
    "mode": "open",
    "filled_total": 6.0,
    "position_total": 6.0
  }
}
```

## Telegram Interface

### Commands

| Command | Purpose | Flow |
| ------- | ------- | ---- |
| `/start` | Help menu | Single response |
| `/open` | Open new position | 8-step conversation |
| `/close` | Close existing position | 4-step conversation |
| `/status` | View positions + spreads | Query + display |
| `/balance` | Check exchange balances | Query all exchanges |
| `/stop` | Stop one engine | Select + stop |
| `/stopall` | Emergency stop all | Immediate |
| `/scheduled` | View/cancel pending tasks | List + manage |

### Open Position Flow

```
/open
  → Enter pair (e.g., "BTC/USDT")
  → Select LONG exchange [buttons]
  → Select SHORT exchange [buttons]
  → Enter total size (tokens)
  → Enter chunk size (tokens per order)
  → Enter target spread (% acceptable loss)
  → Enter start time ("now" or "HH:MM:SS.f")
  → Confirm [Yes/No]
  → Engine starts or task scheduled
```

## Technology Stack

| Component | Technology | Purpose |
| --------- | ---------- | ------- |
| Exchange API | CCXT Pro (async) | Unified exchange interface, WebSocket |
| Bot framework | python-telegram-bot 20+ | Async Telegram bot with conversations |
| Encryption | cryptography (Fernet) | API key encryption at rest |
| Config | python-dotenv | Environment variable management |
| Runtime | Python 3.10+ asyncio | Async concurrency |
| Persistence | JSON files (atomic writes) | Position state storage |

## Design Principles

1. **Market-neutral** — Always hold opposing positions, never directional exposure
2. **Crash-safe** — State saved after every fill, resume from any point
3. **Fail-safe** — Leg-out protection prevents naked exposure
4. **Operator-controlled** — All actions through Telegram, no autonomous decisions without parameters
5. **Exchange-agnostic** — CCXT abstraction allows adding exchanges easily
6. **Chunked execution** — Manage slippage, reduce market impact
7. **Async-first** — Non-blocking I/O throughout, concurrent order placement

## What This Bot Is NOT

- **Not a high-frequency trading bot** — Operates on seconds/minutes, not microseconds
- **Not fully autonomous** — Requires operator to set parameters and initiate operations
- **Not a market maker** — Does not provide liquidity or manage order books
- **Not a prediction engine** — Does not forecast prices or funding rates
- **Not a portfolio manager** — Manages individual arb positions, not a diversified portfolio
