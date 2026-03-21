"""
Comprehensive test suite — 20 scenarios covering all bot functionality.
"""
import asyncio
import sys
import os
import time
import json
import tempfile
from unittest.mock import AsyncMock, MagicMock, patch
from datetime import datetime, timedelta
from pathlib import Path

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from strategy.models import OperationConfig, OperationState, Mode
from storage.state_store import StateStore
from exchange.executor import OrderExecutor, AGGRESSIVE_OFFSET, RETRY_OFFSET, ORDER_TIMEOUT
from exchange.price_feed import PriceFeed
from strategy.arbitrage import ArbitrageEngine
from utils.helpers import to_futures_symbol, from_futures_symbol, parse_start_time
from strategy.scheduler import Scheduler, ScheduledTask
from config.settings import EXCHANGE_KEYS
from bot.middleware import authorized

RESULTS = []


def report(test_name, passed, details=""):
    status = "PASS" if passed else "FAIL"
    RESULTS.append((test_name, status, details))
    mark = "+" if passed else "X"
    print(f"  [{mark}] {test_name}")
    if details and not passed:
        print(f"      {details}")


def make_mock_exchange(exchange_id="binanceusdm"):
    ex = AsyncMock()
    ex.id = exchange_id
    ex.amount_to_precision = MagicMock(side_effect=lambda sym, amt: str(round(float(amt), 8)))
    ex.price_to_precision = MagicMock(side_effect=lambda sym, price: str(round(float(price), 2)))
    return ex


def make_state_store():
    tmp = tempfile.NamedTemporaryFile(suffix=".json", delete=False)
    tmp.close()
    return StateStore(Path(tmp.name)), tmp.name


# ============================================================
# 1. Spread: favorable spread opens
# ============================================================
def test_01():
    print("\n--- Test 1: Favorable spread (+0.5%) opens position ---")
    config = OperationConfig("BTC/USDT:USDT", "binanceusdm", "bybit", 0.1, 0.01, 0.2, Mode.OPEN)
    engine = ArbitrageEngine.__new__(ArbitrageEngine)
    engine.state = OperationState(config=config)
    engine.long_feed = MagicMock(last_price=50000.0, is_stale=False)
    engine.short_feed = MagicMock(last_price=50250.0, is_stale=False)
    spread = engine.get_spread()
    report("Spread +0.5% triggers open", spread >= -config.target_spread, f"spread={spread:.4f}%")


# ============================================================
# 2. Spread: small loss within tolerance opens
# ============================================================
def test_02():
    print("\n--- Test 2: Small loss (-0.15%) within 0.2% tolerance opens ---")
    config = OperationConfig("BTC/USDT:USDT", "binanceusdm", "bybit", 0.1, 0.01, 0.2, Mode.OPEN)
    engine = ArbitrageEngine.__new__(ArbitrageEngine)
    engine.state = OperationState(config=config)
    engine.long_feed = MagicMock(last_price=50000.0, is_stale=False)
    engine.short_feed = MagicMock(last_price=49925.0, is_stale=False)
    spread = engine.get_spread()
    report("Spread -0.15% opens (within 0.2%)", spread >= -0.2, f"spread={spread:.4f}%")


# ============================================================
# 3. Spread: big loss blocks
# ============================================================
def test_03():
    print("\n--- Test 3: Big loss (-0.8%) blocks position ---")
    config = OperationConfig("BTC/USDT:USDT", "binanceusdm", "bybit", 0.1, 0.01, 0.2, Mode.OPEN)
    engine = ArbitrageEngine.__new__(ArbitrageEngine)
    engine.state = OperationState(config=config)
    engine.long_feed = MagicMock(last_price=50000.0, is_stale=False)
    engine.short_feed = MagicMock(last_price=49600.0, is_stale=False)
    spread = engine.get_spread()
    report("Spread -0.8% blocked", spread < -0.2, f"spread={spread:.4f}%")


# ============================================================
# 4. Spread exactly at boundary (-0.2%)
# ============================================================
def test_04():
    print("\n--- Test 4: Spread exactly at boundary (-0.2%) ---")
    config = OperationConfig("BTC/USDT:USDT", "binanceusdm", "bybit", 0.1, 0.01, 0.2, Mode.OPEN)
    engine = ArbitrageEngine.__new__(ArbitrageEngine)
    engine.state = OperationState(config=config)
    engine.long_feed = MagicMock(last_price=50000.0, is_stale=False)
    engine.short_feed = MagicMock(last_price=49900.0, is_stale=False)  # exactly -0.2%
    spread = engine.get_spread()
    report("Spread exactly -0.2% opens (>= -target)", spread >= -0.2, f"spread={spread:.4f}%")


