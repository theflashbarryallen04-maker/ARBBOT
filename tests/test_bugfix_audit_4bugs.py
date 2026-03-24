"""Tests for 4-bug audit fix: price_feed null-guard, Bybit margin mode,
executor Decimal precision, reconciliation limit param."""
from __future__ import annotations

import asyncio
import logging
from decimal import Decimal
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

# ---------------------------------------------------------------------------
# Helpers / Mocks
# ---------------------------------------------------------------------------


class FakeExchange:
    """Minimal mock exchange for unit tests."""

    def __init__(self, exchange_id: str = "bybit") -> None:
        self.id = exchange_id

    def amount_to_precision(self, symbol: str, amount: str) -> str:
        """Simulate CCXT amount_to_precision — truncates to 3 decimals."""
        d = Decimal(amount).quantize(Decimal("0.001"))
        return str(d)

    def price_to_precision(self, symbol: str, price: str) -> str:
        """Simulate CCXT price_to_precision — truncates to 2 decimals."""
        d = Decimal(price).quantize(Decimal("0.01"))
        return str(d)

    async def watch_ticker(self, symbol: str) -> dict[str, Any]:
        return {"last": 100.0}

    async def fetch_ticker(self, symbol: str) -> dict[str, Any]:
        return {"last": 100.0}

    async def fetch_account(self) -> dict[str, Any]:
        return {"info": {"marginMode": "REGULAR_MARGIN"}}

    async def fetch_positions(self, symbols: list[str], **kwargs: Any) -> list[dict]:
        return [{"marginMode": "cross"}]

    async def fetch_open_orders(self, symbol: str, **kwargs: Any) -> list[dict]:
        return []

    async def create_order(
        self,
        symbol: str,
        order_type: str,
        side: str,
        amount: float,
        price: float,
    ) -> dict[str, Any]:
        return {"id": "test-order-1", "status": "closed", "filled": amount}

    async def fetch_order(
        self, order_id: str, symbol: str, params: dict | None = None
    ) -> dict[str, Any]:
        return {"id": order_id, "status": "closed", "filled": 1.0}

    async def cancel_order(
        self, order_id: str, symbol: str, params: dict | None = None
    ) -> dict[str, Any]:
        return {"id": order_id}


# ===========================================================================
# BUG 1: price_feed.py — Null-guard in _on_price
# ===========================================================================


class TestPriceFeedNullGuard:
    """_on_price(None) must not crash, must not update last_price."""

    def _make_feed(self, exchange_id: str = "bybit") -> "PriceFeed":
        from src.connectors.price_feed import PriceFeed

        ex = FakeExchange(exchange_id)
        return PriceFeed(ex, "BTC/USDT:USDT")

    def test_none_price_does_not_update(self) -> None:
        feed = self._make_feed()
        assert feed.last_price is None
        feed._on_price(None)
        assert feed.last_price is None
        assert feed.last_update == 0

    def test_none_price_after_valid_price(self) -> None:
        feed = self._make_feed()
        feed._on_price(50000.0)
        assert feed.last_price == Decimal("50000.0")
        old_update = feed.last_update

        feed._on_price(None)
        # last_price should remain unchanged
        assert feed.last_price == Decimal("50000.0")
        assert feed.last_update == old_update

    def test_valid_price_updates(self) -> None:
        feed = self._make_feed()
        feed._on_price(42000.5)
        assert feed.last_price == Decimal("42000.5")
        assert feed.last_update > 0

    def test_none_price_logs_debug(self, caplog: pytest.LogCaptureFixture) -> None:
        feed = self._make_feed("phemex")
        with caplog.at_level(logging.DEBUG):
            feed._on_price(None)
        assert "Skipping None price from phemex" in caplog.text


# ===========================================================================
# BUG 2: arbitrage.py — _get_margin_mode for Bybit via fetch_account
# ===========================================================================


