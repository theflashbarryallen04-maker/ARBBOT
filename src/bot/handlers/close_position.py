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
from src.utils.helpers import from_futures_symbol, parse_start_time, EXCHANGE_NAMES

SELECT_SYMBOL, CHUNK_SIZE, START_TIME, CONFIRM_CLOSE = range(4)

EXCHANGES = EXCHANGE_NAMES


@authorized
async def close_cmd(update: Update, context: ContextTypes.DEFAULT_TYPE):
    state_store = context.bot_data["state_store"]
    all_states = state_store.load_all()
    if not all_states:
        await update.message.reply_text("No saved positions to close.")
        return ConversationHandler.END

    # Filter out already running in close mode
    engines = context.bot_data.get("engines", {})
    available = {}
    for symbol, s in all_states.items():
        if symbol in engines and engines[symbol].state.is_running:
            continue
        available[symbol] = s

    if not available:
        await update.message.reply_text("All positions are currently running. Use /stop first.")
        return ConversationHandler.END

    buttons = []
    for symbol, s in available.items():
        raw = s.get("position_total") or s.get("total_size", "0")
        pos_total = Decimal(str(raw))
        long_name = EXCHANGES.get(s.get("long_exchange", ""), s.get("long_exchange", "?"))
        short_name = EXCHANGES.get(s.get("short_exchange", ""), s.get("short_exchange", "?"))
        buttons.append([InlineKeyboardButton(
            f"{from_futures_symbol(symbol)} — {long_name}/{short_name} ({pos_total:.4f} tokens)",
            callback_data=f"close_sym:{symbol}",
        )])
    if len(available) > 1:
        buttons.append([InlineKeyboardButton("Close All", callback_data="close_sym:__ALL__")])

    await update.message.reply_text(
        "Select position to close:", reply_markup=InlineKeyboardMarkup(buttons)
    )
    return SELECT_SYMBOL


async def select_symbol(update: Update, context: ContextTypes.DEFAULT_TYPE):
    query = update.callback_query
    await query.answer()
    choice = query.data.split(":", 1)[1]

    state_store = context.bot_data["state_store"]

    if choice == "__ALL__":
        all_states = state_store.load_all()
        context.user_data["close_symbols"] = list(all_states.keys())
        context.user_data["close_states"] = all_states
        symbols_display = ", ".join(from_futures_symbol(s) for s in all_states)
        await query.edit_message_text(
            f"Closing all: {symbols_display}\n\n"
            f"Enter chunk size (tokens per order):",
            parse_mode="Markdown",
        )
    else:
        saved = state_store.load(choice)
        if not saved:
            await query.edit_message_text(f"Position {from_futures_symbol(choice)} not found.")
            return ConversationHandler.END

        context.user_data["close_symbols"] = [choice]
        context.user_data["close_states"] = {choice: saved}
        raw = saved.get("position_total") or saved.get("total_size", "0")
        pos_total = Decimal(str(raw))
        await query.edit_message_text(
            f"Closing: `{from_futures_symbol(choice)}`\n"
            f"Position: {pos_total:.4f} tokens\n\n"
            f"Enter chunk size (tokens per order):",
            parse_mode="Markdown",
        )
    return CHUNK_SIZE


