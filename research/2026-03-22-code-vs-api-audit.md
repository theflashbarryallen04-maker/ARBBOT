# Research: Аудит кода vs документация Bybit/Phemex
**Date:** 2026-03-22
**Type:** API
**Status:** VERIFIED

## Executive Summary
- **BUG CRITICAL:** `ticker["last"]` может быть `None` в Bybit watch_ticker — `Decimal(str(None))` → `InvalidOperation`
- **BUG HIGH:** `_get_margin_mode` в `arbitrage.py` читает deprecated поле Bybit из позиций — всегда возвращает `None`
- **✅ ПОДТВЕРЖДЕНО:** `set_leverage(-1)` для Phemex — КОРРЕКТНО (`leverageRr <= 0` = cross margin, `-1` = cross + 1x плечо)
- **BUG MEDIUM:** `amount_to_precision` double float-конверсия — потеря точности при Decimal → float → Decimal
- **BUG LOW:** `fetch_open_orders` для Bybit без `limit` параметра

---

## Methodology
- Прямое чтение кода: `executor.py`, `arbitrage.py`, `reconciliation.py`, `price_feed.py`, `manager.py`
- Сверка с `rules/EXCHANGE_API.md` и `research/2026-03-21-bybit-phemex-api-deep-dive.md`
- Анализ CCXT исходников (bybit.py pro) по watch_ticker delta/snapshot механизму
- Сверка с Phemex USDT perpetual API документацией по leverage endpoint

---

## Findings

### BUG 1 (CRITICAL) — PriceFeed: `ticker["last"]` = None

**Файл:** `src/connectors/price_feed.py:72`

```python
ticker = await self.exchange.watch_ticker(self.symbol)
self._on_price(ticker["last"])   # ← None при race condition
```

**Причина:** Bybit WebSocket отправляет два типа сообщений:
- `snapshot` — полный объект, `lastPrice` всегда есть
- `delta` — только изменившиеся поля

Если первое сообщение приходит как `delta` (race condition при подключении), CCXT возвращает `ticker["last"] = None`.

**Последствие:** `_on_price(None)` → `Decimal(str(None))` → `Decimal("None")` → `decimal.InvalidOperation`. Исключение перехватывается в `_stream_loop`, падает в REST fallback — но если REST fallback тоже не возвращает `last` (что возможно), `last_price` остаётся `None` дольше ожидаемого.

**Для Phemex:** `watch_ticker` также может вернуть `None` при delta-обновлениях.

**Источник:** CCXT pro/bybit.py строки 2339, 2362 — `safe_string(ticker, 'lastPrice')` возвращает `None` если поля нет.

---

### BUG 2 (HIGH) — `_get_margin_mode` читает deprecated поле Bybit

**Файл:** `src/strategy/arbitrage.py:463-473`

```python
async def _get_margin_mode(self, exchange, symbol: str) -> str | None:
    positions = await exchange.fetch_positions([symbol])
    for pos in positions:
        mode = pos.get("marginMode")  # ← deprecated для Bybit
        if mode:
            return mode
    return None
```

**Проблема:** Для Bybit `marginMode` в объекте позиции берётся из поля `tradeMode`, которое **официально deprecated** и всегда возвращает `0`. CCXT нормализует его в `"cross"` или вообще не заполняет. В итоге `_get_margin_mode` **всегда возвращает `None`** для Bybit.

**Последствие:** В `arbitrage.py:94` при ошибке `set_margin_mode`:
```python
actual_mode = await self._get_margin_mode(ex, symbol)
if actual_mode and actual_mode != "cross":
    await self._notify(f"WARNING: {ex.id} margin is '{actual_mode}'...")
```
Предупреждение никогда не отправляется — даже если биржа реально в isolated margin. Бот молча продолжает работу.

**Правильный путь для Bybit:** `GET /v5/account/info` → `marginMode`. В `reconciliation.py` это уже реализовано правильно через `fetch_account()`.

---

### ✅ ПОДТВЕРЖДЕНО — set_leverage(-1) для Phemex КОРРЕКТЕН

**Файл:** `src/strategy/arbitrage.py:61`

```python
await ex.set_leverage(-1, symbol)  # "negative leverage = cross margin + 1x"
```

**Результат проверки: КОД ПРАВИЛЬНЫЙ.**

