# Task: Fix Funding Rate Data -- KuCoin/Phemex symbol bugs, nextFundingTime, intervalHours, DB storage, predicted rate removal

**Created:** 2026-03-25
**Updated:** 2026-03-25 (v2 -- добавлены критические баги symbol format для KuCoin и Phemex из реального API тестирования)
**Status:** AWAITING_REVIEW
**Complexity:** HIGH
**Estimated files:** 0 new, 4 modified, 1 deleted
**Execution mode:** single (phases sequential)

## Objective

Исправить полностью сломанные funding rate данные для KuCoin и Phemex. Реальное API тестирование показало что проблемы гораздо глубже чем только `nextFundingTime`: символы формируются неправильно, из-за чего API возвращает ошибки, а `catch {}` молча проглатывает их. В результате с KuCoin НИКОГДА не приходят funding rates, а с Phemex `getFundingHistory` всегда возвращает пустой массив. Плюс: WS-тики загрязняют DB, `intervalHours` считается по мусорным данным, predicted rate label в UI.

**Пример проблемы (KuCoin):** Пользователь мониторит ETH на KuCoin. Адаптер отправляет запрос `/api/v1/funding-rate/ETH-USDTM/current` (с дефисом). API возвращает `{"msg":"funding rate is not supported","code":"415000"}`. Правильный формат: `ETHUSDTM` (без дефиса). Для BTC ещё сложнее: нужен `XBTUSDTM`, не `BTCUSDTM`. Ошибка проглатывается `catch {}`, пользователь не видит никаких данных funding rate от KuCoin.

**Пример проблемы (Phemex getFundingHistory):** Пользователь мониторит BTC на Phemex. Адаптер отправляет `symbol=BTCUSDT`, API возвращает `{"rows":[]}` (пусто). Правильный формат: `symbol=.BTCUSDTFR8H`. При правильном запросе API возвращает объекты `{fundingRate, fundingTime, intervalSeconds}`, а адаптер парсит как массивы `d[0]`, `d[2]`. Двойной баг: неправильный символ + неправильный парсинг ответа.

**Пример проблемы (Phemex intervalSeconds):** ONT на Phemex имеет `intervalSeconds: 14400` (4 часа!), хотя символ API называется `.ONTUSDTFR8H`. Hardcoded `28800` (8h) неправильен. API возвращает реальный interval, его нужно использовать.

## Architecture Decisions

1. **KuCoin: исправить формат символа для funding-методов** -- Текущий формат `${coin}-USDTM` с дефисом (строка 142, 168) дает 415000 ошибку. Правильный формат: `${coin}USDTM` (без дефиса). Специальный случай: BTC --> `XBTUSDTM` (KuCoin использует XBT для Bitcoin). Паттерн BTC-->XBT уже реализован в `getKlines` (строка 202), нужно применить тот же подход в `subscribeFunding` и `getFundingHistory`. Дополнительно: парсить `fundingTime` и `granularity` из response для получения реального nextFundingTime и interval.

2. **KuCoin getFundingHistory: исправить парсинг response** -- Текущий код ожидает `data.data.dataList` (строка 170), но реальный API возвращает `data.data` как массив напрямую: `{"code":"200000","data":[{"symbol":"ETHUSDTM","fundingRate":3.1e-05,"timepoint":1774396800000}]}`. Нужно парсить `data.data` как массив объектов.

3. **Phemex getFundingHistory: исправить формат символа И парсинг** -- Текущий формат `symbol=BTCUSDT` (строка 185) возвращает пустые rows. Правильный формат: `symbol=.BTCUSDTFR8H` (паттерн: `.${coin}USDTFR8H`). Ответ содержит объекты `{symbol, fundingRate, fundingTime, intervalSeconds}`, а не массивы. `fundingRate` -- это строка (не scaled integer). `intervalSeconds` -- реальный interval (может быть 14400 для 4h или 28800 для 8h).

4. **Phemex subscribeFunding: получить nextFundingTime и interval из REST** -- WS канал `perp_market24h_pack_p` не содержит `nextFundingTime`. Решение: при первом вызове `subscribeFunding` для каждого символа сделать один REST call к funding history (уже исправленный в пункте 3), получить `fundingTime` + `intervalSeconds` из последней записи, вычислить `nextFundingTime`. Кэшировать и обновлять при переходе через settlement boundary.

