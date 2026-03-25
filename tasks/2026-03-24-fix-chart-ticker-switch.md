# Task: Fix charts not updating on ticker (symbol) change + add klines to remaining exchanges

**Created:** 2026-03-24
**Status:** AWAITING_REVIEW
**Complexity:** MEDIUM
**Estimated files:** 6 modified, 0 new
**Execution mode:** single (sequential phases due to dependencies)

## Objective

При смене тикера (монеты) в SetupPanel графики SpreadChart и FundingChart не перерисовываются -- продолжают показывать данные старой монеты. Спиннер "Loading history" не появляется. Причина: race condition в `handleSetupChange` -- данные очищаются, но затем перезатираются ответом `api.getSetup()`, который возвращает СТАРЫЕ данные (backfill еще не завершен). Также 6 из 10 бирж не имеют `getKlines`, из-за чего backfill для этих бирж молча пропускается (нет истории = пустые графики).

## User Context

**Как пользователь работает с ботом:**
- Вводит тикер, выбирает биржи, нажимает "Start Monitoring" -- чистый мониторинг спредов.
- **EntryPanel активно используется:** пользователь вводит цены входа, подтверждает позицию, и далее следит по графику за спредом для определения момента выхода из позиции. Графики -- основной инструмент принятия решений по выходу.
- Каждая вкладка браузера = одна пара. Для нескольких пар открываются несколько вкладок.
- Сайт используется как на ПК, так и на мобильном телефоне. Sidebar с SetupPanel и EntryPanel должен корректно работать на мобильных экранах (текущий layout с фиксированной шириной 288px может быть проблемой на маленьких экранах, но это OUT OF SCOPE для данного фикса -- отметить для будущей задачи).
- **Критичность бага:** пользователь не может доверять графикам при смене монеты, а графики -- это его основной инструмент для определения момента выхода из арбитражной позиции. Неверные данные на графике = потенциально неверное решение о выходе.

## Root Cause Analysis

### Конкретный пример бага:

1. Пользователь мониторит MON -- графики показывают spread MON.
2. Пользователь вводит новый тикер, например ETH, нажимает "Start Monitoring".
3. `handleStart()` в SetupPanel вызывает `api.putSetup({coin: 'ETH', ...})` и затем `onSetupChange({coin: 'ETH', ...})`.
4. В Dashboard `handleSetupChange()` КОРРЕКТНО очищает все массивы (`setEntryHistory([])`, `setFundingA([])` и т.д.) и ставит `setBackfilling(true)`.
5. **НО СРАЗУ ПОСЛЕ** вызывает `api.getSetup()` -- это GET-запрос к серверу.
6. На сервере PUT `/setup` запускает `backfillSpreadHistory(setup)` **асинхронно** (не await). Ответ PUT уже ушел клиенту.
7. GET `/setup` приходит **ДО завершения backfill** -- возвращает СТАРЫЕ spread_history данные от MON (или пустые для новой пары).
8. `loadSetupData(data)` ПЕРЕЗАПИСЫВАЕТ только что очищенные массивы старыми данными MON.
9. Backfill завершается, сервер шлет `backfill_done` по WS.
10. Обработчик `backfill_done` вызывает ЕЩЩЕ РАЗ `api.getSetup()` и `loadSetupData()` -- но к этому моменту spread_history может содержать смесь старых и новых данных (старые не удаляются при смене монеты, т.к. `setup_id` тот же -- UPSERT).

### Вторичные проблемы:

**Проблема A: При UPSERT setup_id не меняется, а старый spread_history не чистится.**
В `setup.ts` строка 127: `ON CONFLICT(user_id) DO UPDATE SET coin = ...` -- setup_id остается прежним. Старые spread_history записи для этого setup_id не удаляются. Поэтому GET `/setup` вернет spread_history от СТАРОЙ монеты.

**Проблема B: WS callback `handleWsMessage` замкнут на `setup` через `useCallback([setup])`.**
Но `setup` обновляется через `setSetup(prev => ({...prev, ...newSetup}))` -- это корректно мержит новые данные, callback пересоздается. Проблема не здесь.