# ============================================================
# 5. Symbol conversion various inputs
# ============================================================
def test_05():
    print("\n--- Test 5: Symbol conversion ---")
    report("btc/usdt", to_futures_symbol("btc/usdt") == "BTC/USDT:USDT")
    report("ETH/USDT", to_futures_symbol("ETH/USDT") == "ETH/USDT:USDT")
    report("sol/usdt", to_futures_symbol("sol/usdt") == "SOL/USDT:USDT")
    report("Already formatted", to_futures_symbol("BTC/USDT:USDT") == "BTC/USDT:USDT")
    report("Display BTC", from_futures_symbol("BTC/USDT:USDT") == "BTC/USDT")
    report("Display ETH", from_futures_symbol("ETH/USDT:USDT") == "ETH/USDT")


# ============================================================
# 6. Position accumulation 3 rounds
# ============================================================
def test_06():
    print("\n--- Test 6: Position accumulation across 3 opens ---")
    store, path = make_state_store()

    # Round 1: fill 0.02
    s1 = OperationState(
        config=OperationConfig("X/USDT:USDT", "binanceusdm", "bybit", 0.1, 0.01, 0.2, Mode.OPEN),
        filled_total=0.02, base_position=0.0
    )
    store.save("X/USDT:USDT", s1.to_dict())
    r1 = store.load("X/USDT:USDT")["position_total"]
    report("Round 1: position_total=0.02", abs(r1 - 0.02) < 1e-9, f"got {r1}")

    # Round 2: base=0.02, fill 0.03
    s2 = OperationState(
        config=OperationConfig("X/USDT:USDT", "binanceusdm", "bybit", 0.1, 0.01, 0.2, Mode.OPEN),
        filled_total=0.03, base_position=0.02
    )
    store.save("X/USDT:USDT", s2.to_dict())
    r2 = store.load("X/USDT:USDT")["position_total"]
    report("Round 2: position_total=0.05", abs(r2 - 0.05) < 1e-9, f"got {r2}")

    # Round 3: base=0.05, fill 0.1
    s3 = OperationState(
        config=OperationConfig("X/USDT:USDT", "binanceusdm", "bybit", 0.1, 0.01, 0.2, Mode.OPEN),
        filled_total=0.1, base_position=0.05
    )
    store.save("X/USDT:USDT", s3.to_dict())
    r3 = store.load("X/USDT:USDT")["position_total"]
    report("Round 3: position_total=0.15", abs(r3 - 0.15) < 1e-9, f"got {r3}")

    os.unlink(path)


# ============================================================
# 7. Multi-position state isolation
# ============================================================
def test_07():
    print("\n--- Test 7: Multi-position state isolation ---")
    store, path = make_state_store()

    store.save("BTC/USDT:USDT", {"symbol": "BTC/USDT:USDT", "position_total": 0.5})
    store.save("ETH/USDT:USDT", {"symbol": "ETH/USDT:USDT", "position_total": 10.0})
    store.save("SOL/USDT:USDT", {"symbol": "SOL/USDT:USDT", "position_total": 100.0})

    all_s = store.load_all()
    report("3 positions stored", len(all_s) == 3)

    store.clear("ETH/USDT:USDT")
    all_s = store.load_all()
    report("After clear ETH: 2 remain", len(all_s) == 2 and "ETH/USDT:USDT" not in all_s)

    btc = store.load("BTC/USDT:USDT")
    report("BTC untouched", btc["position_total"] == 0.5)

    sol = store.load("SOL/USDT:USDT")
    report("SOL untouched", sol["position_total"] == 100.0)

    os.unlink(path)


# ============================================================
# 8. Order prices calculated correctly for OPEN
# ============================================================
def test_08():
    print("\n--- Test 8: Order prices OPEN mode ---")
    long_p, short_p = 50000.0, 50100.0

    buy_price = long_p * (1 + AGGRESSIVE_OFFSET)
    sell_price = short_p * (1 - AGGRESSIVE_OFFSET)
    report("BUY price = 51000", abs(buy_price - 51000) < 0.01, f"got {buy_price}")
    report("SELL price = 49098", abs(sell_price - 49098) < 0.01, f"got {sell_price}")

    retry_buy = short_p * (1 + RETRY_OFFSET)
    retry_sell = long_p * (1 - RETRY_OFFSET)
    report("Retry BUY price +3%", abs(retry_buy - 51603) < 1, f"got {retry_buy}")
    report("Retry SELL price -3%", abs(retry_sell - 48500) < 1, f"got {retry_sell}")


