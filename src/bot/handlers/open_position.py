"""Conversation handler for /open — opens a new arbitrage position."""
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
from src.bot.helpers.market_checks import (
    check_pair_on_exchanges, validate_lot_size, check_balance,
)
from src.bot.helpers.engine_start import start_open_engine
from src.bot.helpers.scheduling import (
    build_open_task, check_and_add_task, handle_duplicate_resolution,
)
from src.utils.helpers import (
    to_futures_symbol, from_futures_symbol, parse_start_time, EXCHANGE_NAMES,
)

logger = logging.getLogger(__name__)

(
    PAIR, LONG_EX, SHORT_EX, TOTAL_SIZE, CHUNK_SIZE,
    BALANCE_CONFIRM, TARGET_SPREAD, START_TIME,
    CONFIRM_OPEN, CONFIRM_DUPLICATE,
) = range(10)

EXCHANGES = EXCHANGE_NAMES


@authorized
async def open_cmd(update: Update, context: ContextTypes.DEFAULT_TYPE) -> int:
    """Entry point for /open command."""
    await update.message.reply_text(
        "Enter trading pair (e.g. `BTC/USDT`):", parse_mode="Markdown"
    )
    return PAIR


async def enter_pair(update: Update, context: ContextTypes.DEFAULT_TYPE) -> int:
    """Validate pair and check availability on exchanges (P3)."""
    symbol = to_futures_symbol(update.message.text)
    engines = context.bot_data.get("engines", {})
    if symbol in engines and engines[symbol].state.is_running:
        await update.message.reply_text(
            f"Position for `{from_futures_symbol(symbol)}` "
            f"is already running. Use /stop first.",
            parse_mode="Markdown",
        )
        return ConversationHandler.END

    await update.message.reply_text("Checking pair availability...")
    manager = context.bot_data["exchange_manager"]
    available = await check_pair_on_exchanges(symbol, manager)

    if not available:
        await update.message.reply_text(
            f"Pair `{from_futures_symbol(symbol)}` not found on any "
            f"configured exchange. Enter a different pair:",
            parse_mode="Markdown",
        )
        return PAIR

    context.user_data["open_pair"] = symbol
    context.user_data["open_available_exchanges"] = available
    buttons = [
        [InlineKeyboardButton(name, callback_data=f"open_long:{eid}")]
        for eid, name in available.items()
    ]
    await update.message.reply_text(
        "Select LONG exchange:",
        reply_markup=InlineKeyboardMarkup(buttons),
    )
    return LONG_EX


async def select_long(update: Update, context: ContextTypes.DEFAULT_TYPE) -> int:
    """Handle LONG exchange selection."""
    query = update.callback_query
    await query.answer()
    eid = query.data.split(":")[1]
    context.user_data["open_long"] = eid
    available = context.user_data.get("open_available_exchanges", EXCHANGES)
    buttons = [
        [InlineKeyboardButton(name, callback_data=f"open_short:{eid2}")]
        for eid2, name in available.items() if eid2 != eid
    ]
    if not buttons:
        await query.edit_message_text(
            "No other exchange available for SHORT side."
        )
        return ConversationHandler.END
    await query.edit_message_text(
        "Select SHORT exchange:",
        reply_markup=InlineKeyboardMarkup(buttons),
    )
    return SHORT_EX


async def select_short(update: Update, context: ContextTypes.DEFAULT_TYPE) -> int:
    """Handle SHORT exchange selection."""
    query = update.callback_query
    await query.answer()
    context.user_data["open_short"] = query.data.split(":")[1]
    await query.edit_message_text("Enter total position size (tokens):")
    return TOTAL_SIZE


async def enter_total(update: Update, context: ContextTypes.DEFAULT_TYPE) -> int:
    """Parse and validate total size against min lot (P2)."""
    val = _parse_positive_decimal(update.message.text)
    if val is None:
        await update.message.reply_text("Invalid number. Enter total size:")
        return TOTAL_SIZE
    d = context.user_data
    manager = context.bot_data["exchange_manager"]
    is_valid, suggested, msg = await validate_lot_size(
        val, d["open_pair"], [d["open_long"], d["open_short"]], manager,
    )
    if not is_valid:
        return await _show_suggestion(
            update, suggested, msg, "open_total", TOTAL_SIZE, CHUNK_SIZE,
        )
    d["open_total"] = val
    await update.message.reply_text("Enter chunk size (tokens per order):")
    return CHUNK_SIZE


async def enter_chunk(update: Update, context: ContextTypes.DEFAULT_TYPE) -> int:
    """Parse chunk, validate lot (P2), then check balance (P7)."""
    val = _parse_positive_decimal(update.message.text)
    if val is None:
        await update.message.reply_text("Invalid number. Enter chunk size:")
        return CHUNK_SIZE
    d = context.user_data
    manager = context.bot_data["exchange_manager"]
    is_valid, suggested, msg = await validate_lot_size(
        val, d["open_pair"], [d["open_long"], d["open_short"]], manager,
    )
    if not is_valid:
        return await _show_suggestion(
            update, suggested, msg, "open_chunk", CHUNK_SIZE, TARGET_SPREAD,
        )
    d["open_chunk"] = val
    return await _balance_check(update, context)