**Проблема C: Спиннер исчезает слишком рано.**
`setBackfilling(true)` ставится, но тут же `api.getSetup().then(...)` в `handleSetupChange` не проверяет backfill-статус. Если getSetup разрешается до backfill_done, спиннер сбрасывается где-то? Нет, `setBackfilling(false)` только в catch и в `backfill_done`. Но пользователь говорит спиннер ВООБЩЕ не появляется. Причина: `loadSetupData(data)` вызывается в том же `handleSetupChange`, и React batch-обновляет state -- `backfilling=true` и загрузка данных происходят в одном рендере, и если данные сразу есть (старые от MON), то условный рендер `{backfilling && ...}` появляется на кадр, но графики уже заполнены.

**Проблема D: 6 бирж без getKlines.**
MEXC, Phemex, BingX, Bitget, KuCoin, Aster -- не реализовали `getKlines`. В `backfillSpreadHistory()` строка 11: `if (!adapterA?.getKlines || !adapterB?.getKlines) return` -- если хотя бы у одной биржи нет getKlines, backfill молча пропускается. Для этих пар spread-график ВСЕГДА начинает с нуля (только live-данные).

## Architecture Decisions

1. **Удалять старый spread_history при смене монеты** -- При PUT `/setup` если coin или exchange изменились, удалять все spread_history для этого setup_id ПЕРЕД записью нового setup. Это гарантирует что GET `/setup` не вернет старые данные.

2. **НЕ вызывать api.getSetup() в handleSetupChange** -- Вместо этого ждать `backfill_done` через WS и ТОЛЬКО тогда загружать данные. Между putSetup и backfill_done показывать спиннер. Это устраняет race condition полностью.

3. **Добавить getKlines к 5 биржам** (MEXC, Phemex, BingX, Bitget, KuCoin) -- У каждой есть REST API для klines. Aster -- заглушка, пропускаем. Реализация по аналогии с существующими (Binance, Bybit, OKX, Gate).

4. **Fallback: если одна биржа без klines, backfill с одной стороной** -- Не блокировать backfill полностью. Если одна биржа имеет klines а другая нет, можно пропустить (текущее поведение приемлемо). Главное -- 5 новых бирж получат klines.

## Data Flow (fixed)

```
User changes ticker in SetupPanel
  --> handleStart() calls api.putSetup(newSetup)
  --> Server: DELETE spread_history WHERE setup_id = ? [NEW]
  --> Server: UPDATE setups SET coin = ...
  --> Server: start backfill async, send backfill_done when complete
  --> Client: onSetupChange() fires
    --> Clear all chart arrays, set backfilling=true
    --> send({ type: 'subscribe', setupId })
    --> DO NOT call api.getSetup() here [CHANGED]
  --> WS: spread_update / funding_update arrive (live data accumulates)
  --> WS: backfill_done arrives
    --> api.getSetup() loads full history
    --> loadSetupData() populates charts
    --> setBackfilling(false) hides spinner
```

## Files to Modify

| # | File | What changes | Risk |
|---|------|-------------|------|
| 1 | `server/src/routes/setup.ts` | DELETE spread_history before UPSERT when coin/exchange changes. Return setup with setupId in PUT response so client has it. | LOW -- additive SQL. Test: verify old data gone after switch |
| 2 | `client/src/pages/Dashboard.tsx` | Remove `api.getSetup()` from `handleSetupChange()`. Load data ONLY on `backfill_done`. Extract setupId from PUT response (passed via onSetupChange). | MEDIUM -- changes data loading flow. Test: verify spinner shows, data loads after backfill |
| 3 | `client/src/components/SetupPanel.tsx` | Pass setup.id from PUT response to onSetupChange so Dashboard can subscribe. | LOW -- interface change |
| 4 | `server/src/exchanges/mexc.ts` | Add `getKlines()` method. MEXC REST: spot `GET /api/v3/klines`, futures `GET /api/v1/contract/kline/{symbol}` | LOW -- additive |
| 5 | `server/src/exchanges/phemex.ts` | Add `getKlines()` method. Phemex REST: `GET /exchange/public/md/v2/kline?symbol=...&resolution=60&from=...&to=...` | LOW -- additive |
| 6 | `server/src/exchanges/bingx.ts` | Add `getKlines()` method. BingX REST: `GET /openApi/swap/v3/quote/klines?symbol=...&interval=1m&startTime=...&limit=1440` | LOW -- additive |
| 7 | `server/src/exchanges/bitget.ts` | Add `getKlines()` method. Bitget REST: `GET /api/v2/mix/market/candles?symbol=...PERP&productType=USDT-FUTURES&granularity=1m` for futures, `/api/v2/spot/market/candles?symbol=...&granularity=1min` for spot | LOW -- additive |
| 8 | `server/src/exchanges/kucoin.ts` | Add `getKlines()` method. KuCoin REST: spot `GET /api/v1/market/candles?symbol=...&type=1min&startAt=...`, futures `GET /api/v1/kline/query?symbol=...M&granularity=1&from=...` | LOW -- additive |