5. **DB: прекратить запись WS-тиков в `funding_history`** -- Каждый WS callback пишет в DB с `timestamp = now` (строки 196-199 websocket.ts). Это создает тысячи записей с интервалом 3-5 секунд, что ломает `detectIntervalHours`. Решение: WS-данные только для live broadcast клиентам. Историю загружать через `getFundingHistory()` (REST).

6. **Predicted rate: удалить полностью** -- Удалить таск-файл `tasks/2026-03-24-predicted-funding-rate.md`. Удалить `"predicted"` label из FundingChart (строка 198).

7. **Не менять `FundingUpdate` interface** -- `{ rate: number; nextTime: number }` остается как есть. Все адаптеры уже его используют.

8. **Вынести `loadFundingHistoryFromExchange` из `setup.ts`** -- Функция нужна и в `setup.ts` (при PUT), и в `websocket.ts` (для периодического обновления). Экспортировать из `setup.ts`.

## Data Sources

| Value | Source | Where used |
| ----- | ------ | ---------- |
| nextFundingTime (Binance) | WS `markPriceUpdate` field `T` | subscribeFunding callback, уже корректно |
| nextFundingTime (Bybit) | WS `tickers` field `nextFundingTime` | subscribeFunding callback, уже корректно |
| nextFundingTime (OKX) | WS `funding-rate` field `fundingTime` | subscribeFunding callback, уже корректно |
| nextFundingTime (BingX) | REST poller `premiumIndex` field `nextFundingTime` | subscribeFunding callback, уже корректно |
| nextFundingTime (Gate) | WS `futures.tickers` field `funding_next_apply` | subscribeFunding callback, уже корректно (с fallback) |
| nextFundingTime (MEXC) | WS `push.funding.rate` field `nextSettleTime` | subscribeFunding callback, уже корректно (с fallback) |
| nextFundingTime (Bitget) | WS `funding-rate` field `nextSettleTime` | subscribeFunding callback, уже корректно (с fallback) |
| nextFundingTime (KuCoin) | REST `/api/v1/funding-rate/{symbol}/current` field `fundingTime` (ms) | **СЛОМАНО**: неправильный формат символа, fundingTime игнорируется |
| granularity (KuCoin) | REST `/api/v1/funding-rate/{symbol}/current` field `granularity` (ms) | **НЕ ИСПОЛЬЗУЕТСЯ**: можно использовать как interval |
| nextFundingTime (Phemex) | Вычисляется: REST `.{COIN}USDTFR8H` history --> `fundingTime` + `intervalSeconds` | **СЛОМАНО**: неправильный формат символа, неправильный парсинг |
| intervalSeconds (Phemex) | REST funding-rate-history field `intervalSeconds` | **НЕ ИСПОЛЬЗУЕТСЯ**: API возвращает реальный interval (может быть 4h или 8h) |
| Funding history (KuCoin) | REST `/api/v1/contract/funding-rates?symbol={sym}` | **СЛОМАНО**: формат символа + парсинг dataList |
| Funding history (Phemex) | REST `/api-data/public/data/funding-rate-history?symbol=.{COIN}USDTFR8H` | **СЛОМАНО**: формат символа + парсинг (объекты, не массивы) |
| intervalHours | Вычисляется из DB `funding_history` | setup.ts GET, websocket.ts funding callback |

## Files to Create

Нет новых файлов.

## Files to Modify

