# Критический анализ: Баги и уязвимости арбитражного бота

**Дата:** 2026-03-21
**Тип:** Код / Безопасность / Исполнение
**Статус:** VERIFIED (воспроизведено по скриншотам пользователя)
**Серьёзность:** CRITICAL — бот теряет деньги в цикле

---

## Краткое описание проблемы

Бот попадает в **бесконечный цикл потери денег** ("death spiral") при торговле WAXP/USDT между Phemex и Bybit. Каждый цикл:

1. Bybit BUY заполняется (670 токенов)
2. Phemex SELL **не заполняется** (нехватка маржи в isolated режиме)
3. Retry на Phemex тоже не заполняется
4. Flatten: SELL 670 на Bybit с **-3% от рынка** (гарантированный убыток)
5. Бот возвращает 0 заполнений, увеличивает счётчик
6. **Повторяет всё заново**

Каждый цикл = ~2-5% убытка на flatten slippage. За 5 циклов (30 секунд) — ~10%+ убытков.

---

## ТОП-10 КРИТИЧЕСКИХ БАГОВ

### 🔴 BUG-1: "Death Spiral" — бесконечный цикл leg-out

**Файл:** `src/strategy/arbitrage.py:258-275` + `src/connectors/executor.py:266-282`

**Что происходит:** После flatten (аварийное закрытие позиции), `execute_chunk()` возвращает `0.0`. Движок ArbitrageEngine увеличивает `_consecutive_zero`, но **НЕ останавливается**. Он ждёт следующего обновления цены и пробует снова. Те же условия → тот же результат → бесконечный цикл.

**Почему пауза в 30 секунд не помогает:** После 5 неудач бот ждёт 30 секунд, сбрасывает счётчик и **начинает заново**. Условия рынка не изменились → тот же цикл.

**Потери:** Каждый flatten = slippage ~2-3% от размера чанка. 5 циклов за 30 секунд = ~10-15% убытка.

**Решение:**
```python
# В _check_and_execute_open, после filled == 0:
self._consecutive_zero += 1
self._consecutive_flatten += 1  # НОВЫЙ СЧЁТЧИК

if self._consecutive_flatten >= 2:  # После 2 подряд flatten — СТОП
    await self._notify("CRITICAL: 2+ consecutive leg-outs. Halting engine.")
    self.state.is_running = False
    return
```

---

### 🔴 BUG-2: Flatten — "fire and forget" без проверки

**Файл:** `src/connectors/executor.py:266-282`

**Что происходит:** `_flatten()` размещает limit ордер на закрытие позиции, но:
- **Не ждёт заполнения** (нет `_wait_for_fill`)
- **Не отменяет** если не заполнился
- **Не проверяет** результат
- **Не возвращает** сколько реально закрыто

**Последствия:**
- Ордер может не заполниться → позиция остаётся открытой
- Ордер может частично заполниться → позиция частично открыта
- Следующая итерация не знает что произошло → новый flatten → двойная продажа

**Решение:**
```python
async def _flatten(self, exchange, side, amount) -> float:
    """Закрыть позицию. Возвращает фактически закрытый объём."""
    opposite = "sell" if side == "buy" else "buy"
    await self._notify(f"LEG-OUT: Flattening {amount} on {exchange.id}")

    try:
        ticker = await exchange.fetch_ticker(self.symbol)
        price = ticker["last"] * (1 + RETRY_OFFSET if opposite == "buy" else 1 - RETRY_OFFSET)
        amount = float(exchange.amount_to_precision(self.symbol, amount))
        price = float(exchange.price_to_precision(self.symbol, price))

        order = await exchange.create_order(self.symbol, "limit", opposite, amount, price)
        filled, complete = await self._wait_for_fill(exchange, order["id"])

        if not complete:
            await self._cancel_safe(exchange, order["id"])
            filled, _ = await self._verify_fill(exchange, order["id"])

        if filled > 0:
            await self._notify(f"Flatten filled: {filled}")
        else:
            await self._notify(f"FLATTEN FAILED: 0 filled. MANUAL INTERVENTION NEEDED!")

        return filled
    except Exception as e:
        logger.error(f"FLATTEN FAILED: {e}")
        await self._notify(f"FLATTEN FAILED: {e}. Manual intervention needed!")
        return 0.0
```

---

### 🔴 BUG-3: Phemex margin "isolated" — бот продолжает торговлю

**Файл:** `src/strategy/arbitrage.py:44-57`

**Что происходит:** Бот пытается установить cross margin, но Phemex не позволяет менять режим пока позиция открыта. Бот **логирует предупреждение и продолжает**. В isolated режиме:
- Каждая позиция имеет отдельную маржу
- Маржа исчерпывается после нескольких заполнений
- Новые ордера **отклоняются** из-за нехватки маржи

**Это основная причина почему Phemex SELL ордера не заполняются!**

**Решение:**
```python
# При запуске — проверять margin mode
actual_mode = await self._get_margin_mode(ex, symbol)
if actual_mode == "isolated":
    # Проверить есть ли открытая позиция
    position = await ex.fetch_positions([symbol])
    has_position = any(float(p.get("contracts", 0)) > 0 for p in position)

    if has_position:
        await self._notify(
            f"BLOCKED: {ex.id} in isolated margin with existing position. "
            f"Close position manually first, then switch to cross margin."
        )
        raise RuntimeError(f"Cannot proceed: {ex.id} in isolated margin")
```

---

### 🔴 BUG-4: ORDER_TIMEOUT = 5 секунд — слишком мало для неликвидных пар

**Файл:** `src/connectors/executor.py:11`

