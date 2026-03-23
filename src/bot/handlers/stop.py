from telegram import Update, InlineKeyboardButton, InlineKeyboardMarkup
from telegram.ext import (
    ContextTypes, CommandHandler, CallbackQueryHandler,
    ConversationHandler,
)
from src.bot.middleware import authorized
from src.utils.helpers import from_futures_symbol

SELECT_ENGINE = 0


@authorized
async def stop_cmd(update: Update, context: ContextTypes.DEFAULT_TYPE):
    engines = context.bot_data.get("engines", {})
    running = {s: e for s, e in engines.items() if e.state.is_running}

    if not running:
        await update.message.reply_text("No running operations.")
        return ConversationHandler.END

    # If only one — stop directly
    if len(running) == 1:
        symbol = list(running.keys())[0]
        display = from_futures_symbol(symbol)
        await update.message.reply_text(f"Stopping `{display}`...", parse_mode="Markdown")
        await running[symbol].stop()
        await update.message.reply_text(f"`{display}` stopped. State saved.", parse_mode="Markdown")
        return ConversationHandler.END

    # Multiple — show picker + "Stop All"
    buttons = []
    for symbol in sorted(running.keys()):
        engine = running[symbol]
        state = engine.state
        pct = float(state.progress_pct)
        label = (
            f"{from_futures_symbol(symbol)} — "
            f"{pct:.0f}% ({state.filled_total:.4f}/{state.config.total_size:.4f})"
        )
        buttons.append([InlineKeyboardButton(label, callback_data=f"stop:{symbol}")])
    buttons.append([InlineKeyboardButton("Stop All", callback_data="stop:__ALL__")])

    await update.message.reply_text(
        "Select position to stop:", reply_markup=InlineKeyboardMarkup(buttons)
    )
    return SELECT_ENGINE


async def select_engine(update: Update, context: ContextTypes.DEFAULT_TYPE):
    query = update.callback_query
    await query.answer()
    choice = query.data.split(":", 1)[1]

    engines = context.bot_data.get("engines", {})

    if choice == "__ALL__":
        await query.edit_message_text("Stopping all engines...")
        for symbol, engine in list(engines.items()):
            if engine.state.is_running:
                await engine.stop()
        await query.edit_message_text("All engines stopped. States saved.")
    else:
        display = from_futures_symbol(choice)
        engine = engines.get(choice)
        if not engine or not engine.state.is_running:
            await query.edit_message_text(f"`{display}` is not running.", parse_mode="Markdown")
        else:
            await query.edit_message_text(f"Stopping `{display}`...", parse_mode="Markdown")
            await engine.stop()
            await query.edit_message_text(f"`{display}` stopped. State saved.", parse_mode="Markdown")

    return ConversationHandler.END


async def cancel(update: Update, context: ContextTypes.DEFAULT_TYPE):
    await update.message.reply_text("Cancelled.")
    return ConversationHandler.END


def get_handler():
    return ConversationHandler(
        entry_points=[CommandHandler("stop", stop_cmd)],
        states={
            SELECT_ENGINE: [
                CallbackQueryHandler(select_engine, pattern=r"^stop:")
            ],
        },
        fallbacks=[CommandHandler("cancel", cancel)],
    )