| # | File | What changes | Risk |
| --- | ---- | ------------ | ---- |
| 1 | `server/src/exchanges/kucoin.ts` | (a) Исправить формат символа в `subscribeFunding`: `ETH-USDTM` --> `ETHUSDTM`, `BTC` --> `XBTUSDTM`. (b) Парсить `fundingTime` и `granularity` из response. (c) Исправить формат символа в `getFundingHistory`: та же трансформация. (d) Исправить парсинг response: `data.data` это массив, не `data.data.dataList`. (e) Заменить bare `catch {}` на логирование. | Medium -- два метода полностью переписываются, но оба сейчас полностью сломаны (не работают вообще), так что регрессия невозможна |
| 2 | `server/src/exchanges/phemex.ts` | (a) Исправить `getFundingHistory`: формат символа `.{COIN}USDTFR8H`, парсинг объектов `{fundingRate, fundingTime, intervalSeconds}` вместо массивов. (b) В `subscribeFunding`: при первом вызове загрузить REST history, получить `intervalSeconds` и `fundingTime`, вычислить `nextFundingTime`. Кэшировать per symbol. (c) В WS callback использовать кэш вместо hardcode `28800`. (d) Заменить bare `catch {}` на логирование. | Medium -- getFundingHistory полностью сломан (всегда пустой), subscribeFunding дает неправильный nextTime. Оба нужно починить. |
| 3 | `server/src/websocket.ts` | (a) Убрать запись WS-тиков в `funding_history` (строки 196-199). (b) Добавить периодическое обновление через REST. (c) Импортировать `loadFundingHistoryFromExchange` из setup.ts. | Medium -- меняется поток данных в DB; нужен periodic refresh чтобы компенсировать |
| 4 | `server/src/routes/setup.ts` | Экспортировать `loadFundingHistoryFromExchange` для использования в websocket.ts. | Low -- добавляется `export` к существующей функции |
| 5 | `client/src/components/FundingChart.tsx` | Удалить строку 198: `<span className="text-xs text-neutral-700">predicted</span>` | None |
| 6 | `tasks/2026-03-24-predicted-funding-rate.md` | **УДАЛИТЬ** файл целиком | None |

**Реально изменяемые файлы: 4 (kucoin.ts, phemex.ts, websocket.ts, setup.ts) + 1 мелкое изменение (FundingChart.tsx) + 1 удаление (predicted task file).**

## Implementation Phases

### Phase 1: Fix KuCoin adapter -- symbol format + response parsing (file: kucoin.ts)

**Dependencies:** none
**Can parallelize:** yes (independent from Phase 2)

#### 1.1 Helper: KuCoin futures symbol formatter

- [x]Создать helper функцию `toKucoinFuturesSym(coin: string): string` в kucoin.ts:
  - `coin.toUpperCase() === 'BTC' ? 'XBTUSDTM' : \`${coin.toUpperCase()}USDTM\``
  - Тот же паттерн что уже используется в `getKlines` (строка 202), но вынесен в переиспользуемую функцию
  - **Acceptance criteria:** Функция существует, BTC --> XBTUSDTM, ETH --> ETHUSDTM, любой другой coin --> {COIN}USDTM.

#### 1.2 Fix subscribeFunding (строки 134-163)

- [x]Заменить формат символа в REST URL (строка 142):
  - Было: `${REST_FUTURES}/api/v1/funding-rate/${sym}M/current` где `sym = "ETH-USDT"` --> URL содержит `ETH-USDTM`
  - Стало: `${REST_FUTURES}/api/v1/funding-rate/${toKucoinFuturesSym(coin)}/current` --> URL содержит `ETHUSDTM`
  - Переменная `sym` (`${coin}-USDT`) больше не используется в subscribeFunding, только `coin`

- [x]Парсить `fundingTime` и `granularity` из response (строка 146):
  - Было: `{ rate: data.data.value, nextTime: Math.ceil(now / 28800) * 28800 }`
  - Стало: `{ rate: data.data.value, nextTime: data.data.fundingTime ? Math.floor(data.data.fundingTime / 1000) : Math.ceil(now / 28800) * 28800 }`
  - `fundingTime` в response -- это ms timestamp следующего settlement
  - `granularity` (ms) можно использовать для валидации, но nextTime из API достаточно

- [x]Заменить bare `catch {}` (строка 149) на `catch (err) { logger.error('[kucoin] subscribeFunding poll error:', err) }`
  - **Acceptance criteria:** KuCoin funding rate успешно получается для ETH, BTC и других монет. `nextTime` -- реальный timestamp от API. Ошибки логируются, не проглатываются.

#### 1.3 Fix getFundingHistory (строки 165-177)

