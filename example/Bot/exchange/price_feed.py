from __future__ import annotations

import asyncio
import time
import logging

logger = logging.getLogger(__name__)


class PriceFeed:
    """Streams prices via ccxt.pro watch_ticker with one-time REST fallback."""

    def __init__(self, exchange, symbol: str, price_event: asyncio.Event | None = None):
        self.exchange = exchange
        self.symbol = symbol
        self.last_price: float | None = None
        self.last_update: float = 0
        self._task: asyncio.Task | None = None
        self._running = False
        self._price_event = price_event

    @property
    def is_stale(self) -> bool:
        if self.last_price is None:
            return True
        return (time.time() - self.last_update) > 30

    def start(self):
        self._running = True
        self._task = asyncio.create_task(self._stream_loop())

    def stop(self):
        self._running = False
        if self._task:
            self._task.cancel()
            self._task = None

    def _on_price(self, price: float):
        self.last_price = price
        self.last_update = time.time()
        if self._price_event:
            self._price_event.set()

    async def _stream_loop(self):
        while self._running:
            try:
                await self._stream_ws()
            except asyncio.CancelledError:
                break
            except Exception as e:
                logger.warning(f"WS error ({self.exchange.id}): {e}")
                # One-time REST fallback
                try:
                    ticker = await self.exchange.fetch_ticker(self.symbol)
                    self._on_price(ticker["last"])
                except Exception as rest_e:
                    logger.error(f"REST fallback also failed ({self.exchange.id}): {rest_e}")
                await asyncio.sleep(1)
                # Loop back to try WS again

    async def _stream_ws(self):
        while self._running:
            ticker = await self.exchange.watch_ticker(self.symbol)
            self._on_price(ticker["last"])
