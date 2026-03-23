"""Conversation handler for /close — closes existing arbitrage positions."""
from __future__ import annotations

import logging
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation

from telegram import Update, InlineKeyboardButton, InlineKeyboardMarkup
from telegram.ext import (
    ContextTypes, ConversationHandler, CommandHandler,
    CallbackQueryHandler, MessageHandler, filters,
)

from src.bot.middleware import authorized
from src.bot.helpers.market_checks import validate_lot_size
from src.bot.helpers.engine_start import start_close_engines
from src.bot.helpers.scheduling import (
    build_close_task, check_and_add_task, handle_duplicate_resolution,
)
from src.utils.helpers import from_futures_symbol, parse_start_time, EXCHANGE_NAMES

logger = logging.getLogger(__name__)

(
    SELECT_SYMBOL, CHUNK_SIZE, START_TIME,
    CONFIRM_CLOSE, CONFIRM_DUPLICATE,
) = range(5)

EXCHANGES = EXCHANGE_NAMES


@authorized
async def close_cmd(update: Update, context: ContextTypes.DEFAULT_TYPE) -> int:
    """Entry point for /close command."""
    state_store = context.bot_data["state_store"]
    all_states = state_store.load_all()
    if not all_states:
        await update.message.reply_text("No saved positions to close.")
        return ConversationHandler.END

    engines = context.bot_data.get("engines", {})
    available = {
        sym: s for sym, s in all_states.items()
        if not (sym in engines and engines[sym].state.is_running)
    }
    if not available:
        await update.message.reply_text(
            "All positions are currently running. Use /stop first."
        )
        return ConversationHandler.END

    buttons = _build_symbol_buttons(available)
    await update.message.reply_text(
        "Select position to close:",
        reply_markup=InlineKeyboardMarkup(buttons),
    )
    return SELECT_SYMBOL


def _build_symbol_buttons(available: dict) -> list[list[InlineKeyboardButton]]:
    """Build inline buttons for position selection."""
    buttons: list[list[InlineKeyboardButton]] = []
    for symbol, s in available.items():
        raw = s.get("position_total") or s.get("total_size", "0")
        pos_total = Decimal(str(raw))
        long_n = EXCHANGES.get(s.get("long_exchange", ""), "?")
        short_n = EXCHANGES.get(s.get("short_exchange", ""), "?")
        label = (
            f"{from_futures_symbol(symbol)} -- "
            f"{long_n}/{short_n} ({pos_total:.4f})"
        )
        buttons.append([InlineKeyboardButton(
            label, callback_data=f"close_sym:{symbol}",
        )])
    if len(available) > 1:
        buttons.append([InlineKeyboardButton(
            "Close All", callback_data="close_sym:__ALL__",
        )])
    return buttons


async def select_symbol(
    update: Update, context: ContextTypes.DEFAULT_TYPE,
) -> int:
    """Handle symbol selection for closing."""
    query = update.callback_query
    await query.answer()
    choice = query.data.split(":", 1)[1]
    state_store = context.bot_data["state_store"]

    if choice == "__ALL__":
        all_states = state_store.load_all()
        context.user_data["close_symbols"] = list(all_states.keys())
        context.user_data["close_states"] = all_states
        display = ", ".join(from_futures_symbol(s) for s in all_states)
        await query.edit_message_text(
            f"Closing all: {display}\nEnter chunk size (tokens):",
            parse_mode="Markdown",
        )
    else:
        saved = state_store.load(choice)
        if not saved:
            await query.edit_message_text("Position not found.")
            return ConversationHandler.END
        context.user_data["close_symbols"] = [choice]
        context.user_data["close_states"] = {choice: saved}
        raw = saved.get("position_total") or saved.get("total_size", "0")
        await query.edit_message_text(
            f"Closing: `{from_futures_symbol(choice)}`\n"
            f"Position: {Decimal(str(raw)):.4f} tokens\n"
            f"Enter chunk size (tokens):",
            parse_mode="Markdown",
        )
    return CHUNK_SIZE


async def enter_chunk(
    update: Update, context: ContextTypes.DEFAULT_TYPE,
) -> int:
    """Parse chunk size and validate against min lot (P2)."""
    try:
        val = Decimal(update.message.text.strip().replace(",", "."))
        if val <= Decimal("0"):
            raise ValueError("non-positive")
    except (InvalidOperation, ValueError):
        await update.message.reply_text("Invalid number. Enter chunk size:")
        return CHUNK_SIZE

    d = context.user_data
    manager = context.bot_data["exchange_manager"]

    # Validate lot against all exchanges in the close set
    for symbol, saved in d["close_states"].items():
        eids = [saved.get("long_exchange", ""), saved.get("short_exchange", "")]
        is_valid, suggested, msg = await validate_lot_size(
            val, symbol, eids, manager,
        )
        if not is_valid:
            buttons = [[
                InlineKeyboardButton(
                    f"Use {suggested}",
                    callback_data=f"close_suggest:{suggested}",
                ),
                InlineKeyboardButton(
                    "Enter another", callback_data="close_suggest_retry",
                ),
            ]]
            await update.message.reply_text(
                f"{msg}\nUse {suggested} or enter another?",
                reply_markup=InlineKeyboardMarkup(buttons),
            )
            return CHUNK_SIZE

    d["close_chunk"] = val
    await update.message.reply_text(
        "Start time UTC (e.g. `19:00:00.5` or `now`):",
        parse_mode="Markdown",
    )
    return START_TIME


async def handle_chunk_suggestion(
    update: Update, context: ContextTypes.DEFAULT_TYPE,
) -> int:
    """Handle suggested chunk value button."""
    query = update.callback_query
    await query.answer()
    val = Decimal(query.data.split(":")[1])
    context.user_data["close_chunk"] = val
    await query.edit_message_text(
        f"Using {val}. Start time UTC (e.g. `19:00:00.5` or `now`):"
    )
    return START_TIME