async def enter_chunk(update: Update, context: ContextTypes.DEFAULT_TYPE):
    try:
        val = Decimal(update.message.text.strip().replace(",", "."))
        if val <= Decimal("0"):
            raise ValueError
    except Exception:
        await update.message.reply_text("Invalid number. Enter chunk size:")
        return CHUNK_SIZE
    context.user_data["close_chunk"] = val
    await update.message.reply_text(
        "Start time in UTC (e.g. `19:00:00.5` or `now`):", parse_mode="Markdown"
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
    context.user_data["close_start_time"] = start_time

    states = context.user_data["close_states"]
    chunk_val = context.user_data["close_chunk"]
    time_display = start_time.strftime("%H:%M:%S.%f")[:-5] if start_time else "now"

    lines = ["Close Summary\n"]
    for symbol, saved in states.items():
        raw = saved.get("position_total") or saved.get("total_size", "0")
        pos_total = Decimal(str(raw))
        lines.append(
            f"`{from_futures_symbol(symbol)}`: {pos_total:.4f} tokens"
        )
    lines.append(f"\nChunk: {chunk_val} tokens")
    time_display_utc = (time_display + " UTC") if time_display and time_display != "now" else time_display
    lines.append(f"Start time: {time_display_utc}")
    lines.append("\nConfirm?")

    buttons = [[
        InlineKeyboardButton("Confirm", callback_data="close_confirm:yes"),
        InlineKeyboardButton("Cancel", callback_data="close_confirm:no"),
    ]]
    await update.message.reply_text(
        "\n".join(lines), reply_markup=InlineKeyboardMarkup(buttons), parse_mode="Markdown"
    )
    return CONFIRM_CLOSE


async def _start_close_engines(context, symbols, states, chunk_size, chat_id):
    """Create exchanges and start close engines. Used both for immediate and scheduled."""
    manager = context.bot_data["exchange_manager"]

    for symbol in symbols:
        saved = states[symbol]

        raw = saved.get("position_total") or saved.get("total_size", "0")
        pos_total = Decimal(str(raw))

        if pos_total <= Decimal("0"):
            await context.bot.send_message(
                chat_id=chat_id,
                text=(
                    f"Позиция в state равна 0 для {from_futures_symbol(symbol)}. "
                    f"Закрывать нечего. Проверь позицию на бирже вручную."
                ),
            )
            continue

        config = OperationConfig(
            symbol=saved["symbol"],
            long_exchange=saved["long_exchange"],
            short_exchange=saved["short_exchange"],
            total_size=pos_total,
            chunk_size=Decimal(str(chunk_size)),
            target_spread=Decimal("0"),  # not used in close mode
            mode=Mode.CLOSE,
        )
        state = OperationState(config=config)

        # Create exchanges
        try:
            for eid in [config.long_exchange, config.short_exchange]:
                if not manager.get(eid):
                    keys = EXCHANGE_KEYS.get(eid)
                    if not keys:
                        await context.bot.send_message(
                            chat_id=chat_id,
                            text=f"No API keys for {eid}. Add them to .env file.",
                        )
                        return
                    await manager.create(eid, keys["api_key"], keys["secret"])
        except Exception as e:
            await context.bot.send_message(
                chat_id=chat_id, text=f"Exchange init failed: {e}"
            )
            return

        display = from_futures_symbol(symbol)

        async def make_notify(sym_display):
            async def notify(msg):
                prefixed = f"[{sym_display}] {msg}"
                try:
                    await context.bot.send_message(
                        chat_id=chat_id, text=prefixed, parse_mode="Markdown"
                    )
                except Exception:
                    await context.bot.send_message(chat_id=chat_id, text=prefixed)
            return notify

        notify_fn = await make_notify(display)

        from src.strategy.arbitrage import ArbitrageEngine

        _sym = symbol  # capture for closure

        async def _make_cleanup(s):
            async def cleanup():
                context.bot_data["engines"].pop(s, None)
            return cleanup

        cleanup_fn = await _make_cleanup(_sym)

        engine = ArbitrageEngine(
            state=state,
            long_exchange=manager.get(config.long_exchange),
            short_exchange=manager.get(config.short_exchange),
            state_store=context.bot_data["state_store"],
            notify_callback=notify_fn,
            cleanup_callback=cleanup_fn,
        )

        context.bot_data["engines"][symbol] = engine
        try:
            await engine.start()
        except Exception as e:
            del context.bot_data["engines"][symbol]
            await context.bot.send_message(
                chat_id=chat_id, text=f"[{display}] Engine start failed: {e}"
            )


async def confirm_close(update: Update, context: ContextTypes.DEFAULT_TYPE):
    from datetime import datetime, timezone
    query = update.callback_query
    await query.answer()
    choice = query.data.split(":")[1]

    if choice != "yes":
        await query.edit_message_text("Cancelled.")
        return ConversationHandler.END

    symbols = context.user_data["close_symbols"]
    states = context.user_data["close_states"]
    chunk_size = context.user_data["close_chunk"]
    start_time = context.user_data.get("close_start_time")
    chat_id = update.effective_chat.id

    if start_time is not None and start_time <= datetime.now(timezone.utc):
        time_str = start_time.strftime("%H:%M:%S")
        await query.edit_message_text(
            f"Time {time_str} UTC has already passed. Please enter a new start time:"
        )
        return START_TIME

    if start_time is not None:
        # Schedule for later
        from src.strategy.scheduler import ScheduledTask

        # Use the first symbol for task_id (or a combined key)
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
            task_id=task_id,
            action="close",
            start_time=start_time,
            params=params,
        )

        bot_data = context.bot_data

        async def scheduled_callback(t):
            display = ", ".join(from_futures_symbol(s) for s in t.params["symbols"])
            await context.bot.send_message(
                chat_id=t.params["chat_id"],
                text=f"Scheduled CLOSE for `{display}` starting now...",
                parse_mode="Markdown",
            )

            class _Ctx:
                pass

            ctx = _Ctx()
            ctx.bot_data = bot_data
            ctx.bot = context.bot

            await _start_close_engines(
                ctx,
                t.params["symbols"],
                t.params["states"],
                t.params["chunk_size"],
                t.params["chat_id"],
            )

        scheduler = context.bot_data["scheduler"]
        scheduler.add(task, scheduled_callback)

        time_str = start_time.strftime("%H:%M:%S.%f")[:-5]
        display = ", ".join(from_futures_symbol(s) for s in symbols)
        await query.edit_message_text(
            f"Scheduled CLOSE for `{display}` at {time_str} UTC.",
            parse_mode="Markdown",
        )
    else:
        # Immediate execution
        await query.edit_message_text("Starting close engines...")
        await _start_close_engines(context, symbols, states, chunk_size, chat_id)

    # Clean up
    for k in list(context.user_data.keys()):
        if k.startswith("close_"):
            del context.user_data[k]

    return ConversationHandler.END


async def cancel(update: Update, context: ContextTypes.DEFAULT_TYPE):
    await update.message.reply_text("Cancelled.")
    return ConversationHandler.END


def get_handler():
    return ConversationHandler(
        entry_points=[CommandHandler("close", close_cmd)],
        states={
            SELECT_SYMBOL: [
                CallbackQueryHandler(select_symbol, pattern=r"^close_sym:")
            ],
            CHUNK_SIZE: [
                MessageHandler(filters.TEXT & ~filters.COMMAND, enter_chunk)
            ],
            START_TIME: [
                MessageHandler(filters.TEXT & ~filters.COMMAND, enter_start_time)
            ],
            CONFIRM_CLOSE: [
                CallbackQueryHandler(confirm_close, pattern=r"^close_confirm:")
            ],
        },
        fallbacks=[CommandHandler("cancel", cancel)],
    )