# ============================================================
# 9. Order prices calculated correctly for CLOSE
# ============================================================
def test_09():
    print("\n--- Test 9: Order prices CLOSE mode ---")
    long_p, short_p = 50000.0, 50100.0

    # CLOSE: SELL on long (price -2%), BUY on short (price +2%)
    sell_price = long_p * (1 - AGGRESSIVE_OFFSET)
    buy_price = short_p * (1 + AGGRESSIVE_OFFSET)
    report("CLOSE SELL price = 49000", abs(sell_price - 49000) < 0.01, f"got {sell_price}")
    report("CLOSE BUY price = 51102", abs(buy_price - 51102) < 0.01, f"got {buy_price}")


# ============================================================
# 10. Both orders fill successfully
# ============================================================
def test_10():
    print("\n--- Test 10: Both orders fill successfully ---")

    async def run():
        long_ex = make_mock_exchange("binanceusdm")
        short_ex = make_mock_exchange("bybit")
        long_ex.create_order.return_value = {"id": "L1"}
        short_ex.create_order.return_value = {"id": "S1"}
        long_ex.fetch_order.return_value = {"status": "closed", "filled": 0.01}
        short_ex.fetch_order.return_value = {"status": "closed", "filled": 0.01}

        executor = OrderExecutor(long_ex, short_ex, "BTC/USDT:USDT")
        filled = await executor.execute_chunk(0.01, 50000, 50100, "open")
        return filled

    filled = asyncio.get_event_loop().run_until_complete(run())
    report("Both filled → returns 0.01", abs(filled - 0.01) < 1e-9, f"filled={filled}")


# ============================================================
# 11. Partial fill equalization
# ============================================================
def test_11():
    print("\n--- Test 11: Partial fill equalization ---")

    async def run():
        long_ex = make_mock_exchange("binanceusdm")
        short_ex = make_mock_exchange("bybit")
        notifications = []

        async def notify(msg):
            notifications.append(msg)

        long_ex.create_order.return_value = {"id": "L1"}

        # Short create_order: first call returns S1, second (equalization) returns S2
        short_create_calls = [0]
        async def short_create(sym, otype, side, amount, price):
            short_create_calls[0] += 1
            return {"id": f"S{short_create_calls[0]}"}
        short_ex.create_order = short_create

        # Long fully fills immediately
        long_ex.fetch_order.return_value = {"status": "closed", "filled": 0.01}

        # Short: partial fill during wait, then equalization order fills
        short_fetch_calls = [0]
        async def short_fetch_order(oid, sym, params=None):
            short_fetch_calls[0] += 1
            if oid == "S1":
                return {"status": "open", "filled": 0.006}
            else:  # S2 equalization order
                return {"status": "closed", "filled": 0.004}
        short_ex.fetch_order = short_fetch_order

        executor = OrderExecutor(long_ex, short_ex, "BTC/USDT:USDT", notify)
        filled = await executor.execute_chunk(0.01, 50000, 50100, "open")

        equalized = any("equaliz" in n.lower() or "partial" in n.lower() for n in notifications)
        return filled, equalized, notifications

    filled, equalized, notifs = asyncio.get_event_loop().run_until_complete(run())
    report("Equalization attempted", equalized, f"notifications={notifs}")
    report("Returns filled amount > 0", filled > 0, f"filled={filled}")


# ============================================================
# 12. Both orders timeout (zero fill)
# ============================================================
def test_12():
    print("\n--- Test 12: Both orders timeout ---")

    async def run():
        long_ex = make_mock_exchange("binanceusdm")
        short_ex = make_mock_exchange("bybit")
        notifications = []

        async def notify(msg):
            notifications.append(msg)

        long_ex.create_order.return_value = {"id": "L1"}
        short_ex.create_order.return_value = {"id": "S1"}
        long_ex.fetch_order.return_value = {"status": "open", "filled": 0}
        short_ex.fetch_order.return_value = {"status": "open", "filled": 0}

        executor = OrderExecutor(long_ex, short_ex, "BTC/USDT:USDT", notify)
        filled = await executor.execute_chunk(0.01, 50000, 50100, "open")

        cancelled = long_ex.cancel_order.called and short_ex.cancel_order.called
        return filled, cancelled

    filled, cancelled = asyncio.get_event_loop().run_until_complete(run())
    report("Returns 0", filled == 0, f"filled={filled}")
    report("Both orders cancelled", cancelled)


