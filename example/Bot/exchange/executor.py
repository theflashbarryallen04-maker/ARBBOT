from __future__ import annotations

import asyncio
import logging
from typing import Tuple

logger = logging.getLogger(__name__)

AGGRESSIVE_OFFSET = 0.02    # 2%
RETRY_OFFSET = 0.03         # 3%
ORDER_TIMEOUT = 5            # seconds


class OrderExecutor:
    """Places aggressive limit orders on two exchanges with leg-out protection."""

    def __init__(self, long_exchange, short_exchange, symbol: str, notify_callback=None):
        self.long_ex = long_exchange
        self.short_ex = short_exchange
        self.symbol = symbol
        self.notify = notify_callback  # async callable(message: str)

    async def execute_chunk(self, chunk_size: float, long_price: float, short_price: float, mode: str) -> float:
        """
        Execute a chunk order on both exchanges.
        mode: "open" or "close"

        OPEN: BUY on long_ex, SELL on short_ex
        CLOSE: SELL on long_ex, BUY on short_ex

        Returns filled amount (0 if failed).
        """
        if mode == "open":
            long_side = "buy"
            short_side = "sell"
            long_order_price = long_price * (1 + AGGRESSIVE_OFFSET)
            short_order_price = short_price * (1 - AGGRESSIVE_OFFSET)
        else:
            long_side = "sell"
            short_side = "buy"
            long_order_price = long_price * (1 - AGGRESSIVE_OFFSET)
            short_order_price = short_price * (1 + AGGRESSIVE_OFFSET)

        long_amount = float(self.long_ex.amount_to_precision(self.symbol, chunk_size))
        short_amount = float(self.short_ex.amount_to_precision(self.symbol, chunk_size))
        long_order_price = float(self.long_ex.price_to_precision(self.symbol, long_order_price))
        short_order_price = float(self.short_ex.price_to_precision(self.symbol, short_order_price))

        # Place both orders concurrently
        try:
            long_task = asyncio.create_task(
                self.long_ex.create_order(self.symbol, "limit", long_side, long_amount, long_order_price)
            )
            short_task = asyncio.create_task(
                self.short_ex.create_order(self.symbol, "limit", short_side, short_amount, short_order_price)
            )

            long_order, short_order = await asyncio.gather(long_task, short_task, return_exceptions=True)
        except Exception as e:
            logger.error(f"Order placement failed: {e}")
            await self._notify(f"Order placement error: {e}")
            return 0.0

        # Handle exceptions from gather
        if isinstance(long_order, Exception) or isinstance(short_order, Exception):
            await self._handle_placement_failure(long_order, short_order, long_side, short_side)
            return 0.0

        # Wait for BOTH fills in parallel
        (long_filled, long_complete), (short_filled, short_complete) = await asyncio.gather(
            self._wait_for_fill(self.long_ex, long_order["id"]),
            self._wait_for_fill(self.short_ex, short_order["id"]),
        )

        # Cancel incomplete orders and re-verify actual fill state.
        # This prevents "ghost fills": orders that filled on exchange
        # but weren't detected by _wait_for_fill (API latency/errors).
        if not long_complete:
            await self._cancel_safe(self.long_ex, long_order["id"])
            long_filled, long_complete = await self._verify_fill(self.long_ex, long_order["id"])

        if not short_complete:
            await self._cancel_safe(self.short_ex, short_order["id"])
            short_filled, short_complete = await self._verify_fill(self.short_ex, short_order["id"])

        # Both fully filled
        if long_complete and short_complete:
            filled = min(long_filled, short_filled)
            logger.info(f"Both legs filled: {filled} {self.symbol}")
            return filled

        # Both zero
        if long_filled == 0 and short_filled == 0:
            await self._notify("Both orders timed out -- cancelled.")
            return 0.0

        # Unequal fills -- equalize
        if long_filled != short_filled:
            return await self._equalize_fills(
                long_order, short_order, long_filled, short_filled,
                long_complete, short_complete,
                long_side, short_side, long_price, short_price, mode
            )

        # Both same partial amount
        return long_filled

    async def _wait_for_fill(self, exchange, order_id: str) -> Tuple[float, bool]:
        """Wait for order to fill. Returns (filled_amount, fully_complete)."""
        fetch_params = {"acknowledged": True}  # required for Bybit
        deadline = asyncio.get_event_loop().time() + ORDER_TIMEOUT
        while asyncio.get_event_loop().time() < deadline:
            try:
                order = await exchange.fetch_order(order_id, self.symbol, fetch_params)
                if order["status"] == "closed":
                    return (order["filled"], True)
                if order["status"] == "canceled":
                    return (order.get("filled", 0) or 0, False)
            except Exception as e:
                logger.warning(f"fetch_order error: {e}")
            await asyncio.sleep(0.3)
        # Timeout -- get final state
        try:
            order = await exchange.fetch_order(order_id, self.symbol, fetch_params)
            return (order.get("filled", 0) or 0, order["status"] == "closed")
        except Exception:
            return (0, False)

    async def _equalize_fills(self, long_order, short_order, long_filled, short_filled,
                               long_complete, short_complete,
                               long_side, short_side, long_price, short_price, mode) -> float:
        """Equalize fills when amounts differ between exchanges."""
        # Determine which side has more and which has less
        if long_filled > short_filled:
            more_exchange = self.long_ex
            more_side = long_side
            less_exchange = self.short_ex
            less_order = short_order
            less_side = short_side
            less_price = short_price
            more_filled = long_filled
            less_filled = short_filled
            less_complete = short_complete
        else:
            more_exchange = self.short_ex
            more_side = short_side
            less_exchange = self.long_ex
            less_order = long_order
            less_side = long_side
            less_price = long_price
            more_filled = short_filled
            less_filled = long_filled
            less_complete = long_complete

        # Cancel the less-filled order if not complete
        if not less_complete:
            await self._cancel_safe(less_exchange, less_order["id"])
            # Re-fetch to get final filled amount after cancel
            try:
                final_order = await less_exchange.fetch_order(
                    less_order["id"], self.symbol, {"acknowledged": True}
                )
                less_filled = final_order.get("filled", 0) or 0
            except Exception:
                pass

        diff = more_filled - less_filled
        if diff <= 0:
            return min(more_filled, less_filled)

        if less_filled == 0:
            # Classic leg-out: one side fully/partially filled, other side zero
            return await self._handle_leg_out(
                long_order, short_order, long_filled, short_filled,
                long_side, short_side, long_price, short_price, mode
            )

        # Both sides have some fill, but unequal -- place order for the difference
        await self._notify(f"Partial fill: equalizing {diff} tokens on {less_exchange.id}")

        if less_side == "buy":
            eq_price = less_price * (1 + RETRY_OFFSET)
        else:
            eq_price = less_price * (1 - RETRY_OFFSET)

        diff_str = float(less_exchange.amount_to_precision(self.symbol, diff))
        eq_price_str = float(less_exchange.price_to_precision(self.symbol, eq_price))

        try:
            eq_order = await less_exchange.create_order(
                self.symbol, "limit", less_side, diff_str, eq_price_str
            )
            eq_filled, eq_complete = await self._wait_for_fill(less_exchange, eq_order["id"])

            if eq_filled > 0:
                total_less = less_filled + eq_filled
                result = min(more_filled, total_less)
                if not eq_complete:
                    await self._cancel_safe(less_exchange, eq_order["id"])
                logger.info(f"Equalization succeeded: {result}")
                return result
            else:
                await self._cancel_safe(less_exchange, eq_order["id"])
        except Exception as e:
            logger.error(f"Equalization order failed: {e}")

        # Equalization failed -- flatten the extra on the more-filled side
        await self._notify(f"Equalization failed. Flattening extra {diff} on {more_exchange.id}")
        await self._flatten(more_exchange, more_side, diff)
        return less_filled  # return the equalized amount

    async def _handle_leg_out(self, long_order, short_order, long_filled, short_filled,
                               long_side, short_side, long_price, short_price, mode) -> float:
        """Handle when one leg fills but the other has zero."""
        if long_filled > 0 and short_filled == 0:
            filled_exchange = self.long_ex
            filled_side = long_side
            filled_amount = long_filled
            unfilled_exchange = self.short_ex
            unfilled_order = short_order
            unfilled_side = short_side
            unfilled_price = short_price
        elif short_filled > 0 and long_filled == 0:
            filled_exchange = self.short_ex
            filled_side = short_side
            filled_amount = short_filled
            unfilled_exchange = self.long_ex
            unfilled_order = long_order
            unfilled_side = long_side
            unfilled_price = long_price
        else:
            # Both zero -- cancel both
            await self._cancel_safe(self.long_ex, long_order["id"])
            await self._cancel_safe(self.short_ex, short_order["id"])
            await self._notify("Both orders timed out -- cancelled.")
            return 0.0

        # Cancel unfilled order
        await self._cancel_safe(unfilled_exchange, unfilled_order["id"])

        # Retry with wider offset
        retry_filled = await self._retry_wider(
            unfilled_exchange, unfilled_side, unfilled_price, filled_amount, mode
        )

        if retry_filled:
            filled = min(filled_amount, retry_filled)
            logger.info(f"Retry succeeded, filled: {filled}")
            return filled

        # Flatten the filled leg
        await self._flatten(filled_exchange, filled_side, filled_amount)
        return 0.0

    async def _retry_wider(self, exchange, side, ref_price, amount, mode) -> float | None:
        """Retry order with wider offset."""
        if side == "buy":
            price = ref_price * (1 + RETRY_OFFSET)
        else:
            price = ref_price * (1 - RETRY_OFFSET)

        amount = float(exchange.amount_to_precision(self.symbol, amount))
        price = float(exchange.price_to_precision(self.symbol, price))

        try:
            order = await exchange.create_order(self.symbol, "limit", side, amount, price)
            filled, complete = await self._wait_for_fill(exchange, order["id"])
            if filled > 0:
                if not complete:
                    await self._cancel_safe(exchange, order["id"])
                return filled
            await self._cancel_safe(exchange, order["id"])
        except Exception as e:
            logger.error(f"Retry order failed: {e}")

        return None

    async def _flatten(self, exchange, side, amount):
        """Close a filled leg by placing opposite order at market-crossing price."""
        opposite = "sell" if side == "buy" else "buy"
        await self._notify(f"LEG-OUT: Flattening {amount} on {exchange.id} ({opposite})")
        try:
            ticker = await exchange.fetch_ticker(self.symbol)
            price = ticker["last"]
            if opposite == "buy":
                price = price * (1 + RETRY_OFFSET)
            else:
                price = price * (1 - RETRY_OFFSET)
            amount = float(exchange.amount_to_precision(self.symbol, amount))
            price = float(exchange.price_to_precision(self.symbol, price))
            await exchange.create_order(self.symbol, "limit", opposite, amount, price)
        except Exception as e:
            logger.error(f"FLATTEN FAILED: {e}")
            await self._notify(f"FLATTEN FAILED on {exchange.id}: {e}. Manual intervention needed!")

    async def _verify_fill(self, exchange, order_id: str) -> Tuple[float, bool]:
        """Re-fetch order after cancellation to get actual fill state."""
        try:
            order = await exchange.fetch_order(order_id, self.symbol, {"acknowledged": True})
            filled = order.get("filled", 0) or 0
            complete = order.get("status") == "closed"
            if filled > 0:
                logger.info(f"Order {order_id} on {exchange.id}: actual filled={filled}, status={order['status']}")
            return (filled, complete)
        except Exception as e:
            logger.warning(f"Failed to verify order {order_id}: {e}")
            return (0, False)

    async def _cancel_safe(self, exchange, order_id: str):
        try:
            await exchange.cancel_order(order_id, self.symbol)
        except Exception:
            pass

    async def _handle_placement_failure(self, long_result, short_result, long_side, short_side):
        """Handle when one order placement throws."""
        if isinstance(long_result, Exception) and isinstance(short_result, Exception):
            await self._notify(f"Both orders failed:\nLong: {long_result}\nShort: {short_result}")
            return

        if isinstance(long_result, Exception):
            # Short placed, long failed -- cancel short
            await self._cancel_safe(self.short_ex, short_result["id"])
            await self._notify(f"Long order failed: {long_result}. Short cancelled.")
        else:
            # Long placed, short failed -- cancel long
            await self._cancel_safe(self.long_ex, long_result["id"])
            await self._notify(f"Short order failed: {short_result}. Long cancelled.")

    async def _notify(self, message: str):
        if self.notify:
            try:
                await self.notify(message)
            except Exception:
                pass
