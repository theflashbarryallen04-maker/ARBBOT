from __future__ import annotations

import asyncio
import logging
import os
from dataclasses import dataclass
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path
from typing import Tuple

from src.config.constants import (
    AGGRESSIVE_OFFSET,
    CANCEL_VERIFY_ATTEMPTS,
    CANCEL_VERIFY_DELAY,
    FLATTEN_MAX_RETRIES,
    ORDER_TIMEOUT,
    RETRY_OFFSET,
)

logger = logging.getLogger(__name__)


class FlattenOccurred(Exception):
    """Flatten order placed and filled. Engine must HALT after this."""

    def __init__(self, filled: Decimal) -> None:
        self.filled = filled
        super().__init__(f"Flatten occurred: filled={filled}")


class FlattenFailedError(Exception):
    """Flatten order placed but did not fill after retry. Engine must HALT."""


@dataclass
class ChunkResult:
    filled: Decimal
    halt_required: bool
    halt_reason: str | None = None


class OrderExecutor:
    """Places aggressive limit orders on two exchanges with leg-out protection."""

    def __init__(
        self,
        long_exchange,
        short_exchange,
        symbol: str,
        notify_callback=None,
        state_callback=None,
    ) -> None:
        self.long_ex = long_exchange
        self.short_ex = short_exchange
        self.symbol = symbol
        self.notify = notify_callback   # async callable(message: str)
        self.state_callback = state_callback  # async callable(order_id, exchange_id)

    async def execute_chunk(
        self,
        chunk_size: Decimal,
        long_price: Decimal,
        short_price: Decimal,
        mode: str,
    ) -> ChunkResult:
        """
        Execute a chunk order on both exchanges.
        mode: "open" or "close"

        OPEN:  BUY on long_ex,  SELL on short_ex
        CLOSE: SELL on long_ex, BUY on short_ex

        Returns ChunkResult (filled, halt_required, halt_reason).
        """
        if mode == "open":
            long_side = "buy"
            short_side = "sell"
            long_order_price = long_price * (Decimal("1") + AGGRESSIVE_OFFSET)
            short_order_price = short_price * (Decimal("1") - AGGRESSIVE_OFFSET)
        else:
            long_side = "sell"
            short_side = "buy"
            long_order_price = long_price * (Decimal("1") - AGGRESSIVE_OFFSET)
            short_order_price = short_price * (Decimal("1") + AGGRESSIVE_OFFSET)

        # Compute precision-adjusted amounts on each exchange then take minimum
        long_amount_d = Decimal(
            self.long_ex.amount_to_precision(self.symbol, str(chunk_size))
        )
        short_amount_d = Decimal(
            self.short_ex.amount_to_precision(self.symbol, str(chunk_size))
        )
        min_amount = min(long_amount_d, short_amount_d)

        if min_amount <= Decimal("0"):
            logger.error(
                "Precision-adjusted amount is zero or negative for %s on %s/%s: "
                "long_amount=%s short_amount=%s chunk_size=%s",
                self.symbol, self.long_ex.id, self.short_ex.id,
                long_amount_d, short_amount_d, chunk_size,
            )
            return ChunkResult(filled=Decimal("0"), halt_required=False)

        long_order_price_f = float(
            self.long_ex.price_to_precision(self.symbol, str(long_order_price))
        )
        short_order_price_f = float(
            self.short_ex.price_to_precision(self.symbol, str(short_order_price))
        )
        amount_f = float(min_amount)

        logger.info(
            "Placing %s chunk: symbol=%s mode=%s amount=%s "
            "long_price=%s short_price=%s",
            mode, self.symbol, mode, min_amount,
            long_order_price_f, short_order_price_f,
        )

        # Place both orders concurrently
        try:
            long_task = asyncio.create_task(
                asyncio.wait_for(
                    self.long_ex.create_order(
                        self.symbol, "limit", long_side, amount_f, long_order_price_f
                    ),
                    timeout=ORDER_TIMEOUT * 2,
                )
            )
            short_task = asyncio.create_task(
                asyncio.wait_for(
                    self.short_ex.create_order(
                        self.symbol, "limit", short_side, amount_f, short_order_price_f
                    ),
                    timeout=ORDER_TIMEOUT * 2,
                )
            )
            long_order, short_order = await asyncio.gather(
                long_task, short_task, return_exceptions=True
            )
        except Exception as e:
            logger.error("Order placement failed: symbol=%s error=%s", self.symbol, e)
            await self._notify(f"Order placement error: {e}")
            return ChunkResult(filled=Decimal("0"), halt_required=False)

        # Handle placement failures
        if isinstance(long_order, Exception) or isinstance(short_order, Exception):
            result = await self._handle_placement_failure(
                long_order, short_order, long_side, short_side
            )
            if isinstance(result, ChunkResult):
                return result
            return ChunkResult(filled=Decimal("0"), halt_required=False)

        logger.info(
            "Orders placed: long_id=%s short_id=%s",
            long_order["id"], short_order["id"],
        )

        # Wait for BOTH fills in parallel
        (long_filled, long_complete), (short_filled, short_complete) = await asyncio.gather(
            self._wait_for_fill(self.long_ex, long_order["id"]),
            self._wait_for_fill(self.short_ex, short_order["id"]),
        )

        logger.debug(
            "Fill results: long_filled=%s long_complete=%s short_filled=%s short_complete=%s",
            long_filled, long_complete, short_filled, short_complete,
        )

        # Cancel incomplete orders and re-verify actual fill state
        if not long_complete:
            await asyncio.sleep(0.5)  # Bybit async cancel processing delay
            long_filled, long_complete = await self._cancel_and_verify(
                self.long_ex, long_order["id"], long_side
            )

        if not short_complete:
            await asyncio.sleep(0.5)  # Bybit async cancel processing delay
            short_filled, short_complete = await self._cancel_and_verify(
                self.short_ex, short_order["id"], short_side
            )

        # Both fully filled
        if long_complete and short_complete:
            filled = min(long_filled, short_filled)
            logger.info("Both legs filled: filled=%s symbol=%s", filled, self.symbol)
            return ChunkResult(filled=filled, halt_required=False)

        # Both zero
        if long_filled == Decimal("0") and short_filled == Decimal("0"):
            await self._notify("Both orders timed out -- cancelled.")
            return ChunkResult(filled=Decimal("0"), halt_required=False)

        # Unequal fills -- equalize or handle leg-out
        try:
            if long_filled != short_filled:
                filled = await self._equalize_fills(
                    long_order, short_order, long_filled, short_filled,
                    long_complete, short_complete,
                    long_side, short_side, long_price, short_price, mode,
                )
            else:
                filled = long_filled
            return ChunkResult(filled=filled, halt_required=False)

        except FlattenOccurred as e:
            logger.warning(
                "FlattenOccurred during chunk execution: filled=%s symbol=%s",
                e.filled, self.symbol,
            )
            return ChunkResult(
                filled=Decimal("0"),
                halt_required=True,
                halt_reason=f"Leg-out: flatten filled {e.filled} tokens. Manual review required.",
            )
        except FlattenFailedError:
            logger.error(
                "FlattenFailedError during chunk execution: symbol=%s", self.symbol
            )
            return ChunkResult(
                filled=Decimal("0"),
                halt_required=True,
                halt_reason="Flatten failed after retry. Manual intervention required!",
            )

    async def _wait_for_fill(
        self, exchange, order_id: str
    ) -> Tuple[Decimal, bool]:
        """Wait for order to fill. Returns (filled_amount, fully_complete)."""
        fetch_params = {"acknowledged": True}  # required for Bybit
        loop = asyncio.get_running_loop()
        deadline = loop.time() + ORDER_TIMEOUT
        while loop.time() < deadline:
            try:
                order = await exchange.fetch_order(order_id, self.symbol, fetch_params)
                filled = Decimal(str(order.get("filled", 0) or 0))
                logger.debug(
                    "fill_check: order_id=%s exchange=%s status=%s filled=%s",
                    order_id, exchange.id, order.get("status"), filled,
                )
                if order["status"] == "closed":
                    return (filled, True)
                if order["status"] == "canceled":
                    return (filled, False)
            except Exception as e:
                logger.warning(
                    "fetch_order error: order_id=%s exchange=%s error=%s",
                    order_id, exchange.id, e,
                )
            await asyncio.sleep(0.3)
        # Timeout -- get final state
        try:
            order = await exchange.fetch_order(order_id, self.symbol, fetch_params)
            filled = Decimal(str(order.get("filled", 0) or 0))
            return (filled, order["status"] == "closed")
        except Exception as e:
            logger.warning(
                "fetch_order final check failed: order_id=%s exchange=%s error=%s",
                order_id, exchange.id, e,
            )
            return (Decimal("0"), False)

    async def _cancel_and_verify(
        self, exchange, order_id: str, side: str
    ) -> Tuple[Decimal, bool]:
        """Cancel order and poll until confirmed cancelled or closed.

        Returns (filled, confirmed_cancelled).
        """
        logger.info(
            "cancel_and_verify: order_id=%s exchange=%s side=%s",
            order_id, exchange.id, side,
        )
        await self._cancel_safe(exchange, order_id, side)

        for attempt in range(CANCEL_VERIFY_ATTEMPTS):
            await asyncio.sleep(CANCEL_VERIFY_DELAY)
            try:
                order = await exchange.fetch_order(
                    order_id, self.symbol, {"acknowledged": True}
                )
                filled = Decimal(str(order.get("filled", 0) or 0))
                status = order.get("status")
                logger.debug(
                    "cancel_verify poll %d/%d: order_id=%s status=%s filled=%s",
                    attempt + 1, CANCEL_VERIFY_ATTEMPTS, order_id, status, filled,
                )
                if status in ("cancelled", "canceled", "closed"):
                    return (filled, True)
                # Still open/partial -- retry cancel
                if status in ("open", "partial"):
                    await self._cancel_safe(exchange, order_id, side)
            except Exception as e:
                logger.warning(
                    "cancel_verify fetch error: order_id=%s exchange=%s attempt=%d error=%s",
                    order_id, exchange.id, attempt + 1, e,
                )

        logger.error(
            "Could not confirm cancel for order %s on %s after %d attempts. "
            "Skipping new order placement.",
            order_id, exchange.id, CANCEL_VERIFY_ATTEMPTS,
        )
        # Try one last fetch to get any fill amount
        try:
            order = await exchange.fetch_order(
                order_id, self.symbol, {"acknowledged": True}
            )
            filled = Decimal(str(order.get("filled", 0) or 0))
        except Exception as e:
            logger.warning(
                "cancel_and_verify final fetch failed: order_id=%s exchange=%s error=%s",
                order_id, exchange.id, e,
            )
            filled = Decimal("0")
        return (filled, False)

    async def _equalize_fills(
        self,
        long_order,
        short_order,
        long_filled: Decimal,
        short_filled: Decimal,
        long_complete: bool,
        short_complete: bool,
        long_side: str,
        short_side: str,
        long_price: Decimal,
        short_price: Decimal,
        mode: str,
    ) -> Decimal:
        """Equalize fills when amounts differ between exchanges."""
        if long_filled > short_filled:
            more_exchange = self.long_ex
            less_exchange = self.short_ex
            less_order = short_order
            less_side = short_side
            less_price = short_price
            more_filled = long_filled
            less_filled = short_filled
            less_complete = short_complete
        else:
            more_exchange = self.short_ex
            less_exchange = self.long_ex
            less_order = long_order
            less_side = long_side
            less_price = long_price
            more_filled = short_filled
            less_filled = long_filled
            less_complete = long_complete

        if not less_complete:
            filled_after_cancel, confirmed = await self._cancel_and_verify(
                less_exchange, less_order["id"], less_side
            )
            await asyncio.sleep(0.5)  # Bybit async cancel processing delay
            if confirmed:
                try:
                    final_order = await less_exchange.fetch_order(
                        less_order["id"], self.symbol, {"acknowledged": True}
                    )
                    less_filled = Decimal(str(final_order.get("filled", 0) or 0))
                except Exception as e:
                    logger.warning(
                        "equalize: fetch after cancel failed: order_id=%s exchange=%s error=%s",
                        less_order["id"], less_exchange.id, e,
                    )
                    less_filled = filled_after_cancel
            else:
                less_filled = filled_after_cancel

        diff = more_filled - less_filled
        if diff <= Decimal("0"):
            return min(more_filled, less_filled)

        if less_filled == Decimal("0"):
            return await self._handle_leg_out(
                long_order, short_order, long_filled, short_filled,
                long_side, short_side, long_price, short_price, mode,
            )

        from src.utils.helpers import EXCHANGE_NAMES
        less_name = EXCHANGE_NAMES.get(less_exchange.id, less_exchange.id)
        more_name = EXCHANGE_NAMES.get(more_exchange.id, more_exchange.id)
        await self._notify(
            f"Partial fill: equalizing {diff} tokens on {less_name}"
        )

        if less_side == "buy":
            eq_price = less_price * (Decimal("1") + RETRY_OFFSET)
        else:
            eq_price = less_price * (Decimal("1") - RETRY_OFFSET)

        diff_f = float(less_exchange.amount_to_precision(self.symbol, str(diff)))
        eq_price_f = float(less_exchange.price_to_precision(self.symbol, str(eq_price)))

        try:
            eq_order = await asyncio.wait_for(
                less_exchange.create_order(
                    self.symbol, "limit", less_side, diff_f, eq_price_f
                ),
                timeout=ORDER_TIMEOUT * 2,
            )
            logger.info(
                "equalize order placed: order_id=%s exchange=%s amount=%s price=%s",
                eq_order["id"], less_exchange.id, diff_f, eq_price_f,
            )
            eq_filled, eq_complete = await self._wait_for_fill(
                less_exchange, eq_order["id"]
            )

            if eq_filled > Decimal("0"):
                total_less = less_filled + eq_filled
                result = min(more_filled, total_less)
                if not eq_complete:
                    # Partial equalization fill -- try one more time for the remainder
                    remaining_diff = more_filled - total_less
                    if remaining_diff > Decimal("0"):
                        await asyncio.sleep(0.5)
                        eq_filled2, confirmed2 = await self._cancel_and_verify(
                            less_exchange, eq_order["id"], less_side
                        )
                        total_less += eq_filled2
                        remaining_after = more_filled - total_less
                        if remaining_after > Decimal("0"):
                            # Retry equalization for the remaining amount
                            retry_f = float(
                                less_exchange.amount_to_precision(
                                    self.symbol, str(remaining_after)
                                )
                            )
                            retry_price_f = float(
                                less_exchange.price_to_precision(
                                    self.symbol, str(eq_price)
                                )
                            )
                            try:
                                retry_order = await asyncio.wait_for(
                                    less_exchange.create_order(
                                        self.symbol, "limit", less_side,
                                        retry_f, retry_price_f,
                                    ),
                                    timeout=ORDER_TIMEOUT * 2,
                                )
                                retry_filled, _ = await self._wait_for_fill(
                                    less_exchange, retry_order["id"]
                                )
                                if retry_filled > Decimal("0"):
                                    total_less += retry_filled
                                else:
                                    # Retry failed -- flatten the excess on more_exchange
                                    await asyncio.sleep(0.5)
                                    await self._cancel_and_verify(
                                        less_exchange, retry_order["id"], less_side
                                    )
                                    await self._notify(
                                        f"Equalization retry failed. Flattening extra "
                                        f"{remaining_after} on {more_name}"
                                    )
                                    await self._flatten(more_exchange, less_side, remaining_after)
                            except Exception as e:
                                logger.error(
                                    "equalize retry order failed: exchange=%s error=%s",
                                    less_exchange.id, e,
                                )
                        result = min(more_filled, total_less)
                    else:
                        await self._cancel_safe(less_exchange, eq_order["id"], less_side)
                logger.info("Equalization succeeded: result=%s", result)
                return result
            else:
                await asyncio.sleep(0.5)
                await self._cancel_and_verify(less_exchange, eq_order["id"], less_side)
        except Exception as e:
            logger.error(
                "Equalization order failed: exchange=%s error=%s", less_exchange.id, e
            )

        await self._notify(
            f"Equalization failed. Flattening extra {diff} on {more_name}"
        )
        await self._flatten(more_exchange, less_side, diff)
        return less_filled

    async def _handle_leg_out(
        self,
        long_order,
        short_order,
        long_filled: Decimal,
        short_filled: Decimal,
        long_side: str,
        short_side: str,
        long_price: Decimal,
        short_price: Decimal,
        mode: str,
    ) -> Decimal:
        """Handle when one leg fills but the other has zero."""
        if long_filled > Decimal("0") and short_filled == Decimal("0"):
            filled_exchange = self.long_ex
            filled_side = long_side
            filled_amount = long_filled
            unfilled_exchange = self.short_ex
            unfilled_order = short_order
            unfilled_side = short_side
            unfilled_price = short_price
        elif short_filled > Decimal("0") and long_filled == Decimal("0"):
            filled_exchange = self.short_ex
            filled_side = short_side
            filled_amount = short_filled
            unfilled_exchange = self.long_ex
            unfilled_order = long_order
            unfilled_side = long_side
            unfilled_price = long_price
        else:
            await self._cancel_safe(self.long_ex, long_order["id"], long_side)
            await self._cancel_safe(self.short_ex, short_order["id"], short_side)
            await self._notify("Both orders timed out -- cancelled.")
            return Decimal("0")

        logger.info(
            "leg_out: cancelling unfilled leg on %s order_id=%s",
            unfilled_exchange.id, unfilled_order["id"],
        )
        _, _ = await self._cancel_and_verify(
            unfilled_exchange, unfilled_order["id"], unfilled_side
        )

        retry_filled = await self._retry_wider(
            unfilled_exchange, unfilled_side, unfilled_price, filled_amount, mode
        )

        if retry_filled:
            filled = min(filled_amount, retry_filled)
            logger.info("Retry succeeded, filled: %s", filled)
            return filled

        await self._flatten(filled_exchange, filled_side, filled_amount)
        return Decimal("0")

    async def _retry_wider(
        self,
        exchange,
        side: str,
        ref_price: Decimal,
        amount: Decimal,
        mode: str,
    ) -> Decimal | None:
        """Retry order with wider offset."""
        if side == "buy":
            price = ref_price * (Decimal("1") + RETRY_OFFSET)
        else:
            price = ref_price * (Decimal("1") - RETRY_OFFSET)

        amount_f = float(exchange.amount_to_precision(self.symbol, str(amount)))
        price_f = float(exchange.price_to_precision(self.symbol, str(price)))

        logger.info(
            "retry_wider: exchange=%s side=%s amount=%s price=%s",
            exchange.id, side, amount_f, price_f,
        )

        try:
            order = await asyncio.wait_for(
                exchange.create_order(self.symbol, "limit", side, amount_f, price_f),
                timeout=ORDER_TIMEOUT * 2,
            )
            filled, complete = await self._wait_for_fill(exchange, order["id"])
            if filled > Decimal("0"):
                if not complete:
                    await self._cancel_safe(exchange, order["id"], side)
                return filled
            await asyncio.sleep(0.5)
            await self._cancel_and_verify(exchange, order["id"], side)
        except Exception as e:
            logger.error(
                "Retry order failed: exchange=%s side=%s error=%s", exchange.id, side, e
            )

        return None

    async def _flatten(self, exchange, side: str, amount: Decimal) -> None:
        """Close a filled leg by placing opposite order at market-crossing price.

        Never returns normally -- raises FlattenOccurred or FlattenFailedError.
        """
        opposite = "sell" if side == "buy" else "buy"
        logger.warning(
            "FLATTEN: exchange=%s side=%s amount=%s opposite=%s",
            exchange.id, side, amount, opposite,
        )
        from src.utils.helpers import EXCHANGE_NAMES
        await self._notify(
            f"LEG-OUT: Flattening {amount} on "
            f"{EXCHANGE_NAMES.get(exchange.id, exchange.id)} ({opposite.upper()})"
        )
        try:
            ticker = await exchange.fetch_ticker(self.symbol)
            last_price = Decimal(str(ticker["last"]))
            if opposite == "buy":
                price = last_price * (Decimal("1") + RETRY_OFFSET)
            else:
                price = last_price * (Decimal("1") - RETRY_OFFSET)

            amount_f = float(exchange.amount_to_precision(self.symbol, str(amount)))
            price_f = float(exchange.price_to_precision(self.symbol, str(price)))

            # Signal flatten starting to state_callback
            if self.state_callback:
                await self.state_callback(None, exchange.id)

            order = await asyncio.wait_for(
                exchange.create_order(self.symbol, "limit", opposite, amount_f, price_f),
                timeout=ORDER_TIMEOUT * 2,
            )

            # Persist flatten order ID so reconciliation can check on restart
            if self.state_callback:
                await self.state_callback(order["id"], exchange.id)

            logger.warning(
                "flatten order placed: order_id=%s exchange=%s amount=%s price=%s",
                order["id"], exchange.id, amount_f, price_f,
            )

            last_order_id = order["id"]
            filled, _ = await self._wait_for_fill(exchange, last_order_id)
            filled = Decimal(str(filled)) if not isinstance(filled, Decimal) else filled

            if filled > Decimal("0"):
                logger.warning(
                    "flatten filled: order_id=%s exchange=%s filled=%s",
                    last_order_id, exchange.id, filled,
                )
                raise FlattenOccurred(filled)

            # Retry loop — FLATTEN_MAX_RETRIES attempts at same price
            for attempt in range(FLATTEN_MAX_RETRIES):
                await asyncio.sleep(0.5)
                await self._cancel_and_verify(exchange, last_order_id, opposite)
                logger.warning(
                    "flatten retry %d/%d: exchange=%s amount=%s price=%s",
                    attempt + 1, FLATTEN_MAX_RETRIES, exchange.id, amount_f, price_f,
                )
                retry_order = await asyncio.wait_for(
                    exchange.create_order(
                        self.symbol, "limit", opposite, amount_f, price_f
                    ),
                    timeout=ORDER_TIMEOUT * 2,
                )
                last_order_id = retry_order["id"]
                if self.state_callback:
                    await self.state_callback(last_order_id, exchange.id)

                retry_filled, _ = await self._wait_for_fill(exchange, last_order_id)
                retry_filled = (
                    Decimal(str(retry_filled))
                    if not isinstance(retry_filled, Decimal)
                    else retry_filled
                )
                if retry_filled > Decimal("0"):
                    logger.warning(
                        "flatten retry filled: order_id=%s exchange=%s filled=%s",
                        last_order_id, exchange.id, retry_filled,
                    )
                    raise FlattenOccurred(retry_filled)

            # All attempts failed
            await asyncio.sleep(0.5)
            await self._cancel_and_verify(exchange, last_order_id, opposite)
            logger.error(
                "FLATTEN FAILED: exchange=%s amount=%s after %d attempts.",
                exchange.id, amount, 1 + FLATTEN_MAX_RETRIES,
            )
            await self._notify(
                f"FLATTEN FAILED on {exchange.id}: all "
                f"{1 + FLATTEN_MAX_RETRIES} attempts zero fill. "
                f"Manual intervention needed!"
            )
            raise FlattenFailedError

        except (FlattenOccurred, FlattenFailedError):
            raise
        except Exception as e:
            logger.error("FLATTEN ERROR: exchange=%s error=%s", exchange.id, e)
            await self._notify(
                f"FLATTEN FAILED on {exchange.id}: {e}. Manual intervention needed!"
            )
            raise FlattenFailedError from e

    async def _verify_fill(self, exchange, order_id: str) -> Tuple[Decimal, bool]:
        """Re-fetch order after cancellation to get actual fill state."""
        try:
            order = await exchange.fetch_order(
                order_id, self.symbol, {"acknowledged": True}
            )
            filled = Decimal(str(order.get("filled", 0) or 0))
            complete = order.get("status") == "closed"
            if filled > Decimal("0"):
                logger.info(
                    "verify_fill: order_id=%s exchange=%s filled=%s status=%s",
                    order_id, exchange.id, filled, order.get("status"),
                )
            return (filled, complete)
        except Exception as e:
            logger.warning(
                "verify_fill failed: order_id=%s exchange=%s error=%s",
                order_id, exchange.id, e,
            )
            return (Decimal("0"), False)

    async def _cancel_safe(self, exchange, order_id: str, side: str) -> None:
        """Send cancel request. Best-effort -- logs errors but does not raise."""
        logger.info(
            "cancel_safe: order_id=%s exchange=%s side=%s", order_id, exchange.id, side
        )
        try:
            if exchange.id == "phemex":
                params = {"posSide": "Long" if side == "buy" else "Short"}
                await exchange.cancel_order(order_id, self.symbol, params)
            else:
                await exchange.cancel_order(order_id, self.symbol)
        except Exception as e:
            err_str = str(e).lower()
            if "already" in err_str or "filled" in err_str or "not found" in err_str:
                logger.debug(
                    "cancel_safe: order already filled/cancelled: "
                    "order_id=%s exchange=%s error=%s",
                    order_id, exchange.id, e,
                )
            else:
                logger.warning(
                    "cancel_safe error: order_id=%s exchange=%s error_type=%s error=%s",
                    order_id, exchange.id, type(e).__name__, e,
                )

    async def _handle_placement_failure(
        self,
        long_result,
        short_result,
        long_side: str,
        short_side: str,
    ) -> ChunkResult | None:
        """Handle when one or both order placements throw exceptions.

        Returns ChunkResult with halt_required=True if flatten was triggered,
        None if no position exposure (both failed or zero fill).
        """
        if isinstance(long_result, Exception) and isinstance(short_result, Exception):
            from src.utils.helpers import EXCHANGE_NAMES
            long_name = EXCHANGE_NAMES.get(self.long_ex.id, self.long_ex.id)
            short_name = EXCHANGE_NAMES.get(self.short_ex.id, self.short_ex.id)
            long_is_margin = self._is_margin_error(long_result)
            short_is_margin = self._is_margin_error(short_result)
            if long_is_margin and short_is_margin:
                await self._notify(
                    f"Insufficient balance on both exchanges.\n"
                    f"{long_name}: {long_result}\n"
                    f"{short_name}: {short_result}"
                )
                return ChunkResult(
                    filled=Decimal("0"),
                    halt_required=True,
                    halt_reason=(
                        f"Insufficient balance on {long_name} and {short_name}. "
                        f"Top up and restart."
                    ),
                )
            await self._notify(
                f"Both orders failed:\n{long_name}: {long_result}\n{short_name}: {short_result}"
            )
            return None

        if isinstance(long_result, Exception):
            failed_exc = long_result
            failed_exchange_id = self.long_ex.id
            success_exchange = self.short_ex
            success_order = short_result
            success_side = short_side
        else:
            failed_exc = short_result
            failed_exchange_id = self.short_ex.id
            success_exchange = self.long_ex
            success_order = long_result
            success_side = long_side

        from src.utils.helpers import EXCHANGE_NAMES
        failed_name = EXCHANGE_NAMES.get(failed_exchange_id, failed_exchange_id)
        success_name = EXCHANGE_NAMES.get(success_exchange.id, success_exchange.id)
        is_margin = self._is_margin_error(failed_exc)

        # Verify actual fill on the successful leg before deciding action
        filled, _ = await self._verify_fill(success_exchange, success_order["id"])

        if filled > Decimal("0"):
            # Successful leg has a fill -- must flatten it
            action = "Flatten" if is_margin else "Cancel+flatten"
            await self._notify(
                f"{'Margin insufficient' if is_margin else 'Leg failed'} on "
                f"{failed_name}. {action} {filled} on {success_name}."
            )
            try:
                await self._flatten(success_exchange, success_side, filled)
            except FlattenOccurred as e:
                return ChunkResult(
                    filled=Decimal("0"),
                    halt_required=True,
                    halt_reason=(
                        f"Margin error on {failed_name}: flatten filled "
                        f"{e.filled} tokens. Manual review required."
                    ),
                )
            except FlattenFailedError:
                return ChunkResult(
                    filled=Decimal("0"),
                    halt_required=True,
                    halt_reason=(
                        f"CRITICAL: Margin error on {failed_name} + "
                        f"flatten failed. Manual intervention required!"
                    ),
                )
        else:
            # Zero fill -- safe to cancel
            await self._cancel_safe(success_exchange, success_order["id"], success_side)
            if is_margin:
                await self._notify(
                    f"Margin insufficient on {failed_name}. "
                    f"Other leg cancelled (zero fill)."
                )

        return None

    def _is_margin_error(self, exc: Exception) -> bool:
        """Return True if exception indicates insufficient margin."""
        MARGIN_ERROR_CODES = {"110007", "110012", "110014", "110006", "11001"}
        MARGIN_ERROR_STRINGS = [
            "TE_NO_ENOUGH_AVAILABLE_BALANCE",
            "insufficient margin",
            "not enough margin",
            "Insufficient balance",
            "Available balance is insufficient",
            "Insufficient available balance",
            "ReduceOnly",
        ]
        msg = str(exc)
        for code in MARGIN_ERROR_CODES:
            if code in msg:
                return True
        return any(s.lower() in msg.lower() for s in MARGIN_ERROR_STRINGS)

    async def _notify(self, message: str) -> None:
        """Send notification with retry. On total failure, append to logs/alerts.log."""
        if not self.notify:
            return
        for attempt in range(3):
            try:
                await self.notify(message)
                return
            except Exception as e:
                logger.warning(
                    "notify attempt %d/3 failed: error=%s", attempt + 1, e
                )
                if attempt < 2:
                    await asyncio.sleep(5)
        # All attempts failed -- write to file fallback
        self._write_alert_fallback(message)

    def _write_alert_fallback(self, message: str) -> None:
        """Write alert to logs/alerts.log when Telegram is unavailable."""
        try:
            logs_dir = Path(__file__).parent.parent.parent / "logs"
            logs_dir.mkdir(parents=True, exist_ok=True)
            alert_file = logs_dir / "alerts.log"
            timestamp = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S")
            with open(alert_file, "a", encoding="utf-8") as f:
                f.write(f"[{timestamp}] ALERT: {message}\n")
        except Exception as write_err:
            # Last resort -- stderr only
            import sys
            print(f"ALERT FALLBACK FAILED: {write_err}. Original: {message}", file=sys.stderr)