- [x]Заменить формат символа в REST URL (строка 168):
  - Было: `${REST_FUTURES}/api/v1/contract/funding-rates?symbol=${sym}M` где `sym = "ETH-USDT"` --> `ETH-USDTM`
  - Стало: `${REST_FUTURES}/api/v1/contract/funding-rates?symbol=${toKucoinFuturesSym(coin)}&from=${since * 1000}&to=${Date.now()}`

- [x]Исправить парсинг response (строки 170-175):
  - Было: `(data.data?.dataList || []).map(d => ({ timestamp: Math.floor(d.timepoint / 1000), rate: d.value, nextTime: ... + 28800 }))`
  - API возвращает: `{"code":"200000","data":[{"symbol":"ETHUSDTM","fundingRate":3.1e-05,"timepoint":1774396800000}]}`
  - Стало: `(Array.isArray(data.data) ? data.data : []).map(d => ({ timestamp: Math.floor(d.timepoint / 1000), rate: d.fundingRate, nextTime: arr[i+1] ? Math.floor(arr[i+1].timepoint / 1000) : Math.floor(d.timepoint / 1000) + 28800 }))`
  - Ключевые изменения: `data.data` -- это массив (не `data.data.dataList`), поле rate -- `d.fundingRate` (не `d.value`)

- [x]Заменить bare `catch {}` (строка 176) на `catch (err) { logger.error('[kucoin] getFundingHistory error:', err); return [] }`
  - **Acceptance criteria:** `getFundingHistory` для KuCoin возвращает реальные данные. BTC корректно запрашивается как XBTUSDTM. Ответ правильно парсится. Ошибки логируются.

### Phase 2: Fix Phemex adapter -- symbol format + response parsing + nextFundingTime (file: phemex.ts)

**Dependencies:** none
**Can parallelize:** yes (independent from Phase 1)

#### 2.1 Fix getFundingHistory (строки 182-197)

- [x]Исправить формат символа в REST URL (строка 185):
  - Было: `${REST}/api-data/public/data/funding-rate-history?symbol=${sym}&limit=100` где `sym = "BTCUSDT"`
  - Стало: `${REST}/api-data/public/data/funding-rate-history?symbol=.${coin.toUpperCase()}USDTFR8H&limit=100`
  - Паттерн: `.{COIN}USDTFR8H` (точка в начале, FR8H в конце -- это legacy-имя, API возвращает реальный interval)

- [x]Полностью переписать парсинг response (строки 187-195):
  - Было: парсит `data.data?.rows` как массивы `d[0]` (timestamp), `d[2]` (rate), с heuristic для scaled integers
  - API возвращает: `{"rows":[{"symbol":".BTCUSDTFR8H","fundingRate":"-0.00001127","fundingTime":1774396800000,"intervalSeconds":28800}]}`
  - Стало: парсить `data.rows` (НЕ `data.data.rows` -- rows на верхнем уровне response):
    ```
    (data.rows || [])
      .filter(d => Math.floor(d.fundingTime / 1000) >= since)
      .map(d => ({
        timestamp: Math.floor(d.fundingTime / 1000),
        rate: parseFloat(d.fundingRate),
        nextTime: Math.floor(d.fundingTime / 1000) + (d.intervalSeconds || 28800)
      }))
      .sort((a, b) => a.timestamp - b.timestamp)
    ```
  - ВАЖНО: `fundingRate` -- строка (e.g. `"-0.00001127"`), нужен `parseFloat()`
  - ВАЖНО: `fundingTime` -- ms timestamp реального settlement
  - ВАЖНО: `intervalSeconds` -- реальный interval (14400 для 4h, 28800 для 8h)
  - ВАЖНО: response format -- `data.rows`, не `data.data.rows` (rows на верхнем уровне JSON)
  - Убрать heuristic `Math.abs(d[2]) > 1 ? d[2] / 1e8 : d[2]` -- USDT perps возвращают чистые decimals

- [x]Заменить bare `catch {}` (строка 196) на `catch (err) { logger.error('[phemex] getFundingHistory error:', err); return [] }`
  - **Acceptance criteria:** `getFundingHistory` для Phemex возвращает реальные данные. ONT показывает 4h interval (intervalSeconds=14400). BTC показывает 8h interval. Ответ корректно парсится как объекты.

#### 2.2 Fix subscribeFunding -- добавить REST-based nextFundingTime (строки 166-179)

