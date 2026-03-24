"""Tests for RiskManager: pre-trade checks and circuit breaker logic."""
from __future__ import annotations

import asyncio
import logging
from decimal import Decimal
from unittest.mock import AsyncMock

import pytest

from src.risk.risk_manager import RiskManager


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


class FakeExchange:
    """Minimal mock exchange for risk manager tests."""

    def __init__(self, exchange_id: str = "bybit") -> None:
        self.id = exchange_id
        self.fetch_ticker = AsyncMock(return_value={"last": 50000.0})
        self.fetch_balance = AsyncMock(
            return_value={"USDT": {"free": 1000}}
        )


def _make_rm(
    long_id: str = "bybit",
    short_id: str = "phemex",
) -> tuple[RiskManager, FakeExchange, FakeExchange]:
    """Create RiskManager with fake exchanges."""
    long_ex = FakeExchange(long_id)
    short_ex = FakeExchange(short_id)
    rm = RiskManager(
        long_exchange=long_ex,
        short_exchange=short_ex,
        symbol="BTC/USDT:USDT",
    )
    return rm, long_ex, short_ex


# ---------------------------------------------------------------------------
# pre_trade_check
# ---------------------------------------------------------------------------


class TestPreTradeCheck:
    """Tests for pre_trade_check orchestration."""

    def test_passes_when_all_ok(self) -> None:
        rm, _, _ = _make_rm()
        ok, reason = asyncio.get_event_loop().run_until_complete(
            rm.pre_trade_check()
        )
        assert ok is True
        assert reason is None

    def test_fails_when_exchange_unhealthy(self) -> None:
        rm, long_ex, _ = _make_rm()
        long_ex.fetch_ticker = AsyncMock(side_effect=Exception("Connection refused"))

        ok, reason = asyncio.get_event_loop().run_until_complete(
            rm.pre_trade_check()
        )
        assert ok is False
        assert "health check failed" in reason

    def test_fails_when_insufficient_margin(self) -> None:
        rm, _, short_ex = _make_rm()
        short_ex.fetch_balance = AsyncMock(
            return_value={"USDT": {"free": 5}}
        )

        ok, reason = asyncio.get_event_loop().run_until_complete(
            rm.pre_trade_check()
        )
        assert ok is False
        assert "Insufficient margin" in reason


# ---------------------------------------------------------------------------
# check_available_margin
# ---------------------------------------------------------------------------


class TestCheckAvailableMargin:
    """Tests for margin checking."""

    def test_sufficient_margin_passes(self) -> None:
        rm, _, _ = _make_rm()
        ok, reason = asyncio.get_event_loop().run_until_complete(
            rm.check_available_margin()
        )
        assert ok is True
        assert reason is None

    def test_zero_balance_fails(self) -> None:
        rm, long_ex, _ = _make_rm()
        long_ex.fetch_balance = AsyncMock(
            return_value={"USDT": {"free": 0}}
        )

        ok, reason = asyncio.get_event_loop().run_until_complete(
            rm.check_available_margin()
        )
        assert ok is False
        assert "Insufficient margin" in reason
        assert "Bybit" in reason

    def test_fetch_balance_error_fails(self) -> None:
        rm, _, short_ex = _make_rm()
        short_ex.fetch_balance = AsyncMock(
            side_effect=Exception("API error")
        )

        ok, reason = asyncio.get_event_loop().run_until_complete(
            rm.check_available_margin()
        )
        assert ok is False
        assert "Balance check failed" in reason

    def test_custom_min_margin(self) -> None:
        rm, long_ex, _ = _make_rm()
        long_ex.fetch_balance = AsyncMock(
            return_value={"USDT": {"free": 50}}
        )

        ok, reason = asyncio.get_event_loop().run_until_complete(
            rm.check_available_margin(min_margin=Decimal("100"))
        )
        assert ok is False
        assert "50" in reason


# ---------------------------------------------------------------------------
# check_exchange_health
# ---------------------------------------------------------------------------


class TestCheckExchangeHealth:
    """Tests for exchange health ping."""

    def test_healthy_exchanges_pass(self) -> None:
        rm, _, _ = _make_rm()
        ok, reason = asyncio.get_event_loop().run_until_complete(
            rm.check_exchange_health()
        )
        assert ok is True
        assert reason is None

    def test_timeout_fails(self) -> None:
        rm, long_ex, _ = _make_rm()

        async def slow_ticker(symbol: str) -> dict:
            await asyncio.sleep(20)
            return {"last": 50000.0}

        long_ex.fetch_ticker = slow_ticker

        ok, reason = asyncio.get_event_loop().run_until_complete(
            rm.check_exchange_health()
        )
        assert ok is False
        assert "not responding" in reason

    def test_api_error_fails(self) -> None:
        rm, _, short_ex = _make_rm()
        short_ex.fetch_ticker = AsyncMock(
            side_effect=Exception("Service unavailable")
        )

        ok, reason = asyncio.get_event_loop().run_until_complete(
            rm.check_exchange_health()
        )
        assert ok is False
        assert "health check failed" in reason


# ---------------------------------------------------------------------------
# record_fill (circuit breaker)
# ---------------------------------------------------------------------------


class TestRecordFill:
    """Tests for circuit breaker logic."""

    def test_positive_fill_resets_counter(self) -> None:
        rm, _, _ = _make_rm()
        loop = asyncio.get_event_loop()
        # Simulate 4 zero fills
        for _ in range(4):
            loop.run_until_complete(rm.record_fill(Decimal("0"), "open"))
        # Positive fill resets
        ok, reason = loop.run_until_complete(rm.record_fill(Decimal("1.5"), "open"))
        assert ok is True
        assert reason is None
        assert rm._consecutive_zero_open == 0

    def test_open_circuit_breaker_triggers(self) -> None:
        rm, _, _ = _make_rm()
        loop = asyncio.get_event_loop()
        for i in range(4):
            ok, _ = loop.run_until_complete(rm.record_fill(Decimal("0"), "open"))
            assert ok is True

        ok, reason = loop.run_until_complete(rm.record_fill(Decimal("0"), "open"))
        assert ok is False
        assert "5 consecutive zero fills in open mode" in reason

    def test_close_circuit_breaker_triggers(self) -> None:
        rm, _, _ = _make_rm()
        loop = asyncio.get_event_loop()
        for i in range(9):
            ok, _ = loop.run_until_complete(rm.record_fill(Decimal("0"), "close"))
            assert ok is True

        ok, reason = loop.run_until_complete(rm.record_fill(Decimal("0"), "close"))
        assert ok is False
        assert "10" in reason
        assert "close" in reason.lower()

    def test_modes_independent(self) -> None:
        rm, _, _ = _make_rm()
        loop = asyncio.get_event_loop()
        # Fill open zeros without affecting close
        for _ in range(4):
            loop.run_until_complete(rm.record_fill(Decimal("0"), "open"))

        ok, _ = loop.run_until_complete(rm.record_fill(Decimal("0"), "close"))
        assert ok is True  # close counter is at 1

    def test_reset_clears_all(self) -> None:
        rm, _, _ = _make_rm()
        loop = asyncio.get_event_loop()
        for _ in range(4):
            loop.run_until_complete(rm.record_fill(Decimal("0"), "open"))
        for _ in range(9):
            loop.run_until_complete(rm.record_fill(Decimal("0"), "close"))

        rm.reset()
        assert rm._consecutive_zero_open == 0
        assert rm._consecutive_zero_close == 0

        # After reset, should be able to record more without triggering
        ok, _ = loop.run_until_complete(rm.record_fill(Decimal("0"), "open"))
        assert ok is True