# ============================================================
# 13. Leverage failure blocks engine
# ============================================================
def test_13():
    print("\n--- Test 13: Leverage failure blocks engine ---")

    async def run():
        long_ex = make_mock_exchange()
        short_ex = make_mock_exchange()
        long_ex.set_leverage.side_effect = Exception("Leverage error")
        store, path = make_state_store()
        config = OperationConfig("BTC/USDT:USDT", "binanceusdm", "bybit", 0.1, 0.01, 0.2, Mode.OPEN)
        engine = ArbitrageEngine(OperationState(config=config), long_ex, short_ex, store, None)

        raised = False
        try:
            await engine.start()
        except RuntimeError:
            raised = True

        os.unlink(path)
        return raised, not engine.state.is_running

    raised, not_running = asyncio.get_event_loop().run_until_complete(run())
    report("RuntimeError raised", raised)
    report("Engine not running", not_running)


# ============================================================
# 14. Stale price detection edge cases
# ============================================================
def test_14():
    print("\n--- Test 14: Stale price edge cases ---")
    feed = PriceFeed.__new__(PriceFeed)
    feed.last_price = None
    feed.last_update = 0

    report("None price → stale", feed.is_stale)

    feed.last_price = 100.0
    feed.last_update = time.time()
    report("0s ago → fresh", not feed.is_stale)

    feed.last_update = time.time() - 29.9
    report("29.9s ago → fresh", not feed.is_stale)

    feed.last_update = time.time() - 30.1
    report("30.1s ago → stale", feed.is_stale)


# ============================================================
# 15. Time parsing edge cases
# ============================================================
def test_15():
    print("\n--- Test 15: Time parsing ---")
    report("'now' → None", parse_start_time("now") is None)
    report("'NOW' → None", parse_start_time("NOW") is None)

    t1 = parse_start_time("18:00:00.5")
    report("18:00:00.5 → 500ms", t1.microsecond == 500000)

    t2 = parse_start_time("18:00:00.1")
    report("18:00:00.1 → 100ms", t2.microsecond == 100000)

    t3 = parse_start_time("18:00:00.01")
    report("18:00:00.01 → 10ms", t3.microsecond == 10000)

    t4 = parse_start_time("09:30")
    report("09:30 → hour=9, min=30", t4.hour == 9 and t4.minute == 30)

    t5 = parse_start_time("23:59:59")
    report("23:59:59 → valid", t5.hour == 23 and t5.minute == 59 and t5.second == 59)

    try:
        parse_start_time("invalid")
        report("Invalid format raises error", False, "No error raised")
    except (ValueError, Exception):
        report("Invalid format raises error", True)


# ============================================================
# 16. Scheduler: task executes at correct time
# ============================================================
def test_16():
    print("\n--- Test 16: Scheduler executes on time ---")

    async def run():
        scheduler = Scheduler()
        executed = []

        async def callback(task):
            executed.append(time.time())

        start = time.time()
        task = ScheduledTask(
            task_id="timing_test",
            action="open",
            start_time=datetime.now() + timedelta(seconds=1),
            params={"symbol": "BTC/USDT:USDT"},
        )
        scheduler.add(task, callback)

        await asyncio.sleep(1.5)
        if executed:
            delay = executed[0] - start
            return abs(delay - 1.0) < 0.2  # within 200ms of target
        return False

    result = asyncio.get_event_loop().run_until_complete(run())
    report("Task fires within 200ms of target", result)


# ============================================================
# 17. Scheduler: cancel prevents execution
# ============================================================
def test_17():
    print("\n--- Test 17: Scheduler cancel prevents execution ---")

    async def run():
        scheduler = Scheduler()
        executed = []

        async def callback(task):
            executed.append(True)

        task = ScheduledTask(
            task_id="cancel_test",
            action="open",
            start_time=datetime.now() + timedelta(seconds=0.5),
            params={},
        )
        scheduler.add(task, callback)
        scheduler.cancel("cancel_test")

        await asyncio.sleep(1.0)
        return len(executed) == 0

    result = asyncio.get_event_loop().run_until_complete(run())
    report("Cancelled task never executes", result)