- [x]Добавить кэш funding info per symbol:
  - `const fundingInfoCache = new Map<string, { intervalSec: number; nextTime: number }>()`

- [x]При первом вызове `subscribeFunding` для символа -- загрузить REST history:
  - Вызвать `${REST}/api-data/public/data/funding-rate-history?symbol=.${coin.toUpperCase()}USDTFR8H&limit=5`
  - Из последней записи взять `fundingTime` (ms) и `intervalSeconds`
  - Вычислить `nextFundingTime`:
    - `lastFundingTimeSec = Math.floor(fundingTime / 1000)`
    - `nextTime = lastFundingTimeSec + intervalSeconds`
    - Если `nextTime <= nowSec`, прибавлять `intervalSeconds` пока `nextTime > nowSec`
  - Сохранить в `fundingInfoCache.set(sym, { intervalSec: intervalSeconds, nextTime })`
  - Fallback при ошибке: `{ intervalSec: 28800, nextTime: Math.ceil(now / 28800) * 28800 }`

- [x]В WS callback `perp_market24h_pack_p.update` (строка 94):
  - Было: `const nextTime = Math.ceil(now / 28800) * 28800` (hardcoded 8h)
  - Стало: получить из кэша:
    ```
    const cached = fundingInfoCache.get(sym)
    let nextTime: number
    if (cached) {
      while (cached.nextTime <= now) cached.nextTime += cached.intervalSec
      nextTime = cached.nextTime
    } else {
      nextTime = Math.ceil(now / 28800) * 28800
    }
    ```
  - **Acceptance criteria:** Phemex `nextTime` основан на реальных данных API. ONT показывает 4h countdown. BTC показывает 8h countdown. При отсутствии данных -- fallback на 8h.

### Phase 3: Stop polluting DB with WS ticks + periodic REST refresh (files: websocket.ts, setup.ts)

**Dependencies:** Phase 1 and Phase 2 complete (чтобы getFundingHistory возвращал правильные данные)
**Can parallelize:** no

#### 3.1 Export loadFundingHistoryFromExchange (file: setup.ts)

- [x]Добавить `export` к функции `loadFundingHistoryFromExchange` (строка 86):
  - Было: `async function loadFundingHistoryFromExchange(...)`
  - Стало: `export async function loadFundingHistoryFromExchange(...)`
  - **Acceptance criteria:** Функция импортируема из других модулей.

#### 3.2 Убрать WS-тики из DB + добавить periodic refresh (file: websocket.ts)

- [x]Убрать запись WS-тиков в `funding_history` (строки 194-199 в websocket.ts):
  - Удалить блок:
    ```
    try {
      const now = Math.floor(Date.now() / 1000)
      db.prepare(`INSERT OR REPLACE INTO funding_history ...`).run(exchange, sym, now, update.rate, update.nextTime)
    } catch (err) { ... }
    ```
  - WS callback теперь только: (1) вычисляет intervalHours из существующих DB записей, (2) отправляет данные клиентам

- [x]Добавить периодическое обновление funding history через REST:
  - Импортировать `loadFundingHistoryFromExchange` из `../routes/setup`
  - В функции `subscribeFunding()` (строка 185 websocket.ts), после создания подписки:
    - Сразу вызвать `loadFundingHistoryFromExchange(exchange, coin)` для начальной загрузки
    - Запустить `setInterval(() => loadFundingHistoryFromExchange(exchange, coin), 60 * 60 * 1000)` (каждые 60 минут)
    - Сохранить intervalId в `fundingSubscriptions` Map для cleanup при отписке
  - **Acceptance criteria:** Таблица `funding_history` больше НЕ получает записи каждые 3-5 секунд. Записи добавляются только через REST. `detectIntervalHours` работает с правильными timestamps (кратными часам).

- [x]Убедиться что `detectIntervalHours` получает правильные данные:
  - В DB `funding_history` записи имеют реальные funding settlement timestamps
  - Медиана разниц корректно дает 4h для ONT/Phemex, 8h для BTC/Binance
  - **Acceptance criteria:** `intervalHours` корректно определяется из чистых данных REST history.

### Phase 4: Remove predicted rate + cleanup (files: FundingChart.tsx, predicted task file)

