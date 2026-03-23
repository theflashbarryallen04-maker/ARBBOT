from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timezone
from dataclasses import dataclass, field

from src.storage.schedule_store import ScheduleStore

logger = logging.getLogger(__name__)


@dataclass
class ScheduledTask:
    task_id: str
    action: str  # "open" or "close"
    start_time: datetime
    params: dict
    _task: asyncio.Task | None = field(default=None, repr=False)

    def to_dict(self) -> dict:
        """Serialize task to dict for persistence."""
        return {
            "task_id": self.task_id,
            "action": self.action,
            "start_time": self.start_time,
            "params": self.params,
        }


class Scheduler:
    """Schedule async tasks with optional disk persistence."""

    def __init__(self, store: ScheduleStore | None = None) -> None:
        self._tasks: dict[str, ScheduledTask] = {}
        self._store = store

    def add(self, task: ScheduledTask, callback) -> None:
        """Schedule a task. callback is async function called at start_time."""
        async def _wait_and_run() -> None:
            now = datetime.now(timezone.utc)
            delay = (task.start_time - now).total_seconds()
            if delay > 0:
                await asyncio.sleep(delay)
            try:
                await callback(task)
            except Exception as e:
                logger.error("Scheduled task %s failed: %s", task.task_id, e)
            finally:
                self._tasks.pop(task.task_id, None)
                self._persist()

        task._task = asyncio.create_task(_wait_and_run())
        self._tasks[task.task_id] = task
        self._persist()

    def cancel(self, task_id: str) -> bool:
        """Cancel a scheduled task. Returns True if found and cancelled."""
        task = self._tasks.pop(task_id, None)
        if task and task._task:
            task._task.cancel()
            self._persist()
            return True
        return False

    def get_all(self) -> list[ScheduledTask]:
        """Get all pending scheduled tasks."""
        return list(self._tasks.values())

    def find_duplicates(
        self, action: str, symbol: str
    ) -> list[ScheduledTask]:
        """Find existing tasks with same action and symbol."""
        result: list[ScheduledTask] = []
        for task in self._tasks.values():
            task_symbol = task.params.get("symbol", "")
            if task.action == action and task_symbol == symbol:
                result.append(task)
        return result

    def cancel_all(self) -> int:
        """Cancel all scheduled tasks. Returns count cancelled."""
        count = 0
        for task_id in list(self._tasks.keys()):
            if self.cancel(task_id):
                count += 1
        return count

    def _persist(self) -> None:
        """Save current tasks to disk if store is available."""
        if not self._store:
            return
        try:
            data = [t.to_dict() for t in self._tasks.values()]
            self._store.save_all(data)
        except Exception as e:
            logger.error("Failed to persist scheduled tasks: %s", e)
