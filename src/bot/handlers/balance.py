from decimal import Decimal

from telegram import Update
from telegram.ext import ContextTypes, CommandHandler
from src.bot.middleware import authorized
from src.config.settings import EXCHANGE_KEYS
from src.utils.helpers import format_price, EXCHANGE_NAMES


@authorized
async def balance_cmd(update: Update, context: ContextTypes.DEFAULT_TYPE):
    manager = context.bot_data.get("exchange_manager")

    if not manager:
        await update.message.reply_text("Exchange manager not initialized.")
        return

    lines = ["Futures Balances\n"]
    grand_total = Decimal("0")
    grand_free = Decimal("0")

    for exchange_id, name in EXCHANGE_NAMES.items():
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
            total = Decimal(str(usdt.get("total", 0) or 0))
            free = Decimal(str(usdt.get("free", 0) or 0))
            used = Decimal(str(usdt.get("used", 0) or 0))
            grand_total += total
            grand_free += free
            lines.append(
                f"*{name}*:\n"
                f"  Total: {format_price(total)} USDT\n"
                f"  Free: {format_price(free)} USDT\n"
                f"  Used: {format_price(used)} USDT"
            )
        except Exception as e:
            lines.append(f"*{name}*: Error - {e}")

    if grand_total > Decimal("0"):
        lines.append(
            f"\n*Total across all exchanges:*\n"
            f"  Total: {format_price(grand_total)} USDT\n"
            f"  Free: {format_price(grand_free)} USDT"
        )

    await update.message.reply_text("\n".join(lines), parse_mode="Markdown")


def get_handler():
    return CommandHandler("balance", balance_cmd)