async def _balance_check(
    update: Update, context: ContextTypes.DEFAULT_TYPE,
) -> int:
    """Run balance check after chunk entry (P7)."""
    d = context.user_data
    manager = context.bot_data["exchange_manager"]
    is_ok, warning = await check_balance(
        d["open_pair"], d["open_chunk"],
        d["open_long"], d["open_short"], manager,
    )
    if not is_ok and warning:
        buttons = [[
            InlineKeyboardButton("Continue", callback_data="open_bal:ok"),
            InlineKeyboardButton("Smaller chunk", callback_data="open_bal:retry"),
        ]]
        await update.message.reply_text(
            f"{warning}", reply_markup=InlineKeyboardMarkup(buttons),
        )
        return BALANCE_CONFIRM
    await update.message.reply_text("Enter target spread (%):")
    return TARGET_SPREAD


async def handle_balance_confirm(
    update: Update, context: ContextTypes.DEFAULT_TYPE,
) -> int:
    """Handle balance warning response."""
    query = update.callback_query
    await query.answer()
    if query.data.split(":")[1] == "retry":
        await query.edit_message_text("Enter chunk size (tokens per order):")
        return CHUNK_SIZE
    await query.edit_message_text("Enter target spread (%):")
    return TARGET_SPREAD


async def _show_suggestion(update, suggested, msg, key, cur, nxt) -> int:
    """Show lot size suggestion with inline buttons."""
    buttons = [[
        InlineKeyboardButton(
            f"Use {suggested}",
            callback_data=f"open_suggest:{key}:{suggested}:{nxt}",
        ),
        InlineKeyboardButton("Enter another", callback_data=f"open_retry:{cur}"),
    ]]
    await update.message.reply_text(
        f"{msg}\nUse {suggested} or enter another?",
        reply_markup=InlineKeyboardMarkup(buttons),
    )
    return cur


async def handle_suggestion(
    update: Update, context: ContextTypes.DEFAULT_TYPE,
) -> int:
    """Handle 'Use suggested value' button."""
    query = update.callback_query
    await query.answer()
    parts = query.data.split(":")
    key, value, nxt = parts[1], Decimal(parts[2]), int(parts[3])
    context.user_data[key] = value
    if key == "open_chunk":
        d = context.user_data
        manager = context.bot_data["exchange_manager"]
        is_ok, warning = await check_balance(
            d["open_pair"], value, d["open_long"], d["open_short"], manager,
        )
        if not is_ok and warning:
            buttons = [[
                InlineKeyboardButton("Continue", callback_data="open_bal:ok"),
                InlineKeyboardButton("Smaller chunk", callback_data="open_bal:retry"),
            ]]
            await query.edit_message_text(
                warning, reply_markup=InlineKeyboardMarkup(buttons),
            )
            return BALANCE_CONFIRM
    prompts = {CHUNK_SIZE: "Enter chunk size:", TARGET_SPREAD: "Enter spread (%):"}
    await query.edit_message_text(f"Set to {value}. {prompts.get(nxt, '')}")
    return nxt


async def handle_retry(
    update: Update, context: ContextTypes.DEFAULT_TYPE,
) -> int:
    """Handle 'Enter another value' button."""
    query = update.callback_query
    await query.answer()
    state = int(query.data.split(":")[1])
    prompts = {TOTAL_SIZE: "Enter total size:", CHUNK_SIZE: "Enter chunk size:"}
    await query.edit_message_text(prompts.get(state, "Enter value:"))
    return state


async def enter_spread(
    update: Update, context: ContextTypes.DEFAULT_TYPE,
) -> int:
    """Parse target spread percentage."""
    try:
        val = Decimal(update.message.text.strip().replace(",", "."))
    except (InvalidOperation, ValueError):
        await update.message.reply_text("Invalid number. Enter spread (%):")
        return TARGET_SPREAD
    context.user_data["open_spread"] = val
    await update.message.reply_text(
        "Start time UTC (e.g. `18:00:00.5` or `now`):", parse_mode="Markdown",
    )
    return START_TIME


