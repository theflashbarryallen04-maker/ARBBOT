from __future__ import annotations

import ccxt.pro as ccxt


class ExchangeManager:
    def __init__(self):
        self._exchanges: dict[str, ccxt.Exchange] = {}

    async def create(self, exchange_id: str, api_key: str, secret: str) -> ccxt.Exchange:
        """Create an authenticated async exchange instance."""
        cls = getattr(ccxt, exchange_id)
        config = {
            "apiKey": api_key,
            "secret": secret,
            "enableRateLimit": True,
        }
        # Phemex and Bybit need swap type
        if exchange_id in ("phemex", "bybit"):
            config["options"] = {"defaultType": "swap"}

        exchange = cls(config)
        # For binanceusdm, sandbox mode is available but we don't enable it by default
        self._exchanges[exchange_id] = exchange
        return exchange

    def get(self, exchange_id: str) -> ccxt.Exchange | None:
        return self._exchanges.get(exchange_id)

    async def close_all(self):
        for ex in self._exchanges.values():
            try:
                await ex.close()
            except Exception:
                pass
        self._exchanges.clear()

    async def close(self, exchange_id: str):
        ex = self._exchanges.pop(exchange_id, None)
        if ex:
            try:
                await ex.close()
            except Exception:
                pass
