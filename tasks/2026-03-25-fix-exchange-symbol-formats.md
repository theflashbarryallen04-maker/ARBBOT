# Task: Fix Exchange Symbol Formats + Cache TTL

**Created:** 2026-03-25
**Status:** AWAITING_REVIEW
**Complexity:** LOW
**Estimated files:** 0 new, 4 modified
**Execution mode:** parallel

## Objective

Три биржи (Bitget, KuCoin, Phemex) используют неправильные форматы символов в отдельных методах, что приводит к ошибочным API-запросам и пустым ответам по истории фандинга и проверке доступности. Дополнительно: кэш проверки символов хранится 1 час, что слишком долго для динамического UI — нужно сократить до 2 минут.

## Architecture Decisions

1. **Точечные правки строк** — каждый баг изолирован в одном выражении внутри одного метода. Изменения не затрагивают интерфейс `ExchangeAdapter`, типы, логику WebSocket или стратегию.
2. **KuCoin: BTC → XBTUSDTM** — KuCoin Futures использует нестандартный тикер для Bitcoin. Паттерн уже применён корректно в `getKlines` (строка 202), все остальные методы должны использовать ту же логику.
3. **Cache TTL: 2 минуты** — символы проверяются при выборе пользователем монеты в UI. 1 час делает невозможным быстрое повторное тестирование. 2 минуты дают актуальный ответ без избыточных запросов.

## Data Sources

| Значение | Источник | Где используется |
| --- | --- | --- |
| Bitget futures symbol | `${sym}PERP` → `${sym}` (убрать суффикс) | `checkSymbol`, `getFundingHistory` |
| KuCoin futures symbol | `${sym}M` (с дефисом) → `${coin}USDTM` (без дефиса) + BTC→XBTUSDTM | `checkSymbol`, `subscribePrice`, `subscribeFunding`, `getFundingHistory` |
| Phemex funding history symbol | `${sym}` (BTCUSDT) → `.${coin}USDTFR8H` | `getFundingHistory` |
| Cache TTL | hardcoded `60 * 60 * 1000` → `2 * 60 * 1000` | `symbols.ts` |

## Files to Create

Нет новых файлов.

## Files to Modify

| # | Файл | Что меняется | Риск |
| --- | --- | --- | --- |
| 1 | `server/src/exchanges/bitget.ts` | 2 строки: убрать `PERP` из `checkSymbol` и `getFundingHistory` | Низкий — только URL параметр |
| 2 | `server/src/exchanges/kucoin.ts` | 4 строки: заменить `${sym}M` на `${coin}USDTM` / `XBTUSDTM` в 4 методах | Низкий — только URL/topic параметр |
| 3 | `server/src/exchanges/phemex.ts` | 1 строка: изменить symbol в `getFundingHistory` | Низкий — только URL параметр |
| 4 | `server/src/routes/symbols.ts` | 1 строка: изменить `CACHE_TTL_MS` | Низкий — только TTL |

## Implementation Phases

### Phase 1: Bitget — убрать суффикс PERP (файл: `server/src/exchanges/bitget.ts`)

**Dependencies:** нет
**Can parallelize:** yes

#### Баг 1 — `checkSymbol`, строка 84

Текущий код:
```typescript
fetch(`${REST}/api/v2/mix/market/ticker?symbol=${sym}PERP&productType=USDT-FUTURES`)
```

Ожидаемый результат (символ уже содержит `USDT`, суффикс `PERP` не нужен):
```typescript
fetch(`${REST}/api/v2/mix/market/ticker?symbol=${sym}&productType=USDT-FUTURES`)
```

Пример: для BTC запрос должен быть `symbol=BTCUSDT`, а не `symbol=BTCUSDTPERP`.

- [x] Убрать `PERP` из URL на строке 84 — принимается: запрос возвращает непустой `data` для существующей монеты.

#### Баг 2 — `getFundingHistory`, строка 132

Текущий код:
```typescript
const res = await fetch(`${REST}/api/v2/mix/market/history-fund-rate?symbol=${sym}PERP&productType=usdt-futures&pageSize=100`)
```

