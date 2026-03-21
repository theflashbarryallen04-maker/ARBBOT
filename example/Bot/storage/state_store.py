from __future__ import annotations

import json
from pathlib import Path


class StateStore:
    """Multi-position state persistence with atomic writes."""

    def __init__(self, file_path: Path) -> None:
        self._file_path = file_path

    def _load_all_raw(self) -> dict:
        if not self._file_path.exists():
            return {}
        text = self._file_path.read_text().strip()
        if not text:
            return {}
        return json.loads(text)

    def _save_all_raw(self, data: dict) -> None:
        self._file_path.parent.mkdir(parents=True, exist_ok=True)
        tmp_path = self._file_path.with_suffix(".tmp")
        tmp_path.write_text(json.dumps(data, indent=2))
        tmp_path.rename(self._file_path)

    def save(self, symbol: str, state: dict) -> None:
        """Save state for a specific symbol."""
        all_states = self._load_all_raw()
        all_states[symbol] = state
        self._save_all_raw(all_states)

    def load(self, symbol: str) -> dict | None:
        """Load state for a specific symbol."""
        return self._load_all_raw().get(symbol)

    def load_all(self) -> dict:
        """Load all saved states. Returns {symbol: state_dict}."""
        return self._load_all_raw()

    def clear(self, symbol: str) -> None:
        """Delete state for a specific symbol."""
        all_states = self._load_all_raw()
        if symbol in all_states:
            del all_states[symbol]
            self._save_all_raw(all_states)
