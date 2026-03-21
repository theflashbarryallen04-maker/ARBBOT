---
description: "Exchange API integration rules for Binance, Phemex, and Bybit"
globs: ["src/connectors/**"]
---

# Exchange API Rules

## General API Patterns

- Use async/await for all API calls
- Set explicit timeouts (10s for REST, 30s for WebSocket heartbeat)
- Respect rate limits — track request weight, pause before hitting limit
- Validate all responses — check for expected fields, handle missing data
- Log every API call: method, endpoint, params (redact secrets), response time, status

## Authentication

- API keys ONLY from environment variables — NEVER hardcoded
- HMAC signature computed per-request with timestamp
- Timestamp sync: check server time drift, adjust if >1s difference

## REST API

- GET requests: safe to retry on timeout (idempotent)
- POST/DELETE requests: check order status before retrying
- Rate limit tracking: decrement available weight, reset on window boundary
- Parse error responses: extract error code and message

## WebSocket

- Maintain persistent connections for: funding rate updates, order fills, balance changes
- Heartbeat/ping every 20s (or per exchange requirement)
- Auto-reconnect on disconnect with exponential backoff
- Resubscribe to all streams after reconnection
- Detect stale streams: if no message for >30s, reconnect

## Exchange Interface (Abstract)

Every exchange connector MUST implement:

```python
class ExchangeConnector(ABC):
    async def get_funding_rate(self, symbol: str) -> FundingRate
    async def get_funding_rate_history(self, symbol: str, limit: int) -> list[FundingRate]
    async def get_position(self, symbol: str) -> Position | None
    async def get_balance(self) -> Balance
    async def place_order(self, order: OrderRequest) -> OrderResponse
    async def cancel_order(self, order_id: str, symbol: str) -> bool
    async def get_order_status(self, order_id: str, symbol: str) -> OrderStatus
    async def subscribe_funding_rates(self, symbols: list[str], callback: Callable) -> None
```

## NEVER

- Hardcode API keys or secrets
- Send requests without timeout
- Retry POST/DELETE without checking if original succeeded
- Ignore rate limits — will get IP banned
- Use synchronous HTTP calls — always async
- Trust WebSocket data without validation
- Log API keys or secrets (even partially)

Full reference: `rules/EXCHANGE_API.md`
