from decimal import Decimal

from telegram import Update, InlineKeyboardButton, InlineKeyboardMarkup
from telegram.ext import (
    ContextTypes,
    ConversationHandler,
    CommandHandler,
    CallbackQueryHandler,
    MessageHandler,
    filters,
)
from src.bot.middleware import authorized
from src.strategy.models import OperationConfig, OperationState, Mode
from src.config.settings import EXCHANGE_KEYS
from src.utils.helpers import to_futures_symbol, from_futures_symbol, parse_start_time, EXCHANGE_NAMES

PAIR, LONG_EX, SHORT_EX, TOTAL_SIZE, CHUNK_SIZE, TARGET_SPREAD, START_TIME, CONFIRM_OPEN = range(8)

EXCHANGES = EXCHANGE_NAMES


@authorized
async def open_cmd(update: Update, context: ContextTypes.DEFAULT_TYPE):
    await update.message.reply_text(
        "Enter trading pair (e.g. `BTC/USDT`):", parse_mode="Markdown"
    )
    return PAIR


async def enter_pair(update: Update, context: ContextTypes.DEFAULT_TYPE):
    symbol = to_futures_symbol(update.message.text)
    engines = context.bot_data.get("engines", {})
    if symbol in engines and engines[symbol].state.is_running:
        await update.message.reply_text(
            f"Position for `{from_futures_symbol(symbol)}` is already running. Use /stop first.",
            parse_mode="Markdown",
        )
        return ConversationHandler.END

    scheduler = context.bot_data.get("scheduler")
    if scheduler:
        for task in scheduler.get_all():
            if task.params.get("symbol") == symbol:
                time_str = task.start_time.strftime("%H:%M:%S.%f")[:-5]
                await update.message.reply_text(
                    f"Note: {task.action.upper()} for `{from_futures_symbol(symbol)}` "
                    f"is already scheduled at {time_str}. Continuing anyway.",
                    parse_mode="Markdown",
                )
                break

    context.user_data["open_pair"] = symbol
    buttons = [
        [InlineKeyboardButton(name, callback_data=f"open_long:{eid}")]
        for eid, name in EXCHANGES.items()
    ]
    await update.message.reply_text(
        "Select LONG exchange:", reply_markup=InlineKeyboardMarkup(buttons)
    )
    return LONG_EX


async def select_long(update: Update, context: ContextTypes.DEFAULT_TYPE):
    query = update.callback_query
    await query.answer()
    eid = query.data.split(":")[1]
    context.user_data["open_long"] = eid
    buttons = [
        [InlineKeyboardButton(name, callback_data=f"open_short:{eid2}")]
        for eid2, name in EXCHANGES.items()
        if eid2 != eid
    ]
    await query.edit_message_text(
        "Select SHORT exchange:", reply_markup=InlineKeyboardMarkup(buttons)
    )
    return SHORT_EX


async def select_short(update: Update, context: ContextTypes.DEFAULT_TYPE):
    query = update.callback_query
    await query.answer()
    eid = query.data.split(":")[1]
    context.user_data["open_short"] = eid
    await query.edit_message_text("Enter total position size (tokens):")
    return TOTAL_SIZE


async def enter_total(update: Update, context: ContextTypes.DEFAULT_TYPE):
    try:
        val = Decimal(update.message.text.strip().replace(",", "."))
        if val <= Decimal("0"):
            raise ValueError
    except Exception:
        await update.message.reply_text("Invalid number. Enter total size (tokens):")
        return TOTAL_SIZE
    context.user_data["open_total"] = val
    await update.message.reply_text("Enter chunk size (tokens per order):")
    return CHUNK_SIZE


async def enter_chunk(update: Update, context: ContextTypes.DEFAULT_TYPE):
    try:
        val = Decimal(update.message.text.strip().replace(",", "."))
        if val <= Decimal("0"):
            raise ValueError
    except (ValueError, Exception):
        await update.message.reply_text("Invalid number. Enter chunk size:")
        return CHUNK_SIZE
    context.user_data["open_chunk"] = val
    await update.message.reply_text("Enter target spread (%):")
    return TARGET_SPREAD