## Implementation Phases

### Phase 1: Fix server-side data leak (file: 1)

**Dependencies:** none
**Can parallelize:** no (other phases depend on correct server behavior)

- [x] In PUT `/setup` handler, BEFORE the UPSERT: check if existing setup has different `coin` OR different `exchange_a` OR different `exchange_b`. If so, DELETE all `spread_history WHERE setup_id = ?` for that setup.
- [x] Ensure PUT response includes the `setup.id` field (it already does -- `res.json(setup)` returns full row).
- [x] Acceptance: after PUT with new coin, GET `/setup` returns empty `spreadHistory` array.

### Phase 2: Fix client-side race condition (files: 2, 3)

**Dependencies:** Phase 1
**Can parallelize:** no

- [x] In `SetupPanel.handleStart()`: read the response from `api.putSetup()` (it returns the setup object). Pass `setup.id` into `onSetupChange` callback alongside coin/exchange fields.
- [x] In `Dashboard.handleSetupChange()`:
  - Remove the `api.getSetup()` call entirely.
  - After clearing state, use `setup.id` (from the argument) for `send({ type: 'subscribe', setupId: id })`.
  - Keep `setBackfilling(true)`.
- [x] In `Dashboard.handleWsMessage` for `backfill_done`:
  - Keep existing logic: call `api.getSetup()` then `loadSetupData()` then `setBackfilling(false)`.
  - This is the ONLY place that loads historical data after a switch.
- [x] Acceptance: user switches from MON to ETH -- spinner appears, charts are empty during backfill, charts populate with ETH data after backfill_done. NO MON data visible.

### Phase 3: Add getKlines to remaining exchanges (files: 4-8)

**Dependencies:** none (can be done in parallel with Phase 1-2, but test after Phase 2 merge)
**Can parallelize:** yes (each exchange file is independent)

- [x] `mexc.ts`: implement `getKlines(coin, type, since)`.
  - Futures symbol: `${coin.toUpperCase()}_USDT`, interval param: `Min1`, timestamps в секундах, PAGE=2000
  - Ответ — параллельные массивы: `data.time[i]` + `data.close[i]` — НЕ `data[i].close`
  - 2 страницы для 2 дней
- [x] `phemex.ts`: implement `getKlines(coin, type, since)`.
  - Futures symbol: `${coin.toUpperCase()}USDT`, resolution param: `60` (секунды, не строка `"1m"`)
  - Timestamps: секунды. Индекс close = `row[6]`, open = `row[3]`, time = `row[0]`
  - PAGE=1000, 3 страницы для 2 дней. priceScale=0 для USDT-M → масштабирование не нужно
- [x] `bingx.ts`: implement `getKlines(coin, type, since)`.
  - Futures endpoint: `/openApi/swap/v2/quote/klines` (v2, не v3)
  - Symbol: `toBingxSym(coin)` (функция уже есть), interval: `"1m"`, timestamps: миллисекунды
  - Ответ: объект с полями `{open, close, high, low, time}`, PAGE=1440, 2 страницы
- [x] `bitget.ts`: implement `getKlines(coin, type, since)`.
  - Futures symbol: `${coin.toUpperCase()}USDT` (БЕЗ суффикса PERP), productType: `"usdt-futures"` (lowercase)
  - Timestamps: миллисекунды (строки в query params). Индексы: `[1]`=open, `[2]`=high, `[3]`=low, `[4]`=close
  - PAGE=1000. Для страниц > первой использовать `/history-candles` endpoint
- [x] `kucoin.ts`: implement `getKlines(coin, type, since)`.
  - **Futures symbol маппинг:** `coin === 'BTC' ? 'XBTUSDTM' : coin.toUpperCase() + 'USDTM'`
  - granularity: `1` (минуты, не секунды). Timestamps: миллисекунды
  - Индексы: `[1]`=open, `[2]`=high, `[3]`=low, `[4]`=close. PAGE=500, 6 страниц — использовать `Promise.all`
  - Spot timestamps в секундах (отличие от futures!)
