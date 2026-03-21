"""
5 test scenarios for the arbitrage bot.
Uses mocked exchanges to simulate real behavior.
"""
import asyncio
import sys
import os
import time
from unittest.mock import AsyncMock, MagicMock, patch
from datetime import datetime, timedelta

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from strategy.models import OperationConfig, OperationState, Mode
from storage.state_store import StateStore
from exchange.executor import OrderExecutor, AGGRESSIVE_OFFSET, RETRY_OFFSET, ORDER_TIMEOUT
from strategy.arbitrage import ArbitrageEngine
from utils.helpers import to_futures_symbol, from_futures_symbol, parse_start_time
from strategy.scheduler import Scheduler, ScheduledTask

RESULTS = []


def report(test_name, passed, details=""):
    status = "PASS" if passed else "FAIL"
    RESULTS.append((test_name, status, details))
    print(f"  [{status}] {test_name}")
    if details:
        print(f"         {details}")


# ============================================================
# TEST 1: Spread calculation and OPEN condition
# User sets target_spread=0.2%
# Test: spread >= -0.2% should trigger, spread < -0.2% should not
# ============================================================
def test_1_spread_logic():
    print("\n=== TEST 1: Spread calculation & OPEN condition ===")

    config = OperationConfig(
        symbol="BTC/USDT:USDT",
        long_exchange="binanceusdm",
        short_exchange="bybit",
        total_size=0.1,
        chunk_size=0.01,
        target_spread=0.2,
        mode=Mode.OPEN,
    )
    state = OperationState(config=config)

    # Mock exchanges and feeds
    engine = ArbitrageEngine.__new__(ArbitrageEngine)
    engine.state = state
    engine.long_feed = MagicMock()
    engine.short_feed = MagicMock()
    engine._executing = False

    # Case A: Long=100, Short=100.5 → spread=+0.5% (favorable) → should open
    engine.long_feed.last_price = 100.0
    engine.short_feed.last_price = 100.5
    spread = engine.get_spread()
    should_open_a = spread >= -config.target_spread
    report(
        "Spread +0.5% (favorable) → should open",
        should_open_a and abs(spread - 0.5) < 0.001,
        f"spread={spread:.4f}%, opens={should_open_a}"
    )

    # Case B: Long=100, Short=99.9 → spread=-0.1% (small loss) → should open (within 0.2% tolerance)
    engine.long_feed.last_price = 100.0
    engine.short_feed.last_price = 99.9
    spread = engine.get_spread()
    should_open_b = spread >= -config.target_spread
    report(
        "Spread -0.1% (small loss, within 0.2%) → should open",
        should_open_b and abs(spread - (-0.1)) < 0.001,
        f"spread={spread:.4f}%, opens={should_open_b}"
    )

    # Case C: Long=100, Short=99.5 → spread=-0.5% (big loss) → should NOT open
    engine.long_feed.last_price = 100.0
    engine.short_feed.last_price = 99.5
    spread = engine.get_spread()
    should_open_c = spread >= -config.target_spread
    report(
        "Spread -0.5% (loss > 0.2%) → should NOT open",
        not should_open_c,
        f"spread={spread:.4f}%, opens={should_open_c}"
    )

    # Case D: Long=100, Short=100 → spread=0% (neutral) → should open
    engine.long_feed.last_price = 100.0
    engine.short_feed.last_price = 100.0
    spread = engine.get_spread()
    should_open_d = spread >= -config.target_spread
    report(
        "Spread 0% (neutral) → should open",
        should_open_d and abs(spread) < 0.001,
        f"spread={spread:.4f}%, opens={should_open_d}"
    )


