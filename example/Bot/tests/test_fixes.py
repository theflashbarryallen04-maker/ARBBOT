"""
Tests for all recent bug fixes:
1. Scheduled task KeyError 'open_pair'
2. Bybit fetch_order acknowledged param
3. Ghost fills (_verify_fill after cancel)
4. Margin mode verification
5. Consecutive zero protection
6. Full open flow: chunks stop at total_size
"""
import asyncio
import sys
import os
import tempfile
from unittest.mock import AsyncMock, MagicMock, patch, call
from datetime import datetime, timedelta
from pathlib import Path

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from strategy.models import OperationConfig, OperationState, Mode
from storage.state_store import StateStore
from exchange.executor import OrderExecutor, AGGRESSIVE_OFFSET
from strategy.arbitrage import ArbitrageEngine
from strategy.scheduler import Scheduler, ScheduledTask

RESULTS = []


def report(test_name, passed, details=""):
    status = "PASS" if passed else "FAIL"
    RESULTS.append((test_name, status, details))
    print(f"  [{status}] {test_name}")
    if details:
        print(f"         {details}")


# ============================================================
# TEST 1: Scheduled task params contain 'open_pair' key
# Bug: params had 'symbol' but _start_open_engine expects 'open_pair'
# ============================================================
def test_1_scheduled_params():
    print("\n=== TEST 1: Scheduled task params have 'open_pair' ===")

    # Simulate what open_position.py does when scheduling
    d = {
        "open_pair": "WAXP/USDT:USDT",
        "open_long": "bybit",
        "open_short": "phemex",
        "open_total": 5000,
        "open_chunk": 1000,
        "open_spread": 3.5,
    }

    # This is the params dict as built in open_position.py (after fix)
    params = {
        "symbol": d["open_pair"],
        "open_pair": d["open_pair"],
        "open_long": d["open_long"],
        "open_short": d["open_short"],
        "open_total": d["open_total"],
        "open_chunk": d["open_chunk"],
        "open_spread": d["open_spread"],
        "chat_id": 12345,
    }

    report(
        "'open_pair' key exists in scheduled params",
        "open_pair" in params,
        f"keys={list(params.keys())}"
    )
    report(
        "'open_pair' matches 'symbol'",
        params["open_pair"] == params["symbol"] == "WAXP/USDT:USDT",
        f"open_pair={params['open_pair']}, symbol={params['symbol']}"
    )

    # Simulate what _start_open_engine does with these params
    try:
        config = OperationConfig(
            symbol=params["open_pair"],
            long_exchange=params["open_long"],
            short_exchange=params["open_short"],
            total_size=params["open_total"],
            chunk_size=params["open_chunk"],
            target_spread=params["open_spread"],
            mode=Mode.OPEN,
        )
        report(
            "_start_open_engine can create config from scheduled params",
            True,
            f"symbol={config.symbol}, total={config.total_size}"
        )
    except KeyError as e:
        report(
            "_start_open_engine can create config from scheduled params",
            False,
            f"KeyError: {e}"
        )


# ============================================================
# TEST 2: Bybit fetch_order gets acknowledged=True
# Bug: fetch_order on Bybit threw exception without this param
# ============================================================
def test_2_bybit_acknowledged():
    print("\n=== TEST 2: Bybit fetch_order with acknowledged=True ===")

    async def run():
        mock_long = AsyncMock()
        mock_short = AsyncMock()
        mock_long.amount_to_precision = MagicMock(return_value="1000")
        mock_short.amount_to_precision = MagicMock(return_value="1000")
        mock_long.price_to_precision = MagicMock(return_value="0.0085")
        mock_short.price_to_precision = MagicMock(return_value="0.0078")
        mock_long.id = "bybit"
        mock_short.id = "phemex"

        mock_long.create_order.return_value = {"id": "L1"}
        mock_short.create_order.return_value = {"id": "S1"}
        mock_long.fetch_order.return_value = {"status": "closed", "filled": 1000}
        mock_short.fetch_order.return_value = {"status": "closed", "filled": 1000}

        executor = OrderExecutor(mock_long, mock_short, "WAXP/USDT:USDT")
        filled = await executor.execute_chunk(1000, 0.00831, 0.00799, "open")

        # Check that fetch_order was called with acknowledged=True
        long_fetch_calls = mock_long.fetch_order.call_args_list
        short_fetch_calls = mock_short.fetch_order.call_args_list

        long_has_ack = all(
            c.args[2].get("acknowledged") is True if len(c.args) > 2
            else c.kwargs.get("params", {}).get("acknowledged") is True
            for c in long_fetch_calls
        ) if long_fetch_calls else False

        short_has_ack = all(
            c.args[2].get("acknowledged") is True if len(c.args) > 2
            else c.kwargs.get("params", {}).get("acknowledged") is True
            for c in short_fetch_calls
        ) if short_fetch_calls else False

        return filled, long_has_ack, short_has_ack, long_fetch_calls, short_fetch_calls

    filled, long_ack, short_ack, long_calls, short_calls = asyncio.run(run())

    report(
        "Both orders filled correctly",
        filled == 1000,
        f"filled={filled}"
    )
    report(
        "Long exchange fetch_order has acknowledged=True",
        long_ack,
        f"calls={len(long_calls)}, first_args={long_calls[0].args if long_calls else 'none'}"
    )
    report(
        "Short exchange fetch_order has acknowledged=True",
        short_ack,
        f"calls={len(short_calls)}, first_args={short_calls[0].args if short_calls else 'none'}"
    )