**Dependencies:** none
**Can parallelize:** yes (can be done anytime)

- [x]В `client/src/components/FundingChart.tsx`: удалить строку 198 (`<span className="text-xs text-neutral-700">predicted</span>`)
  - **Acceptance criteria:** Нет упоминания "predicted" в UI.

- [x]Удалить файл `tasks/2026-03-24-predicted-funding-rate.md`
  - **Acceptance criteria:** Файл не существует.

## API Response Reference (из реального тестирования)

### KuCoin `/api/v1/funding-rate/ETHUSDTM/current` (правильный формат)

```json
{
  "code": "200000",
  "data": {
    "symbol": ".ETHUSDTMFPI8H",
    "granularity": 28800000,
    "timePoint": 1774396800000,
    "value": 8e-06,
    "fundingTime": 1774425600000
  }
}
```

- `fundingTime` (ms) = timestamp СЛЕДУЮЩЕГО settlement
- `granularity` (ms) = interval (28800000 = 8h)
- `value` = текущий funding rate
- `timePoint` (ms) = timestamp ПОСЛЕДНЕГО settlement

### KuCoin `/api/v1/funding-rate/ETH-USDTM/current` (неправильный формат -- с дефисом)

```json
{"msg": "funding rate is not supported", "code": "415000"}
```

### KuCoin `/api/v1/contract/funding-rates?symbol=ETHUSDTM` (правильный формат)

```json
{
  "code": "200000",
  "data": [
    {"symbol": "ETHUSDTM", "fundingRate": 3.1e-05, "timepoint": 1774396800000}
  ]
}
```

- `data` -- массив объектов (НЕ `data.dataList`)
- `fundingRate` (не `value`)
- `timepoint` (ms) = settlement timestamp

### Phemex `/api-data/public/data/funding-rate-history?symbol=.BTCUSDTFR8H` (правильный формат)

```json
{
  "rows": [
    {
      "symbol": ".BTCUSDTFR8H",
      "fundingRate": "-0.00001127",
      "fundingTime": 1774396800000,
      "intervalSeconds": 28800
    }
  ]
}
```

- `rows` на верхнем уровне (НЕ `data.rows` и НЕ `data.data.rows`)
- `fundingRate` -- **строка** (не число), нужен `parseFloat()`
- `fundingTime` (ms) = реальное время settlement
- `intervalSeconds` = реальный interval (28800 для 8h, 14400 для 4h)

### Phemex: ONT (4h interval!)

```json
{
  "symbol": ".ONTUSDTFR8H",
  "intervalSeconds": 14400,
  "fundingTime": 1774411200000
}
```

- Несмотря на `FR8H` в имени символа, реальный interval = 14400 секунд (4 часа)
- Это значит что НЕЛЬЗЯ определять interval по имени символа -- только по `intervalSeconds`

### Phemex `/api-data/public/data/funding-rate-history?symbol=BTCUSDT` (неправильный формат)

```json
{"rows": []}
```

## Edge Cases

| Case | Expected behavior |
| ---- | ----------------- |
| KuCoin: BTC coin | Символ трансформируется в `XBTUSDTM` для всех funding-методов (subscribeFunding, getFundingHistory). Паттерн уже работает в getKlines. |
| KuCoin: REST не возвращает `fundingTime` в response | Fallback на `Math.ceil(now / 28800) * 28800` (hardcoded 8h) |
| KuCoin: новый coin не поддерживается API | `catch` логирует ошибку, callback не вызывается, retry через 60 секунд |
| Phemex: `intervalSeconds` = 14400 (4h, как ONT) | `nextFundingTime` вычисляется корректно с 4h шагом. `getFundingHistory` возвращает точки с правильным `nextTime = fundingTime + 14400`. |
| Phemex: REST funding history возвращает 0 записей | Fallback на hardcoded 8h interval для nextFundingTime |
| Phemex: REST funding history недоступен (timeout/error) | Fallback на hardcoded 8h interval, ошибка логируется |
| Phemex: `fundingRate` как строка с минусом `"-0.00001127"` | `parseFloat()` корректно парсит отрицательные значения |
| Переход через settlement boundary (nextTime прошел) | Phemex: `while (nextTime <= now) nextTime += intervalSec`. KuCoin: новый REST poll даст следующий `fundingTime`. |
| DB funding_history пуста (новый setup) | `loadFundingHistoryFromExchange()` заполнит при первой подписке + при PUT /setup. `detectIntervalHours` вернет 8 (default). |
| WS disconnected, нет live updates | Данные в DB сохраняются из последнего REST load. intervalHours корректен. nextTime из кэша. |
| Несколько пользователей мониторят одну пару | `fundingSubscriptions` Map гарантирует одну подписку per exchange+coin. Все клиенты получают одинаковые данные. |
| Phemex меняет interval (4h --> 8h или наоборот) | Periodic REST refresh (каждый час) обновит кэш. `intervalSeconds` из API -- source of truth. |