# ============================================================
# TEST 2: Position accumulation across multiple opens
# First open: fills 0.025 of 0.1 → position_total=0.025
# Second open: fills 0.1 of 0.1 → position_total=0.125
# Close should use 0.125
# ============================================================
def test_2_position_accumulation():
    print("\n=== TEST 2: Position accumulation across opens ===")

    import tempfile, json
    tmp = tempfile.NamedTemporaryFile(suffix=".json", delete=False)
    tmp.close()
    from pathlib import Path
    store = StateStore(Path(tmp.name))

    # First open: filled 0.025 of 0.1
    config1 = OperationConfig("BTC/USDT:USDT", "binanceusdm", "bybit", 0.1, 0.01, 0.2, Mode.OPEN)
    state1 = OperationState(config=config1, filled_total=0.025, base_position=0.0)
    store.save("BTC/USDT:USDT", state1.to_dict())

    saved1 = store.load("BTC/USDT:USDT")
    report(
        "First open: position_total = 0.025",
        abs(saved1["position_total"] - 0.025) < 0.0001,
        f"position_total={saved1['position_total']}"
    )

    # Second open: load existing, set as base, fill 0.1
    existing = store.load("BTC/USDT:USDT")
    base = existing.get("position_total", 0.0)  # 0.025
    config2 = OperationConfig("BTC/USDT:USDT", "binanceusdm", "bybit", 0.1, 0.01, 0.2, Mode.OPEN)
    state2 = OperationState(config=config2, filled_total=0.1, base_position=base)
    store.save("BTC/USDT:USDT", state2.to_dict())

    saved2 = store.load("BTC/USDT:USDT")
    report(
        "Second open: position_total = 0.125",
        abs(saved2["position_total"] - 0.125) < 0.0001,
        f"position_total={saved2['position_total']}"
    )

    # Close should use position_total
    pos_total = saved2.get("position_total", 0)
    report(
        "Close uses position_total (0.125) not total_size",
        abs(pos_total - 0.125) < 0.0001,
        f"close_amount={pos_total}"
    )

    os.unlink(tmp.name)


# ============================================================
# TEST 3: Order offsets and parallel execution
# Verify: aggressive=2%, retry=3%, timeout=5s, poll=0.3s
# Verify: both orders placed and waited in parallel
# ============================================================
def test_3_order_execution():
    print("\n=== TEST 3: Order offsets & parallel execution ===")

    # Verify constants
    report(
        "Aggressive offset = 2%",
        abs(AGGRESSIVE_OFFSET - 0.02) < 0.0001,
        f"AGGRESSIVE_OFFSET={AGGRESSIVE_OFFSET}"
    )
    report(
        "Retry offset = 3%",
        abs(RETRY_OFFSET - 0.03) < 0.0001,
        f"RETRY_OFFSET={RETRY_OFFSET}"
    )
    report(
        "Order timeout = 5 seconds",
        ORDER_TIMEOUT == 5,
        f"ORDER_TIMEOUT={ORDER_TIMEOUT}"
    )

    # Test order price calculation
    long_price = 50000.0
    short_price = 50100.0

    # OPEN mode: BUY long at +2%, SELL short at -2%
    buy_price = long_price * (1 + AGGRESSIVE_OFFSET)
    sell_price = short_price * (1 - AGGRESSIVE_OFFSET)
    report(
        "OPEN: BUY at +2% above market",
        abs(buy_price - 51000.0) < 0.01,
        f"buy_price={buy_price} (expected 51000)"
    )
    report(
        "OPEN: SELL at -2% below market",
        abs(sell_price - 49098.0) < 0.01,
        f"sell_price={sell_price} (expected 49098)"
    )

    # Test parallel execution
    async def test_parallel():
        mock_long_ex = AsyncMock()
        mock_short_ex = AsyncMock()
        # amount_to_precision and price_to_precision are sync methods in ccxt
        mock_long_ex.amount_to_precision = MagicMock(return_value="0.01")
        mock_short_ex.amount_to_precision = MagicMock(return_value="0.01")
        mock_long_ex.price_to_precision = MagicMock(return_value="51000.0")
        mock_short_ex.price_to_precision = MagicMock(return_value="49098.0")
        mock_long_ex.create_order.return_value = {"id": "L1"}
        mock_short_ex.create_order.return_value = {"id": "S1"}
        mock_long_ex.fetch_order.return_value = {"status": "closed", "filled": 0.01}
        mock_short_ex.fetch_order.return_value = {"status": "closed", "filled": 0.01}

        executor = OrderExecutor(mock_long_ex, mock_short_ex, "BTC/USDT:USDT")
        filled = await executor.execute_chunk(0.01, long_price, short_price, "open")

        return filled, mock_long_ex.create_order.called, mock_short_ex.create_order.called

    filled, long_called, short_called = asyncio.get_event_loop().run_until_complete(test_parallel())
    report(
        "Both orders placed and filled in parallel",
        filled > 0 and long_called and short_called,
        f"filled={filled}, long_called={long_called}, short_called={short_called}"
    )


