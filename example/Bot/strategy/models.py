from dataclasses import dataclass, field
from enum import Enum


class Mode(Enum):
    OPEN = "open"
    CLOSE = "close"


@dataclass
class OperationConfig:
    symbol: str              # e.g. "BTC/USDT:USDT"
    long_exchange: str       # ccxt exchange id
    short_exchange: str
    total_size: float        # total tokens for this operation
    chunk_size: float        # per-order tokens
    target_spread: float     # percentage
    mode: Mode


@dataclass
class OperationState:
    config: OperationConfig
    filled_total: float = 0.0
    is_running: bool = False
    base_position: float = 0.0  # accumulated position from previous opens

    @property
    def position_total(self) -> float:
        """Total accumulated position (previous + current)."""
        return self.base_position + self.filled_total

    @property
    def remaining(self) -> float:
        return self.config.total_size - self.filled_total

    @property
    def progress_pct(self) -> float:
        if self.config.total_size == 0:
            return 0
        return (self.filled_total / self.config.total_size) * 100

    def to_dict(self) -> dict:
        return {
            "symbol": self.config.symbol,
            "long_exchange": self.config.long_exchange,
            "short_exchange": self.config.short_exchange,
            "total_size": self.config.total_size,
            "chunk_size": self.config.chunk_size,
            "target_spread": self.config.target_spread,
            "mode": self.config.mode.value,
            "filled_total": self.filled_total,
            "position_total": self.position_total,
        }

    @classmethod
    def from_dict(cls, d: dict) -> "OperationState":
        config = OperationConfig(
            symbol=d["symbol"],
            long_exchange=d["long_exchange"],
            short_exchange=d["short_exchange"],
            total_size=d["total_size"],
            chunk_size=d["chunk_size"],
            target_spread=d["target_spread"],
            mode=Mode(d["mode"]),
        )
        state = cls(config=config, filled_total=d.get("filled_total", 0.0))
        return state
