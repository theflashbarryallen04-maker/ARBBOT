"""Risk manager: pre-trade checks and circuit breaker logic."""
from __future__ import annotations

import asyncio
import logging
from collections.abc import Callable
from decimal import Decimal
from typing import Any

from src.config.constants import (
    CLOSE_ZERO_FILL_CIRCUIT_BREAKER,
    OPEN_ZERO_FILL_CIRCUIT_BREAKER,
)
from src.utils.helpers import EXCHANGE_NAMES

logger = logging.getLogger(__name__)

# Health check timeout in seconds
HEALTH_CHECK_TIMEOUT = 10

# Default minimum margin in USDT
DEFAULT_MIN_MARGIN = Decimal("10")


class RiskManager:
    """Pre-trade validation and circuit breaker logic for ArbitrageEngine."""

    def __init__(
        self,
        long_exchange: Any,
        short_exchange: Any,
        symbol: str,
        notify_callback: Callable | None = None,
    ) -> None:
        self.long_ex = long_exchange
        self.short_ex = short_exchange
        self.symbol = symbol
        self._notify_callback = notify_callback
        self._consecutive_zero_open: int = 0
        self._consecutive_zero_close: int = 0

    async def pre_trade_check(self) -> tuple[bool, str | None]:
        """Run all pre-trade checks before execute_chunk.

        Returns (True, None) if trading is allowed,
        (False, reason) if the chunk should be skipped.
        """
        health_ok, health_reason = await self.check_exchange_health()
        if not health_ok:
            return False, health_reason

        margin_ok, margin_reason = await self.check_available_margin()
        if not margin_ok:
            return False, margin_reason

        return True, None

    async def check_available_margin(
        self, min_margin: Decimal = DEFAULT_MIN_MARGIN
    ) -> tuple[bool, str | None]:
        """Check that both exchanges have sufficient USDT margin.

        Queries fetch_balance() on both exchanges.
        Returns (True, None) if both have >= min_margin free USDT,
        (False, reason) otherwise.
        """
        for ex in [self.long_ex, self.short_ex]:
            name = EXCHANGE_NAMES.get(ex.id, ex.id)
            try:
                balance = await ex.fetch_balance()
                usdt_info = balance.get("USDT", {})
                free = Decimal(str(usdt_info.get("free", 0) or 0))
                if free < min_margin:
                    reason = f"Insufficient margin on {name}: {free} USDT (min: {min_margin})"
                    logger.warning(reason)
                    return False, reason
            except Exception as e:
                reason = f"Balance check failed on {name}: {e}"
                logger.error(reason)
                return False, reason
        return True, None

    async def check_exchange_health(self) -> tuple[bool, str | None]:
        """Ping both exchanges via fetch_ticker(symbol).

        Uses a 10-second timeout. Returns (False, reason) if either
        exchange does not respond.
        """
        for ex in [self.long_ex, self.short_ex]:
            name = EXCHANGE_NAMES.get(ex.id, ex.id)
            try:
                await asyncio.wait_for(
                    ex.fetch_ticker(self.symbol),
                    timeout=HEALTH_CHECK_TIMEOUT,
                )
            except asyncio.TimeoutError:
                reason = f"Exchange {name} not responding (timeout {HEALTH_CHECK_TIMEOUT}s)"
                logger.error(reason)
                return False, reason
            except Exception as e:
                reason = f"Exchange {name} health check failed: {e}"
                logger.error(reason)
                return False, reason
        return True, None

    async def record_fill(self, filled: Decimal, mode: str) -> tuple[bool, str | None]:
        """Record chunk fill result and check circuit breaker.

        If filled > 0, resets the consecutive zero counter for the mode.
        If filled == 0, increments the counter.
        Returns (True, None) to continue, (False, reason) to HALT.
        """
        if mode == "close":
            if filled > Decimal("0"):
                self._consecutive_zero_close = 0
            else:
                self._consecutive_zero_close += 1
                if self._consecutive_zero_close >= CLOSE_ZERO_FILL_CIRCUIT_BREAKER:
                    reason = (
                        f"Close mode: {self._consecutive_zero_close} "
                        f"consecutive zero-fill attempts"
                    )
                    logger.error("Circuit breaker triggered: %s", reason)
                    await self._notify(reason)
                    return False, reason
        else:
            if filled > Decimal("0"):
                self._consecutive_zero_open = 0
            else:
                self._consecutive_zero_open += 1
                if self._consecutive_zero_open >= OPEN_ZERO_FILL_CIRCUIT_BREAKER:
                    reason = (
                        f"{self._consecutive_zero_open} consecutive "
                        f"zero fills in open mode"
                    )
                    logger.error("Circuit breaker triggered: %s", reason)
                    await self._notify(reason)
                    return False, reason
        return True, None

    async def _notify(self, message: str) -> None:
        """Send notification via callback if available."""
        if not self._notify_callback:
            return
        try:
            await self._notify_callback(f"RISK: {message}")
        except Exception as e:
            logger.warning("RiskManager notify failed: %s", e)

    def reset(self) -> None:
        """Reset all counters (used on engine restart)."""
        self._consecutive_zero_open = 0
        self._consecutive_zero_close = 0
