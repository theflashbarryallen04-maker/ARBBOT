from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timedelta
from dataclasses import dataclass, field

logger = logging.getLogger(__name__)


@dataclass
class ScheduledTask:
    task_id: str
    action: str  # "open" or "close"
    start_time: datetime
    params: dict
    _task: asyncio.Task | None = field(default=None, repr=False)


class Scheduler:
    def __init__(self):
        self._tasks: dict[str, ScheduledTask] = {}  # task_id -> ScheduledTask

    def add(self, task: ScheduledTask, callback) -> None:
        """Schedule a task. callback is an async function to call at start_time."""
        async def _wait_and_run():
            now = datetime.now()
            delay = (task.start_time - now).total_seconds()
            if delay > 0:
                await asyncio.sleep(delay)
            try:
                await callback(task)
            except Exception as e:
                logger.error(f"Scheduled task {task.task_id} failed: {e}")
            finally:
                self._tasks.pop(task.task_id, None)

        task._task = asyncio.create_task(_wait_and_run())
        self._tasks[task.task_id] = task

    def cancel(self, task_id: str) -> bool:
        """Cancel a scheduled task. Returns True if found and cancelled."""
        task = self._tasks.pop(task_id, None)
        if task and task._task:
            task._task.cancel()
            return True
        return False

    def get_all(self) -> list[ScheduledTask]:
        """Get all pending scheduled tasks."""
        return list(self._tasks.values())

    def cancel_all(self) -> int:
        """Cancel all scheduled tasks. Returns count cancelled."""
        count = 0
        for task_id in list(self._tasks.keys()):
            if self.cancel(task_id):
                count += 1
        return count
