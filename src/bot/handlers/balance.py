from telegram import Update
from telegram.ext import ContextTypes, CommandHandler
from src.bot.middleware import authorized
from src.config.settings import EXCHANGE_KEYS
from src.utils.helpers import format_price


@authorized
async def balance_cmd(update: Update, context: ContextTypes.DEFAULT_TYPE):
    manager = context.bot_data.get("exchange_manager")

    if not manager:
        await update.message.reply_text("Exchange manager not initialized.")
        return

    lines = ["Futures Balances\n"]

    for exchange_id, name in [("binanceusdm", "Binance"), ("phemex", "Phemex"), ("bybit", "Bybit")]:
        keys = EXCHANGE_KEYS.get(exchange_id)
        if not keys:
            lines.append(f"*{name}*: No API keys configured")
            continue

        try:
            ex = manager.get(exchange_id)
            if not ex:
                ex = await manager.create(exchange_id, keys["api_key"], keys["secret"])

            balance = await ex.fetch_balance()
            usdt = balance.get("USDT", {})
            total = usdt.get("total", 0) or 0
            free = usdt.get("free", 0) or 0
            used = usdt.get("used", 0) or 0
            lines.append(
                f"*{name}*:\n"
                f"  Total: {format_price(total)} USDT\n"
                f"  Free: {format_price(free)} USDT\n"
                f"  Used: {format_price(used)} USDT"
            )
        except Exception as e:
            lines.append(f"*{name}*: Error - {e}")

    await update.message.reply_text("\n".join(lines), parse_mode="Markdown")


def get_handler():
    return CommandHandler("balance", balance_cmd)
