import logging
from telegram.ext import Application

from src.config.settings import TELEGRAM_BOT_TOKEN, STATE_FILE
from src.storage.state_store import StateStore
from src.connectors.manager import ExchangeManager
from src.strategy.scheduler import Scheduler
from src.bot.handlers import start, balance, open_position, close_position, status, stop, scheduled, stopall

logger = logging.getLogger(__name__)


def create_app() -> Application:
    """Build and configure the Telegram bot application."""
    app = Application.builder().token(TELEGRAM_BOT_TOKEN).build()

    # Shared services in bot_data
    app.bot_data["state_store"] = StateStore(STATE_FILE)
    app.bot_data["exchange_manager"] = ExchangeManager()
    app.bot_data["engines"] = {}  # symbol -> ArbitrageEngine
    app.bot_data["scheduler"] = Scheduler()

    # Register handlers (order matters: ConversationHandlers first)
    app.add_handler(open_position.get_handler())
    app.add_handler(close_position.get_handler())
    app.add_handler(scheduled.get_handler())
    app.add_handler(start.get_handler())
    app.add_handler(balance.get_handler())
    app.add_handler(status.get_handler())
    app.add_handler(stop.get_handler())
    app.add_handler(stopall.get_handler())

    # Shutdown hook
    async def on_shutdown(app):
        manager = app.bot_data.get("exchange_manager")
        if manager:
            await manager.close_all()
        sched = app.bot_data.get("scheduler")
        if sched:
            sched.cancel_all()
        engines = app.bot_data.get("engines", {})
        for engine in engines.values():
            if engine.state.is_running:
                await engine.stop()

    app.post_shutdown = on_shutdown

    return app
