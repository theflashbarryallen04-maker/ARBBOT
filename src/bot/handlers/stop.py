"""Handler for /stop — stops running engines and/or cancels scheduled tasks."""
from __future__ import annotations

from telegram import Update, InlineKeyboardButton, InlineKeyboardMarkup
from telegram.ext import (
    ContextTypes, CommandHandler, CallbackQueryHandler, ConversationHandler,
)
from src.bot.middleware import authorized
from src.utils.helpers import from_futures_symbol

SELECT_ACTION = 0


@authorized
async def stop_cmd(update: Update, context: ContextTypes.DEFAULT_TYPE) -> int:
    """Entry point: show all active engines + scheduled tasks."""
    engines = context.bot_data.get("engines", {})
    scheduler = context.bot_data.get("scheduler")
    running = {s: e for s, e in engines.items() if e.state.is_running}
    tasks = scheduler.get_all() if scheduler else []

    if not running and not tasks:
        await update.message.reply_text("No running operations or scheduled tasks.")
        return ConversationHandler.END

    buttons: list[list[InlineKeyboardButton]] = []

    for symbol in sorted(running.keys()):
        engine = running[symbol]
        state = engine.state
        pct = float(state.progress_pct)
        label = (
            f"[Engine] {from_futures_symbol(symbol)} "
            f"{pct:.0f}% ({state.filled_total:.4f}/{state.config.total_size:.4f})"
        )
        buttons.append([InlineKeyboardButton(
            label, callback_data=f"stop_eng:{symbol}",
        )])

    for task in tasks:
        sym = task.params.get("symbol", "?")
        display = from_futures_symbol(sym) if "/" in sym else sym
        time_str = task.start_time.strftime("%H:%M:%S")
        label = f"[Sched] {task.action.upper()} {display} at {time_str} UTC"
        buttons.append([InlineKeyboardButton(
            label, callback_data=f"stop_task:{task.task_id}",
        )])

    if len(running) + len(tasks) > 1:
        buttons.append([InlineKeyboardButton(
            "Stop All", callback_data="stop_eng:__ALL__",
        )])

    await update.message.reply_text(
        "Select what to stop/cancel:",
        reply_markup=InlineKeyboardMarkup(buttons),
    )
    return SELECT_ACTION


async def select_action(update: Update, context: ContextTypes.DEFAULT_TYPE) -> int:
    """Handle stop/cancel selection."""
    query = update.callback_query
    await query.answer()
    data = query.data

    engines = context.bot_data.get("engines", {})
    scheduler = context.bot_data.get("scheduler")

    if data == "stop_eng:__ALL__":
        for symbol, engine in list(engines.items()):
            if engine.state.is_running:
                await engine.stop()
        if scheduler:
            count = scheduler.cancel_all()
            await query.edit_message_text(
                f"All engines stopped and {count} scheduled task(s) cancelled."
            )
        else:
            await query.edit_message_text("All engines stopped.")
        return ConversationHandler.END

    if data.startswith("stop_eng:"):
        symbol = data.split(":", 1)[1]
        display = from_futures_symbol(symbol)
        engine = engines.get(symbol)
        if not engine or not engine.state.is_running:
            await query.edit_message_text(
                f"`{display}` is not running.", parse_mode="Markdown",
            )
        else:
            await query.edit_message_text(
                f"Stopping `{display}`...", parse_mode="Markdown",
            )
            await engine.stop()
            await query.edit_message_text(
                f"`{display}` stopped. State saved.", parse_mode="Markdown",
            )
        return ConversationHandler.END

    if data.startswith("stop_task:"):
        task_id = data.split(":", 1)[1]
        if scheduler and scheduler.cancel(task_id):
            await query.edit_message_text("Scheduled task cancelled.")
        else:
            await query.edit_message_text(
                "Task not found (may have already executed)."
            )
        return ConversationHandler.END

    await query.edit_message_text("Unknown action.")
    return ConversationHandler.END


async def cancel(update: Update, context: ContextTypes.DEFAULT_TYPE) -> int:
    """Cancel the conversation."""
    await update.message.reply_text("Cancelled.")
    return ConversationHandler.END


def get_handler() -> ConversationHandler:
    """Build the /stop conversation handler."""
    return ConversationHandler(
        entry_points=[CommandHandler("stop", stop_cmd)],
        states={
            SELECT_ACTION: [
                CallbackQueryHandler(select_action, pattern=r"^stop_eng:|^stop_task:"),
            ],
        },
        fallbacks=[CommandHandler("cancel", cancel)],
    )