async def enter_spread(update: Update, context: ContextTypes.DEFAULT_TYPE):
    try:
        val = Decimal(update.message.text.strip().replace(",", "."))
    except Exception:
        await update.message.reply_text("Invalid number. Enter target spread (%):")
        return TARGET_SPREAD
    context.user_data["open_spread"] = val
    await update.message.reply_text(
        "Start time in UTC (e.g. `18:00:00.5` or `now`):", parse_mode="Markdown"
    )
    return START_TIME


async def enter_start_time(update: Update, context: ContextTypes.DEFAULT_TYPE):
    try:
        start_time = parse_start_time(update.message.text)
    except ValueError:
        await update.message.reply_text(
            "Invalid format. Use `HH:MM:SS` or `HH:MM:SS.f` or `now`:",
            parse_mode="Markdown",
        )
        return START_TIME
    context.user_data["open_start_time"] = start_time

    d = context.user_data
    time_display = (start_time.strftime("%H:%M:%S.%f")[:-5] + " UTC") if start_time else "now"
    summary = (
        f"Open Position Summary\n\n"
        f"Pair: `{from_futures_symbol(d['open_pair'])}`\n"
        f"Long: {EXCHANGES[d['open_long']]}\n"
        f"Short: {EXCHANGES[d['open_short']]}\n"
        f"Total: {d['open_total']} tokens\n"
        f"Chunk: {d['open_chunk']} tokens\n"
        f"Target spread: {d['open_spread']}%\n"
        f"Start time: {time_display}\n\n"
        f"Confirm?"
    )
    buttons = [
        [
            InlineKeyboardButton("Confirm", callback_data="open_confirm:yes"),
            InlineKeyboardButton("Cancel", callback_data="open_confirm:no"),
        ]
    ]
    await update.message.reply_text(
        summary, reply_markup=InlineKeyboardMarkup(buttons), parse_mode="Markdown"
    )
    return CONFIRM_OPEN


async def _start_open_engine(context, d, chat_id, query_edit=None):
    """Create exchanges and start the open engine."""
    manager = context.bot_data["exchange_manager"]

    for eid in [d["open_long"], d["open_short"]]:
        if eid not in EXCHANGE_KEYS:
            msg = f"No API keys for {EXCHANGES[eid]}. Add them to .env file."
            if query_edit:
                await query_edit(msg)
            else:
                await context.bot.send_message(chat_id=chat_id, text=msg)
            return False

    try:
        for eid in [d["open_long"], d["open_short"]]:
            if not manager.get(eid):
                keys = EXCHANGE_KEYS[eid]
                await manager.create(eid, keys["api_key"], keys["secret"])
    except Exception as e:
        msg = f"Exchange init failed: {e}"
        if query_edit:
            await query_edit(msg)
        else:
            await context.bot.send_message(chat_id=chat_id, text=msg)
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
    state_store = context.bot_data["state_store"]
    existing = state_store.load(d["open_pair"])
    raw_base = existing.get("position_total", "0") if existing else "0"
    base_position = Decimal(str(raw_base))

    state = OperationState(config=config, base_position=base_position)

    symbol = d["open_pair"]

    async def notify(msg):
        display = from_futures_symbol(symbol)
        prefixed = f"[{display}] {msg}"
        try:
            await context.bot.send_message(
                chat_id=chat_id, text=prefixed, parse_mode="Markdown"
            )
        except Exception:
            await context.bot.send_message(chat_id=chat_id, text=prefixed)

    from src.strategy.arbitrage import ArbitrageEngine

    async def cleanup():
        context.bot_data["engines"].pop(symbol, None)

    engine = ArbitrageEngine(
        state=state,
        long_exchange=manager.get(d["open_long"]),
        short_exchange=manager.get(d["open_short"]),
        state_store=context.bot_data["state_store"],
        notify_callback=notify,
        cleanup_callback=cleanup,
    )

    context.bot_data["engines"][symbol] = engine
    try:
        await engine.start()
    except Exception as e:
        del context.bot_data["engines"][symbol]
        msg = f"Engine start failed: {e}"
        if query_edit:
            await query_edit(msg)
        else:
            await context.bot.send_message(chat_id=chat_id, text=msg)
        return False

    return True


