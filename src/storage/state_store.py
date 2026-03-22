from __future__ import annotations

import json
import logging
import shutil
from pathlib import Path

logger = logging.getLogger(__name__)

# Legacy single-file name used before per-symbol storage
_LEGACY_FILENAME = "state.json"


class StateStore:
    """Multi-position state persistence with per-symbol files and backup/restore."""

    def __init__(self, file_path: Path) -> None:
        # file_path may point to the old single JSON file OR to a directory.
        # We treat the parent directory as the storage directory.
        if file_path.suffix == ".json":
            self._dir = file_path.parent
        else:
            # Passed a directory directly
            self._dir = file_path
        self._dir.mkdir(parents=True, exist_ok=True)
        self._migrate_legacy()

    # ------------------------------------------------------------------
    # Public API
    # ------------------------------------------------------------------

    def save(self, symbol: str, state: dict) -> None:
        """Save state for a specific symbol (atomic write with backup)."""
        path = self._symbol_path(symbol)
        backup = self._backup_path(symbol)

        # Backup current file before overwriting
        if path.exists():
            shutil.copy2(path, backup)

        tmp_path = path.with_suffix(".tmp")
        tmp_path.write_text(json.dumps(state, indent=2), encoding="utf-8")
        tmp_path.rename(path)

    def load(self, symbol: str) -> dict | None:
        """Load state for a specific symbol. Returns None if not found."""
        path = self._symbol_path(symbol)
        if not path.exists():
            return None
        return self._read_json(path, symbol)

    def load_all(self) -> dict:
        """Load all saved states. Returns {symbol: state_dict}."""
        result = {}
        for path in self._dir.glob("state_*.json"):
            if path.name.endswith(".backup.json"):
                continue
            symbol = self._path_to_symbol(path)
            data = self._read_json(path, symbol)
            if data is not None:
                result[symbol] = data
        return result

    def clear(self, symbol: str) -> None:
        """Delete state for a specific symbol."""
        path = self._symbol_path(symbol)
        backup = self._backup_path(symbol)
        for p in [path, backup]:
            try:
                p.unlink(missing_ok=True)
            except Exception as e:
                logger.warning("Could not delete state file %s: %s", p, e)

    # ------------------------------------------------------------------
    # Internal helpers
    # ------------------------------------------------------------------

    def _symbol_safe(self, symbol: str) -> str:
        """Convert symbol to safe filename component."""
        return symbol.replace("/", "-").replace(":", "-")

    def _symbol_path(self, symbol: str) -> Path:
        return self._dir / f"state_{self._symbol_safe(symbol)}.json"

    def _backup_path(self, symbol: str) -> Path:
        return self._dir / f"state_{self._symbol_safe(symbol)}.backup.json"

    def _path_to_symbol(self, path: Path) -> str:
        """Reverse _symbol_safe to get original symbol from filename."""
        name = path.stem  # e.g. "state_BTC-USDT-USDT"
        safe = name[len("state_"):]  # "BTC-USDT-USDT"
        # Restore original symbol: first "-" in "BTC-USDT" → "/"
        # Last "-USDT" → ":USDT"
        # Convention: symbol format is "BASE/QUOTE:SETTLE"
        # safe format is "BASE-QUOTE-SETTLE"
        parts = safe.split("-")
        if len(parts) >= 3:
            # BASE-QUOTE-SETTLE → BASE/QUOTE:SETTLE
            return f"{parts[0]}/{parts[1]}:{parts[2]}"
        # Fallback: just replace hyphens back as best-effort
        return safe.replace("-", "/", 1)

    def _read_json(self, path: Path, symbol: str) -> dict | None:
        """Read JSON from path. On failure, try backup. Returns None if both fail."""
        try:
            text = path.read_text(encoding="utf-8").strip()
            if not text:
                return None
            return json.loads(text)
        except json.JSONDecodeError as e:
            logger.warning(
                "Corrupted state file %s: %s. Trying backup.", path, e
            )
            backup = self._backup_path(symbol)
            if backup.exists():
                try:
                    text = backup.read_text(encoding="utf-8").strip()
                    if text:
                        data = json.loads(text)
                        logger.warning(
                            "Restored state for %s from backup.", symbol
                        )
                        # Restore main file from backup
                        shutil.copy2(backup, path)
                        return data
                except json.JSONDecodeError as be:
                    logger.error(
                        "Backup also corrupted for %s: %s. Starting empty.", symbol, be
                    )
            return None
        except Exception as e:
            logger.error("Failed to read state file %s: %s", path, e)
            return None

    def _migrate_legacy(self) -> None:
        """Migrate old single state.json to per-symbol files."""
        legacy = self._dir / _LEGACY_FILENAME
        if not legacy.exists():
            return
        try:
            text = legacy.read_text(encoding="utf-8").strip()
            if not text:
                legacy.unlink(missing_ok=True)
                return
            all_states = json.loads(text)
            if not isinstance(all_states, dict):
                return
            for symbol, state in all_states.items():
                path = self._symbol_path(symbol)
                if not path.exists():
                    path.write_text(
                        json.dumps(state, indent=2), encoding="utf-8"
                    )
                    logger.info(
                        "Migrated state for %s from legacy state.json", symbol
                    )
            # Rename legacy file so we don't migrate again
            legacy.rename(self._dir / "state.json.migrated")
            logger.info("Legacy state.json migration complete.")
        except Exception as e:
            logger.error("Failed to migrate legacy state.json: %s", e)