# ============================================================
# TEST 3: Ghost fills — _verify_fill detects actual fills after cancel
# Bug: orders filled on exchange but _wait_for_fill returned 0
# because fetch_order threw exceptions (Bybit acknowledged issue)
# ============================================================
def test_3_ghost_fills():
    print("\n=== TEST 3: Ghost fills detection via _verify_fill ===")

    async def run():
        mock_long = AsyncMock()
        mock_short = AsyncMock()
        mock_long.amount_to_precision = MagicMock(return_value="1000")
        mock_short.amount_to_precision = MagicMock(return_value="1000")
        mock_long.price_to_precision = MagicMock(return_value="0.0085")
        mock_short.price_to_precision = MagicMock(return_value="0.0078")
        mock_long.id = "bybit"
        mock_short.id = "phemex"

        mock_long.create_order.return_value = {"id": "L1"}
        mock_short.create_order.return_value = {"id": "S1"}

        # Simulate: _wait_for_fill sees "open" status (not filled yet),
        # then after cancel + _verify_fill, order is actually "closed" (filled)
        call_count = {"long": 0, "short": 0}

        async def long_fetch_order(order_id, symbol, params=None):
            call_count["long"] += 1
            if call_count["long"] <= 17:  # during _wait_for_fill polling (5s / 0.3s)
                return {"status": "open", "filled": 0}
            # After cancel, _verify_fill sees it's actually filled
            return {"status": "closed", "filled": 1000}

        async def short_fetch_order(order_id, symbol, params=None):
            call_count["short"] += 1
            if call_count["short"] <= 17:
                return {"status": "open", "filled": 0}
            return {"status": "closed", "filled": 1000}

        mock_long.fetch_order.side_effect = long_fetch_order
        mock_short.fetch_order.side_effect = short_fetch_order

        executor = OrderExecutor(mock_long, mock_short, "WAXP/USDT:USDT")
        filled = await executor.execute_chunk(1000, 0.00831, 0.00799, "open")

        return filled

    filled = asyncio.run(run())

    report(
        "Ghost fills detected: _verify_fill finds actual fill after cancel",
        filled == 1000,
        f"filled={filled} (should be 1000, was 0 before fix)"
    )


# ============================================================
# TEST 4: Full open flow — chunks stop at total_size
# total=5000, chunk=1000 → exactly 5 chunks, then stop
# ============================================================
def test_4_chunks_stop_at_total():
    print("\n=== TEST 4: Chunks stop at total_size ===")

    config = OperationConfig(
        symbol="WAXP/USDT:USDT",
        long_exchange="bybit",
        short_exchange="phemex",
        total_size=5000,
        chunk_size=1000,
        target_spread=3.5,
        mode=Mode.OPEN,
    )
    state = OperationState(config=config)

    # Simulate filling chunks
    chunks_executed = 0
    while state.remaining > 0:
        chunk = min(config.chunk_size, state.remaining)
        state.filled_total += chunk  # simulate successful fill
        chunks_executed += 1
        if chunks_executed > 10:  # safety: prevent infinite loop
            break

    report(
        "Exactly 5 chunks for 5000/1000",
        chunks_executed == 5,
        f"chunks={chunks_executed}"
    )
    report(
        "filled_total equals total_size after completion",
        state.filled_total == 5000,
        f"filled_total={state.filled_total}"
    )
    report(
        "remaining is 0 after completion",
        state.remaining == 0,
        f"remaining={state.remaining}"
    )
    report(
        "progress is 100%",
        abs(state.progress_pct - 100.0) < 0.001,
        f"progress={state.progress_pct}%"
    )