async def confirm_open(update: Update, context: ContextTypes.DEFAULT_TYPE):
    from datetime import datetime, timezone
    query = update.callback_query
    await query.answer()
    choice = query.data.split(":")[1]

    if choice != "yes":
        await query.edit_message_text("Cancelled.")
        return ConversationHandler.END

    d = context.user_data
    start_time = d.get("open_start_time")

    if start_time is not None and start_time <= datetime.now(timezone.utc):
        time_str = start_time.strftime("%H:%M:%S")
        await query.edit_message_text(
            f"Time {time_str} UTC has already passed. Please enter a new start time:"
        )
        return START_TIME

    if start_time is not None:
        from src.strategy.scheduler import ScheduledTask

        symbol = d["open_pair"]
        task_id = f"open_{symbol}_{int(start_time.timestamp())}"
        params = {
            "symbol": d["open_pair"],
            "open_pair": d["open_pair"],
            "open_long": d["open_long"],
            "open_short": d["open_short"],
            "open_total": d["open_total"],
            "open_chunk": d["open_chunk"],
            "open_spread": d["open_spread"],
            "chat_id": update.effective_chat.id,
        }
        task = ScheduledTask(
            task_id=task_id,
            action="open",
            start_time=start_time,
            params=params,
        )

        bot_data = context.bot_data

        async def scheduled_callback(t):
            display = from_futures_symbol(t.params["symbol"])
            await context.bot.send_message(
                chat_id=t.params["chat_id"],
                text=f"Scheduled OPEN for `{display}` starting now...",
                parse_mode="Markdown",
            )

            class _Ctx:
                pass

            ctx = _Ctx()
            ctx.bot_data = bot_data
            ctx.bot = context.bot

            await _start_open_engine(ctx, t.params, t.params["chat_id"])

        scheduler = context.bot_data["scheduler"]
        scheduler.add(task, scheduled_callback)

        time_str = start_time.strftime("%H:%M:%S.%f")[:-5]
        await query.edit_message_text(
            f"Scheduled OPEN for `{from_futures_symbol(symbol)}` at {time_str} UTC.",
            parse_mode="Markdown",
        )
    else:
        await query.edit_message_text("Starting engine...")
        chat_id = update.effective_chat.id
        await _start_open_engine(context, d, chat_id, query_edit=query.edit_message_text)

    for k in list(d.keys()):
        if k.startswith("open_"):
            del d[k]

    return ConversationHandler.END


async def cancel(update: Update, context: ContextTypes.DEFAULT_TYPE):
    await update.message.reply_text("Cancelled.")
    return ConversationHandler.END


def get_handler():
    return ConversationHandler(
        entry_points=[CommandHandler("open", open_cmd)],
        states={
            PAIR: [MessageHandler(filters.TEXT & ~filters.COMMAND, enter_pair)],
            LONG_EX: [
                CallbackQueryHandler(select_long, pattern=r"^open_long:")
            ],
            SHORT_EX: [
                CallbackQueryHandler(select_short, pattern=r"^open_short:")
            ],
            TOTAL_SIZE: [
                MessageHandler(filters.TEXT & ~filters.COMMAND, enter_total)
            ],
            CHUNK_SIZE: [
                MessageHandler(filters.TEXT & ~filters.COMMAND, enter_chunk)
            ],
            TARGET_SPREAD: [
                MessageHandler(filters.TEXT & ~filters.COMMAND, enter_spread)
            ],
            START_TIME: [
                MessageHandler(filters.TEXT & ~filters.COMMAND, enter_start_time)
            ],
            CONFIRM_OPEN: [
                CallbackQueryHandler(confirm_open, pattern=r"^open_confirm:")
            ],
        },
        fallbacks=[CommandHandler("cancel", cancel)],
    )