async def enter_start_time(
    update: Update, context: ContextTypes.DEFAULT_TYPE,
) -> int:
    """Parse start time and show summary."""
    try:
        st = parse_start_time(update.message.text)
    except ValueError:
        await update.message.reply_text(
            "Invalid format. Use `HH:MM:SS` or `now`:", parse_mode="Markdown",
        )
        return START_TIME
    context.user_data["open_start_time"] = st
    d = context.user_data
    td = (st.strftime("%H:%M:%S.%f")[:-5] + " UTC") if st else "now"
    summary = (
        f"Open Position Summary\n\n"
        f"Pair: `{from_futures_symbol(d['open_pair'])}`\n"
        f"Long: {EXCHANGES[d['open_long']]}\n"
        f"Short: {EXCHANGES[d['open_short']]}\n"
        f"Total: {d['open_total']} | Chunk: {d['open_chunk']}\n"
        f"Spread: {d['open_spread']}% | Time: {td}\n\nConfirm?"
    )
    buttons = [[
        InlineKeyboardButton("Confirm", callback_data="open_confirm:yes"),
        InlineKeyboardButton("Cancel", callback_data="open_confirm:no"),
    ]]
    await update.message.reply_text(
        summary, reply_markup=InlineKeyboardMarkup(buttons), parse_mode="Markdown",
    )
    return CONFIRM_OPEN


async def confirm_open(
    update: Update, context: ContextTypes.DEFAULT_TYPE,
) -> int:
    """Confirm: start immediately or schedule with dup check (P6)."""
    query = update.callback_query
    await query.answer()
    if query.data.split(":")[1] != "yes":
        await query.edit_message_text("Cancelled.")
        return ConversationHandler.END
    d = context.user_data
    start_time = d.get("open_start_time")
    if start_time and start_time <= datetime.now(timezone.utc):
        await query.edit_message_text("Time has passed. Enter new start time:")
        return START_TIME
    if start_time:
        return await _schedule_open(update, context, query)
    await query.edit_message_text("Starting engine...")
    await start_open_engine(context, d, update.effective_chat.id)
    _cleanup(d)
    return ConversationHandler.END


async def _schedule_open(update, context, query) -> int:
    """Schedule open task with P6 duplicate check."""
    d = context.user_data
    scheduler = context.bot_data["scheduler"]
    task, cb = build_open_task(
        context.bot_data, context.bot, d, update.effective_chat.id,
    )
    added, _ = await check_and_add_task(
        scheduler, task, cb, "open", d["open_pair"], query, d,
    )
    if not added:
        return CONFIRM_DUPLICATE
    ts = d["open_start_time"].strftime("%H:%M:%S.%f")[:-5]
    await query.edit_message_text(
        f"Scheduled OPEN `{from_futures_symbol(d['open_pair'])}` at {ts} UTC.",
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
    task_sym = d.get("open_pair", "")
    await query.edit_message_text(
        f"{action}. OPEN `{from_futures_symbol(task_sym)}` scheduled.",
        parse_mode="Markdown",
    )
    _cleanup(d)
    return ConversationHandler.END


def _parse_positive_decimal(text: str) -> Decimal | None:
    """Parse text to positive Decimal, or None on failure."""
    try:
        val = Decimal(text.strip().replace(",", "."))
        return val if val > Decimal("0") else None
    except (InvalidOperation, ValueError):
        return None


def _cleanup(d: dict) -> None:
    """Remove open_ prefixed keys from user_data."""
    for k in list(d.keys()):
        if k.startswith("open_"):
            del d[k]


async def cancel(update: Update, context: ContextTypes.DEFAULT_TYPE) -> int:
    """Cancel the conversation."""
    await update.message.reply_text("Cancelled.")
    return ConversationHandler.END


def get_handler() -> ConversationHandler:
    """Build the /open conversation handler."""
    return ConversationHandler(
        entry_points=[CommandHandler("open", open_cmd)],
        states={
            PAIR: [MessageHandler(filters.TEXT & ~filters.COMMAND, enter_pair)],
            LONG_EX: [CallbackQueryHandler(select_long, pattern=r"^open_long:")],
            SHORT_EX: [CallbackQueryHandler(select_short, pattern=r"^open_short:")],
            TOTAL_SIZE: [
                CallbackQueryHandler(handle_suggestion, pattern=r"^open_suggest:"),
                CallbackQueryHandler(handle_retry, pattern=r"^open_retry:"),
                MessageHandler(filters.TEXT & ~filters.COMMAND, enter_total),
            ],
            CHUNK_SIZE: [
                CallbackQueryHandler(handle_suggestion, pattern=r"^open_suggest:"),
                CallbackQueryHandler(handle_retry, pattern=r"^open_retry:"),
                MessageHandler(filters.TEXT & ~filters.COMMAND, enter_chunk),
            ],
            BALANCE_CONFIRM: [
                CallbackQueryHandler(handle_balance_confirm, pattern=r"^open_bal:"),
            ],
            TARGET_SPREAD: [
                MessageHandler(filters.TEXT & ~filters.COMMAND, enter_spread),
            ],
            START_TIME: [
                MessageHandler(filters.TEXT & ~filters.COMMAND, enter_start_time),
            ],
            CONFIRM_OPEN: [
                CallbackQueryHandler(confirm_open, pattern=r"^open_confirm:"),
            ],
            CONFIRM_DUPLICATE: [
                CallbackQueryHandler(handle_duplicate, pattern=r"^sched_dup:"),
            ],
        },
        fallbacks=[CommandHandler("cancel", cancel)],
    )