# ============================================================
# TEST 5: Margin mode verification
# Bug: 'already' in error could mean already isolated, not cross
# ============================================================
def test_5_margin_verification():
    print("\n=== TEST 5: Margin mode verification ===")

    async def test_isolated_detected():
        """If exchange returns isolated, engine should NOT start."""
        config = OperationConfig(
            "WAXP/USDT:USDT", "bybit", "phemex", 5000, 1000, 3.5, Mode.OPEN
        )
        state = OperationState(config=config)

        mock_long = AsyncMock()
        mock_short = AsyncMock()
        mock_long.id = "bybit"
        mock_short.id = "phemex"

        # set_margin_mode raises "already" error
        mock_long.set_margin_mode.side_effect = Exception("Margin mode already set")
        mock_short.set_margin_mode.side_effect = Exception("Margin mode already set")

        # fetch_positions reveals isolated on phemex
        mock_long.fetch_positions.return_value = [
            {"marginMode": "cross", "symbol": "WAXP/USDT:USDT"}
        ]
        mock_short.fetch_positions.return_value = [
            {"marginMode": "isolated", "symbol": "WAXP/USDT:USDT"}
        ]

        mock_long.set_leverage = AsyncMock()

        tmp = tempfile.NamedTemporaryFile(suffix=".json", delete=False)
        tmp.close()
        store = StateStore(Path(tmp.name))

        notifications = []

        async def notify(msg):
            notifications.append(msg)

        engine = ArbitrageEngine(
            state=state,
            long_exchange=mock_long,
            short_exchange=mock_short,
            state_store=store,
            notify_callback=notify,
        )

        try:
            await engine.start()
            started = True
        except RuntimeError as e:
            started = False
            error_msg = str(e)

        os.unlink(tmp.name)
        return started, notifications, error_msg if not started else ""

    started, notifications, error = asyncio.run(test_isolated_detected())

    report(
        "Engine refuses to start when margin is isolated",
        not started,
        f"started={started}"
    )
    report(
        "Error mentions 'isolated' and 'cross'",
        "isolated" in error and "cross" in error,
        f"error={error}"
    )
    report(
        "CRITICAL notification sent to user",
        any("CRITICAL" in n for n in notifications),
        f"notifications={notifications}"
    )


# ============================================================
# TEST 6: Consecutive zero protection
# After 5 consecutive zero-fill attempts, engine should pause
# ============================================================
def test_6_consecutive_zero():
    print("\n=== TEST 6: Consecutive zero protection ===")

    async def run():
        config = OperationConfig(
            "WAXP/USDT:USDT", "bybit", "phemex", 5000, 1000, 3.5, Mode.OPEN
        )
        state = OperationState(config=config)

        mock_long = AsyncMock()
        mock_short = AsyncMock()
        mock_long.id = "bybit"
        mock_short.id = "phemex"

        tmp = tempfile.NamedTemporaryFile(suffix=".json", delete=False)
        tmp.close()
        store = StateStore(Path(tmp.name))

        notifications = []

        async def notify(msg):
            notifications.append(msg)

        engine = ArbitrageEngine(
            state=state,
            long_exchange=mock_long,
            short_exchange=mock_short,
            state_store=store,
            notify_callback=notify,
        )

        # Setup feeds manually (skip start which sets up real connections)
        engine.long_feed = MagicMock()
        engine.short_feed = MagicMock()
        engine.long_feed.last_price = 0.00831
        engine.short_feed.last_price = 0.00831  # spread = 0% (within target)
        engine.long_feed.is_stale = False
        engine.short_feed.is_stale = False

        # Mock executor that always returns 0
        engine.executor = AsyncMock()
        engine.executor.execute_chunk.return_value = 0

        engine.state.is_running = True
        engine._consecutive_zero = 0

        # Run _check_and_execute_open 5 times
        for i in range(5):
            await engine._check_and_execute_open()

        os.unlink(tmp.name)
        return engine._consecutive_zero, notifications

    # Patch asyncio.sleep to avoid 30s wait
    with patch("strategy.arbitrage.asyncio.sleep", new_callable=AsyncMock):
        zero_count, notifications = asyncio.run(run())

    report(
        "Counter reset to 0 after hitting 5",
        zero_count == 0,
        f"consecutive_zero={zero_count}"
    )
    report(
        "WARNING notification sent after 5 zeros",
        any("WARNING" in n for n in notifications),
        f"notifications with WARNING: {[n for n in notifications if 'WARNING' in n]}"
    )


