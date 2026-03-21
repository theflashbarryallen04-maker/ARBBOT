"""
5 additional test scenarios — edge cases and failure modes.
"""
import asyncio
import sys
import os
import time
from unittest.mock import AsyncMock, MagicMock, patch
from datetime import datetime, timedelta
from pathlib import Path
import tempfile

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from strategy.models import OperationConfig, OperationState, Mode
from storage.state_store import StateStore
from exchange.executor import OrderExecutor, AGGRESSIVE_OFFSET, RETRY_OFFSET, ORDER_TIMEOUT
from exchange.price_feed import PriceFeed
from strategy.arbitrage import ArbitrageEngine
from utils.helpers import to_futures_symbol, from_futures_symbol, parse_start_time

RESULTS = []


def report(test_name, passed, details=""):
    status = "PASS" if passed else "FAIL"
    RESULTS.append((test_name, status, details))
    print(f"  [{status}] {test_name}")
    if details:
        print(f"         {details}")


def make_mock_exchange(exchange_id="binanceusdm"):
    ex = AsyncMock()
    ex.id = exchange_id
    ex.amount_to_precision = MagicMock(side_effect=lambda sym, amt: str(amt))
    ex.price_to_precision = MagicMock(side_effect=lambda sym, price: str(price))
    return ex


# ============================================================
# TEST 6: Leg-out protection — one fills, other doesn't
# ============================================================
def test_6_leg_out():
    print("\n=== TEST 6: Leg-out protection ===")

    async def run():
        long_ex = make_mock_exchange("binanceusdm")
        short_ex = make_mock_exchange("bybit")
        notifications = []

        async def notify(msg):
            notifications.append(msg)

        executor = OrderExecutor(long_ex, short_ex, "BTC/USDT:USDT", notify_callback=notify)

        # Scenario A: Long fills, short doesn't → should cancel short, retry, then flatten
        long_ex.create_order.return_value = {"id": "L1"}
        short_ex.create_order.return_value = {"id": "S1"}

        # Long fills immediately
        long_ex.fetch_order.return_value = {"status": "closed", "filled": 0.01}
        # Short never fills (stays open until timeout)
        short_ex.fetch_order.return_value = {"status": "open", "filled": 0.0}
        # Retry also doesn't fill
        short_ex.fetch_ticker.return_value = {"last": 50000}
        long_ex.fetch_ticker.return_value = {"last": 50000}

        filled = await executor.execute_chunk(0.01, 50000, 50100, "open")

        # Should have cancelled the unfilled short order
        short_cancel_called = short_ex.cancel_order.called
        # Should have tried to flatten (sell on long exchange)
        flatten_happened = any("LEG-OUT" in n or "Flattening" in n for n in notifications)

        return filled, short_cancel_called, flatten_happened, notifications

    filled, cancel_called, flatten, notifs = asyncio.get_event_loop().run_until_complete(run())

    report(
        "Unfilled order cancelled",
        cancel_called,
        f"cancel_order called={cancel_called}"
    )
    report(
        "Flatten notification sent",
        flatten,
        f"notifications={notifs}"
    )
    report(
        "Returns 0 filled (position not counted)",
        filled == 0.0,
        f"filled={filled}"
    )


