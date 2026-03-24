"""Helpers to start ArbitrageEngine for open and close operations."""
from __future__ import annotations

import logging
from decimal import Decimal

from src.config.settings import EXCHANGE_KEYS
from src.storage.state_store import StateStore
from src.strategy.models import Mode, OperationConfig, OperationState
from src.utils.helpers import EXCHANGE_NAMES, from_futures_symbol

logger = logging.getLogger(__name__)


async def init_exchanges(
    exchange_ids: list[str], manager, send_error
) -> bool:
    """Ensure all exchanges are initialized. Returns False on failure."""
    for eid in exchange_ids:
        if eid not in EXCHANGE_KEYS:
            name = EXCHANGE_NAMES.get(eid, eid)
            await send_error(f"No API keys for {name}. Add them to .env file.")
            return False
    try:
        for eid in exchange_ids:
            if not manager.get(eid):
                keys = EXCHANGE_KEYS[eid]
                await manager.create(eid, keys["api_key"], keys["secret"])
    except Exception as e:
        await send_error(f"Exchange init failed: {e}")
        return False
    return True


async def start_open_engine(context, d: dict, chat_id: int) -> bool:
    """Create exchanges and start the open engine."""
    manager = context.bot_data["exchange_manager"]

    async def send_error(msg: str) -> None:
        await context.bot.send_message(chat_id=chat_id, text=msg)

    eids = [d["open_long"], d["open_short"]]
    if not await init_exchanges(eids, manager, send_error):
        return False

    config = OperationConfig(
        symbol=d["open_pair"],
        long_exchange=d["open_long"],
        short_exchange=d["open_short"],
        total_size=d["open_total"],
        chunk_size=d["open_chunk"],
        target_spread=d["open_spread"],
        mode=Mode.OPEN,
    )
    state_store: StateStore = context.bot_data["state_store"]
    existing = state_store.load(d["open_pair"])
    raw_base = existing.get("position_total", "0") if existing else "0"
    base_position = Decimal(str(raw_base))

    state = OperationState(config=config, base_position=base_position)
    symbol = d["open_pair"]

    notify = _make_notify(context, chat_id, symbol)
    cleanup = _make_cleanup(context, symbol)

    return await _launch_engine(
        context, state, manager, symbol, notify, cleanup, chat_id
    )


async def start_close_engines(
    context, symbols: list[str], states: dict, chunk_size, chat_id: int
) -> None:
    """Create exchanges and start close engines for given symbols."""
    manager = context.bot_data["exchange_manager"]

    for symbol in symbols:
        saved = states[symbol]
        raw = saved.get("position_total") or saved.get("total_size", "0")
        pos_total = Decimal(str(raw))

        if pos_total <= Decimal("0"):
            await context.bot.send_message(
                chat_id=chat_id,
                text=(
                    f"Позиция в state равна 0 для "
                    f"{from_futures_symbol(symbol)}. "
                    f"Закрывать нечего."
                ),
            )
            continue

        config = OperationConfig(
            symbol=saved["symbol"],
            long_exchange=saved["long_exchange"],
            short_exchange=saved["short_exchange"],
            total_size=pos_total,
            chunk_size=Decimal(str(chunk_size)),
            target_spread=Decimal("0"),
            mode=Mode.CLOSE,
        )

        async def send_error(msg: str) -> None:
            await context.bot.send_message(chat_id=chat_id, text=msg)

        eids = [config.long_exchange, config.short_exchange]
        if not await init_exchanges(eids, manager, send_error):
            return

        state = OperationState(config=config)
        notify = _make_notify(context, chat_id, symbol)
        cleanup = _make_cleanup(context, symbol)

        await _launch_engine(
            context, state, manager, symbol, notify, cleanup, chat_id
        )


def _make_notify(context, chat_id: int, symbol: str):
    """Create a notify callback for a given symbol."""
    display = from_futures_symbol(symbol)

    async def notify(msg: str) -> None:
        prefixed = f"[{display}] {msg}"
        try:
            await context.bot.send_message(
                chat_id=chat_id, text=prefixed, parse_mode="Markdown"
            )
        except Exception:
            await context.bot.send_message(chat_id=chat_id, text=prefixed)

    return notify


def _make_cleanup(context, symbol: str):
    """Create a cleanup callback for a given symbol."""

    async def cleanup() -> None:
        context.bot_data["engines"].pop(symbol, None)

    return cleanup


async def _launch_engine(
    context, state, manager, symbol, notify, cleanup, chat_id
) -> bool:
    """Instantiate and start ArbitrageEngine."""
    from src.execution.arbitrage import ArbitrageEngine
    from src.risk.risk_manager import RiskManager

    long_exchange = manager.get(state.config.long_exchange)
    short_exchange = manager.get(state.config.short_exchange)

    risk_manager = RiskManager(
        long_exchange=long_exchange,
        short_exchange=short_exchange,
        symbol=symbol,
        notify_callback=notify,
    )

    engine = ArbitrageEngine(
        state=state,
        long_exchange=long_exchange,
        short_exchange=short_exchange,
        state_store=context.bot_data["state_store"],
        notify_callback=notify,
        cleanup_callback=cleanup,
        risk_manager=risk_manager,
    )
    context.bot_data["engines"][symbol] = engine
    try:
        await engine.start()
    except Exception as e:
        del context.bot_data["engines"][symbol]
        await context.bot.send_message(
            chat_id=chat_id, text=f"Engine start failed: {e}"
        )
        return False
    return True