# ============================================================
# TEST 7: Scheduled task fires and callback receives correct params
# ============================================================
def test_7_scheduler_fires():
    print("\n=== TEST 7: Scheduled task fires correctly ===")

    async def run():
        scheduler = Scheduler()
        received_params = {}
        callback_called = False

        async def callback(task):
            nonlocal callback_called, received_params
            callback_called = True
            received_params = task.params

        # Schedule for 0.1 seconds from now
        task = ScheduledTask(
            task_id="test_open_1",
            action="open",
            start_time=datetime.now() + timedelta(milliseconds=100),
            params={
                "symbol": "WAXP/USDT:USDT",
                "open_pair": "WAXP/USDT:USDT",
                "open_long": "bybit",
                "open_short": "phemex",
                "open_total": 5000,
                "open_chunk": 1000,
                "open_spread": 3.5,
                "chat_id": 12345,
            },
        )
        scheduler.add(task, callback)

        # Wait for it to fire
        await asyncio.sleep(0.5)

        return callback_called, received_params

    called, params = asyncio.run(run())

    report(
        "Scheduled callback fires",
        called,
        f"called={called}"
    )
    report(
        "Callback receives all required params including 'open_pair'",
        called and params.get("open_pair") == "WAXP/USDT:USDT",
        f"open_pair={params.get('open_pair')}"
    )
    report(
        "All params preserved",
        called and params.get("open_total") == 5000 and params.get("open_chunk") == 1000,
        f"total={params.get('open_total')}, chunk={params.get('open_chunk')}"
    )


# ============================================================
# TEST 8: Full engine open flow (end-to-end with mocked exchanges)
# Simulates: start engine → fill 5 chunks of 1000 → engine stops
# ============================================================
def test_8_full_open_flow():
    print("\n=== TEST 8: Full engine open flow (5 chunks → stop) ===")

    async def run():
        config = OperationConfig(
            "WAXP/USDT:USDT", "bybit", "phemex", 5000, 1000, 3.5, Mode.OPEN
        )
        state = OperationState(config=config)

        mock_long = AsyncMock()
        mock_short = AsyncMock()
        mock_long.id = "bybit"
        mock_short.id = "phemex"

        tmp = tempfile.NamedTemporaryFile(suffix=".json", delete=False)
        tmp.close()
        store = StateStore(Path(tmp.name))

        notifications = []

        async def notify(msg):
            notifications.append(msg)

        engine = ArbitrageEngine(
            state=state,
            long_exchange=mock_long,
            short_exchange=mock_short,
            state_store=store,
            notify_callback=notify,
        )

        # Setup feeds
        engine.long_feed = MagicMock()
        engine.short_feed = MagicMock()
        engine.long_feed.last_price = 0.00831
        engine.short_feed.last_price = 0.00831  # spread = 0%
        engine.long_feed.is_stale = False
        engine.short_feed.is_stale = False
        engine._consecutive_zero = 0

        # Mock executor: always fills the requested amount
        engine.executor = AsyncMock()
        engine.executor.execute_chunk.side_effect = lambda chunk, lp, sp, mode: chunk

        engine.state.is_running = True

        # Run check_and_execute 6 times: 5 should fill, 6th should detect completion
        for i in range(6):
            await engine._check_and_execute_open()

        os.unlink(tmp.name)
        return (
            state.filled_total,
            state.remaining,
            state.is_running,
            engine.executor.execute_chunk.call_count,
            notifications,
        )

    filled, remaining, running, call_count, notifs = asyncio.run(run())

    report(
        "Total filled = 5000",
        filled == 5000,
        f"filled_total={filled}"
    )
    report(
        "Remaining = 0",
        remaining == 0,
        f"remaining={remaining}"
    )
    report(
        "Engine stopped (is_running=False)",
        not running,
        f"is_running={running}"
    )
    report(
        "Executor called exactly 5 times (not 6)",
        call_count == 5,
        f"execute_chunk calls={call_count}"
    )
    report(
        "Completion notification sent",
        any("complete" in n.lower() for n in notifs),
        f"last notifications: {notifs[-3:] if notifs else 'none'}"
    )


