from __future__ import annotations

import asyncio
import logging
import time

from exchange.price_feed import PriceFeed
from exchange.executor import OrderExecutor
from strategy.models import OperationState, Mode
from storage.state_store import StateStore

logger = logging.getLogger(__name__)


class ArbitrageEngine:
    """Core engine: monitors spread and executes orders."""

    def __init__(
        self,
        state: OperationState,
        long_exchange,
        short_exchange,
        state_store: StateStore,
        notify_callback=None,
    ):
        self.state = state
        self.long_ex = long_exchange
        self.short_ex = short_exchange
        self.state_store = state_store
        self.notify = notify_callback

        self.long_feed: PriceFeed | None = None
        self.short_feed: PriceFeed | None = None
        self.executor: OrderExecutor | None = None
        self._task: asyncio.Task | None = None
        self._executing = False
        self._price_event = asyncio.Event()
        self._consecutive_zero = 0

    async def start(self):
        """Start the arbitrage engine."""
        symbol = self.state.config.symbol

        # Set cross margin and leverage 1x on both exchanges
        for ex in [self.long_ex, self.short_ex]:
            # Set cross margin mode (best effort — may fail if position exists)
            try:
                await ex.set_margin_mode("cross", symbol)
                logger.info(f"Cross margin set on {ex.id}")
            except Exception as e:
                logger.warning(f"set_margin_mode on {ex.id}: {e}")
                # Verify actual mode
                actual_mode = await self._get_margin_mode(ex, symbol)
                if actual_mode and actual_mode != "cross":
                    await self._notify(
                        f"WARNING: {ex.id} margin is '{actual_mode}'. "
                        f"Cannot change while position is open — continuing."
                    )
                    logger.warning(f"Margin mode is '{actual_mode}' on {ex.id}")

            # Set leverage 1x
            try:
                await ex.set_leverage(1, symbol)
                logger.info(f"Leverage 1x set on {ex.id}")
            except Exception as e:
                err_str = str(e).lower()
                if "not modified" in err_str or "no change" in err_str or "already" in err_str:
                    logger.info(f"Leverage already 1x on {ex.id}")
                else:
                    await self._notify(f"CRITICAL: Failed to set 1x leverage on {ex.id}: {e}")
                    raise RuntimeError(f"Cannot set leverage on {ex.id}: {e}")

        # Start price feeds with shared event
        self.long_feed = PriceFeed(self.long_ex, symbol, self._price_event)
        self.short_feed = PriceFeed(self.short_ex, symbol, self._price_event)
        self.long_feed.start()
        self.short_feed.start()

        # Create executor
        self.executor = OrderExecutor(
            self.long_ex, self.short_ex, symbol, notify_callback=self.notify
        )

        self.state.is_running = True
        self._task = asyncio.create_task(self._run_loop())

        mode = self.state.config.mode.value.upper()
        await self._notify(
            f"Engine started in {mode} mode\n"
            f"Symbol: {symbol}\n"
            f"Long: {self.state.config.long_exchange}\n"
            f"Short: {self.state.config.short_exchange}\n"
            f"Target spread: {self.state.config.target_spread}%\n"
            f"Total: {self.state.config.total_size} | Chunk: {self.state.config.chunk_size}"
        )

    async def stop(self):
        """Stop the engine gracefully."""
        self.state.is_running = False
        if self._task:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
            self._task = None

        if self.long_feed:
            self.long_feed.stop()
        if self.short_feed:
            self.short_feed.stop()

        # Save state
        self.state_store.save(self.state.config.symbol, self.state.to_dict())
        await self._notify("Engine stopped. State saved.")

    def get_spread(self) -> float | None:
        """Calculate current spread."""
        if not self.long_feed or not self.short_feed:
            return None
        if self.long_feed.last_price is None or self.short_feed.last_price is None:
            return None

        long_price = self.long_feed.last_price
        short_price = self.short_feed.last_price

        if long_price == 0:
            return None

        return (short_price - long_price) / long_price * 100

    async def _run_loop(self):
        """Main monitoring loop."""
        await self._wait_for_prices()

        if self.state.config.mode == Mode.CLOSE:
            await self._run_close_loop()
        else:
            await self._run_open_loop()

    async def _run_open_loop(self):
        """OPEN mode: react instantly to price updates, check spread."""
        while self.state.is_running:
            try:
                self._price_event.clear()
                await self._check_and_execute_open()
                # Wait for next price update from either exchange
                try:
                    await asyncio.wait_for(self._price_event.wait(), timeout=30)
                except asyncio.TimeoutError:
                    pass  # check anyway after 30s
            except asyncio.CancelledError:
                break
            except Exception as e:
                logger.error(f"Engine loop error: {e}")
                await self._notify(f"Engine error: {e}")
                await asyncio.sleep(1)

    async def _run_close_loop(self):
        """CLOSE mode: execute chunks immediately, no spread check."""
        while self.state.is_running:
            try:
                remaining = self.state.remaining
                if remaining <= 0:
                    await self._notify(
                        f"Close complete! Total closed: {self.state.filled_total}"
                    )
                    self.state.is_running = False
                    self.state_store.clear(self.state.config.symbol)
                    return

                if self._executing:
                    await asyncio.sleep(0.5)
                    continue

                if self.long_feed.is_stale or self.short_feed.is_stale:
                    logger.warning("Price data is stale, waiting...")
                    await asyncio.sleep(1)
                    continue

                self._executing = True
                try:
                    chunk = min(self.state.config.chunk_size, remaining)
                    long_price = self.long_feed.last_price
                    short_price = self.short_feed.last_price

                    await self._notify(f"Closing chunk: {chunk} tokens")

                    filled = await self.executor.execute_chunk(
                        chunk, long_price, short_price, "close"
                    )

                    if filled > 0:
                        self.state.filled_total += filled
                        self.state_store.save(self.state.config.symbol, self.state.to_dict())
                        await self._notify(
                            f"Closed: {filled} | "
                            f"Progress: {self.state.filled_total}/{self.state.config.total_size} "
                            f"({self.state.progress_pct:.1f}%)"
                        )
                    else:
                        await asyncio.sleep(1)
                finally:
                    self._executing = False

            except asyncio.CancelledError:
                break
            except Exception as e:
                logger.error(f"Close loop error: {e}")
                await self._notify(f"Close error: {e}")
                await asyncio.sleep(1)

    async def _wait_for_prices(self):
        """Wait until both price feeds have data."""
        await self._notify("Waiting for price data...")
        while self.state.is_running:
            if (self.long_feed.last_price is not None and
                self.short_feed.last_price is not None):
                return
            await asyncio.sleep(1)

    async def _check_and_execute_open(self):
        """Check spread and execute if conditions met (OPEN mode)."""
        if self._executing:
            return

        if self.long_feed.is_stale or self.short_feed.is_stale:
            return

        spread = self.get_spread()
        if spread is None:
            return

        remaining = self.state.remaining
        if remaining <= 0:
            await self._notify(
                f"Operation complete! Total filled: {self.state.filled_total}"
            )
            self.state.is_running = False
            self.state_store.save(self.state.config.symbol, self.state.to_dict())
            return

        target = self.state.config.target_spread

        # Open when spread >= -target
        # spread > 0: short is more expensive than long (favorable)
        # spread between -target and 0: small loss, acceptable
        # spread < -target: loss too big, don't open
        if spread < -target:
            return

        self._executing = True
        try:
            chunk = min(self.state.config.chunk_size, remaining)
            long_price = self.long_feed.last_price
            short_price = self.short_feed.last_price

            await self._notify(
                f"Spread: {spread:.4f}% (max loss: {target}%)\n"
                f"Executing chunk: {chunk} tokens"
            )

            filled = await self.executor.execute_chunk(
                chunk, long_price, short_price, "open"
            )

            if filled > 0:
                self._consecutive_zero = 0
                self.state.filled_total += filled
                self.state_store.save(self.state.config.symbol, self.state.to_dict())
                await self._notify(
                    f"Filled: {filled} | "
                    f"Progress: {self.state.filled_total}/{self.state.config.total_size} "
                    f"({self.state.progress_pct:.1f}%)"
                )
            else:
                self._consecutive_zero += 1
                if self._consecutive_zero >= 5:
                    await self._notify(
                        f"WARNING: {self._consecutive_zero} consecutive zero-fill attempts. "
                        f"Pausing 30s. Check exchange positions."
                    )
                    await asyncio.sleep(30)
                    self._consecutive_zero = 0
        finally:
            self._executing = False

    async def _get_margin_mode(self, exchange, symbol) -> str | None:
        """Check current margin mode for a symbol via fetch_positions."""
        try:
            positions = await exchange.fetch_positions([symbol])
            for pos in positions:
                mode = pos.get("marginMode")
                if mode:
                    return mode
        except Exception as e:
            logger.warning(f"Could not verify margin mode on {exchange.id}: {e}")
        return None

    async def _notify(self, message: str):
        if self.notify:
            try:
                await self.notify(message)
            except Exception:
                pass