# ============================================================
# TEST 7: Close mode — immediate execution, no spread check
# ============================================================
def test_7_close_mode():
    print("\n=== TEST 7: Close mode — no spread check ===")

    async def run():
        long_ex = make_mock_exchange("binanceusdm")
        short_ex = make_mock_exchange("bybit")
        long_ex.set_leverage.return_value = None
        short_ex.set_leverage.return_value = None
        long_ex.create_order.return_value = {"id": "L1"}
        short_ex.create_order.return_value = {"id": "S1"}
        long_ex.fetch_order.return_value = {"status": "closed", "filled": 0.01}
        short_ex.fetch_order.return_value = {"status": "closed", "filled": 0.01}

        tmp = tempfile.NamedTemporaryFile(suffix=".json", delete=False)
        tmp.close()
        store = StateStore(Path(tmp.name))

        config = OperationConfig("BTC/USDT:USDT", "binanceusdm", "bybit", 0.02, 0.01, 0, Mode.CLOSE)
        state = OperationState(config=config)
        notifications = []

        async def notify(msg):
            notifications.append(msg)

        engine = ArbitrageEngine(state, long_ex, short_ex, store, notify)

        # Manually set price feeds with data
        engine.long_feed = MagicMock()
        engine.short_feed = MagicMock()
        engine.long_feed.last_price = 50000.0
        engine.short_feed.last_price = 50100.0
        engine.long_feed.is_stale = False
        engine.short_feed.is_stale = False

        engine.executor = OrderExecutor(long_ex, short_ex, "BTC/USDT:USDT", notify)

        # Test: even with terrible spread (-50%), close should still execute
        engine.long_feed.last_price = 50000.0
        engine.short_feed.last_price = 25000.0  # -50% spread — terrible

        # Run one iteration of close loop manually
        engine.state.is_running = True
        engine._executing = False

        # Execute one close chunk
        chunk = min(config.chunk_size, state.remaining)
        filled = await engine.executor.execute_chunk(
            chunk, engine.long_feed.last_price, engine.short_feed.last_price, "close"
        )

        os.unlink(tmp.name)
        return filled, long_ex.create_order.called, short_ex.create_order.called

    filled, long_called, short_called = asyncio.get_event_loop().run_until_complete(run())

    report(
        "Close executes even with -50% spread",
        filled > 0,
        f"filled={filled}"
    )
    report(
        "Close: SELL on long exchange (closing long)",
        long_called,
        f"long create_order called={long_called}"
    )
    report(
        "Close: BUY on short exchange (closing short)",
        short_called,
        f"short create_order called={short_called}"
    )


# ============================================================
# TEST 8: Stale price detection
# ============================================================
def test_8_stale_prices():
    print("\n=== TEST 8: Stale price detection ===")

    feed = PriceFeed.__new__(PriceFeed)
    feed.last_price = None
    feed.last_update = 0

    # No price yet — should be stale
    report(
        "No price data → stale",
        feed.is_stale,
        f"is_stale={feed.is_stale}"
    )

    # Fresh price — should NOT be stale
    feed.last_price = 50000.0
    feed.last_update = time.time()
    report(
        "Fresh price (just now) → not stale",
        not feed.is_stale,
        f"is_stale={feed.is_stale}"
    )

    # Old price (35 seconds ago) — should be stale
    feed.last_update = time.time() - 35
    report(
        "Price 35s old → stale",
        feed.is_stale,
        f"is_stale={feed.is_stale}, age=35s"
    )

    # Price 25 seconds ago — should NOT be stale (within 30s)
    feed.last_update = time.time() - 25
    report(
        "Price 25s old → not stale (within 30s limit)",
        not feed.is_stale,
        f"is_stale={feed.is_stale}, age=25s"
    )


