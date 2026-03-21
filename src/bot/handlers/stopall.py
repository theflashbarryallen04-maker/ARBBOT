from telegram import Update
from telegram.ext import ContextTypes, CommandHandler
from src.bot.middleware import authorized


@authorized
async def stopall_cmd(update: Update, context: ContextTypes.DEFAULT_TYPE):
    engines = context.bot_data.get("engines", {})
    scheduler = context.bot_data.get("scheduler")

    stopped_engines = 0
    cancelled_tasks = 0

    # Stop all running engines
    for symbol, engine in list(engines.items()):
        if engine.state.is_running:
            await engine.stop()
            stopped_engines += 1

    # Cancel all scheduled tasks
    if scheduler:
        cancelled_tasks = scheduler.cancel_all()

    await update.message.reply_text(
        f"All processes stopped.\n"
        f"Engines stopped: {stopped_engines}\n"
        f"Scheduled tasks cancelled: {cancelled_tasks}\n\n"
        f"Existing positions are preserved. Use /close to close them."
    )


def get_handler():
    return CommandHandler("stopall", stopall_cmd)
