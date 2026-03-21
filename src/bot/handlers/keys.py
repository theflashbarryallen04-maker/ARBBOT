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

SELECT_EXCHANGE, ENTER_KEY, ENTER_SECRET, CONFIRM = range(4)

EXCHANGES = {
    "binanceusdm": "Binance USDT-M Futures",
    "phemex": "Phemex",
    "bybit": "Bybit",
}


@authorized
async def setkeys_cmd(update: Update, context: ContextTypes.DEFAULT_TYPE):
    buttons = [
        [InlineKeyboardButton(name, callback_data=f"setkeys:{eid}")]
        for eid, name in EXCHANGES.items()
    ]
    await update.message.reply_text(
        "Select exchange:", reply_markup=InlineKeyboardMarkup(buttons)
    )
    return SELECT_EXCHANGE


async def select_exchange(update: Update, context: ContextTypes.DEFAULT_TYPE):
    query = update.callback_query
    await query.answer()
    exchange_id = query.data.split(":")[1]
    context.user_data["setkeys_exchange"] = exchange_id
    await query.edit_message_text(
        f"Selected: *{EXCHANGES[exchange_id]}*\n\nSend your API key:",
        parse_mode="Markdown",
    )
    return ENTER_KEY


async def enter_key(update: Update, context: ContextTypes.DEFAULT_TYPE):
    context.user_data["setkeys_api_key"] = update.message.text.strip()
    try:
        await update.message.delete()
    except Exception:
        pass
    await update.message.reply_text("API key received. Now send your API secret:")
    return ENTER_SECRET


async def enter_secret(update: Update, context: ContextTypes.DEFAULT_TYPE):
    context.user_data["setkeys_secret"] = update.message.text.strip()
    try:
        await update.message.delete()
    except Exception:
        pass
    exchange_id = context.user_data["setkeys_exchange"]
    buttons = [
        [
            InlineKeyboardButton("\u2705 Yes", callback_data="setkeys_confirm:yes"),
            InlineKeyboardButton("\u274c No", callback_data="setkeys_confirm:no"),
        ]
    ]
    await update.message.reply_text(
        f"Save keys for *{EXCHANGES[exchange_id]}*?",
        reply_markup=InlineKeyboardMarkup(buttons),
        parse_mode="Markdown",
    )
    return CONFIRM


async def confirm(update: Update, context: ContextTypes.DEFAULT_TYPE):
    query = update.callback_query
    await query.answer()
    choice = query.data.split(":")[1]

    if choice == "yes":
        exchange_id = context.user_data["setkeys_exchange"]
        api_key = context.user_data["setkeys_api_key"]
        secret = context.user_data["setkeys_secret"]
        key_store = context.bot_data["key_store"]
        key_store.set_keys(exchange_id, api_key, secret)
        await query.edit_message_text(
            f"\u2705 Keys saved for *{EXCHANGES[exchange_id]}*.",
            parse_mode="Markdown",
        )
    else:
        await query.edit_message_text("\u274c Cancelled.")

    # Clean up
    for k in ["setkeys_exchange", "setkeys_api_key", "setkeys_secret"]:
        context.user_data.pop(k, None)

    return ConversationHandler.END


async def cancel(update: Update, context: ContextTypes.DEFAULT_TYPE):
    await update.message.reply_text("Cancelled.")
    return ConversationHandler.END


def get_handler():
    return ConversationHandler(
        entry_points=[CommandHandler("setkeys", setkeys_cmd)],
        states={
            SELECT_EXCHANGE: [
                CallbackQueryHandler(select_exchange, pattern=r"^setkeys:")
            ],
            ENTER_KEY: [
                MessageHandler(filters.TEXT & ~filters.COMMAND, enter_key)
            ],
            ENTER_SECRET: [
                MessageHandler(filters.TEXT & ~filters.COMMAND, enter_secret)
            ],
            CONFIRM: [
                CallbackQueryHandler(confirm, pattern=r"^setkeys_confirm:")
            ],
        },
        fallbacks=[CommandHandler("cancel", cancel)],
    )
