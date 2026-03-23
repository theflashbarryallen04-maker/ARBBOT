"""Shared scheduling helpers for open and close handlers."""
from __future__ import annotations

import logging
from decimal import Decimal

from telegram import InlineKeyboardButton, InlineKeyboardMarkup

from src.bot.helpers.engine_start import start_open_engine, start_close_engines
from src.strategy.scheduler import ScheduledTask
from src.utils.helpers import from_futures_symbol

logger = logging.getLogger(__name__)


def build_open_task(
    bot_data: dict, bot, d: dict, chat_id: int
) -> tuple[ScheduledTask, ...]:
    """Create ScheduledTask and callback for open operation."""
    symbol = d["open_pair"]
    start_time = d["open_start_time"]
    task_id = f"open_{symbol}_{int(start_time.timestamp())}"
    params = {
        "symbol": symbol,
        "open_pair": symbol,
        "open_long": d["open_long"],
        "open_short": d["open_short"],
        "open_total": d["open_total"],
        "open_chunk": d["open_chunk"],
        "open_spread": d["open_spread"],
        "chat_id": chat_id,
    }
    task = ScheduledTask(
        task_id=task_id, action="open",
        start_time=start_time, params=params,
    )

    async def callback(t: ScheduledTask) -> None:
        display = from_futures_symbol(t.params["symbol"])
        await bot.send_message(
            chat_id=t.params["chat_id"],
            text=f"Scheduled OPEN for `{display}` starting now...",
            parse_mode="Markdown",
        )
        ctx = _make_ctx(bot_data, bot)
        await start_open_engine(ctx, t.params, t.params["chat_id"])

    return task, callback


def build_close_task(
    bot_data: dict, bot,
    symbols: list[str], states: dict,
    chunk_size: Decimal, start_time, chat_id: int,
) -> tuple[ScheduledTask, ...]:
    """Create ScheduledTask and callback for close operation."""
    symbol_key = symbols[0] if len(symbols) == 1 else "_".join(symbols)
    task_id = f"close_{symbol_key}_{int(start_time.timestamp())}"
    params = {
        "symbol": symbol_key,
        "symbols": symbols,
        "states": states,
        "chunk_size": chunk_size,
        "chat_id": chat_id,
    }
    task = ScheduledTask(
        task_id=task_id, action="close",
        start_time=start_time, params=params,
    )

    async def callback(t: ScheduledTask) -> None:
        display = ", ".join(
            from_futures_symbol(s) for s in t.params["symbols"]
        )
        await bot.send_message(
            chat_id=t.params["chat_id"],
            text=f"Scheduled CLOSE for `{display}` starting now...",
            parse_mode="Markdown",
        )
        ctx = _make_ctx(bot_data, bot)
        await start_close_engines(
            ctx, t.params["symbols"], t.params["states"],
            t.params["chunk_size"], t.params["chat_id"],
        )

    return task, callback


async def check_and_add_task(
    scheduler, task: ScheduledTask, callback,
    action: str, symbol: str, query, user_data: dict,
) -> tuple[bool, int | None]:
    """Check for duplicates, add task or prompt user.

    Returns (added, state_or_none).
    If added=True, task was added successfully.
    If added=False, state is the CONFIRM_DUPLICATE state to return.
    """
    existing = scheduler.find_duplicates(action, symbol)
    if existing:
        user_data["pending_task"] = task
        user_data["pending_callback"] = callback
        user_data["pending_replace_id"] = existing[0].task_id
        time_existing = existing[0].start_time.strftime("%H:%M:%S")
        buttons = [[
            InlineKeyboardButton(
                "Replace", callback_data="sched_dup:replace"
            ),
            InlineKeyboardButton(
                "Keep both", callback_data="sched_dup:keep"
            ),
        ]]
        await query.edit_message_text(
            f"Already scheduled {action.upper()} for "
            f"`{from_futures_symbol(symbol)}` at {time_existing} UTC.\n"
            f"Replace or keep both?",
            reply_markup=InlineKeyboardMarkup(buttons),
            parse_mode="Markdown",
        )
        return False, None

    scheduler.add(task, callback)
    return True, None


async def handle_duplicate_resolution(
    query, user_data: dict, scheduler
) -> str:
    """Resolve duplicate schedule conflict. Returns action taken."""
    choice = query.data.split(":")[1]

    task = user_data.pop("pending_task")
    callback = user_data.pop("pending_callback")
    replace_id = user_data.pop("pending_replace_id", None)

    if choice == "replace" and replace_id:
        scheduler.cancel(replace_id)

    scheduler.add(task, callback)
    return "Replaced" if choice == "replace" else "Added"


def _make_ctx(bot_data: dict, bot):
    """Create minimal context object for scheduled callbacks."""

    class _Ctx:
        pass

    ctx = _Ctx()
    ctx.bot_data = bot_data
    ctx.bot = bot
    return ctx
