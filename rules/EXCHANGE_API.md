# Exchange API — Full Reference

v1.0.0

## Binance Futures API

### Key Endpoints

| Endpoint | Method | Purpose | Rate limit weight |
| -------- | ------ | ------- | ----------------- |
| `/fapi/v1/fundingRate` | GET | Historical funding rates | 1 |
| `/fapi/v1/premiumIndex` | GET | Current funding rate + next | 1 |
| `/fapi/v1/ticker/bookTicker` | GET | Best bid/ask | 1 |
| `/fapi/v1/depth` | GET | Order book | 5-20 |
| `/fapi/v2/account` | GET | Account info + positions | 5 |
| `/fapi/v1/order` | POST | Place order | 1 |
| `/fapi/v1/order` | DELETE | Cancel order | 1 |
| `/fapi/v1/openOrders` | GET | Open orders | 1 |

### Rate Limits
- 2400 request weight per minute (IP)
- 300 orders per minute per account
- WebSocket: 5 messages per second

### WebSocket Streams
- `@markPrice@1s` — mark price + funding rate (1s interval)
- `@depth@100ms` — order book updates
- `@aggTrade` — aggregated trades
- `userData` — account updates, order fills (requires listen key)

### Authentication
- API Key in header: `X-MBX-APIKEY`
- Signature: HMAC SHA256 of query string with secret key
- Timestamp: `timestamp` parameter, must be within 5000ms of server time
- `GET /fapi/v1/time` to sync clock

### Testnet
- Base URL: `https://testnet.binancefuture.com`
- WebSocket: `wss://stream.binancefuture.com`
- Separate API keys from testnet.binancefuture.com

## Phemex API

### Key Endpoints

| Endpoint | Method | Purpose |
| -------- | ------ | ------- |
| `/md/v2/ticker/24hr` | GET | 24h ticker including funding rate |
| `/api-data/public/data/funding-rate-history` | GET | Historical funding rates |
| `/g-accounts/accountPositions` | GET | Account positions |
| `/g-orders/create` | POST | Place order |
| `/g-orders/cancel` | DELETE | Cancel order |
| `/g-orders/activeList` | GET | Open orders |

### Rate Limits
- 500 requests per 5 minutes (IP-based)
- WebSocket: connection limits apply

### WebSocket
- `wss://ws.phemex.com` — market data
- Streams: ticker, orderbook, trades, account updates

### Authentication
- API Key in header
- HMAC SHA256 signature
- Expiry-based (not timestamp)

### Testnet
- Base URL: `https://testnet-api.phemex.com`
- Separate API keys from testnet.phemex.com

### Error Codes (USDT Perpetual)
| Code | Meaning |
|---|---|
| `11001` | TE_NO_ENOUGH_AVAILABLE_BALANCE (insufficient margin) |
| `11058` | TE_QTY_TOO_SMALL (quantity below minimum) |
| `11056` | TE_QTY_TOO_LARGE |
| `TE_ERR_INCONSISTENT_POS_MODE` | Position mode mismatch — call `set_position_mode()` first |
| HTTP `429` | Rate limit — check header `X-RateLimit-Retry-After-CONTRACT` |

