# Task: Рефакторинг ArbitrageEngine и создание модуля risk

**Created:** 2026-03-24
**Status:** DONE
**Complexity:** MEDIUM
**Estimated files:** 3 new, 4 modified
**Execution mode:** single (последовательные фазы)

## Objective

Привести архитектуру проекта в соответствие с `rules/architecture/PROJECT_STRUCTURE.md`:
1. Переместить `ArbitrageEngine` из `src/strategy/` в `src/execution/` -- engine не является стратегией, он является исполнителем (мониторит спред, управляет ордерами, контролирует fills).
2. Создать модуль `src/risk/` и вынести туда circuit breaker логику -- сейчас она захардкожена внутри ArbitrageEngine как счётчики `_consecutive_zero` / `_consecutive_close_zero` с прямым сравнением констант.

## Architecture Decisions

1. **ArbitrageEngine переезжает в `src/execution/arbitrage.py`** -- По правилам проекта, `strategy/` содержит стратегическую логику (сигналы, условия входа/выхода), а `execution/` -- исполнение ордеров и управление позициями. ArbitrageEngine занимается мониторингом спреда, исполнением чанков, HALT-логикой -- это всё execution. Файл переносится целиком без разбиения (558 строк -- превышает лимит 200 строк по правилам, но разбиение -- отдельная задача).

2. **`src/risk/risk_manager.py` -- новый класс `RiskManager`** -- Содержит: `pre_trade_check()` (проверка перед каждым `execute_chunk`), `check_available_margin()` (запрос баланса на обеих биржах), `check_exchange_health()` (пинг бирж перед торговлей), circuit breaker логику (подсчёт zero-fills, решение о HALT). Engine получает `risk_manager` как зависимость через конструктор.

3. **`pre_trade_check()` вызывается в ArbitrageEngine** -- Перед каждым вызовом `self.executor.execute_chunk()` engine вызывает `self.risk_manager.pre_trade_check()`. Метод возвращает `(approved: bool, reason: str | None)`. Если не approved -- engine пропускает чанк и уведомляет пользователя. Это проще и безопаснее, чем менять executor.

4. **Circuit breakers переносятся в `src/risk/`** -- Счётчики `_consecutive_zero`, `_consecutive_close_zero` и логика сравнения с `OPEN_ZERO_FILL_CIRCUIT_BREAKER` / `CLOSE_ZERO_FILL_CIRCUIT_BREAKER` переносятся в `RiskManager`. Engine вызывает `risk_manager.record_fill(filled, mode)` после каждого чанка, `RiskManager` решает -- HALT или продолжать.

5. **Импорты обновляются напрямую** -- Все файлы, которые импортируют `from src.strategy.arbitrage import ArbitrageEngine`, обновляются на `from src.execution.arbitrage import ArbitrageEngine`. Ре-экспорты не создаются (запрещены правилами как backwards-compatibility хаки).

6. **`models.py` и `scheduler.py` остаются в `src/strategy/`** -- Они действительно относятся к стратегическому слою (Mode, OperationConfig, OperationState -- это модели стратегии, Scheduler -- планирование операций).

## Data Sources

| Value | Source | Where used |
| ----- | ------ | ---------- |
| OPEN_ZERO_FILL_CIRCUIT_BREAKER | `src/config/constants.py` | `src/risk/risk_manager.py` -- порог HALT |
| CLOSE_ZERO_FILL_CIRCUIT_BREAKER | `src/config/constants.py` | `src/risk/risk_manager.py` -- порог HALT |
| ZERO_FILL_PAUSE_SECONDS | `src/config/constants.py` | `src/risk/risk_manager.py` -- пауза после zero-fill |
| Баланс биржи | `exchange.fetch_balance()` | `src/risk/risk_manager.py` -- `check_available_margin()` |
| Статус биржи | `exchange.fetch_ticker()` | `src/risk/risk_manager.py` -- `check_exchange_health()` |

## Files to Create

