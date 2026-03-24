from __future__ import annotations

import asyncio
import logging
import sys
from collections.abc import Callable
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path
from typing import Any

from src.config.constants import (
    CLOSE_ZERO_FILL_CIRCUIT_BREAKER,
    OPEN_ZERO_FILL_CIRCUIT_BREAKER,
)
from src.connectors.executor import OrderExecutor
from src.connectors.price_feed import PriceFeed
from src.storage.state_store import StateStore
from src.strategy.models import Mode, OperationState

logger = logging.getLogger(__name__)


class ArbitrageEngine:
    """Core engine: monitors spread and executes orders."""

    def __init__(
        self,
        state: OperationState,
        long_exchange: Any,
        short_exchange: Any,
        state_store: StateStore,
        notify_callback: Callable | None = None,
        cleanup_callback: Callable | None = None,
        risk_manager: Any | None = None,
    ) -> None:
        self.state = state
        self.long_ex = long_exchange
        self.short_ex = short_exchange
        self.state_store = state_store
        self.notify = notify_callback
        self.cleanup_callback = cleanup_callback
        self.risk_manager = risk_manager

        self.long_feed: PriceFeed | None = None
        self.short_feed: PriceFeed | None = None
        self.executor: OrderExecutor | None = None
        self._task: asyncio.Task | None = None
        self._executing = False
        self._stop_requested: bool = False
        self._price_event = asyncio.Event()
        self._consecutive_zero = 0
        self._consecutive_close_zero: int = 0
        self._log_handler: logging.FileHandler | None = None

    def _open_log_handler(self) -> None:
        """Create a per-operation log file and attach it to the root logger."""
        mode = self.state.config.mode.value.upper()
        symbol_safe = self.state.config.symbol.replace("/", "-").replace(":", "-")
        ts = datetime.now(timezone.utc).strftime("%Y-%m-%d_%H-%M-%S")
        log_dir = Path(__file__).parent.parent.parent / "logs"
        log_dir.mkdir(exist_ok=True)
        log_path = log_dir / f"{ts}_{mode}_{symbol_safe}.log"
        handler = logging.FileHandler(log_path, encoding="utf-8")
        handler.setFormatter(logging.Formatter(
            "%(asctime)s.%(msecs)03d [%(levelname)s] %(name)s: %(message)s",
            datefmt="%Y-%m-%d %H:%M:%S",
        ))
        logging.getLogger().addHandler(handler)
        self._log_handler = handler
        logger.info("Operation log: %s", log_path.name)

    def _close_log_handler(self) -> None:
        """Detach and close the per-operation log file."""
        if self._log_handler:
            logging.getLogger().removeHandler(self._log_handler)
            self._log_handler.close()
            self._log_handler = None

    async def start(self) -> None:
        """Start the arbitrage engine."""
        symbol = self.state.config.symbol
        self._open_log_handler()

        for ex in [self.long_ex, self.short_ex]:
            if ex.id == "phemex":
                try:
                    await ex.set_leverage(-1, symbol)
                    logger.info("Phemex cross margin + 1x leverage set on %s", ex.id)
                except Exception as e:
                    err_str = str(e).lower()
                    if "not modified" in err_str or "no change" in err_str or "already" in err_str:
                        logger.info("Leverage already set on %s", ex.id)
                    else:
                        await self._notify(f"CRITICAL: Failed to set cross leverage on {ex.id}: {e}")
                        raise RuntimeError(f"Cannot set leverage on {ex.id}: {e}")

                try:
                    await ex.set_position_mode(False, symbol)
                    logger.info("Phemex one-way position mode set")
                except Exception as e:
                    err_str = str(e).lower()
                    if "already" in err_str or "no change" in err_str or "not modified" in err_str:
                        logger.info("Phemex already in one-way mode")
                    else:
                        logger.warning("Could not set one-way mode on Phemex: %s", e)
                        await self._notify(
                            f"Could not set one-way mode on Phemex: {e}. Check position mode manually."
                        )
            else:
                try:
                    await ex.set_margin_mode("cross", symbol)
                    logger.info("Cross margin set on %s", ex.id)
                except Exception as e:
                    logger.warning("set_margin_mode on %s: %s", ex.id, e)
                    actual_mode = await self._get_margin_mode(ex, symbol)
                    if actual_mode and actual_mode != "cross":
                        await self._notify(
                            f"WARNING: {ex.id} margin is '{actual_mode}'. "
                            f"Cannot change while position is open -- continuing."
                        )
                        logger.warning("Margin mode is '%s' on %s", actual_mode, ex.id)

                try:
                    await ex.set_leverage(1, symbol)
                    logger.info("Leverage 1x set on %s", ex.id)
                except Exception as e:
                    err_str = str(e).lower()
                    if "not modified" in err_str or "no change" in err_str or "already" in err_str:
                        logger.info("Leverage already 1x on %s", ex.id)
                    else:
                        await self._notify(f"CRITICAL: Failed to set 1x leverage on {ex.id}: {e}")
                        raise RuntimeError(f"Cannot set leverage on {ex.id}: {e}")

        from src.connectors.reconciliation import reconcile, format_report
        report = await reconcile(self.long_ex, self.short_ex, symbol)
        await self._notify(format_report(report))

        if report.errors:
            error_detail = "; ".join(report.errors)
            raise RuntimeError(f"Reconciliation errors: {error_detail}")

        pending_id = self.state.pending_flatten_order_id
        pending_ex_id = self.state.pending_flatten_exchange
        if pending_id:
            await self._check_pending_flatten(pending_id, pending_ex_id)
            self.state.pending_flatten_order_id = None
            self.state.pending_flatten_exchange = None
            self.state_store.save(symbol, self.state.to_dict())

        self.long_feed = PriceFeed(self.long_ex, symbol, self._price_event)
        self.short_feed = PriceFeed(self.short_ex, symbol, self._price_event)
        self.long_feed.start()
        self.short_feed.start()

        self.executor = OrderExecutor(
            self.long_ex,
            self.short_ex,
            symbol,
            notify_callback=self.notify,
            state_callback=self._on_flatten_state,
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

    async def stop(self) -> None:
        """Stop the engine gracefully."""
        if self._executing:
            self._stop_requested = True
            while self._executing:
                await asyncio.sleep(0.1)

        if self.state.pending_flatten_order_id:
            await self._notify(
                f"Бот остановлен во время flatten. "
                f"Ордер {self.state.pending_flatten_order_id} на "
                f"{self.state.pending_flatten_exchange} может быть не исполнен. "
                f"Проверь позицию вручную."
            )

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

        self.state.is_running = False
        self.state_store.save(self.state.config.symbol, self.state.to_dict())
        await self._notify("Engine stopped. State saved.")
        self._close_log_handler()

    def get_spread(self) -> Decimal | None:
        """Calculate current spread."""
        if not self.long_feed or not self.short_feed:
            return None
        if self.long_feed.last_price is None or self.short_feed.last_price is None:
            return None

        long_price = self.long_feed.last_price
        short_price = self.short_feed.last_price

        if long_price == Decimal("0"):
            return None

        return (short_price - long_price) / long_price * Decimal("100")

    async def _run_loop(self) -> None:
        """Main monitoring loop."""
        await self._wait_for_prices()

        if not self.state.is_running:
            return

        if self.state.config.mode == Mode.CLOSE:
            await self._run_close_loop()
        else:
            await self._run_open_loop()

    async def _run_open_loop(self) -> None:
        """OPEN mode: react instantly to price updates, check spread."""
        while self.state.is_running:
            try:
                self._price_event.clear()
                await self._check_and_execute_open()
                if self._stop_requested:
                    break
                try:
                    await asyncio.wait_for(self._price_event.wait(), timeout=30)
                except asyncio.TimeoutError:
                    pass
            except asyncio.CancelledError:
                break
            except Exception as e:
                logger.error("Engine loop error: %s", e)
                await self._notify(f"Engine error: {e}")
                await asyncio.sleep(1)

    async def _run_close_loop(self) -> None:
        """CLOSE mode: execute chunks immediately, no spread check."""
        while self.state.is_running:
            try:
                remaining = self.state.remaining
                if remaining <= Decimal("0"):
                    await self._complete("close")
                    return

                if self._executing:
                    await asyncio.sleep(0.5)
                    continue

                if self.long_feed.is_stale or self.short_feed.is_stale:
                    logger.warning("Price data is stale, waiting...")
                    await asyncio.sleep(1)
                    continue

                # Pre-trade check via risk manager
                if self.risk_manager:
                    try:
                        approved, reason = await self.risk_manager.pre_trade_check()
                        if not approved:
                            logger.warning("Pre-trade check failed (close): %s", reason)
                            await self._notify(f"Pre-trade check failed: {reason}")
                            await asyncio.sleep(1)
                            continue
                    except Exception as e:
                        logger.error("Pre-trade check error (close): %s", e)
                        await asyncio.sleep(1)
                        continue

                self._executing = True
                try:
                    chunk = min(self.state.config.chunk_size, remaining)
                    long_price = self.long_feed.last_price
                    short_price = self.short_feed.last_price

                    await self._notify(f"Closing chunk: {chunk} tokens")

                    result = await self.executor.execute_chunk(
                        chunk, long_price, short_price, "close"
                    )

                    if result.halt_required:
                        await self._halt(result.halt_reason or "Unknown error in close mode")
                        return

                    if result.filled > Decimal("0"):
                        self.state.filled_total += result.filled
                        self.state_store.save(self.state.config.symbol, self.state.to_dict())
                        await self._notify(
                            f"Closed: {result.filled} | "
                            f"Progress: {self.state.filled_total}/{self.state.config.total_size} "
                            f"({self.state.progress_pct:.1f}%)"
                        )

                    # Circuit breaker: delegate to risk_manager or use own counter
                    if self.risk_manager:
                        can_continue, halt_reason = await self.risk_manager.record_fill(
                            result.filled, "close"
                        )
                        if not can_continue:
                            await self._halt(halt_reason or "Circuit breaker triggered")
                            return
                    else:
                        if result.filled > Decimal("0"):
                            self._consecutive_close_zero = 0
                        else:
                            self._consecutive_close_zero += 1
                            if self._consecutive_close_zero >= CLOSE_ZERO_FILL_CIRCUIT_BREAKER:
                                await self._halt(
                                    f"Close mode: {self._consecutive_close_zero} "
                                    f"consecutive zero-fill attempts"
                                )
                                return
                            await asyncio.sleep(1)

                    if self._stop_requested:
                        break

                finally:
                    self._executing = False

            except asyncio.CancelledError:
                break
            except Exception as e:
                logger.error("Close loop error: %s", e)
                await self._notify(f"Close error: {e}")
                await asyncio.sleep(1)

    async def _wait_for_prices(self) -> None:
        """Wait until both price feeds have data."""
        from src.utils.helpers import EXCHANGE_NAMES
        await self._notify("Waiting for price data...")
        deadline = asyncio.get_running_loop().time() + 20
        while self.state.is_running:
            if (
                self.long_feed.last_price is not None
                and self.short_feed.last_price is not None
            ):
                return
            if asyncio.get_running_loop().time() >= deadline:
                missing = []
                if self.long_feed.last_price is None:
                    missing.append(EXCHANGE_NAMES.get(self.long_ex.id, self.long_ex.id))
                if self.short_feed.last_price is None:
                    missing.append(EXCHANGE_NAMES.get(self.short_ex.id, self.short_ex.id))
                await self._halt(f"Price feed timeout: no data from {', '.join(missing)} after 20s")
                return
            await asyncio.sleep(1)

    async def _check_and_execute_open(self) -> None:
        """Check spread and execute if conditions met (OPEN mode)."""
        if self._executing:
            return

        if self.long_feed.is_stale or self.short_feed.is_stale:
            return

        spread = self.get_spread()
        if spread is None:
            return

        remaining = self.state.remaining
        if remaining <= Decimal("0"):
            await self._complete("open")
            return

        target = self.state.config.target_spread

        if spread < -target:
            return

        # Pre-trade check via risk manager
        if self.risk_manager:
            try:
                approved, reason = await self.risk_manager.pre_trade_check()
                if not approved:
                    logger.warning("Pre-trade check failed (open): %s", reason)
                    await self._notify(f"Pre-trade check failed: {reason}")
                    return
            except Exception as e:
                logger.error("Pre-trade check error (open): %s", e)
                return

        self._executing = True
        try:
            chunk = min(self.state.config.chunk_size, remaining)
            long_price = self.long_feed.last_price
            short_price = self.short_feed.last_price

            await self._notify(
                f"Spread: {spread:.4f}% (target: {target}%)\n"
                f"Executing chunk: {chunk} tokens"
            )

            result = await self.executor.execute_chunk(
                chunk, long_price, short_price, "open"
            )

            if result.halt_required:
                await self._halt(result.halt_reason or "Unknown error in open mode")
                return

            if result.filled > Decimal("0"):
                self.state.filled_total += result.filled
                self.state_store.save(self.state.config.symbol, self.state.to_dict())
                await self._notify(
                    f"Opened: {result.filled} | "
                    f"Progress: {self.state.filled_total}/{self.state.config.total_size} "
                    f"({self.state.progress_pct:.1f}%)"
                )

            # Circuit breaker: delegate to risk_manager or use own counter
            if self.risk_manager:
                can_continue, halt_reason = await self.risk_manager.record_fill(
                    result.filled, "open"
                )
                if not can_continue:
                    await self._halt(halt_reason or "Circuit breaker triggered")
                    return
            else:
                if result.filled > Decimal("0"):
                    self._consecutive_zero = 0
                else:
                    self._consecutive_zero += 1
                    if self._consecutive_zero >= OPEN_ZERO_FILL_CIRCUIT_BREAKER:
                        await self._halt(
                            f"{self._consecutive_zero} consecutive zero fills in open mode"
                        )
                        return

        finally:
            self._executing = False

    async def _halt(self, reason: str) -> None:
        """Enter HALT state."""
        self.state.is_running = False
        self.state_store.save(self.state.config.symbol, self.state.to_dict())

        if self.long_feed:
            self.long_feed.stop()
        if self.short_feed:
            self.short_feed.stop()

        if self.cleanup_callback:
            await self.cleanup_callback()

        await self._notify(
            f"ENGINE HALTED: {reason}. "
            f"Manual review required. Use /open or /close to restart."
        )
        logger.error("Engine halted: %s", reason)
        self._close_log_handler()

    async def _complete(self, mode: str) -> None:
        """Natural completion."""
        self.state.is_running = False

        if self.long_feed:
            self.long_feed.stop()
        if self.short_feed:
            self.short_feed.stop()

        if self.cleanup_callback:
            await self.cleanup_callback()

        if mode == "open":
            self.state_store.save(self.state.config.symbol, self.state.to_dict())
            await self._notify(f"Операция завершена! Всего заполнено: {self.state.filled_total}")
        else:
            self.state_store.clear(self.state.config.symbol)
            await self._notify(f"Закрытие завершено! Всего закрыто: {self.state.filled_total}")
        self._close_log_handler()

    async def _on_flatten_state(self, order_id: str | None, exchange_id: str) -> None:
        """Persist pending flatten order ID."""
        self.state.pending_flatten_order_id = order_id
        self.state.pending_flatten_exchange = exchange_id
        self.state_store.save(self.state.config.symbol, self.state.to_dict())

    async def _check_pending_flatten(self, order_id: str, exchange_id: str | None) -> None:
        """On startup, check if a flatten order from a previous HALT is still open."""
        ex = self.long_ex if (
            exchange_id is None or exchange_id == self.long_ex.id
        ) else self.short_ex

        try:
            order = await ex.fetch_order(order_id, self.state.config.symbol, {"acknowledged": True})
            status = order.get("status", "unknown")
            filled = order.get("filled", 0) or 0
            await self._notify(
                f"Найден незакрытый flatten ордер {order_id} на {ex.id}: "
                f"статус={status}, заполнено={filled}. "
                f"Проверь позицию вручную."
            )
        except Exception as e:
            err_str = str(e).lower()
            if "not found" in err_str or "order_not_exist" in err_str or "order does not exist" in err_str:
                await self._notify(
                    f"Flatten ордер {order_id} на {ex.id} не найден в истории "
                    f"(прошло >24h). Статус неизвестен -- проверь позицию на бирже вручную."
                )
            else:
                await self._notify(
                    f"Не удалось проверить flatten ордер {order_id} на {ex.id}: {e}. "
                    f"Проверь позицию вручную."
                )

    async def _get_margin_mode(self, exchange: Any, symbol: str) -> str | None:
        """Check current margin mode for a symbol."""
        try:
            if exchange.id == "bybit":
                account = await exchange.fetch_account()
                mode = account.get("info", {}).get("marginMode")
                if mode:
                    return mode
            else:
                positions = await exchange.fetch_positions([symbol])
                for pos in positions:
                    mode = pos.get("marginMode")
                    if mode:
                        return mode
        except Exception as e:
            logger.warning("Could not verify margin mode on %s: %s", exchange.id, e)
        return None

    async def _notify(self, message: str) -> None:
        """Send notification with retry."""
        if not self.notify:
            return
        for attempt in range(3):
            try:
                await self.notify(message)
                return
            except Exception as e:
                logger.warning("notify attempt %d/3 failed: %s", attempt + 1, e)
                if attempt < 2:
                    await asyncio.sleep(5)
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
            sys.stderr.write(
                f"ALERT FALLBACK FAILED: {write_err}. Original: {message}\n"
            )
