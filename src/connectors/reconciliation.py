from __future__ import annotations

import logging
from dataclasses import dataclass, field
from decimal import Decimal

logger = logging.getLogger(__name__)


@dataclass
class ReconciliationReport:
    margin_modes: dict[str, str] = field(default_factory=dict)
    leverages: dict[str, int | None] = field(default_factory=dict)
    open_positions: dict[str, list] = field(default_factory=dict)
    balances: dict[str, Decimal] = field(default_factory=dict)
    open_orders: dict[str, list] = field(default_factory=dict)
    warnings: list[str] = field(default_factory=list)
    errors: list[str] = field(default_factory=list)


async def reconcile(
    long_exchange,
    short_exchange,
    symbol: str,
) -> ReconciliationReport:
    """Fetch account state from both exchanges and return a reconciliation report."""
    from src.utils.helpers import EXCHANGE_NAMES
    report = ReconciliationReport()

    for ex in [long_exchange, short_exchange]:
        name = EXCHANGE_NAMES.get(ex.id, ex.id)
        try:
            # Fetch positions
            try:
                if ex.id == "bybit":
                    positions = await ex.fetch_positions(
                        [symbol], params={"limit": 200}
                    )
                else:
                    positions = await ex.fetch_positions([symbol])
                report.open_positions[ex.id] = [
                    p for p in positions
                    if float(p.get("contracts", 0) or 0) > 0
                ]
                if report.open_positions[ex.id]:
                    report.warnings.append(
                        f"Found {len(report.open_positions[ex.id])} open position(s) on {name}"
                    )
            except Exception as e:
                logger.warning("Could not fetch positions from %s: %s", ex.id, e)
                report.warnings.append(f"Could not fetch positions from {name}: {e}")
                positions = []
                report.open_positions[ex.id] = []

            # Determine margin mode
            if ex.id == "bybit":
                try:
                    account = await ex.fetch_account()
                    margin_mode = (
                        account.get("info", {}).get("marginMode", "unknown")
                    )
                    report.margin_modes[ex.id] = margin_mode
                except Exception as e:
                    logger.warning("Could not fetch Bybit account info: %s", e)
                    report.warnings.append(
                        f"Could not verify {name} margin mode: {e}"
                    )
                    report.margin_modes[ex.id] = "unknown"
            else:
                # Phemex: sign of leverageEr in position data
                mode = "cross"
                for p in positions:
                    leverage_er = float(p.get("info", {}).get("leverageEr", 0) or 0)
                    if leverage_er > 0:
                        mode = "isolated"
                        break
                report.margin_modes[ex.id] = mode

            # Auto-switch to cross if isolated detected
            if report.margin_modes.get(ex.id) == "isolated":
                try:
                    await ex.set_margin_mode("cross", symbol)
                    report.warnings.append(
                        f"Switched {name} from isolated to cross margin"
                    )
                    report.margin_modes[ex.id] = "cross"
                    logger.info("Switched %s to cross margin", ex.id)
                except Exception as e:
                    if report.open_positions.get(ex.id):
                        report.errors.append(
                            f"{name} is in isolated margin with open position. "
                            f"Switch failed: {e}"
                        )
                    else:
                        report.warnings.append(
                            f"Could not switch {name} to cross margin: {e}"
                        )

            # Fetch balance
            try:
                balance = await ex.fetch_balance()
                usdt_free = Decimal(
                    str(balance.get("USDT", {}).get("free", 0) or 0)
                )
                report.balances[ex.id] = usdt_free
                if usdt_free < Decimal("100"):
                    report.warnings.append(
                        f"Low balance on {name}: {usdt_free} USDT"
                    )
            except Exception as e:
                logger.warning("Could not fetch balance from %s: %s", ex.id, e)
                report.warnings.append(
                    f"Could not fetch balance from {name}: {e}"
                )

            # Fetch open orders
            try:
                if ex.id == "bybit":
                    orders = await ex.fetch_open_orders(
                        symbol, params={"limit": 50}
                    )
                else:
                    orders = await ex.fetch_open_orders(symbol)
                report.open_orders[ex.id] = orders
                if orders:
                    report.warnings.append(
                        f"Found {len(orders)} open order(s) on {name}"
                    )
            except Exception as e:
                logger.warning("Could not fetch open orders from %s: %s", ex.id, e)
                report.warnings.append(
                    f"Could not fetch open orders from {name}: {e}"
                )

        except Exception as e:
            logger.error("Reconciliation failed for %s: %s", ex.id, e)
            report.warnings.append(f"Reconciliation error on {name}: {e}")

    return report


def format_report(report: ReconciliationReport) -> str:
    """Format reconciliation report for Telegram notification."""
    from src.utils.helpers import EXCHANGE_NAMES
    lines = ["Reconciliation Report:"]
    for ex_id, mode in report.margin_modes.items():
        name = EXCHANGE_NAMES.get(ex_id, ex_id)
        balance = report.balances.get(ex_id, "?")
        lines.append(f"  {name}: margin={mode}, balance={balance} USDT")
    if report.warnings:
        lines.append("Warnings:")
        for w in report.warnings:
            lines.append(f"  - {w}")
    if report.errors:
        lines.append("Errors:")
        for e in report.errors:
            lines.append(f"  - {e}")
    return "\n".join(lines)
