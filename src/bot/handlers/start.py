# -*- coding: utf-8 -*-
from telegram import Update
from telegram.ext import ContextTypes, CommandHandler
from src.bot.middleware import authorized


@authorized
async def start_cmd(update: Update, context: ContextTypes.DEFAULT_TYPE):
    text = (
        "Cross-Exchange Arbitrage Bot\n\n"
        "Commands:\n"
        "/balance - Check futures balances\n"
        "/open - Open arbitrage position\n"
        "/close - Close arbitrage position\n"
        "/status - Current status\n"
        "/stop - Stop current operation\n"
        "/stopall - Stop all processes\n"
        "/scheduled - View/cancel scheduled tasks"
    )
    await update.message.reply_text(text)


def get_handler():
    return CommandHandler("start", start_cmd)
