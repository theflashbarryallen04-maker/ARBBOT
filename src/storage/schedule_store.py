"""Persistence layer for scheduled tasks (JSON file)."""
from __future__ import annotations

import json
import logging
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path

logger = logging.getLogger(__name__)


class ScheduleStore:
    """Read/write scheduled tasks to a JSON file."""

    def __init__(self, file_path: Path) -> None:
        self._path = file_path
        self._path.parent.mkdir(parents=True, exist_ok=True)

    def save_all(self, tasks: list[dict]) -> None:
        """Atomically write all tasks to disk."""
        serialized = [self._serialize(t) for t in tasks]
        tmp = self._path.with_suffix(".tmp")
        tmp.write_text(
            json.dumps(serialized, indent=2, ensure_ascii=False),
            encoding="utf-8",
        )
        tmp.rename(self._path)

    def load_all(self) -> list[dict]:
        """Load all tasks from disk. Returns empty list on error."""
        if not self._path.exists():
            return []
        try:
            text = self._path.read_text(encoding="utf-8").strip()
            if not text:
                return []
            raw = json.loads(text)
            return [self._deserialize(t) for t in raw]
        except (json.JSONDecodeError, KeyError, ValueError) as e:
            logger.error("Failed to load scheduled tasks: %s", e)
            return []

    def clear(self) -> None:
        """Remove the schedule file."""
        try:
            self._path.unlink(missing_ok=True)
        except OSError as e:
            logger.warning("Could not delete schedule file: %s", e)

    @staticmethod
    def _serialize(task: dict) -> dict:
        """Convert task dict to JSON-safe form (Decimal -> str, datetime -> ISO)."""
        return {
            "task_id": task["task_id"],
            "action": task["action"],
            "start_time": task["start_time"].isoformat(),
            "params": _serialize_params(task["params"]),
        }

    @staticmethod
    def _deserialize(raw: dict) -> dict:
        """Restore task dict from JSON (str -> Decimal where applicable, ISO -> datetime)."""
        return {
            "task_id": raw["task_id"],
            "action": raw["action"],
            "start_time": datetime.fromisoformat(raw["start_time"]),
            "params": _deserialize_params(raw["params"]),
        }


def _serialize_params(params: dict) -> dict:
    """Recursively convert Decimal values to strings in params dict."""
    result: dict = {}
    for key, val in params.items():
        if isinstance(val, Decimal):
            result[key] = {"__decimal__": str(val)}
        elif isinstance(val, dict):
            result[key] = _serialize_params(val)
        elif isinstance(val, list):
            result[key] = [
                {"__decimal__": str(item)} if isinstance(item, Decimal)
                else _serialize_params(item) if isinstance(item, dict)
                else item
                for item in val
            ]
        else:
            result[key] = val
    return result


def _deserialize_params(params: dict) -> dict:
    """Recursively restore Decimal values from tagged dicts in params."""
    result: dict = {}
    for key, val in params.items():
        if isinstance(val, dict) and "__decimal__" in val:
            result[key] = Decimal(val["__decimal__"])
        elif isinstance(val, dict):
            result[key] = _deserialize_params(val)
        elif isinstance(val, list):
            result[key] = [
                Decimal(item["__decimal__"]) if isinstance(item, dict) and "__decimal__" in item
                else _deserialize_params(item) if isinstance(item, dict)
                else item
                for item in val
            ]
        else:
            result[key] = val
    return result
