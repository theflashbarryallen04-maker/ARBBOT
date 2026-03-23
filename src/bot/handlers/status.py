from __future__ import annotations

import logging
from decimal import Decimal

from telegram import Update, InlineKeyboardButton, InlineKeyboardMarkup
from telegram.ext import (
    ContextTypes, CommandHandler, CallbackQueryHandler,
    ConversationHandler,
)
from src.bot.middleware import authorized
from src.utils.helpers import format_spread, format_price, format_size, from_futures_symbol, EXCHANGE_NAMES

logger = logging.getLogger(__name__)

SELECT_TICKER = 0

EXCHANGES = EXCHANGE_NAMES


@authorized
async def status_cmd(update: Update, context: ContextTypes.DEFAULT_TYPE):
    engines = context.bot_data.get("engines", {})
    state_store = context.bot_data["state_store"]
    saved_states = state_store.load_all()

    # Collect all known symbols
    all_symbols = set(engines.keys()) | set(saved_states.keys())
    if not all_symbols:
        await update.message.reply_text("No active or saved positions.")
        return ConversationHandler.END

    # If only one position — show it directly
    if len(all_symbols) == 1:
        symbol = list(all_symbols)[0]
        text = await _build_status(symbol, engines.get(symbol), saved_states.get(symbol))
        await update.message.reply_text(text, parse_mode="Markdown")
        return ConversationHandler.END

    # Multiple — show picker
    buttons = []
    for symbol in sorted(all_symbols):
        engine = engines.get(symbol)
        label = from_futures_symbol(symbol)
        if engine and engine.state.is_running:
            label += " [RUNNING]"
        else:
            label += " [STOPPED]"
        buttons.append([InlineKeyboardButton(label, callback_data=f"status:{symbol}")])

    await update.message.reply_text(
        "Select position:", reply_markup=InlineKeyboardMarkup(buttons)
    )
    return SELECT_TICKER


async def select_ticker(update: Update, context: ContextTypes.DEFAULT_TYPE):
    query = update.callback_query
    await query.answer()
    symbol = query.data.split(":", 1)[1]

    engines = context.bot_data.get("engines", {})
    state_store = context.bot_data["state_store"]

    text = await _build_status(symbol, engines.get(symbol), state_store.load(symbol))
    await query.edit_message_text(text, parse_mode="Markdown")
    return ConversationHandler.END


async def _fetch_pnl(exchange, symbol: str) -> Decimal | None:
    """Fetch unrealized PnL for a symbol from an exchange. Returns None on failure."""
    try:
        params = {"limit": 200} if exchange.id == "bybit" else {}
        positions = await exchange.fetch_positions([symbol], params=params)
        return sum(
            Decimal(str(p.get("unrealizedPnl") or 0))
            for p in positions
        )
    except Exception as e:
        logger.warning("Could not fetch PnL from %s: %s", exchange.id, e)
        return None


async def _build_status(symbol: str, engine, saved_state) -> str:
    display = from_futures_symbol(symbol)

    if engine and engine.state.is_running:
        state = engine.state
        spread = engine.get_spread()
        spread_str = format_spread(spread) if spread is not None else "N/A"

        long_price = engine.long_feed.last_price if engine.long_feed else None
        short_price = engine.short_feed.last_price if engine.short_feed else None

        long_name = EXCHANGES.get(state.config.long_exchange, state.config.long_exchange)
        short_name = EXCHANGES.get(state.config.short_exchange, state.config.short_exchange)

        # Fetch P&L from both exchanges
        long_pnl = await _fetch_pnl(engine.long_ex, symbol)
        short_pnl = await _fetch_pnl(engine.short_ex, symbol)

        def fmt_pnl(pnl: Decimal | None) -> str:
            if pnl is None:
                return "N/A"
            sign = "+" if pnl >= Decimal("0") else ""
            return f"{sign}{pnl:.2f} USDT"

        if long_pnl is not None and short_pnl is not None:
            net_pnl = long_pnl + short_pnl
            pnl_lines = (
                f"\nP&L:\n"
                f"  {long_name}: {fmt_pnl(long_pnl)}\n"
                f"  {short_name}: {fmt_pnl(short_pnl)}\n"
                f"  Net: {fmt_pnl(net_pnl)}"
            )
        else:
            pnl_lines = f"\nP&L: {fmt_pnl(long_pnl)} / {fmt_pnl(short_pnl)}"

        return (
            f"Status: `{display}` [RUNNING]\n\n"
            f"Mode: {state.config.mode.value.upper()}\n"
            f"Long ({long_name}): {format_price(long_price) if long_price else 'N/A'}\n"
            f"Short ({short_name}): {format_price(short_price) if short_price else 'N/A'}\n"
            f"Spread: {spread_str} (target: {state.config.target_spread}%)\n\n"
            f"Progress: {format_size(state.filled_total)}/{format_size(state.config.total_size)} "
            f"({state.progress_pct:.1f}%)\n"
            f"Remaining: {format_size(state.remaining)} tokens\n"
            f"Chunk: {format_size(state.config.chunk_size)} tokens"
            f"{pnl_lines}"
        )

    if saved_state:
        return (
            f"Status: `{display}` [STOPPED]\n\n"
            f"Mode: {saved_state['mode'].upper()}\n"
            f"Long: {EXCHANGES.get(saved_state['long_exchange'], saved_state['long_exchange'])}\n"
            f"Short: {EXCHANGES.get(saved_state['short_exchange'], saved_state['short_exchange'])}\n"
            f"Position total: {saved_state.get('position_total', saved_state.get('filled_total', 0))} tokens"
        )

    return f"No data for `{display}`."


async def cancel(update: Update, context: ContextTypes.DEFAULT_TYPE):
    await update.message.reply_text("Cancelled.")
    return ConversationHandler.END


def get_handler():
    return ConversationHandler(
        entry_points=[CommandHandler("status", status_cmd)],
        states={
            SELECT_TICKER: [
                CallbackQueryHandler(select_ticker, pattern=r"^status:")
            ],
        },
        fallbacks=[CommandHandler("cancel", cancel)],
    )