### Critical Nuances
- `cancel_order` for USDT perpetual (g-endpoints) **requires `posSide` parameter** — without it, cancel silently fails (CCXT issue #17835). Pass `params={"posSide": "Long" or "Short"}` explicitly.
- Margin mode NOT a separate field — determined by sign of `leverageEr` in position: `<= 0` = cross, `> 0` = isolated
- Funding rate symbol format: `.XXXFR8H` (not the trading symbol). Endpoint: `GET /exchange/public/data/funding-rate-history?symbol=.BTCFR8H`
- `edit_order` does NOT change size for USDT contracts (open CCXT issue #20910) — cancel and replace instead
- Position mode mismatch (`TE_ERR_INCONSISTENT_POS_MODE`): call `set_position_mode("one-way")` or `"hedged"` before placing orders

### Notes
- CCXT handles most Phemex-specific details automatically
- Requires `defaultType: "swap"` in CCXT config
- Run `/research Phemex API details` for full endpoint documentation

## Bybit API

### Key Endpoints

| Endpoint | Method | Purpose |
| -------- | ------ | ------- |
| `/v5/market/tickers` | GET | Ticker including funding rate |
| `/v5/market/funding/history` | GET | Historical funding rates |
| `/v5/position/list` | GET | Positions |
| `/v5/order/create` | POST | Place order |
| `/v5/order/cancel` | POST | Cancel order |

### Rate Limits
- 120 requests per minute (most endpoints)
- WebSocket: 240 subscriptions per connection

### WebSocket
- `wss://stream.bybit.com/v5/public/linear` — public
- `wss://stream.bybit.com/v5/private` — private

### Authentication
- API Key + HMAC SHA256
- Timestamp-based signature

### Testnet
- Base URL: `https://api-testnet.bybit.com`

### Error Codes (USDT Perpetual)
| Code | Meaning |
|---|---|
| `110007` | Available balance is insufficient |
| `110012` | Insufficient available balance |
| `110014` | Insufficient available balance to add margin |
| `110006` | Assets unable to cover position margin |
| `110017` | orderQty will be truncated to zero (amount rounds to 0) |
| `170140` | Order value exceeded lower limit (below minimum) |
| `10006` | Too many visits — API rate limit |
| `10018` | IP rate limit exceeded |
| `429` | HTTP-level rate limit |

### Critical Nuances
- `cancel_order` is **ASYNCHRONOUS** — API returns `retCode: 0` immediately but order may not be cancelled yet. Always add 500ms delay before `fetch_order` after cancel.
- `fetch_positions` returns max **20 positions** by default — always pass `params={'limit': 200}`
- `tradeMode` field in positions is **DEPRECATED**, always returns `0`. Real margin mode: `GET /v5/account/info` → field `marginMode` (`ISOLATED_MARGIN` / `REGULAR_MARGIN` / `PORTFOLIO_MARGIN`)
- `fetch_order` history: active orders cached (last 500), cancelled orders only available for 24h

### Notes
- CCXT handles Bybit v5 API
- Requires `defaultType: "swap"` in CCXT config
- `acknowledged: True` param required for fetch_order

## Exchange Interface Contract

Both exchange connectors MUST implement the same interface:

```python
from abc import ABC, abstractmethod
from decimal import Decimal
from models import FundingRate, Position, Balance, OrderRequest, OrderResponse, OrderStatus

class ExchangeConnector(ABC):
    """Abstract interface that every exchange connector must implement."""

    @abstractmethod
    async def get_funding_rate(self, symbol: str) -> FundingRate:
        """Get current funding rate for a symbol."""

    @abstractmethod
    async def get_funding_rate_history(
        self, symbol: str, limit: int = 100
    ) -> list[FundingRate]:
        """Get historical funding rates."""

    @abstractmethod
    async def get_position(self, symbol: str) -> Position | None:
        """Get current position for a symbol, or None if no position."""

    @abstractmethod
    async def get_balance(self) -> Balance:
        """Get account balance summary."""

    @abstractmethod
    async def place_order(self, order: OrderRequest) -> OrderResponse:
        """Place an order. Returns order response with ID and status."""

    @abstractmethod
    async def cancel_order(self, order_id: str, symbol: str) -> bool:
        """Cancel an order. Returns True if cancelled, False if already filled/cancelled."""

    @abstractmethod
    async def get_order_status(self, order_id: str, symbol: str) -> OrderStatus:
        """Get current status of an order."""

    @abstractmethod
    async def get_order_book(self, symbol: str, limit: int = 20) -> OrderBook:
        """Get order book for a symbol."""

    @abstractmethod
    async def subscribe_funding_rates(
        self, symbols: list[str], callback: Callable[[FundingRate], None]
    ) -> None:
        """Subscribe to real-time funding rate updates via WebSocket."""

    @abstractmethod
    async def subscribe_order_updates(
        self, callback: Callable[[OrderUpdate], None]
    ) -> None:
        """Subscribe to order fill/update notifications."""

    @abstractmethod
    async def close(self) -> None:
        """Clean up connections."""
```

## Common Patterns

### Retry with Backoff
```python
async def api_call_with_retry(func, max_retries=3, base_delay=1.0):
    for attempt in range(max_retries):
        try:
            return await asyncio.wait_for(func(), timeout=10.0)
        except (TimeoutError, aiohttp.ClientError) as e:
            if attempt == max_retries - 1:
                raise
            delay = base_delay * (2 ** attempt)
            logger.warning(f"Retry {attempt+1}/{max_retries} after {delay}s: {e}")
            await asyncio.sleep(delay)
```

### Rate Limit Tracking
```python
class RateLimiter:
    def __init__(self, max_weight: int, window_seconds: int):
        self.max_weight = max_weight
        self.window_seconds = window_seconds
        self.used_weight = 0
        self.window_start = time.monotonic()

    async def acquire(self, weight: int = 1):
        now = time.monotonic()
        if now - self.window_start >= self.window_seconds:
            self.used_weight = 0
            self.window_start = now
        if self.used_weight + weight > self.max_weight:
            sleep_time = self.window_seconds - (now - self.window_start)
            await asyncio.sleep(sleep_time)
            self.used_weight = 0
            self.window_start = time.monotonic()
        self.used_weight += weight
```