- [x] Each implementation must: import `KlinePoint` from index, follow pagination pattern from existing exchanges (Binance/Bybit), handle errors gracefully (return `[]`), sort results by time ascending.
- [x] Acceptance: for each new exchange, calling `getKlines('BTC', 'futures', twoDaysAgo)` returns non-empty array. Backfill works for pairs using these exchanges.

## Edge Cases

| Case | Expected behavior |
|------|-------------------|
| User switches ticker while backfill is in progress | Old backfill completes but writes to deleted spread_history (INSERT OR IGNORE silently fails on deleted rows). New backfill starts. Client ignores stale backfill_done (setupId mismatch or simply re-fetches latest). |
| PUT `/setup` returns before DELETE completes | DELETE is synchronous (SQLite). No issue. |
| Backfill_done arrives but WS disconnects before | On reconnect, WS auto-subscribes to saved setup. Client can call api.getSetup() on mount (existing behavior in useEffect[]). |
| Exchange adapter has no getKlines | `backfillSpreadHistory` returns early. Charts start empty, accumulate live data only. No crash. |
| Same coin re-selected (no actual change) | spread_history deleted and re-backfilled. Acceptable cost for simplicity. |
| Backfill fails (exchange API down) | catch block sends `backfill_done` anyway (existing behavior). Spinner disappears. Charts show whatever history exists. |
| User has no setup yet (first time) | No spread_history to delete. Normal flow. |
| Multiple rapid ticker switches | Each PUT deletes old history and starts new backfill. Last `backfill_done` wins. Intermediate data might flash briefly -- acceptable. |

## Risk Scenarios

| Scenario | Max loss | Mitigation |
|----------|----------|------------|
| Stale chart data leads to wrong entry decision | Potential bad trade entry based on wrong pair data | This fix eliminates stale data by deleting old history and waiting for correct backfill |
| Klines API returns wrong data | Incorrect spread history display | Existing validation: only matched timestamps are used. Visual-only -- no trade execution |
| Race condition still exists in edge case | Briefly showing empty chart | Acceptable -- spinner covers the gap |

## API Endpoints for New Klines (reference for Builder)

> Верифицировано исследованием 2026-03-24. Полный отчёт: `research/2026-03-24-klines-api.md`
> Все endpoints публичны — авторизация не нужна.

### MEXC
- Spot: `GET https://api.mexc.com/api/v3/klines?symbol=BTCUSDT&interval=1m&startTime={ms}&limit=1000`
  - Response: `[[openTime, open, high, low, close, volume, ...], ...]` (массив массивов, как Binance)
- Futures: `GET https://contract.mexc.com/api/v1/contract/kline/BTC_USDT?interval=Min1&start={sec}&end={sec}`
  - Symbol format: `BTC_USDT` (underscore), интервал: `Min1` (не `1m`)
  - Timestamps: **секунды** (не миллисекунды)
  - Max limit: **2000** свечей за запрос → 2 запроса для 2 дней
  - **ВАЖНО: нестандартный формат ответа — параллельные массивы:**
  - Response: `{success: true, data: {time: [t1,t2,...], open: [o1,o2,...], close: [c1,c2,...], high: [h1,h2,...], low: [l1,l2,...], vol: [v1,...]}}`
  - Для получения i-й свечи: `time=data.time[i]`, `close=data.close[i]` (НЕ `data[i].close`)

### Phemex
- Futures: `GET https://api.phemex.com/exchange/public/md/v2/kline/list?symbol=BTCUSDT&resolution=60&from={sec}&to={sec}`
  - Или last N: `GET /exchange/public/md/v2/kline/last?symbol=BTCUSDT&resolution=60&limit=1000`
  - Symbol format: `BTCUSDT` (для USDT-M perp)
  - resolution: **секунды** — `60` (1m), `300` (5m), `3600` (1h)
  - Timestamps: **секунды**
  - Max limit: **1000** → 3 запроса для 2 дней
  - Response: `{code: 0, data: {rows: [[ts, interval, last_close, open, high, low, close, volume, turnover], ...]}}`
  - **Индексы:** `[0]`=timestamp(сек), `[3]`=open, `[4]`=high, `[5]`=low, `[6]`=close, `[7]`=volume
  - Для USDT-M контрактов priceScale=0 — цены нормальные, масштабирование не нужно