Из официальной Phemex документации (`Public-Contract-API-en.md`):
> "The sign of `leverageEr` indicates margin mode: **`leverage <= 0` = cross-margin-mode**, `leverage > 0` = isolated-margin-mode."
> "The absolute value determines initial-margin-rate: `1/abs(leverage)`"

Значит:
- `leverageRr = "-1"` → **cross margin + 1x leverage** ✅
- `leverageRr = "0"` → cross margin + максимальное плечо
- `leverageRr = "10"` → isolated margin + 10x

CCXT при `set_leverage(-1, symbol)` делает `abs(-1) = 1` → `neg(1) = "-1"` → отправляет `leverageRr = "-1"` = **cross margin с 1x плечом**.

Код правильно комментирован: "negative leverage value = cross margin + 1x".

**Источник:** https://github.com/phemex/phemex-api-docs/blob/master/Public-Contract-API-en.md, CCXT PR #26983

---

### BUG 4 (MEDIUM) — double float в amount_to_precision

**Файл:** `src/connectors/executor.py:87-93`

```python
long_amount_d = Decimal(
    str(float(self.long_ex.amount_to_precision(self.symbol, float(chunk_size))))
    #                 ↑ теряем точность здесь           ↑ и здесь
)
```

**Проблема:** `amount_to_precision` принимает float, возвращает строку. Конверсия:
`Decimal` → `float(chunk_size)` → строка через CCXT → `float(...)` → `str()` → `Decimal`

Двойная float-конверсия может потерять точность для чисел с >15 значащими цифрами. Пример: для объёма `1234567.89012345` конверсия через float даёт `1234567.8901234501...`.

**Правильно:**
```python
long_amount_str = self.long_ex.amount_to_precision(self.symbol, str(chunk_size))
long_amount_d = Decimal(long_amount_str)
```

---

### BUG 5 (LOW) — fetch_open_orders без limit для Bybit

**Файл:** `src/connectors/reconciliation.py:116`

```python
orders = await ex.fetch_open_orders(symbol)  # без params для Bybit
```

По документации Bybit `/v5/order/realtime` default limit = **20**, max = **50**. Для Bybit следует передавать `params={'limit': 50}`. Если открытых ордеров >20, reconciliation их не увидит.

---

### Уже корректно реализовано (сверка с предыдущим research)

| Пункт | Статус |
|---|---|
| Bybit cancel async → 0.5s delay | ✅ `executor.py:172, 179, 354` |
| Bybit fetch_positions limit=200 | ✅ `reconciliation.py:34-35` |
| Bybit fetch_order `acknowledged=True` | ✅ `executor.py:232` |
| Phemex cancel с posSide | ✅ `executor.py:706-708` |
| Phemex margin mode через leverageEr | ✅ `reconciliation.py:69-75` |
| Bybit marginMode через fetch_account() | ✅ `reconciliation.py:56-58` |
| Phemex position mode set (one-way) | ✅ `arbitrage.py:75` |

---

### Открытый вопрос: Phemex posSide в one-way mode

В `executor.py` при отмене ордера на Phemex:
```python
params = {"posSide": "Long" if side == "buy" else "Short"}
```

CCXT issue #17835 был о hedged mode. В **one-way mode** `posSide` может не требоваться или должен быть `"None"`. Если передать неверное значение, Phemex может молча игнорировать отмену.

**Статус:** [UNVERIFIED] — официальная Phemex документация по one-way режиму неоднозначна.

---

## Risks & Limitations
- Тест `set_leverage(-1)` на Phemex testnet не проводился — нужно проверить
- Поведение `posSide` в one-way mode требует ручного теста
- Данные актуальны на 2026-03-22

## Recommendations (приоритет)

1. **[P0]** Добавить null-guard в `PriceFeed._on_price`: skip если price is None
2. **[P1]** Исправить `_get_margin_mode` для Bybit — использовать `fetch_account()` как в reconciliation
3. **[P2]** Убрать double float в `amount_to_precision` — передавать `str(chunk_size)`
4. **[P2]** Добавить `params={'limit': 50}` для `fetch_open_orders` на Bybit в reconciliation
5. **[P3]** Протестировать Phemex cancel с `posSide` в one-way mode

## Sources
- CCXT pro/bybit.py исходники (watch_ticker delta/snapshot механизм)
- Phemex API docs: `/g-positions/leverage` endpoint
- `research/2026-03-21-bybit-phemex-api-deep-dive.md`
- `rules/EXCHANGE_API.md`