Ожидаемый результат:
```typescript
const res = await fetch(`${REST}/api/v2/mix/market/history-fund-rate?symbol=${sym}&productType=usdt-futures&pageSize=100`)
```

- [x] Убрать `PERP` из URL на строке 132 — принимается: история фандинга возвращает массив записей, а не пустой `data`.

---

### Phase 2: KuCoin — исправить формат символа фьючерсов (файл: `server/src/exchanges/kucoin.ts`)

**Dependencies:** нет
**Can parallelize:** yes

Корневая проблема: `sym` имеет вид `BTC-USDT` (с дефисом). Добавление `M` даёт `BTC-USDTM`, что неверно. KuCoin Futures ожидает `BTCUSDTM` (без дефиса) или `XBTUSDTM` для BTC.

Вспомогательная функция для получения правильного символа (использовать inline или как локальный helper):
```typescript
const futSym = coin.toUpperCase() === 'BTC' ? 'XBTUSDTM' : `${coin.toUpperCase()}USDTM`
```

Этот паттерн уже корректно применён в `getKlines` строка 202 — использовать его везде.

#### Баг 3 — `checkSymbol`, строка 104

Текущий код:
```typescript
fetch(`${REST_FUTURES}/api/v1/ticker?symbol=${sym}M`)
```
где `sym = BTC-USDT`, что даёт `BTC-USDTM`.

Ожидаемый результат:
```typescript
const futSym = coin.toUpperCase() === 'BTC' ? 'XBTUSDTM' : `${coin.toUpperCase()}USDTM`
// ...
fetch(`${REST_FUTURES}/api/v1/ticker?symbol=${futSym}`)
```

- [x] Добавить `futSym` и использовать его в URL на строке 104 — принимается: запрос возвращает `data !== null` для BTC и других монет.

#### Баг 4 — `subscribePrice` futures ветка, строка 116

Текущий код:
```typescript
const topic = type === 'spot' ? `/market/ticker:${sym}` : `/contractMarket/ticker:${sym}M`
```
где `sym = BTC-USDT`, что даёт topic `/contractMarket/ticker:BTC-USDTM`.

Ожидаемый результат:
```typescript
const futSym = coin.toUpperCase() === 'BTC' ? 'XBTUSDTM' : `${coin.toUpperCase()}USDTM`
const topic = type === 'spot' ? `/market/ticker:${sym}` : `/contractMarket/ticker:${futSym}`
```

- [x] Вычислить `futSym` и использовать в futures-ветке topic строки 116 — принимается: WS-подписка получает bid/ask обновления.

#### Баг 5 — `subscribeFunding`, строка 142

Текущий код:
```typescript
const res = await fetch(`${REST_FUTURES}/api/v1/funding-rate/${sym}M/current`)
```
где `sym = BTC-USDT`, что даёт URL с `BTC-USDTM`.

Ожидаемый результат:
```typescript
const futSym = coin.toUpperCase() === 'BTC' ? 'XBTUSDTM' : `${coin.toUpperCase()}USDTM`
const res = await fetch(`${REST_FUTURES}/api/v1/funding-rate/${futSym}/current`)
```

Примечание: `coin` не является параметром внутреннего `poll()`, но доступен через замыкание из `subscribeFunding(coin: string, callback)`.

- [x] Вычислить `futSym` в теле `subscribeFunding` (до `poll`) и использовать в URL строки 142 — принимается: polling возвращает `data.value` (ставку фандинга).

#### Баг 6 — `getFundingHistory`, строка 168

Текущий код:
```typescript
const res = await fetch(`${REST_FUTURES}/api/v1/contract/funding-rates?symbol=${sym}M&from=${since * 1000}&to=${Date.now()}`)
```
где `sym = BTC-USDT`, что даёт `BTC-USDTM`.