class TestGetMarginMode:
    """Bybit uses fetch_account(), others use fetch_positions."""

    def test_bybit_uses_fetch_account(self) -> None:
        from src.execution.arbitrage import ArbitrageEngine

        engine = ArbitrageEngine.__new__(ArbitrageEngine)

        ex = FakeExchange("bybit")
        ex.fetch_account = AsyncMock(
            return_value={"info": {"marginMode": "REGULAR_MARGIN"}}
        )
        ex.fetch_positions = AsyncMock()

        result = asyncio.get_event_loop().run_until_complete(
            engine._get_margin_mode(ex, "BTC/USDT:USDT")
        )

        assert result == "REGULAR_MARGIN"
        ex.fetch_account.assert_awaited_once()
        ex.fetch_positions.assert_not_awaited()

    def test_phemex_uses_fetch_positions(self) -> None:
        from src.execution.arbitrage import ArbitrageEngine

        engine = ArbitrageEngine.__new__(ArbitrageEngine)

        ex = FakeExchange("phemex")
        ex.fetch_account = AsyncMock()
        ex.fetch_positions = AsyncMock(
            return_value=[{"marginMode": "cross"}]
        )

        result = asyncio.get_event_loop().run_until_complete(
            engine._get_margin_mode(ex, "BTC/USDT:USDT")
        )

        assert result == "cross"
        ex.fetch_positions.assert_awaited_once()
        ex.fetch_account.assert_not_awaited()

    def test_bybit_fetch_account_error_returns_none(self) -> None:
        from src.execution.arbitrage import ArbitrageEngine

        engine = ArbitrageEngine.__new__(ArbitrageEngine)

        ex = FakeExchange("bybit")
        ex.fetch_account = AsyncMock(side_effect=Exception("API error"))

        result = asyncio.get_event_loop().run_until_complete(
            engine._get_margin_mode(ex, "BTC/USDT:USDT")
        )

        assert result is None

    def test_binance_uses_fetch_positions(self) -> None:
        from src.execution.arbitrage import ArbitrageEngine

        engine = ArbitrageEngine.__new__(ArbitrageEngine)

        ex = FakeExchange("binance")
        ex.fetch_account = AsyncMock()
        ex.fetch_positions = AsyncMock(
            return_value=[{"marginMode": "cross"}]
        )

        result = asyncio.get_event_loop().run_until_complete(
            engine._get_margin_mode(ex, "BTC/USDT:USDT")
        )

        assert result == "cross"
        ex.fetch_account.assert_not_awaited()


# ===========================================================================
# BUG 3: executor.py — No double-float in precision calls
# ===========================================================================


class TestExecutorDecimalPrecision:
    """amount_to_precision/price_to_precision must receive str, not float."""

    def test_amount_to_precision_receives_str(self) -> None:
        """Verify that amount_to_precision is called with str, not float."""
        from src.connectors.executor import OrderExecutor

        long_ex = FakeExchange("bybit")
        short_ex = FakeExchange("phemex")

        # Spy on amount_to_precision
        long_ex.amount_to_precision = MagicMock(return_value="1.234")
        short_ex.amount_to_precision = MagicMock(return_value="1.234")
        long_ex.price_to_precision = MagicMock(return_value="50000.00")
        short_ex.price_to_precision = MagicMock(return_value="50000.00")

        executor = OrderExecutor(long_ex, short_ex, "BTC/USDT:USDT")

        # We need to mock create_order and other async methods to test execute_chunk
        long_ex.create_order = AsyncMock(
            return_value={"id": "long-1", "status": "closed", "filled": 1.234}
        )
        short_ex.create_order = AsyncMock(
            return_value={"id": "short-1", "status": "closed", "filled": 1.234}
        )
        long_ex.fetch_order = AsyncMock(
            return_value={"id": "long-1", "status": "closed", "filled": 1.234}
        )
        short_ex.fetch_order = AsyncMock(
            return_value={"id": "short-1", "status": "closed", "filled": 1.234}
        )

        result = asyncio.get_event_loop().run_until_complete(
            executor.execute_chunk(
                Decimal("1.234"),
                Decimal("50000"),
                Decimal("50010"),
                "open",
            )
        )

        # Verify amount_to_precision received str, not float
        for call_args in long_ex.amount_to_precision.call_args_list:
            amount_arg = call_args[0][1]  # second positional arg
            assert isinstance(amount_arg, str), (
                f"amount_to_precision received {type(amount_arg).__name__}, expected str"
            )

        for call_args in short_ex.amount_to_precision.call_args_list:
            amount_arg = call_args[0][1]
            assert isinstance(amount_arg, str), (
                f"amount_to_precision received {type(amount_arg).__name__}, expected str"
            )

        # Verify price_to_precision received str, not float
        for call_args in long_ex.price_to_precision.call_args_list:
            price_arg = call_args[0][1]
            assert isinstance(price_arg, str), (
                f"price_to_precision received {type(price_arg).__name__}, expected str"
            )

        for call_args in short_ex.price_to_precision.call_args_list:
            price_arg = call_args[0][1]
            assert isinstance(price_arg, str), (
                f"price_to_precision received {type(price_arg).__name__}, expected str"
            )

    def test_large_decimal_preserves_precision(self) -> None:
        """Decimal('1234567.89012345') should pass through without float loss."""
        from src.connectors.executor import OrderExecutor

        long_ex = FakeExchange("bybit")
        short_ex = FakeExchange("phemex")

        captured_amounts: list[str] = []

        def capture_amount(symbol: str, amount: str) -> str:
            captured_amounts.append(amount)
            d = Decimal(amount).quantize(Decimal("0.001"))
            return str(d)

        long_ex.amount_to_precision = capture_amount
        short_ex.amount_to_precision = capture_amount
        long_ex.price_to_precision = MagicMock(return_value="50000.00")
        short_ex.price_to_precision = MagicMock(return_value="50000.00")

        long_ex.create_order = AsyncMock(
            return_value={"id": "l-1", "status": "closed", "filled": 1234567.89}
        )
        short_ex.create_order = AsyncMock(
            return_value={"id": "s-1", "status": "closed", "filled": 1234567.89}
        )
        long_ex.fetch_order = AsyncMock(
            return_value={"id": "l-1", "status": "closed", "filled": 1234567.89}
        )
        short_ex.fetch_order = AsyncMock(
            return_value={"id": "s-1", "status": "closed", "filled": 1234567.89}
        )

        executor = OrderExecutor(long_ex, short_ex, "BTC/USDT:USDT")

        big_value = Decimal("1234567.89012345")
        asyncio.get_event_loop().run_until_complete(
            executor.execute_chunk(
                big_value, Decimal("50000"), Decimal("50010"), "open"
            )
        )

        # The str representation should preserve all digits
        for amt in captured_amounts:
            assert "1234567.89012345" == amt, (
                f"Precision lost: expected '1234567.89012345', got '{amt}'"
            )


