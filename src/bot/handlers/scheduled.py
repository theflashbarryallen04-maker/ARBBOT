from telegram import Update, InlineKeyboardButton, InlineKeyboardMarkup
from telegram.ext import (
    ContextTypes, CommandHandler, CallbackQueryHandler, ConversationHandler,
)
from src.bot.middleware import authorized
from src.utils.helpers import from_futures_symbol

SELECT_CANCEL = 0


@authorized
async def scheduled_cmd(update: Update, context: ContextTypes.DEFAULT_TYPE):
    scheduler = context.bot_data.get("scheduler")
    if not scheduler:
        await update.message.reply_text("No scheduler initialized.")
        return ConversationHandler.END

    tasks = scheduler.get_all()
    if not tasks:
        await update.message.reply_text("No scheduled tasks.")
        return ConversationHandler.END

    lines = ["Scheduled tasks:\n"]
    buttons = []
    for t in tasks:
        symbol = t.params.get("symbol", "?")
        display = from_futures_symbol(symbol) if "/" in symbol else symbol
        time_str = t.start_time.strftime("%H:%M:%S.%f")[:-5]  # show to 0.1s
        lines.append(f"- {t.action.upper()} `{display}` at {time_str} UTC")
        buttons.append([InlineKeyboardButton(
            f"Cancel: {t.action.upper()} {display} at {time_str} UTC",
            callback_data=f"cancel_sched:{t.task_id}",
        )])
    buttons.append([InlineKeyboardButton("Cancel All", callback_data="cancel_sched:__ALL__")])
    buttons.append([InlineKeyboardButton("Keep All", callback_data="cancel_sched:__KEEP__")])

    await update.message.reply_text(
        "\n".join(lines),
        reply_markup=InlineKeyboardMarkup(buttons),
        parse_mode="Markdown",
    )
    return SELECT_CANCEL


async def cancel_task(update: Update, context: ContextTypes.DEFAULT_TYPE):
    query = update.callback_query
    await query.answer()
    choice = query.data.split(":", 1)[1]

    scheduler = context.bot_data["scheduler"]

    if choice == "__KEEP__":
        await query.edit_message_text("All tasks kept.")
    elif choice == "__ALL__":
        count = scheduler.cancel_all()
        await query.edit_message_text(f"Cancelled {count} scheduled tasks.")
    else:
        if scheduler.cancel(choice):
            await query.edit_message_text(f"Task cancelled.")
        else:
            await query.edit_message_text("Task not found (may have already executed).")

    return ConversationHandler.END


async def cancel(update: Update, context: ContextTypes.DEFAULT_TYPE):
    await update.message.reply_text("Cancelled.")
    return ConversationHandler.END


def get_handler():
    return ConversationHandler(
        entry_points=[CommandHandler("scheduled", scheduled_cmd)],
        states={
            SELECT_CANCEL: [
                CallbackQueryHandler(cancel_task, pattern=r"^cancel_sched:")
            ],
        },
        fallbacks=[CommandHandler("cancel", cancel)],
    )
