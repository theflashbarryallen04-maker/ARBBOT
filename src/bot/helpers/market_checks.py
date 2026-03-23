"""Market validation helpers shared by open and close handlers."""
from __future__ import annotations

import logging
from decimal import Decimal, InvalidOperation

from src.config.settings import EXCHANGE_KEYS
from src.utils.helpers import EXCHANGE_NAMES

logger = logging.getLogger(__name__)


async def check_pair_on_exchanges(
    symbol: str, manager
) -> dict[str, str]:
    """Check which configured exchanges support the given symbol.

    Returns dict of {exchange_id: display_name} for exchanges where pair exists.
    """
    available: dict[str, str] = {}
    for eid, name in EXCHANGE_NAMES.items():
        if eid not in EXCHANGE_KEYS:
            continue
        try:
            ex = manager.get(eid)
            if ex is None:
                keys = EXCHANGE_KEYS[eid]
                await manager.create(eid, keys["api_key"], keys["secret"])
                ex = manager.get(eid)
            markets = await ex.load_markets()
            if symbol in markets:
                available[eid] = name
        except Exception as e:
            logger.warning("Could not check %s on %s: %s", symbol, eid, e)
    return available


async def get_min_lot(
    symbol: str, eid: str, manager
) -> Decimal | None:
    """Return minimum lot size for symbol on exchange, or None if unknown."""
    try:
        ex = manager.get(eid)
        if ex is None:
            return None
        if not ex.markets:
            await ex.load_markets()
        market = ex.markets.get(symbol)
        if not market:
            return None
        min_amt = market.get("limits", {}).get("amount", {}).get("min")
        if min_amt is not None:
            return Decimal(str(min_amt))
    except (InvalidOperation, Exception) as e:
        logger.warning("Could not get min lot for %s on %s: %s", symbol, eid, e)
    return None


async def get_lot_step(
    symbol: str, eid: str, manager
) -> Decimal | None:
    """Return lot step (precision) for symbol on exchange, or None."""
    try:
        ex = manager.get(eid)
        if ex is None:
            return None
        if not ex.markets:
            await ex.load_markets()
        market = ex.markets.get(symbol)
        if not market:
            return None
        precision = market.get("precision", {}).get("amount")
        if precision is not None:
            return Decimal(str(precision))
    except (InvalidOperation, Exception) as e:
        logger.warning("Could not get lot step for %s on %s: %s", symbol, eid, e)
    return None


def round_to_step(value: Decimal, step: Decimal) -> Decimal:
    """Round value down to nearest step multiple."""
    if step <= Decimal("0"):
        return value
    return (value // step) * step


async def validate_lot_size(
    value: Decimal, symbol: str, exchange_ids: list[str], manager
) -> tuple[bool, Decimal | None, str | None]:
    """Validate value against minimum lot sizes on all exchanges.

    Returns (is_valid, suggested_value, error_message).
    suggested_value is the minimum valid value if is_valid is False.
    """
    max_min_lot = Decimal("0")
    problem_exchange: str | None = None

    for eid in exchange_ids:
        min_lot = await get_min_lot(symbol, eid, manager)
        if min_lot is not None and min_lot > max_min_lot:
            max_min_lot = min_lot
            problem_exchange = EXCHANGE_NAMES.get(eid, eid)

    if max_min_lot > Decimal("0") and value < max_min_lot:
        msg = (
            f"Значение {value} меньше минимального лота "
            f"{max_min_lot} на {problem_exchange}."
        )
        return False, max_min_lot, msg

    return True, None, None


async def check_balance(
    symbol: str,
    chunk_size: Decimal,
    long_eid: str,
    short_eid: str,
    manager,
) -> tuple[bool, str | None]:
    """Check if both exchanges have sufficient margin for chunk_size.

    Returns (is_ok, warning_message). warning_message is None if OK.
    """
    try:
        ex = manager.get(long_eid) or manager.get(short_eid)
        if ex is None:
            return True, None
        ticker = await ex.fetch_ticker(symbol)
        price = Decimal(str(ticker.get("last", 0)))
        if price <= Decimal("0"):
            return True, None
    except Exception as e:
        logger.warning("Could not fetch ticker for balance check: %s", e)
        return True, None

    required = chunk_size * price
    warnings: list[str] = []

    for eid in [long_eid, short_eid]:
        try:
            ex = manager.get(eid)
            if ex is None:
                continue
            bal = await ex.fetch_balance()
            usdt_free = Decimal(str(
                bal.get("USDT", {}).get("free", 0) or 0
            ))
            if usdt_free < required:
                name = EXCHANGE_NAMES.get(eid, eid)
                warnings.append(
                    f"{name}: нужно ~${required:.2f}, "
                    f"доступно ${usdt_free:.2f}"
                )
        except Exception as e:
            logger.warning("Could not check balance on %s: %s", eid, e)

    if warnings:
        msg = "Недостаточно маржи:\n" + "\n".join(warnings)
        return False, msg
    return True, None