# ===========================================================================
# BUG 4: reconciliation.py — fetch_open_orders limit for Bybit
# ===========================================================================


class TestReconciliationBybitLimit:
    """Bybit fetch_open_orders must receive params={'limit': 50}."""

    def test_bybit_gets_limit_param(self) -> None:
        from src.connectors.reconciliation import reconcile

        bybit_ex = FakeExchange("bybit")
        phemex_ex = FakeExchange("phemex")

        bybit_ex.fetch_open_orders = AsyncMock(return_value=[])
        phemex_ex.fetch_open_orders = AsyncMock(return_value=[])

        # Mock other required methods
        for ex in [bybit_ex, phemex_ex]:
            ex.fetch_positions = AsyncMock(return_value=[])
            ex.fetch_balance = AsyncMock(
                return_value={"USDT": {"free": 1000}}
            )

        bybit_ex.fetch_account = AsyncMock(
            return_value={"info": {"marginMode": "REGULAR_MARGIN"}}
        )

        asyncio.get_event_loop().run_until_complete(
            reconcile(bybit_ex, phemex_ex, "BTC/USDT:USDT")
        )

        # Bybit should receive params={'limit': 50}
        bybit_ex.fetch_open_orders.assert_awaited_once()
        call_kwargs = bybit_ex.fetch_open_orders.call_args
        assert call_kwargs[1].get("params") == {"limit": 50} or (
            len(call_kwargs[0]) > 1 and call_kwargs[0][1] == {"limit": 50}
        ), f"Bybit fetch_open_orders called with: {call_kwargs}"

    def test_phemex_no_limit_param(self) -> None:
        from src.connectors.reconciliation import reconcile

        bybit_ex = FakeExchange("bybit")
        phemex_ex = FakeExchange("phemex")

        bybit_ex.fetch_open_orders = AsyncMock(return_value=[])
        phemex_ex.fetch_open_orders = AsyncMock(return_value=[])

        for ex in [bybit_ex, phemex_ex]:
            ex.fetch_positions = AsyncMock(return_value=[])
            ex.fetch_balance = AsyncMock(
                return_value={"USDT": {"free": 1000}}
            )

        bybit_ex.fetch_account = AsyncMock(
            return_value={"info": {"marginMode": "REGULAR_MARGIN"}}
        )

        asyncio.get_event_loop().run_until_complete(
            reconcile(bybit_ex, phemex_ex, "BTC/USDT:USDT")
        )

        # Phemex should NOT have params kwarg
        phemex_ex.fetch_open_orders.assert_awaited_once()
        call_kwargs = phemex_ex.fetch_open_orders.call_args
        # Should be called with just symbol, no params
        assert call_kwargs == (("BTC/USDT:USDT",),), (
            f"Phemex fetch_open_orders called with unexpected args: {call_kwargs}"
        )