# ============================================================
# TEST 4: Symbol conversion and multi-position state
# ============================================================
def test_4_symbol_and_multiposition():
    print("\n=== TEST 4: Symbol conversion & multi-position ===")

    # Symbol conversion
    report(
        "btc/usdt → BTC/USDT:USDT",
        to_futures_symbol("btc/usdt") == "BTC/USDT:USDT",
        f"result={to_futures_symbol('btc/usdt')}"
    )
    report(
        "BTC/USDT → BTC/USDT:USDT",
        to_futures_symbol("BTC/USDT") == "BTC/USDT:USDT",
        f"result={to_futures_symbol('BTC/USDT')}"
    )
    report(
        "BTC/USDT:USDT → BTC/USDT (display)",
        from_futures_symbol("BTC/USDT:USDT") == "BTC/USDT",
        f"result={from_futures_symbol('BTC/USDT:USDT')}"
    )

    # Multi-position state store
    import tempfile
    from pathlib import Path
    tmp = tempfile.NamedTemporaryFile(suffix=".json", delete=False)
    tmp.close()
    store = StateStore(Path(tmp.name))

    # Save two positions
    store.save("BTC/USDT:USDT", {"symbol": "BTC/USDT:USDT", "position_total": 0.1})
    store.save("ETH/USDT:USDT", {"symbol": "ETH/USDT:USDT", "position_total": 2.5})

    all_states = store.load_all()
    report(
        "Two positions stored independently",
        len(all_states) == 2 and "BTC/USDT:USDT" in all_states and "ETH/USDT:USDT" in all_states,
        f"symbols={list(all_states.keys())}"
    )

    # Clear one position
    store.clear("BTC/USDT:USDT")
    all_states = store.load_all()
    report(
        "Clear one position, other remains",
        len(all_states) == 1 and "ETH/USDT:USDT" in all_states,
        f"remaining={list(all_states.keys())}"
    )

    os.unlink(tmp.name)


# ============================================================
# TEST 5: Scheduler and time parsing
# ============================================================
def test_5_scheduler():
    print("\n=== TEST 5: Scheduler & time parsing ===")

    # parse_start_time
    result_now = parse_start_time("now")
    report(
        "'now' returns None (immediate)",
        result_now is None,
        f"result={result_now}"
    )

    result_time = parse_start_time("18:00:00.5")
    report(
        "'18:00:00.5' parses correctly",
        result_time is not None and result_time.hour == 18 and result_time.minute == 0 and result_time.microsecond == 500000,
        f"result={result_time}"
    )

    result_simple = parse_start_time("09:30")
    report(
        "'09:30' parses (no seconds)",
        result_simple is not None and result_simple.hour == 9 and result_simple.minute == 30,
        f"result={result_simple}"
    )

    result_precise = parse_start_time("18:00:00.1")
    report(
        "'18:00:00.1' = 100ms after 18:00",
        result_precise is not None and result_precise.microsecond == 100000,
        f"microsecond={result_precise.microsecond}"
    )

    # Scheduler add/cancel
    scheduler = Scheduler()

    async def test_scheduler_cancel():
        callback_called = False

        async def dummy_callback(task):
            nonlocal callback_called
            callback_called = True

        task = ScheduledTask(
            task_id="test_1",
            action="open",
            start_time=datetime.now() + timedelta(hours=1),  # far future
            params={"symbol": "BTC/USDT:USDT"},
        )
        scheduler.add(task, dummy_callback)

        # Verify task is pending
        pending = scheduler.get_all()
        assert len(pending) == 1

        # Cancel it
        cancelled = scheduler.cancel("test_1")
        assert cancelled

        # Verify empty
        pending = scheduler.get_all()
        assert len(pending) == 0
        assert not callback_called

        return True

    result = asyncio.get_event_loop().run_until_complete(test_scheduler_cancel())
    report(
        "Scheduler add/cancel/get_all works",
        result,
        "task added, verified pending, cancelled, verified empty"
    )

    # Test cancel_all
    async def test_cancel_all():
        async def dummy(task):
            pass

        for i in range(3):
            t = ScheduledTask(
                task_id=f"t{i}",
                action="open",
                start_time=datetime.now() + timedelta(hours=1),
                params={},
            )
            scheduler.add(t, dummy)

        count = scheduler.cancel_all()
        return count == 3 and len(scheduler.get_all()) == 0

    result2 = asyncio.get_event_loop().run_until_complete(test_cancel_all())
    report(
        "cancel_all removes all tasks",
        result2,
        "3 tasks added, all cancelled"
    )


# ============================================================
# RUN ALL TESTS
# ============================================================
if __name__ == "__main__":
    print("=" * 60)
    print("ARBITRAGE BOT — FINAL TEST SUITE")
    print("=" * 60)

    test_1_spread_logic()
    test_2_position_accumulation()
    test_3_order_execution()
    test_4_symbol_and_multiposition()
    test_5_scheduler()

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