| # | File | Type | Purpose | Lines (est.) |
| --- | ---- | ---- | ------- | ------------ |
| 1 | `src/execution/__init__.py` | module init | Пустой `__init__.py` для модуля execution | 1 |
| 2 | `src/execution/arbitrage.py` | engine | ArbitrageEngine -- перенесённый из `src/strategy/arbitrage.py` с интеграцией RiskManager | ~560 |
| 3 | `src/risk/__init__.py` | module init | Пустой `__init__.py` для модуля risk | 1 |
| 4 | `src/risk/risk_manager.py` | risk logic | RiskManager: pre_trade_check, circuit breakers, margin check, exchange health | ~120 |

## Files to Modify

| # | File | What changes | Risk |
| --- | ---- | ------------ | ---- |
| 1 | `src/bot/helpers/engine_start.py` (строка 148) | Импорт `from src.strategy.arbitrage` -> `from src.execution.arbitrage`; добавить создание `RiskManager` и передачу в конструктор ArbitrageEngine | Низкий -- единственная точка создания engine |
| 2 | `tests/test_bugfix_audit_4bugs.py` (строки 124, 143, 162, 176) | 4 импорта `from src.strategy.arbitrage` -> `from src.execution.arbitrage` | Низкий -- только пути импортов |
| 3 | `src/strategy/arbitrage.py` | УДАЛИТЬ файл полностью после создания `src/execution/arbitrage.py` | Средний -- убедиться, что все импорты обновлены ДО удаления |
| 4 | `src/config/constants.py` | Без изменений содержимого, но добавить комментарий группировки если нужны новые константы для margin check | Низкий |

## Implementation Phases

### Phase 1: Перемещение ArbitrageEngine (files: 1, 2, 3)

**Dependencies:** none
**Can parallelize:** no

- [x] Создать `src/execution/__init__.py` (пустой)
- [x] Создать `src/execution/arbitrage.py` -- скопировать содержимое из `src/strategy/arbitrage.py` с интеграцией RiskManager
- [x] Обновить импорт в `src/bot/helpers/engine_start.py`: `from src.execution.arbitrage import ArbitrageEngine`
- [x] Обновить 4 импорта в `tests/test_bugfix_audit_4bugs.py`: `from src.execution.arbitrage import ArbitrageEngine`
- [x] Удалить `src/strategy/arbitrage.py`
- [x] Запустить `python -m pytest tests/` -- 27/27 passed
- [x] Проверить, что `python -c "from src.execution.arbitrage import ArbitrageEngine"` работает

**Acceptance criteria:** ArbitrageEngine импортируется из `src.execution.arbitrage`, старый файл удалён, все тесты проходят.

### Phase 2: Создание RiskManager (files: 3, 4)

**Dependencies:** Phase 1 (ArbitrageEngine уже в execution/)
**Can parallelize:** no

- [x] Создать `src/risk/__init__.py` (пустой)
- [x] Создать `src/risk/risk_manager.py` с классом `RiskManager`:

**Конструктор:**
```
RiskManager(long_exchange, short_exchange, symbol: str, notify_callback=None)
```

**Методы:**
```python
async def pre_trade_check(self) -> tuple[bool, str | None]:
    """Проверка перед каждым execute_chunk.
    Вызывает check_exchange_health() и check_available_margin().
    Возвращает (True, None) если можно торговать,
    (False, reason) если нельзя."""

async def check_available_margin(self, min_margin: Decimal = Decimal("10")) -> tuple[bool, str | None]:
    """Запрашивает fetch_balance() на обеих биржах.
    Проверяет что USDT free >= min_margin на каждой.
    Возвращает (True, None) или (False, 'Insufficient margin on {exchange}: {free} USDT')."""

async def check_exchange_health(self) -> tuple[bool, str | None]:
    """Пингует обе биржи через fetch_ticker(symbol).
    Timeout 10 секунд. Если одна не ответила -- (False, reason)."""

def record_fill(self, filled: Decimal, mode: str) -> tuple[bool, str | None]:
    """Записывает результат чанка. Если filled > 0 -- сбрасывает счётчик.
    Если filled == 0 -- инкрементирует счётчик.
    Возвращает (True, None) если можно продолжать,
    (False, halt_reason) если circuit breaker сработал."""

def reset(self) -> None:
    """Сброс всех счётчиков (при перезапуске engine)."""
```

