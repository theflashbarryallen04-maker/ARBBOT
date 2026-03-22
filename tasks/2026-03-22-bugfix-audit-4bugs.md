# Task: Исправить 4 бага из аудита code-vs-api

**Created:** 2026-03-22
**Status:** DONE
**Complexity:** LOW
**Estimated files:** 0 new, 4 modified
**Execution mode:** single
**Source:** `research/2026-03-22-code-vs-api-audit.md`

## Objective

Исправить 4 подтвержденных бага, найденных при аудите кода vs API документации бирж. Баги затрагивают: null-safety в ценовом потоке, определение margin mode для Bybit, потерю точности Decimal через double-float, и неполную выборку ордеров при reconciliation.

## Architecture Decisions

1. **Null-guard в `_on_price` вместо try/except** — Проверяем `price is None` перед конверсией в Decimal. Это дешевле, чем ловить `InvalidOperation`, и дает возможность логировать warning. Пропускаем обновление — `last_price` остается прежним (или None при первом вызове).

2. **`_get_margin_mode` для Bybit через `fetch_account()`** — Копируем подход из `reconciliation.py:54-66`. Для Phemex оставляем `fetch_positions` (через `leverageEr`), потому что Phemex не имеет аналога `fetch_account()` для margin mode.

3. **`str()` вместо `float()` при передаче в `amount_to_precision`/`price_to_precision`** — CCXT `amount_to_precision` и `price_to_precision` принимают любой тип (str, float, Decimal). Передача `str(value)` сохраняет полную точность Decimal. Возвращает строку — конвертируем в Decimal напрямую без промежуточного float. Для передачи в `create_order` конвертируем в float ОДИН раз в самом конце.

4. **`params={'limit': 50}` только для Bybit** — Паттерн уже установлен в `reconciliation.py:33-35` для `fetch_positions`. Binance/Phemex не нуждаются в явном limit.

## Data Sources

| Value | Source | Where used |
| ----- | ------ | ---------- |
| Ticker price | Bybit/Phemex WebSocket (`watch_ticker`) | `price_feed.py:72` |
| Margin mode | Bybit `GET /v5/account/info` (`fetch_account()`) | `arbitrage.py:_get_margin_mode` |
| Amount precision | CCXT `amount_to_precision()` | `executor.py` (6+ callsites) |
| Open orders | Bybit `GET /v5/order/realtime` (`fetch_open_orders`) | `reconciliation.py:116` |

## Files to Create

Нет новых файлов.

## Files to Modify

| # | File | What changes | Risk |
| --- | ---- | ------------ | ---- |
| 1 | `src/connectors/price_feed.py` | Null-guard в `_on_price` + null-guard в обоих callsites (строки 62, 72) | Минимальный. Если price=None — пропускаем обновление, логируем warning |
| 2 | `src/strategy/arbitrage.py` | `_get_margin_mode` — для Bybit использовать `fetch_account()`, для остальных оставить `fetch_positions` | Низкий. Метод вызывается только при ошибке `set_margin_mode` (строка 94) |
| 3 | `src/connectors/executor.py` | Заменить `float()` на `str()` во всех вызовах `amount_to_precision`/`price_to_precision`. Финальный `float()` только перед `create_order` | Средний. Затрагивает все пути исполнения ордеров. Тестировать тщательно |
| 4 | `src/connectors/reconciliation.py` | Добавить `params={'limit': 50}` для Bybit в `fetch_open_orders` | Минимальный. Обратно совместимо |

## Implementation Phases

### Phase 1: BUG 1 — Null-guard в PriceFeed (file: 1)

**Dependencies:** none
**Can parallelize:** yes

- [x]В `_on_price(self, price)` — добавить guard: если `price is None`, логировать `logger.debug("Skipping None price from %s", self.exchange.id)` и return без обновления `last_price`/`last_update`
- [x]Изменить type hint `_on_price(self, price: float)` → `_on_price(self, price: float | None)` для явности
- [x]Callsite строка 72 (`_stream_ws`) — без изменений, guard внутри `_on_price`
- [x]Callsite строка 62 (REST fallback) — без изменений, guard внутри `_on_price`
- [x]Acceptance: `_on_price(None)` не бросает исключение, `last_price` не меняется

### Phase 2: BUG 2 — _get_margin_mode для Bybit (file: 2)

**Dependencies:** none
**Can parallelize:** yes

- [x]Добавить ветку `if exchange.id == "bybit":` — вызвать `exchange.fetch_account()`, прочитать `account.get("info", {}).get("marginMode", None)`
- [x]Для НЕ-Bybit (Phemex, Binance): оставить текущую логику через `fetch_positions` + `pos.get("marginMode")`
- [x]Обернуть `fetch_account()` в тот же try/except паттерн что уже есть
- [x]Acceptance: для Bybit возвращает реальный margin mode ("REGULAR_MARGIN", "PORTFOLIO_MARGIN" и т.д.), для Phemex — работает как раньше