Ожидаемый результат:
```typescript
const futSym = coin.toUpperCase() === 'BTC' ? 'XBTUSDTM' : `${coin.toUpperCase()}USDTM`
const res = await fetch(`${REST_FUTURES}/api/v1/contract/funding-rates?symbol=${futSym}&from=${since * 1000}&to=${Date.now()}`)
```

- [x] Добавить `futSym` и использовать в URL строки 168 — принимается: история фандинга возвращает непустой `dataList`.

---

### Phase 3: Phemex — исправить endpoint истории фандинга (файл: `server/src/exchanges/phemex.ts`)

**Dependencies:** нет
**Can parallelize:** yes

#### Баг 7 — `getFundingHistory`, строка 185

Текущий код:
```typescript
const res = await fetch(`${REST}/api-data/public/data/funding-rate-history?symbol=${sym}&limit=100`)
```
где `sym = BTCUSDT`. Phemex REST API для истории ставок фандинга USDT-perp ожидает формат `.BTCUSDTFR8H`.

Ожидаемый результат:
```typescript
const frSym = `.${coin.toUpperCase()}USDTFR8H`
const res = await fetch(`${REST}/api-data/public/data/funding-rate-history?symbol=${frSym}&limit=100`)
```

- [x] Вычислить `frSym` и использовать в URL строки 185 — принимается: `data.rows` содержит массив записей с `[timestamp_ms, ?, rate]`.

---

### Phase 4: Cache TTL (файл: `server/src/routes/symbols.ts`)

**Dependencies:** нет
**Can parallelize:** yes

#### Баг 8 — `CACHE_TTL_MS`, строка 8

Текущий код:
```typescript
const CACHE_TTL_MS = 60 * 60 * 1000 // 1 hour
```

Ожидаемый результат:
```typescript
const CACHE_TTL_MS = 2 * 60 * 1000 // 2 minutes
```

- [x] Изменить значение `CACHE_TTL_MS` на строке 8 — принимается: повторный запрос той же монеты через 2+ минуты делает новый API-вызов, а не возвращает кэш.

---

## Edge Cases

| Случай | Ожидаемое поведение |
| --- | --- |
| KuCoin: монета не BTC, например ETH | `futSym = ETHUSDTM` — без дефиса, без специального кейса |
| KuCoin: монета BTC | `futSym = XBTUSDTM` — специальный кейс как в `getKlines` строка 202 |
| Bitget: монета с нестандартным именем | `sym = ${coin.toUpperCase()}USDT` без изменений, только убираем `PERP` |
| Phemex: монета ETH | `frSym = .ETHUSDTFR8H` |
| Кэш: запрос той же монеты до истечения 2 мин | Возвращается кэшированный результат (без изменений в логике) |
| Кэш: сервер перезапущен | Кэш очищается (in-memory Map), первый запрос идёт на биржи |

## Risk Scenarios

| Сценарий | Максимальные потери | Митигация |
| --- | --- | --- |
| Phemex `frSym` формат неверен — API возвращает 404 | `getFundingHistory` возвращает `[]`, история не показывается в UI | `catch` уже есть, вернёт `[]` без краша |
| KuCoin `futSym` неверен для редкой монеты | `checkSymbol` вернёт `futures: false`, монета не будет доступна как futures | Безопасный фолбэк, не критично |
| Cache TTL 2 мин увеличивает нагрузку | При частых проверках — до 30 API-запросов в час вместо 1 | Допустимо, `checkWithTimeout` имеет 8s timeout |

## Rules to Enforce

1. `rules/architecture/CODE_STYLE.md` — TypeScript: no `any` введённых переменных, строгие типы (здесь не вводятся новые переменные с типом `any`)
2. `rules/architecture/ERROR_HANDLING.md` — `catch` блоки уже присутствуют во всех методах, не трогать

## NOT in Scope

- Изменение интерфейса `ExchangeAdapter`
- Добавление новых методов или параметров
- Изменение логики WebSocket reconnect
- Изменение логики расчёта funding rate (rate parsing, scaling)
- Изменение других бирж (Binance, Bybit, OKX и т.д.)
- Добавление тестов (отдельная задача)
- Изменение TTL для других кэшей в системе