**Что происходит:** WAXP/USDT — пара с низкой ликвидностью (~$1.6M дневной объём на Phemex). За 5 секунд ордер просто не успевает заполниться, даже если цена правильная.

**Решение:** Сделать таймаут настраиваемым:
```python
# В config:
ORDER_TIMEOUT_LIQUID = 5       # BTC, ETH
ORDER_TIMEOUT_ILLIQUID = 15    # WAXP, мелкие альты
```

---

### 🟡 BUG-5: amount_to_precision может вернуть 0

**Файл:** `src/connectors/executor.py:44-45`

**Что происходит:** Bybit qtyStep для WAXP/USDT = 10. Если chunk_size < 10, округление вниз даёт 0. Ордер с amount=0 отклоняется, другая нога становится leg-out.

**Решение:**
```python
long_amount = float(self.long_ex.amount_to_precision(self.symbol, chunk_size))
short_amount = float(self.short_ex.amount_to_precision(self.symbol, chunk_size))

if long_amount <= 0 or short_amount <= 0:
    await self._notify(f"Chunk {chunk_size} rounds to 0 after precision. Skip.")
    return 0.0
```

---

### 🟡 BUG-6: Асимметрия precision между биржами

**Файл:** `src/connectors/executor.py:44-47`

**Что происходит:** Bybit округляет 678 → 670, Phemex оставляет 678. Разные объёмы на разных биржах. При leg-out flatten на Bybit закрывает 670, но на Phemex потенциально открыто 678.

**Решение:**
```python
# Привести к минимальному общему объёму
min_amount = min(long_amount, short_amount)
if min_amount <= 0:
    return 0.0
long_amount = min_amount
short_amount = min_amount
```

---

### 🟡 BUG-7: Нет проверки баланса перед ордером

**Файл:** `src/connectors/executor.py:23-62`

Бот никогда не проверяет доступную маржу. Ордера отклоняются биржей → leg-out.

---

### 🟡 BUG-8: Float вместо Decimal для финансовых вычислений

**Файлы:** Все — `executor.py`, `arbitrage.py`, `models.py`

Все цены, объёмы, спреды хранятся как `float`. Ошибки округления накапливаются.

---

### 🟡 BUG-9: _cancel_safe глотает все ошибки

**Файл:** `src/connectors/executor.py:297-301`

```python
async def _cancel_safe(self, exchange, order_id: str):
    try:
        await exchange.cancel_order(order_id, self.symbol)
    except Exception:
        pass  # МОЛЧА ПРОГЛАТЫВАЕТ ВСЕ ОШИБКИ
```

Ордер может быть уже заполнен, но бот думает что отменён.

---

### 🟡 BUG-10: Bybit cancel_order асинхронный

**Источник:** Исследование (freqtrade issue #9273)

Bybit `cancel_order` возвращается, но ордер ещё не отменён. Последующий `fetch_order` показывает `status: "open"`. Бот думает ордер не отменён → неправильные решения.

**Решение:** Добавить задержку 500ms+ между cancel и verify:
```python
await self._cancel_safe(exchange, order_id)
await asyncio.sleep(0.5)  # Ждём пока Bybit обработает
filled, complete = await self._verify_fill(exchange, order_id)
```

---

## ОТСУТСТВУЮЩИЙ ФУНКЦИОНАЛ

| Функция | Статус | Риск |
| ------- | ------ | ---- |
| Трекинг P&L за день | Отсутствует | Нет стоп-лосса на дневной убыток |
| Проверка маржи перед ордером | Отсутствует | Ордера отклоняются → leg-out |
| Reconciliation позиций | Отсутствует | Состояние бота расходится с биржей |
| Проверка глубины стакана | Отсутствует | Ордера в пустоту |
| Мониторинг margin ratio | Отсутствует | Ликвидация без предупреждения |
| Трекинг slippage | Отсутствует | Не знаем реальную прибыльность |
| Учёт комиссий | Отсутствует | Прибыль завышена |
| Circuit breaker на flatten | Отсутствует | **Death spiral** |
| Фандинг рейт мониторинг | Отсутствует | Торгуем по спреду, а не по фандингу |
| Максимальное время удержания | Отсутствует | Позиции зависают навсегда |

---

## ПРИОРИТЕТЫ ИСПРАВЛЕНИЙ

### Немедленно (до следующего запуска):

1. **Circuit breaker на flatten** — после 2 consecutive leg-out → полная остановка
2. **Flatten с ожиданием заполнения** — `_wait_for_fill` + verify
3. **Блокировка на isolated margin** — не запускать если margin != cross
4. **Проверка amount > 0 после precision** — не отправлять пустые ордера
5. **Симметричный amount** — min() обоих бирж

### На следующей неделе:

6. Настраиваемый ORDER_TIMEOUT по ликвидности пары
7. Проверка баланса/маржи перед каждым ордером
8. Задержка после cancel для Bybit
9. Трекинг P&L и дневной стоп-лосс
10. Position reconciliation при запуске

---

## ВОПРОСЫ К ПОЛЬЗОВАТЕЛЮ

1. **Сколько денег потеряно на flatten-циклах?** Можешь проверить историю сделок на Bybit для WAXP/USDT? Каждый flatten — это sell с -3% slippage.

2. **Phemex WAXP позиция:** Сейчас на Phemex открыта позиция по WAXP? Если да — в каком margin mode (isolated/cross)?

3. **Какие ещё пары проблемные?** Death spiral случался только на WAXP или на других парах тоже?

4. **ORDER_TIMEOUT:** Ты замечал что ордера заполняются если дать больше времени? Или Phemex вообще не принимает ордера?

5. **Приоритет:** Хочешь сначала пофиксить критические баги (circuit breaker + flatten verification) или полный рефакторинг через /architect?