### Phase 3: BUG 3 — Убрать double-float в executor.py (file: 3)

**Dependencies:** none
**Can parallelize:** yes

Заменить ВСЕ вхождения паттерна `float(exchange.amount_to_precision(symbol, float(value)))` на `exchange.amount_to_precision(symbol, str(value))`, и далее:
- Для промежуточных Decimal-вычислений: `Decimal(result_str)` напрямую
- Для передачи в `create_order`: `float(result_str)` один раз в конце

**Конкретные строки:**

- [x]**Строки 87-93:** `amount_to_precision` для обоих exchanges → `str(chunk_size)` вместо `float(chunk_size)`, результат в Decimal напрямую без `float()`
- [x]**Строки 104-109:** `price_to_precision` для обоих exchanges → `str(long_order_price)` / `str(short_order_price)`, результат: `float()` один раз для `create_order`
- [x]**Строка 110:** `amount_f = float(min_amount)` → оставить как есть (это уже финальная конверсия для `create_order`)
- [x]**Строка 389:** `_equalize_fills` — `amount_to_precision` и `price_to_precision` → `str()` вместо `float()`
- [x]**Строки 422-431:** retry в `_equalize_fills` — аналогично
- [x]**Строки 549-550:** `_retry_wider` — `amount_to_precision` и `price_to_precision` → `str()` вместо `float()`
- [x]**Строки 597-598:** `_flatten` — `amount_to_precision` и `price_to_precision` → `str()` вместо `float()`
- [x]Acceptance: `Decimal("1234567.89012345")` проходит через precision без потери разрядов

### Phase 4: BUG 4 — fetch_open_orders limit для Bybit (file: 4)

**Dependencies:** none
**Can parallelize:** yes

- [x]Строка 116: заменить `await ex.fetch_open_orders(symbol)` на условную логику: если `ex.id == "bybit"` → `await ex.fetch_open_orders(symbol, params={'limit': 50})`, иначе — оставить как есть
- [x]Acceptance: Bybit reconciliation видит до 50 ордеров вместо 20

## Edge Cases

| Case | Expected behavior |
| ---- | ----------------- |
| `watch_ticker` возвращает `{"last": None}` | `_on_price` пропускает обновление, `last_price` остается прежним, `is_stale` может сработать через 30 секунд |
| REST fallback тоже возвращает `None` | Аналогично — пропускает, ждет следующую попытку через `asyncio.sleep(1)` |
| `fetch_account()` на Bybit бросает исключение | `_get_margin_mode` возвращает `None` (текущее поведение при ошибке) |
| `amount_to_precision` возвращает `"0"` или пустую строку | Существующая проверка `min_amount <= Decimal("0")` на строке 95 ловит это |
| Bybit имеет ровно 20 открытых ордеров | С `limit=50` все 20 будут видны (раньше тоже были бы, но на границе) |
| Bybit имеет 21+ открытых ордеров | С `limit=50` видны все (раньше видели только 20) |

## Risk Scenarios

| Scenario | Max loss | Mitigation |
| -------- | -------- | ---------- |
| BUG 1 не исправлен: price_feed крашится при delta-обновлении | Нет прямых убытков — fallback на REST. Но если REST тоже None, бот не видит цену | Null-guard + warning лог |
| BUG 2 не исправлен: бот торгует в isolated margin на Bybit | При ликвидации в isolated — потеря маржи позиции (не всего аккаунта). Но позиция неожиданно закрывается на одной бирже → leg-out | `_get_margin_mode` через `fetch_account()` + предупреждение пользователю |
| BUG 3 не исправлен: double float теряет точность в amount | Для типичных объемов (<1M) потеря ~1e-10 — пренебрежимо. Для >10M+ — может быть значимо | `str()` конверсия устраняет проблему |
| BUG 4 не исправлен: reconciliation не видит часть ордеров | Бот может не увидеть зависшие ордера и начать новую операцию | `limit=50` для Bybit |

## Rules to Enforce

1. `rules/architecture/CODE_STYLE.md` — Decimal для финансовой математики, НИКОГДА float
2. `rules/architecture/ERROR_HANDLING.md` — конкретные исключения, logging при ошибках
3. `rules/EXCHANGE_API.md` — Bybit-специфичные параметры API

## NOT in Scope

- Исправление `posSide` для Phemex cancel в one-way mode (отмечено [UNVERIFIED] в research — требует отдельного исследования)
- Рефакторинг `price_to_precision` конверсий (те же double-float, но price менее чувствителен к потере точности чем amount)
- Тестирование на testnet (отдельная задача после имплементации)
- Рефакторинг `_equalize_fills` — функция длинная (>100 строк), но это отдельная задача