## Risk Scenarios

| Scenario | Max loss | Mitigation |
| -------- | -------- | ---------- |
| nextFundingTime неправильный (отображение) | $0 (display only, не влияет на торговлю) | Fallback на hardcode при ошибке API. UI показывает countdown -- пользователь видит если таймер странный. |
| intervalHours неправильный (отображение) | $0 (display only) | Default 8h при отсутствии данных. detectIntervalHours проверен unit-тестом. |
| Funding history не загружается через REST | $0 (display only, график будет пустой) | Retry через 60 минут. Log ошибки. Пользователь видит пустой график и может перезагрузить. |
| KuCoin/Phemex funding rate НИКОГДА не приходит (текущее состояние!) | $0 (display only, но делает бот бесполезным для этих бирж) | После фикса данные начнут приходить. Ошибки логируются вместо silent catch. |
| Phemex interval кэш устаревает | $0 (display only, таймер будет слегка неточным до следующего refresh) | Обновление при каждом периодическом REST refresh (каждые 60 мин). |

## Rules to Enforce

1. `rules/architecture/CODE_STYLE.md` -- structured logger (logger.error/info), no console.log, max 200 lines per file
2. `rules/trading/exchange-api.md` -- explicit timeouts on REST calls, validate responses, never bare catch
3. `rules/architecture/error-handling.md` -- specific error types, never bare `catch {}`, log with context (exchange, symbol, endpoint)
4. `rules/architecture/project-structure.md` -- file length limits, correct module dependencies

**КРИТИЧЕСКОЕ ПРАВИЛО:** Заменить ВСЕ bare `catch {}` и `catch { return ... }` в kucoin.ts и phemex.ts на `catch (err) { logger.error('...', err); ... }`. Текущие silent catches -- главная причина того что баги были невидимы.

## Testing

- Existing `server/src/funding-utils.test.ts` covers `detectIntervalHours` -- verify it still passes
- Manual test KuCoin: выбрать KuCoin + любую другую биржу для ETH. Проверить: funding rate приходит (раньше не приходил вообще). nextTime -- реальный timestamp, не кратный 28800.
- Manual test KuCoin BTC: выбрать KuCoin для BTC. Проверить: запрос идет к XBTUSDTM, funding rate приходит.
- Manual test Phemex: выбрать Phemex + любую другую биржу. Проверить: funding history загружается (раньше всегда пустая). nextTime и intervalHours корректны.
- Manual test Phemex ONT: выбрать Phemex для ONT. Проверить: intervalHours показывает 4 (не 8). Countdown считает до ближайшего 4h boundary.
- Manual test DB: после 5 минут мониторинга проверить `funding_history` -- не должно быть записей каждые 3-5 секунд.
- Check server logs: ошибки API видны в логах (больше не проглатываются catch {}).

## NOT in Scope

- Predicted funding rate (удаляется, не реализуется)
- Изменение схемы БД (таблицы остаются как есть)
- Aster adapter (заглушка, не затрагивается)
- Автоматическая торговля на основе funding rate данных
- Binance/Bybit/OKX/BingX/Gate/MEXC/Bitget adapters (уже корректно получают nextFundingTime)
- Client-side вычисление intervalHours (уже перенесено на сервер в предыдущем таске)
- KuCoin spot symbol format (spot использует `ETH-USDT` с дефисом -- это корректно для spot API)
- KuCoin checkSymbol / subscribePrice / getKlines (уже работают, не затрагиваются)
