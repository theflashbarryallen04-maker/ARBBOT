from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal
from enum import Enum


class Mode(Enum):
    OPEN = "open"
    CLOSE = "close"


class EngineStatus(Enum):
    RUNNING = "running"
    HALTED = "halted"
    STOPPED = "stopped"


@dataclass
class OperationConfig:
    symbol: str              # e.g. "BTC/USDT:USDT"
    long_exchange: str       # ccxt exchange id
    short_exchange: str
    total_size: Decimal      # total tokens for this operation
    chunk_size: Decimal      # per-order tokens
    target_spread: Decimal   # percentage
    mode: Mode


@dataclass
class OperationState:
    config: OperationConfig
    filled_total: Decimal = Decimal("0")
    is_running: bool = False
    base_position: Decimal = Decimal("0")  # accumulated position from previous opens
    pending_flatten_order_id: str | None = None
    pending_flatten_exchange: str | None = None

    @property
    def position_total(self) -> Decimal:
        """Total accumulated position (previous + current)."""
        return self.base_position + self.filled_total

    @property
    def remaining(self) -> Decimal:
        return self.config.total_size - self.filled_total

    @property
    def progress_pct(self) -> Decimal:
        if self.config.total_size == Decimal("0"):
            return Decimal("0")
        return (self.filled_total / self.config.total_size) * Decimal("100")

    def to_dict(self) -> dict:
        return {
            "symbol": self.config.symbol,
            "long_exchange": self.config.long_exchange,
            "short_exchange": self.config.short_exchange,
            "total_size": str(self.config.total_size),
            "chunk_size": str(self.config.chunk_size),
            "target_spread": str(self.config.target_spread),
            "mode": self.config.mode.value,
            "filled_total": str(self.filled_total),
            "base_position": str(self.base_position),
            "position_total": str(self.position_total),
            "pending_flatten_order_id": self.pending_flatten_order_id,
            "pending_flatten_exchange": self.pending_flatten_exchange,
        }

    @classmethod
    def from_dict(cls, d: dict) -> "OperationState":
        config = OperationConfig(
            symbol=d["symbol"],
            long_exchange=d["long_exchange"],
            short_exchange=d["short_exchange"],
            total_size=Decimal(str(d["total_size"])),
            chunk_size=Decimal(str(d["chunk_size"])),
            target_spread=Decimal(str(d["target_spread"])),
            mode=Mode(d["mode"]),
        )
        state = cls(
            config=config,
            filled_total=Decimal(str(d.get("filled_total", "0"))),
            base_position=Decimal(str(d.get("base_position", "0"))),
            pending_flatten_order_id=d.get("pending_flatten_order_id"),
            pending_flatten_exchange=d.get("pending_flatten_exchange"),
        )
        return state