async def handle_chunk_retry(
    update: Update, context: ContextTypes.DEFAULT_TYPE,
) -> int:
    """Handle 'enter another' chunk button."""
    query = update.callback_query
    await query.answer()
    await query.edit_message_text("Enter chunk size (tokens):")
    return CHUNK_SIZE


async def enter_start_time(
    update: Update, context: ContextTypes.DEFAULT_TYPE,
) -> int:
    """Parse start time and show close summary."""
    try:
        st = parse_start_time(update.message.text)
    except ValueError:
        await update.message.reply_text(
            "Invalid format. Use `HH:MM:SS` or `now`:", parse_mode="Markdown",
        )
        return START_TIME
    context.user_data["close_start_time"] = st
    states = context.user_data["close_states"]
    chunk = context.user_data["close_chunk"]
    td = (st.strftime("%H:%M:%S.%f")[:-5] + " UTC") if st else "now"
    lines = ["Close Summary\n"]
    for symbol, saved in states.items():
        raw = saved.get("position_total") or saved.get("total_size", "0")
        lines.append(
            f"`{from_futures_symbol(symbol)}`: {Decimal(str(raw)):.4f}"
        )
    lines.append(f"\nChunk: {chunk} | Time: {td}\nConfirm?")
    buttons = [[
        InlineKeyboardButton("Confirm", callback_data="close_confirm:yes"),
        InlineKeyboardButton("Cancel", callback_data="close_confirm:no"),
    ]]
    await update.message.reply_text(
        "\n".join(lines),
        reply_markup=InlineKeyboardMarkup(buttons),
        parse_mode="Markdown",
    )
    return CONFIRM_CLOSE


async def confirm_close(
    update: Update, context: ContextTypes.DEFAULT_TYPE,
) -> int:
    """Confirm close: immediate or scheduled with dup check (P6)."""
    query = update.callback_query
    await query.answer()
    if query.data.split(":")[1] != "yes":
        await query.edit_message_text("Cancelled.")
        return ConversationHandler.END

    d = context.user_data
    start_time = d.get("close_start_time")
    chat_id = update.effective_chat.id

    if start_time and start_time <= datetime.now(timezone.utc):
        await query.edit_message_text("Time has passed. Enter new start time:")
        return START_TIME

    if start_time:
        return await _schedule_close(update, context, query, chat_id)

    await query.edit_message_text("Starting close engines...")
    await start_close_engines(
        context, d["close_symbols"], d["close_states"],
        d["close_chunk"], chat_id,
    )
    _cleanup(d)
    return ConversationHandler.END


async def _schedule_close(update, context, query, chat_id: int) -> int:
    """Schedule close task with P6 duplicate check."""
    d = context.user_data
    scheduler = context.bot_data["scheduler"]
    symbols = d["close_symbols"]
    symbol_key = symbols[0] if len(symbols) == 1 else "_".join(symbols)

    task, cb = build_close_task(
        context.bot_data, context.bot, symbols, d["close_states"],
        d["close_chunk"], d["close_start_time"], chat_id,
    )
    added, _ = await check_and_add_task(
        scheduler, task, cb, "close", symbol_key, query, d,
    )
    if not added:
        return CONFIRM_DUPLICATE

    ts = d["close_start_time"].strftime("%H:%M:%S.%f")[:-5]
    display = ", ".join(from_futures_symbol(s) for s in symbols)
    await query.edit_message_text(
        f"Scheduled CLOSE `{display}` at {ts} UTC.",
        parse_mode="Markdown",
    )
    _cleanup(d)
    return ConversationHandler.END


async def handle_duplicate(
    update: Update, context: ContextTypes.DEFAULT_TYPE,
) -> int:
    """Resolve duplicate schedule conflict (P6)."""
    query = update.callback_query
    await query.answer()
    d = context.user_data
    scheduler = context.bot_data["scheduler"]
    action = await handle_duplicate_resolution(query, d, scheduler)
    await query.edit_message_text(f"{action}. CLOSE scheduled.")
    _cleanup(d)
    return ConversationHandler.END


def _cleanup(d: dict) -> None:
    """Remove close_ prefixed keys from user_data."""
    for k in list(d.keys()):
        if k.startswith("close_"):
            del d[k]


async def cancel(
    update: Update, context: ContextTypes.DEFAULT_TYPE,
) -> int:
    """Cancel the conversation."""
    await update.message.reply_text("Cancelled.")
    return ConversationHandler.END


def get_handler() -> ConversationHandler:
    """Build the /close conversation handler."""
    return ConversationHandler(
        entry_points=[CommandHandler("close", close_cmd)],
        states={
            SELECT_SYMBOL: [
                CallbackQueryHandler(select_symbol, pattern=r"^close_sym:"),
            ],
            CHUNK_SIZE: [
                CallbackQueryHandler(
                    handle_chunk_suggestion, pattern=r"^close_suggest:\d",
                ),
                CallbackQueryHandler(
                    handle_chunk_retry, pattern=r"^close_suggest_retry",
                ),
                MessageHandler(filters.TEXT & ~filters.COMMAND, enter_chunk),
            ],
            START_TIME: [
                MessageHandler(
                    filters.TEXT & ~filters.COMMAND, enter_start_time,
                ),
            ],
            CONFIRM_CLOSE: [
                CallbackQueryHandler(
                    confirm_close, pattern=r"^close_confirm:",
                ),
            ],
            CONFIRM_DUPLICATE: [
                CallbackQueryHandler(
                    handle_duplicate, pattern=r"^sched_dup:",
                ),
            ],
        },
        fallbacks=[CommandHandler("cancel", cancel)],
    )
