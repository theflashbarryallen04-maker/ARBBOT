"""Telegram bot application factory."""
from __future__ import annotations

import logging
from datetime import datetime, timezone

from telegram.ext import Application

from src.config.settings import TELEGRAM_BOT_TOKEN, STATE_FILE, SCHEDULE_FILE
from src.storage.state_store import StateStore
from src.storage.schedule_store import ScheduleStore
from src.connectors.manager import ExchangeManager
from src.strategy.scheduler import Scheduler, ScheduledTask
from src.bot.handlers import (
    start, balance, open_position, close_position,
    status, stop, scheduled, stopall,
)

logger = logging.getLogger(__name__)


async def _restore_tasks(app: Application) -> None:
    """Reload persisted scheduled tasks on startup (П8)."""
    scheduler: Scheduler = app.bot_data["scheduler"]
    store: ScheduleStore = app.bot_data["schedule_store"]
    saved = store.load_all()
    if not saved:
        return

    from src.bot.helpers.scheduling import build_open_task, build_close_task
    from src.utils.helpers import from_futures_symbol

    for raw in saved:
        action = raw.get("action")
        params = raw.get("params", {})
        start_time: datetime = raw["start_time"]
        chat_id: int = params.get("chat_id", 0)
        now = datetime.now(timezone.utc)

        if start_time <= now:
            # Task time already passed — notify user
            if action == "open":
                sym = params.get("symbol", "")
                label = f"OPEN {from_futures_symbol(sym)}"
            else:
                sym = params.get("symbol", "")
                label = f"CLOSE {from_futures_symbol(sym)}"
            time_str = start_time.strftime("%H:%M:%S")
            logger.warning(
                "Scheduled task %s at %s was lost during restart.",
                raw["task_id"], time_str,
            )
            if chat_id:
                try:
                    await app.bot.send_message(
                        chat_id=chat_id,
                        text=(
                            f"Задача {label} на {time_str} UTC "
                            f"была потеряна при рестарте бота. "
                            f"Пожалуйста, запустите заново через /open или /close."
                        ),
                    )
                except Exception as e:
                    logger.error(
                        "Could not notify user about lost task: %s", e
                    )
            continue

        # Rebuild and reschedule the task
        try:
            if action == "open":
                task, cb = build_open_task(
                    app.bot_data, app.bot, params, chat_id,
                )
            elif action == "close":
                from decimal import Decimal
                symbols = params.get("symbols", [params.get("symbol")])
                states = params.get("states", {})
                chunk_size = params.get("chunk_size", Decimal("0"))
                task, cb = build_close_task(
                    app.bot_data, app.bot, symbols, states,
                    chunk_size, start_time, chat_id,
                )
            else:
                logger.warning(
                    "Unknown scheduled action '%s', skipping.", action
                )
                continue
            scheduler.add(task, cb)
            logger.info(
                "Restored scheduled %s task for %s at %s UTC.",
                action, params.get("symbol"), start_time.strftime("%H:%M:%S"),
            )
        except Exception as e:
            logger.error(
                "Failed to restore scheduled task %s: %s", raw.get("task_id"), e,
            )


def create_app() -> Application:
    """Build and configure the Telegram bot application."""
    app = Application.builder().token(TELEGRAM_BOT_TOKEN).build()

    schedule_store = ScheduleStore(SCHEDULE_FILE)

    # Shared services in bot_data
    app.bot_data["state_store"] = StateStore(STATE_FILE)
    app.bot_data["exchange_manager"] = ExchangeManager()
    app.bot_data["engines"] = {}  # symbol -> ArbitrageEngine
    app.bot_data["schedule_store"] = schedule_store
    app.bot_data["scheduler"] = Scheduler(store=schedule_store)

    # Register handlers (order matters: ConversationHandlers first)
    app.add_handler(open_position.get_handler())
    app.add_handler(close_position.get_handler())
    app.add_handler(scheduled.get_handler())
    app.add_handler(start.get_handler())
    app.add_handler(balance.get_handler())
    app.add_handler(status.get_handler())
    app.add_handler(stop.get_handler())
    app.add_handler(stopall.get_handler())

    # Restore persisted tasks after bot is ready
    app.post_init = _restore_tasks

    # Shutdown hook
    async def on_shutdown(application: Application) -> None:
        manager = application.bot_data.get("exchange_manager")
        if manager:
            await manager.close_all()
        sched = application.bot_data.get("scheduler")
        if sched:
            sched.cancel_all()
        engines = application.bot_data.get("engines", {})
        for engine in engines.values():
            if engine.state.is_running:
                await engine.stop()

    app.post_shutdown = on_shutdown

    return app