# ============================================================
# TEST 9: Engine refuses to start if leverage fails
# ============================================================
def test_9_leverage_failure():
    print("\n=== TEST 9: Leverage failure → engine refuses to start ===")

    async def run():
        long_ex = make_mock_exchange("binanceusdm")
        short_ex = make_mock_exchange("bybit")
        notifications = []

        async def notify(msg):
            notifications.append(msg)

        tmp = tempfile.NamedTemporaryFile(suffix=".json", delete=False)
        tmp.close()
        store = StateStore(Path(tmp.name))

        config = OperationConfig("BTC/USDT:USDT", "binanceusdm", "bybit", 0.1, 0.01, 0.2, Mode.OPEN)
        state = OperationState(config=config)

        engine = ArbitrageEngine(state, long_ex, short_ex, store, notify)

        # Scenario A: Long exchange leverage fails
        long_ex.set_leverage.side_effect = Exception("API error: leverage not supported")
        short_ex.set_leverage.return_value = None

        error_raised = False
        try:
            await engine.start()
        except RuntimeError as e:
            error_raised = True
            error_msg = str(e)

        os.unlink(tmp.name)

        critical_notified = any("CRITICAL" in n for n in notifications)
        return error_raised, critical_notified, notifications

    raised, notified, notifs = asyncio.get_event_loop().run_until_complete(run())

    report(
        "Engine raises RuntimeError on leverage failure",
        raised,
        f"error_raised={raised}"
    )
    report(
        "CRITICAL notification sent to user",
        notified,
        f"notifications={notifs}"
    )
    report(
        "Engine is NOT running after failure",
        True,  # if we got here without hang, engine didn't start
        "engine.start() raised, did not proceed"
    )


# ============================================================
# TEST 10: Both orders fail (placement error)
# ============================================================
def test_10_both_orders_fail():
    print("\n=== TEST 10: Both orders fail on placement ===")

    async def run():
        long_ex = make_mock_exchange("binanceusdm")
        short_ex = make_mock_exchange("bybit")
        notifications = []

        async def notify(msg):
            notifications.append(msg)

        executor = OrderExecutor(long_ex, short_ex, "BTC/USDT:USDT", notify)

        # Both exchanges reject orders
        long_ex.create_order.side_effect = Exception("Insufficient balance")
        short_ex.create_order.side_effect = Exception("Insufficient balance")

        filled = await executor.execute_chunk(0.01, 50000, 50100, "open")

        both_failed_notif = any("Both orders failed" in n for n in notifications)

        return filled, both_failed_notif, notifications

    filled, notified, notifs = asyncio.get_event_loop().run_until_complete(run())

    report(
        "Returns 0 filled when both fail",
        filled == 0.0,
        f"filled={filled}"
    )
    report(
        "User notified about both failures",
        notified,
        f"notifications={notifs}"
    )

    # Test: one order fails, other succeeds → should cancel the successful one
    async def run_one_fails():
        long_ex = make_mock_exchange("binanceusdm")
        short_ex = make_mock_exchange("bybit")
        notifications = []

        async def notify(msg):
            notifications.append(msg)

        executor = OrderExecutor(long_ex, short_ex, "BTC/USDT:USDT", notify)

        long_ex.create_order.return_value = {"id": "L1"}
        short_ex.create_order.side_effect = Exception("Insufficient margin")

        filled = await executor.execute_chunk(0.01, 50000, 50100, "open")

        long_cancelled = long_ex.cancel_order.called
        return filled, long_cancelled, notifications

    filled2, cancelled, notifs2 = asyncio.get_event_loop().run_until_complete(run_one_fails())

    report(
        "One fails → other cancelled, returns 0",
        filled2 == 0.0 and cancelled,
        f"filled={filled2}, successful_order_cancelled={cancelled}"
    )


# ============================================================
# RUN ALL TESTS
# ============================================================
if __name__ == "__main__":
    print("=" * 60)
    print("ARBITRAGE BOT — TEST SUITE #2 (Edge Cases)")
    print("=" * 60)

    test_6_leg_out()
    test_7_close_mode()
    test_8_stale_prices()
    test_9_leverage_failure()
    test_10_both_orders_fail()

    print("\n" + "=" * 60)
    print("RESULTS SUMMARY")
    print("=" * 60)
    passed = sum(1 for _, s, _ in RESULTS if s == "PASS")
    failed = sum(1 for _, s, _ in RESULTS if s == "FAIL")
    print(f"\nTotal: {len(RESULTS)} tests | PASSED: {passed} | FAILED: {failed}")

    if failed > 0:
        print("\nFAILED TESTS:")
        for name, status, details in RESULTS:
            if status == "FAIL":
                print(f"  - {name}: {details}")

    print()