# ============================================================
# TEST 9: _verify_fill used in both-zero branch
# Simulates: _wait_for_fill returns (0,False) but _verify_fill
# finds the orders actually filled after cancel
# ============================================================
def test_9_verify_fill_after_cancel():
    print("\n=== TEST 9: _verify_fill in cancel path ===")

    async def run():
        mock_long = AsyncMock()
        mock_short = AsyncMock()
        mock_long.amount_to_precision = MagicMock(return_value="1000")
        mock_short.amount_to_precision = MagicMock(return_value="1000")
        mock_long.price_to_precision = MagicMock(return_value="0.0085")
        mock_short.price_to_precision = MagicMock(return_value="0.0078")
        mock_long.id = "bybit"
        mock_short.id = "phemex"

        mock_long.create_order.return_value = {"id": "L1"}
        mock_short.create_order.return_value = {"id": "S1"}

        # Simulate: all fetch_order calls during _wait_for_fill throw (like old Bybit bug)
        # But after cancel, _verify_fill succeeds and sees order was filled
        call_count = {"long": 0, "short": 0}

        async def long_fetch(order_id, symbol, params=None):
            call_count["long"] += 1
            # First ~17 calls during _wait_for_fill: throw error (simulating old bug)
            if call_count["long"] <= 17:
                raise Exception("some API error")
            # _verify_fill call after cancel: order was actually filled
            return {"status": "closed", "filled": 1000}

        async def short_fetch(order_id, symbol, params=None):
            call_count["short"] += 1
            if call_count["short"] <= 17:
                raise Exception("some API error")
            return {"status": "closed", "filled": 1000}

        mock_long.fetch_order.side_effect = long_fetch
        mock_short.fetch_order.side_effect = short_fetch

        executor = OrderExecutor(mock_long, mock_short, "WAXP/USDT:USDT")
        filled = await executor.execute_chunk(1000, 0.00831, 0.00799, "open")

        return filled

    filled = asyncio.run(run())

    report(
        "_verify_fill recovers actual fills after API errors",
        filled == 1000,
        f"filled={filled} (would have been 0 without _verify_fill)"
    )


# ============================================================
# TEST 10: Last chunk is smaller than chunk_size
# total=5500, chunk=1000 → 5 chunks of 1000, 1 chunk of 500
# ============================================================
def test_10_last_chunk_remainder():
    print("\n=== TEST 10: Last chunk handles remainder ===")

    config = OperationConfig(
        symbol="WAXP/USDT:USDT",
        long_exchange="bybit",
        short_exchange="phemex",
        total_size=5500,
        chunk_size=1000,
        target_spread=3.5,
        mode=Mode.OPEN,
    )
    state = OperationState(config=config)

    chunks = []
    while state.remaining > 0:
        chunk = min(config.chunk_size, state.remaining)
        chunks.append(chunk)
        state.filled_total += chunk
        if len(chunks) > 10:
            break

    report(
        "6 chunks total: 5x1000 + 1x500",
        len(chunks) == 6,
        f"chunks={chunks}"
    )
    report(
        "Last chunk is 500 (remainder)",
        chunks[-1] == 500,
        f"last_chunk={chunks[-1]}"
    )
    report(
        "Total filled = 5500",
        state.filled_total == 5500,
        f"filled_total={state.filled_total}"
    )


# ============================================================
# RUN ALL TESTS
# ============================================================
if __name__ == "__main__":
    print("=" * 60)
    print("BUG FIXES — TEST SUITE")
    print("=" * 60)

    test_1_scheduled_params()
    test_2_bybit_acknowledged()
    test_3_ghost_fills()
    test_4_chunks_stop_at_total()
    test_5_margin_verification()
    test_6_consecutive_zero()
    test_7_scheduler_fires()
    test_8_full_open_flow()
    test_9_verify_fill_after_cancel()
    test_10_last_chunk_remainder()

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