- [x] В `src/execution/arbitrage.py` -- добавить `risk_manager: RiskManager | None = None` в конструктор ArbitrageEngine (опциональный, для обратной совместимости тестов)
- [x] В `_check_and_execute_open()` -- перед `self.executor.execute_chunk()` вызвать `self.risk_manager.pre_trade_check()`, если risk_manager задан. При `approved=False` -- пропустить чанк, уведомить.
- [x] В `_run_close_loop()` -- аналогично вызвать `pre_trade_check()` перед `execute_chunk()`
- [x] Заменить `self._consecutive_zero` и `self._consecutive_close_zero` на вызовы `self.risk_manager.record_fill(result.filled, mode)` -- если risk_manager задан. Если не задан -- сохранить текущее поведение (для тестов).
- [x] В `engine_start.py` `_launch_engine()` -- создать `RiskManager` и передать в конструктор ArbitrageEngine:
```python
from src.risk.risk_manager import RiskManager
risk_manager = RiskManager(
    long_exchange=manager.get(state.config.long_exchange),
    short_exchange=manager.get(state.config.short_exchange),
    symbol=symbol,
    notify_callback=notify,
)
engine = ArbitrageEngine(
    ...,
    risk_manager=risk_manager,
)
```
- [x] Запустить `python -m pytest tests/` -- 27/27 passed
- [x] Создать тесты для RiskManager: `tests/test_risk_manager.py` (15 тестов)

**Acceptance criteria:** RiskManager создаётся при запуске engine, `pre_trade_check()` вызывается перед каждым чанком, circuit breaker логика живёт в `src/risk/`, старые тесты не ломаются (risk_manager опционален).

## Edge Cases

| Case | Expected behavior |
| ---- | ----------------- |
| `fetch_balance()` на бирже вернул ошибку | `check_available_margin()` возвращает `(False, "Balance check failed on {exchange}: {error}")`, чанк пропускается |
| `fetch_ticker()` timeout при health check | `check_exchange_health()` возвращает `(False, "Exchange {id} not responding")`, чанк пропускается |
| `risk_manager=None` (в тестах) | Engine работает как раньше: встроенные счётчики, без pre_trade_check |
| Баланс 0 USDT на одной бирже | `pre_trade_check()` -> `(False, "Insufficient margin on bybit: 0 USDT")`, чанк пропускается (не HALT -- может пополниться) |
| Circuit breaker после N zero fills | `record_fill()` -> `(False, "5 consecutive zero fills in open mode")`, engine HALTs |
| Импорт из старого пути `src.strategy.arbitrage` | ImportError -- файл удалён, ре-экспорт не создаётся |

## Risk Scenarios

| Scenario | Max loss | Mitigation |
| -------- | -------- | ---------- |
| Ошибка в переносе файла -- engine не запускается | $0 (не торгует) | Тесты в Phase 1 ловят это до деплоя |
| `pre_trade_check` слишком строгий -- пропускает выгодные спреды | $0 (упущенная прибыль) | min_margin=10 USDT по умолчанию -- минимальный порог |
| `pre_trade_check` не работает (exception) -- торгует без проверки | Нет дополнительного риска vs текущее поведение | Обернуть вызов в try/except, при ошибке -- продолжить торговлю с логированием |
| `record_fill` неправильно считает -- не срабатывает circuit breaker | Бот зацикливается на zero-fills | Та же логика что и сейчас, только в другом файле -- поведение 1:1 |

## Rules to Enforce

1. `rules/architecture/PROJECT_STRUCTURE.md` -- strategy НЕ ДОЛЖНА импортировать connectors. ArbitrageEngine импортирует connectors напрямую, поэтому он должен быть в execution/, не в strategy/.
2. `rules/architecture/CODE_STYLE.md` -- type hints на всех функциях, Decimal для финансовых значений, logging вместо print.
3. `rules/trading/risk-management.md` -- pre-trade validation обязательна перед каждым ордером.
4. `rules/architecture/ERROR_HANDLING.md` -- специфические exception types, retry с backoff, не глотать ошибки.

## NOT in Scope

- Разбиение ArbitrageEngine на файлы < 200 строк (отдельная задача)
- Полноценный портфельный трекер (`src/portfolio/`)
- Проверка корреляции позиций
- Position sizing logic (отдельная задача)
- Stop-loss per position
- Изменение executor.py
- Перемещение models.py или scheduler.py из strategy/