# ============================================================
# 18. State store: empty file, missing file, corrupt file
# ============================================================
def test_18():
    print("\n--- Test 18: State store robustness ---")

    # Empty file
    store1, path1 = make_state_store()
    result1 = store1.load_all()
    report("Empty file → empty dict", result1 == {})
    os.unlink(path1)

    # Missing file
    store2 = StateStore(Path("/tmp/nonexistent_state_12345.json"))
    result2 = store2.load_all()
    report("Missing file → empty dict", result2 == {})
    result2b = store2.load("BTC/USDT:USDT")
    report("Missing file load(symbol) → None", result2b is None)

    # Save and reload
    store3, path3 = make_state_store()
    store3.save("A/USDT:USDT", {"x": 1})
    store3.save("B/USDT:USDT", {"x": 2})
    loaded = store3.load_all()
    report("Save 2, load_all → 2 items", len(loaded) == 2)
    report("Data preserved", loaded["A/USDT:USDT"]["x"] == 1 and loaded["B/USDT:USDT"]["x"] == 2)
    os.unlink(path3)


# ============================================================
# 19. Close mode: executes without spread check
# ============================================================
def test_19():
    print("\n--- Test 19: Close executes regardless of spread ---")

    async def run():
        long_ex = make_mock_exchange("binanceusdm")
        short_ex = make_mock_exchange("bybit")
        long_ex.create_order.return_value = {"id": "L1"}
        short_ex.create_order.return_value = {"id": "S1"}
        long_ex.fetch_order.return_value = {"status": "closed", "filled": 0.01}
        short_ex.fetch_order.return_value = {"status": "closed", "filled": 0.01}

        executor = OrderExecutor(long_ex, short_ex, "BTC/USDT:USDT")

        # Terrible spread: long way more expensive
        filled = await executor.execute_chunk(0.01, 60000, 40000, "close")
        return filled

    filled = asyncio.get_event_loop().run_until_complete(run())
    report("Close fills even with huge spread", filled > 0, f"filled={filled}")


# ============================================================
# 20. One order placement fails, other succeeds → cancel successful
# ============================================================
def test_20():
    print("\n--- Test 20: One placement fails → other cancelled ---")

    async def run():
        long_ex = make_mock_exchange("binanceusdm")
        short_ex = make_mock_exchange("bybit")
        notifications = []

        async def notify(msg):
            notifications.append(msg)

        # Scenario A: Long succeeds, short fails
        long_ex.create_order.return_value = {"id": "L1"}
        short_ex.create_order.side_effect = Exception("API error")

        executor = OrderExecutor(long_ex, short_ex, "BTC/USDT:USDT", notify)
        filled_a = await executor.execute_chunk(0.01, 50000, 50100, "open")
        long_cancelled_a = long_ex.cancel_order.called

        return filled_a, long_cancelled_a

    fa, lc = asyncio.get_event_loop().run_until_complete(run())
    report("Scenario A: filled=0, long cancelled", fa == 0 and lc, f"filled={fa}, cancelled={lc}")

    # Scenario B: separate test with fresh mocks
    async def run_b():
        long_ex = make_mock_exchange("binanceusdm")
        short_ex = make_mock_exchange("bybit")
        notifications = []

        async def notify(msg):
            notifications.append(msg)

        long_ex.create_order.side_effect = Exception("Timeout")
        short_ex.create_order.return_value = {"id": "S1"}

        executor = OrderExecutor(long_ex, short_ex, "BTC/USDT:USDT", notify)
        filled_b = await executor.execute_chunk(0.01, 50000, 50100, "open")
        short_cancelled_b = short_ex.cancel_order.called
        return filled_b, short_cancelled_b

    fb, sc = asyncio.get_event_loop().run_until_complete(run_b())
    report("Scenario B: filled=0, short cancelled", fb == 0 and sc, f"filled={fb}, cancelled={sc}")


# ============================================================
# RUN ALL
# ============================================================
if __name__ == "__main__":
    print("=" * 60)
    print("ARBITRAGE BOT — COMPREHENSIVE TEST SUITE (20 scenarios)")
    print("=" * 60)

    test_01()
    test_02()
    test_03()
    test_04()
    test_05()
    test_06()
    test_07()
    test_08()
    test_09()
    test_10()
    test_11()
    test_12()
    test_13()
    test_14()
    test_15()
    test_16()
    test_17()
    test_18()
    test_19()
    test_20()

    print("\n" + "=" * 60)
    passed = sum(1 for _, s, _ in RESULTS if s == "PASS")
    failed = sum(1 for _, s, _ in RESULTS if s == "FAIL")
    print(f"TOTAL: {len(RESULTS)} tests | PASSED: {passed} | FAILED: {failed}")

    if failed > 0:
        print("\nFAILED:")
        for name, status, details in RESULTS:
            if status == "FAIL":
                print(f"  X {name}: {details}")
    else:
        print("ALL TESTS PASSED")
    print("=" * 60)
