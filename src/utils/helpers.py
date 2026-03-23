from __future__ import annotations

from decimal import Decimal


EXCHANGE_NAMES: dict[str, str] = {
    "binanceusdm": "Binance",
    "phemex": "Phemex",
    "bybit": "Bybit",
}


def to_futures_symbol(pair: str) -> str:
    """Convert user input like 'btc/usdt' to ccxt futures format 'BTC/USDT:USDT'."""
    pair = pair.strip().upper()
    if not pair.endswith(":USDT"):
        pair = pair + ":USDT"
    return pair


def from_futures_symbol(symbol: str) -> str:
    """Convert ccxt format 'BTC/USDT:USDT' to display format 'BTC/USDT'."""
    return symbol.replace(":USDT", "")


def parse_start_time(text: str):
    """Parse time string like '18:00:00.5' or 'now'. Returns UTC-aware datetime or None."""
    from datetime import datetime, timedelta, timezone

    text = text.strip().lower()
    if text == "now":
        return None

    now = datetime.now(timezone.utc)
    parts = text.split(":")
    if len(parts) < 2:
        raise ValueError("Invalid format")

    hours = int(parts[0])
    minutes = int(parts[1])
    seconds = 0.0
    if len(parts) >= 3:
        seconds = float(parts[2])

    sec_int = int(seconds)
    microsecond = int((seconds - sec_int) * 1_000_000)

    # Build UTC-aware target datetime
    target = now.replace(
        hour=hours, minute=minutes, second=sec_int, microsecond=microsecond
    )
    if target <= now:
        target += timedelta(days=1)

    return target


def format_spread(spread: Decimal | float) -> str:
    return f"{float(spread):.4f}%"


def format_price(price: Decimal | float) -> str:
    p = float(price)
    if p >= 1:
        return f"{p:.2f}"
    return f"{p:.8f}"


def format_size(size: Decimal | float) -> str:
    return f"{float(size):.4f}"