### BingX
- Futures: `GET https://open-api.bingx.com/openApi/swap/v2/quote/klines?symbol=BTC-USDT&interval=1m&startTime={ms}&endTime={ms}&limit=1440`
  - Symbol format: `BTC-USDT` (с дефисом). Функция `toBingxSym()` уже есть в коде.
  - Timestamps: **миллисекунды**
  - Max limit: **1440** свечей → 2 запроса для 2 дней
  - Response: `{code: 0, data: [{open, close, high, low, volume, time}, ...]}`
  - Поля — строки, `time` в миллисекундах
- Spot: `GET https://open-api.bingx.com/openApi/spot/v2/market/kline?symbol=BTC-USDT&interval=1m&startTime={ms}&limit=1000`

### Bitget
- Futures: `GET https://api.bitget.com/api/v2/mix/market/candles?symbol=BTCUSDT&productType=usdt-futures&granularity=1m&startTime={ms}&endTime={ms}&limit=1000`
  - Symbol format: `BTCUSDT` (БЕЗ суффикса PERP), productType: `usdt-futures` (lowercase)
  - Timestamps: **миллисекунды** (строки в параметрах)
  - Max limit: **1000** → 3 запроса для 2 дней
  - Response: `{code: "00000", data: [[ts_ms, open, high, low, close, volume, quoteVol, usdtVol], ...]}`
  - **Индексы:** `[0]`=timestamp(мс), `[1]`=open, `[2]`=high, `[3]`=low, `[4]`=close
  - **Для данных старше ~1000 свечей использовать:** `GET /api/v2/mix/market/history-candles` (те же параметры)
- Spot: `GET https://api.bitget.com/api/v2/spot/market/candles?symbol=BTCUSDT&granularity=1min&startTime={ms}&endTime={ms}&limit=1000`

### KuCoin
- Futures: `GET https://api-futures.kucoin.com/api/v1/kline/query?symbol=XBTUSDTM&granularity=1&from={ms}&to={ms}`
  - **КРИТИЧНО: BTC → XBT**: символ для BTC futures — `XBTUSDTM` (не BTCUSDTM!)
  - Маппинг: `coin === 'BTC' ? 'XBTUSDTM' : coin.toUpperCase() + 'USDTM'`
  - granularity: **минуты** — `1` (1m), `5` (5m), `60` (1h)
  - Timestamps: **миллисекунды**
  - Max limit: **500** → 6 запросов для 2 дней (использовать `Promise.all` для параллельности)
  - Response: `{code: "200000", data: [[ts_ms, open, high, low, close, volume, turnover], ...]}`
  - **Индексы:** `[0]`=timestamp(мс), `[1]`=open, `[2]`=high, `[3]`=low, `[4]`=close
- Spot: `GET https://api.kucoin.com/api/v1/market/candles?type=1min&symbol=BTC-USDT&startAt={sec}&endAt={sec}`
  - Spot timestamps: **секунды** (в отличие от futures!)

## Rules to Enforce

1. `rules/architecture/error-handling.md` -- каждый новый getKlines должен обрабатывать ошибки (timeout, rate limit), возвращать `[]` при ошибке, не крашить процесс
2. `rules/architecture/code-style.md` -- max 200 lines per file, async/await для API-вызовов, type annotations
3. `rules/trading/exchange-api.md` -- таймауты на fetch, User-Agent заголовки, логирование ошибок

## NOT in Scope

- Система алертов (порог спреда -> Telegram-уведомление) -- отдельная задача `tasks/2026-03-24-telegram-alerts.md` со статусом BACKLOG
- Реализация Aster adapter (заглушка, нет документации API)
- Фикс EntryPanel / Confirm Entry (пользователь не проверял, графики были сломаны)
- Оптимизация размера spread_history (уже есть 2-day cleanup)
- Добавление getFundingHistory к биржам которые его не имеют (все 10 уже имеют)
- Мобильная адаптация sidebar (288px фиксированная ширина -- отдельная задача)
- Admin-панель (статистика пользователей, подписки) -- отдельная задача в будущем
