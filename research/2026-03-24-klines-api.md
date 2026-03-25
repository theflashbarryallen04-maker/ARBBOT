# Research: REST API Endpoints для Klines/OHLCV на Perpetual Futures

**Дата:** 2026-03-24
**Тип:** API
**Статус:** VERIFIED

## Executive Summary

- Все 5 бирж (MEXC, Phemex, BingX, Bitget, KuCoin) предоставляют публичные (без авторизации) REST endpoints для получения klines perpetual futures
- Для 2 дней данных (2880 минутных свечей) потребуется пагинация на KuCoin (max 500/запрос) и BingX (max 1440/запрос). MEXC (max 2000), Phemex (max 1000), Bitget (max 1000) покрывают 2880 свечей за 2-3 запроса
- Формат символов отличается: MEXC использует `BTC_USDT`, BingX -- `BTC-USDT`, KuCoin -- `XBTUSDTM`, остальные -- `BTCUSDT`
- У Phemex цены в klines уже в нормальном формате (priceScale=0 для USDT-M контрактов), НО нужно делить volume/turnover на scale для inverse контрактов
- Все 5 бирж поддерживаются в CCXT с `fetchOHLCV` для swap/linear контрактов

## Methodology

1. Поиск официальной API-документации каждой биржи через WebSearch
2. Загрузка и анализ документации через WebFetch (GitHub repos, official docs)
3. Анализ существующего кода проекта (server/src/exchanges/*.ts) для понимания текущих паттернов
4. Кросс-проверка через CCXT-документацию и сторонние SDK (bingx-php, bitget-api)
5. Проверка rate limits и ограничений через официальные анонсы бирж

## Findings

---

### 1. MEXC

**Endpoint:** `GET https://contract.mexc.com/api/v1/contract/kline/{symbol}`

**Параметры:**

| Параметр | Тип | Обязательный | Описание |
|----------|-----|:------------:|----------|
| symbol | path string | Да | Формат: `BTC_USDT` (с подчеркиванием) |
| interval | string | Нет (default: Min1) | `Min1`, `Min5`, `Min15`, `Min30`, `Min60`, `Hour4`, `Hour8`, `Day1`, `Week1`, `Month1` |
| start | long | Нет | Unix timestamp в **секундах** |
| end | long | Нет | Unix timestamp в **секундах** |

**Формат ответа:**

```json
{
  "success": true,
  "code": 0,
  "data": {
    "time": [1609740600],
    "open": [33016.5],
    "close": [33040.5],
    "high": [33094.0],
    "low": [32995.0],
    "vol": [67332.0],
    "amount": [222515.85925]
  }
}
```

**ВАЖНО:** Ответ -- объект с массивами (НЕ массив объектов). Каждый массив -- отдельный field, индексы соответствуют одной свече. Для получения close-цены i-й свечи: `data.close[i]`, время: `data.time[i]`.

| Характеристика | Значение |
|---------------|----------|
| Авторизация | Не требуется |
| Rate limit | 20 запросов / 2 секунды |
| Max свечей за запрос | **2000** |
| Пагинация для 2880 свечей | **2 запроса** (2000 + 880) |
| Base URL | `https://contract.mexc.com` |
| Timestamps | Секунды (вход и выход) |

**Примечание:** В январе 2026 MEXC анонсировала новый домен для futures API. В текущем коде проекта уже используется `https://contract.mexc.com` -- этот домен работает.

---

### 2. Phemex

**Endpoint:** `GET https://api.phemex.com/exchange/public/md/v2/kline/last`

Также доступен endpoint с пагинацией: `GET /exchange/public/md/v2/kline/list?symbol=<symbol>&to=<to>&from=<from>&resolution=<resolution>`

**Параметры (kline/last):**

| Параметр | Тип | Обязательный | Описание |
|----------|-----|:------------:|----------|
| symbol | string | Да | Формат: `BTCUSDT` (для USDT-M perpetual) |
| resolution | integer | Да | Интервал в **секундах**: `60` (1m), `300` (5m), `900` (15m), `1800` (30m), `3600` (1h), `14400` (4h), `86400` (1d) |
| limit | integer | Нет | Max: **1000**. Допустимые значения: 5, 10, 50, 100, 500, 1000 |

**Параметры (kline/list -- с пагинацией):**

| Параметр | Тип | Обязательный | Описание |
|----------|-----|:------------:|----------|
| symbol | string | Да | Формат: `BTCUSDT` |
| resolution | integer | Да | Интервал в секундах |
| from | integer | Да | Unix timestamp в **секундах** |
| to | integer | Да | Unix timestamp в **секундах** |

**Формат ответа:**

```json
{
  "code": 0,
  "msg": "OK",
  "data": {
    "total": -1,
    "rows": [
      [<timestamp>, <interval>, <last_close>, <open>, <high>, <low>, <close>, <volume>, <turnover>]
    ]
  }
}
```

**Индексы массива row:**

| Индекс | Поле | Описание |
|--------|------|----------|
| 0 | timestamp | Unix timestamp в секундах |
| 1 | interval | Интервал свечи (секунды) |
| 2 | last_close | Предыдущая close-цена |
| 3 | open | Цена открытия |
| 4 | high | Максимальная цена |
| 5 | low | Минимальная цена |
| 6 | close | Цена закрытия |
| 7 | volume | Объем |
| 8 | turnover | Оборот |

**ВАЖНО о scaled prices:** Для USDT-M линейных контрактов (BTCUSDT) `priceScale = 0`, цены приходят в нормальном формате. Для inverse-контрактов (BTCUSD) цены масштабированы -- нужно делить на `10^priceScale`. Поскольку проект работает с USDT-M контрактами, дополнительная обработка НЕ требуется.

| Характеристика | Значение |
|---------------|----------|
| Авторизация | Не требуется |
| Rate limit | Общий rate limit API (не документирован отдельно для kline) |
| Max свечей за запрос | **1000** |
| Пагинация для 2880 свечей | **3 запроса** (1000 + 1000 + 880) через kline/last или kline/list |
| Base URL | `https://api.phemex.com` (стандартный) / `https://vapi.phemex.com` (high rate limit) |
| Timestamps | Секунды |

**Рекомендуемый endpoint:** `kline/last` с limit=1000, затем `kline/list` с from/to для оставшихся данных. Либо 3 вызова `kline/list` с разбивкой по временным диапазонам.

---

### 3. BingX

**Endpoint:** `GET https://open-api.bingx.com/openApi/swap/v2/quote/klines`

**Параметры:**

| Параметр | Тип | Обязательный | Описание |
|----------|-----|:------------:|----------|
| symbol | string | Да | Формат: `BTC-USDT` (с дефисом) |
| interval | string | Да | `1m`, `3m`, `5m`, `15m`, `30m`, `1h`, `2h`, `4h`, `6h`, `8h`, `12h`, `1d`, `3d`, `1w`, `1M` |
| limit | integer | Нет | Default: 500, Max: **1440** |
| startTime | long | Нет | Timestamp в **миллисекундах** |
| endTime | long | Нет | Timestamp в **миллисекундах** |

**Формат ответа:**

```json
{
  "code": 0,
  "msg": "",
  "data": [
    {
      "open": "26194.5",
      "close": "26210.5",
      "high": "26210.5",
      "low": "26194.5",
      "volume": "26.26",
      "time": 1695835800000
    }
  ]
}
```

**Поля объекта:**

| Поле | Описание |
|------|----------|
| open | Цена открытия (string) |
| close | Цена закрытия (string) |
| high | Максимальная цена (string) |
| low | Минимальная цена (string) |
| volume | Объем (string) |
| time | Timestamp в миллисекундах |

| Характеристика | Значение |
|---------------|----------|
| Авторизация | Не требуется |
| Rate limit | 500 запросов / 10 секунд (общий IP-лимит для market data) |
| Max свечей за запрос | **1440** |
| Пагинация для 2880 свечей | **2 запроса** (1440 + 1440) |
| Base URL | `https://open-api.bingx.com` |
| Timestamps | Миллисекунды (вход и выход) |

---

### 4. Bitget

**Endpoint (текущие данные):** `GET https://api.bitget.com/api/v2/mix/market/candles`

**Endpoint (исторические данные):** `GET https://api.bitget.com/api/v2/mix/market/history-candles`

**Параметры:**

| Параметр | Тип | Обязательный | Описание |
|----------|-----|:------------:|----------|
| symbol | string | Да | Формат: `BTCUSDT` |
| productType | string | Да | `usdt-futures` (для USDT-M) / `coin-futures` / `usdc-futures` |
| granularity | string | Да | `1m`, `5m`, `15m`, `30m`, `1h`, `4h`, `6h`, `12h`, `1d`, `3d`, `1w`, `1M` |
| limit | string | Нет | Default: 100, Max: **1000** |
| startTime | string | Нет | Timestamp в **миллисекундах** |
| endTime | string | Нет | Timestamp в **миллисекундах** |

**Формат ответа:**

```json
{
  "code": "00000",
  "msg": "success",
  "data": [
    ["1695835800000", "26210.5", "26210.5", "26194.5", "26194.5", "26.26", "687897.63", "687897.63"]
  ]
}
```

**Индексы массива:**

| Индекс | Поле | Описание |
|--------|------|----------|
| 0 | ts | Timestamp в миллисекундах (string) |
| 1 | open | Цена открытия |
| 2 | high | Максимальная цена |
| 3 | low | Минимальная цена |
| 4 | close | Цена закрытия |
| 5 | volume | Объем в базовой валюте |
| 6 | quoteVolume | Объем в quote-валюте |
| 7 | usdtVolume | Объем в USDT |

**Разница между candles и history-candles:**
- `/candles` -- последние данные (до 1000 свечей)
- `/history-candles` -- исторические данные (для получения старых данных за пределами текущего окна)
- Для 1m свечей доступна история за последний месяц

| Характеристика | Значение |
|---------------|----------|
| Авторизация | Не требуется |
| Rate limit | 20 запросов/сек (IP) |
| Max свечей за запрос | **1000** |
| Пагинация для 2880 свечей | **3 запроса** (1000 + 1000 + 880) |
| Base URL | `https://api.bitget.com` |
| Timestamps | Миллисекунды (строки) |

---

### 5. KuCoin (Futures)

**Endpoint:** `GET https://api-futures.kucoin.com/api/v1/kline/query`

**Параметры:**

| Параметр | Тип | Обязательный | Описание |
|----------|-----|:------------:|----------|
| symbol | string | Да | Формат: `XBTUSDTM` (BTC = XBT, суффикс M). Для других: `ETHUSDT M`, `SOLUSDT M` и т.д. |
| granularity | integer | Да | Интервал в **минутах**: `1`, `5`, `15`, `30`, `60`, `120`, `240`, `480`, `720`, `1440`, `10080` |
| from | long | Нет | Timestamp в **миллисекундах** |
| to | long | Нет | Timestamp в **миллисекундах** |

**ВАЖНО о символах KuCoin Futures:**
- BTC -- `XBTUSDTM` (XBT, не BTC!)
- ETH -- `ETHUSDT M` (стандартный формат + M)
- Суффикс `M` обозначает futures-контракт
- Формат: `{COIN}USDTM` (без дефиса, с суффиксом M)

**Формат ответа:**

```json
{
  "code": "200000",
  "data": [
    [1757659080000, 115328.4, 115328.4, 115284.2, 115284.2, 602, 69424.9528]
  ]
}
```

**Индексы массива:**

| Индекс | Поле | Описание |
|--------|------|----------|
| 0 | time | Timestamp в миллисекундах |
| 1 | open | Цена открытия (Entry price) |
| 2 | high | Максимальная цена |
| 3 | low | Минимальная цена |
| 4 | close | Цена закрытия |
| 5 | volume | Объем торгов |
| 6 | turnover | Оборот в quote-валюте |

| Характеристика | Значение |
|---------------|----------|
| Авторизация | Не требуется (публичный endpoint) |
| Rate limit | Weight 3 в Public rate limit pool |
| Max свечей за запрос | **500** |
| Пагинация для 2880 свечей | **6 запросов** (500 * 6 = 3000 >= 2880) |
| Base URL | `https://api-futures.kucoin.com` |
| Timestamps | Миллисекунды (вход и выход) |

---

## Сводная таблица

| Биржа | Endpoint | Symbol format | Interval (1m) | Max limit | Auth | Time format | Запросов для 2 дней |
|-------|----------|---------------|:-------------:|:---------:|:----:|:-----------:|:-------------------:|
| MEXC | `/api/v1/contract/kline/{sym}` | `BTC_USDT` | `Min1` | 2000 | Нет | Секунды | 2 |
| Phemex | `/exchange/public/md/v2/kline/last` | `BTCUSDT` | `60` (секунды) | 1000 | Нет | Секунды | 3 |
| BingX | `/openApi/swap/v2/quote/klines` | `BTC-USDT` | `1m` | 1440 | Нет | Миллисекунды | 2 |
| Bitget | `/api/v2/mix/market/candles` | `BTCUSDT` | `1m` | 1000 | Нет | Миллисекунды | 3 |
| KuCoin | `/api/v1/kline/query` | `XBTUSDTM` | `1` (минуты) | 500 | Нет | Миллисекунды | 6 |

## Сводка по формату символов в проекте

На основе анализа текущего кода (`server/src/exchanges/*.ts`):

| Биржа | Формат для klines | Как собрать из `coin` |
|-------|------------------|----------------------|
| MEXC | `BTC_USDT` | `` `${coin.toUpperCase()}_USDT` `` |
| Phemex | `BTCUSDT` | `` `${coin.toUpperCase()}USDT` `` |
| BingX | `BTC-USDT` | `` `${coin.toUpperCase()}-USDT` `` (функция `toBingxSym()` уже есть) |
| Bitget | `BTCUSDT` | `` `${coin.toUpperCase()}USDT` `` |
| KuCoin | `XBTUSDTM` | Специальная обработка: BTC -> XBT, + суффикс M. `` `${coin === 'BTC' ? 'XBT' : coin.toUpperCase()}USDTM` `` |

## CCXT Поддержка

Все 5 бирж поддерживают `fetchOHLCV` в CCXT для swap/linear контрактов:

| Биржа | CCXT ID | fetchOHLCV | Тип рынка | Примечания |
|-------|---------|:----------:|-----------|------------|
| MEXC | `mexc` | Да | swap, linear | Limit 2000 для swap |
| Phemex | `phemex` | Да | swap | Есть баг с recent data (CCXT issue #8050) |
| BingX | `bingx` | Да | swap | -- |
| Bitget | `bitget` | Да | swap | -- |
| KuCoin | `kucoinfutures` | Да | swap | -- |

**Однако:** проект НЕ использует CCXT для klines -- все реализации написаны как прямые REST-вызовы через `fetch()`. Рекомендуется следовать этому же паттерну для консистентности.

## Паттерн имплементации (на основе Binance)

Текущая реализация Binance (`server/src/exchanges/binance.ts:145-168`) использует следующий паттерн:

1. Принимает `coin`, `type` ('spot'|'futures'), `since` (unix seconds)
2. Формирует `pageStarts` -- массив стартовых timestamp'ов для параллельных запросов
3. Выполняет `Promise.all` для параллельной загрузки всех страниц
4. Парсит результат в `KlinePoint[]` (только `time` и `close`)
5. Возвращает отсортированный массив

Этот же паттерн применим ко всем 5 биржам с адаптацией:
- URL, формат символа
- Формат interval (строка vs число)
- Размер страницы (PAGE)
- Парсинг ответа (разные структуры JSON)
- Формат timestamp (секунды vs миллисекунды)

## Risks & Limitations

1. **MEXC уникальный формат ответа:** Ответ MEXC -- объект с параллельными массивами (`data.time[]`, `data.close[]`), а не массив объектов. Требует особого парсинга
2. **Phemex scaled prices:** Для USDT-M контрактов priceScale=0 (цены нормальные), но если в будущем добавятся inverse-контракты -- потребуется деление на scale
3. **KuCoin BTC -> XBT:** Уникальный маппинг символа BTC на XBT. Нужна специальная обработка
4. **KuCoin max 500:** Самый маленький лимит -- потребуется 6 запросов для 2 дней. При параллельном выполнении это не проблема
5. **BingX rate limit:** 500 req/10s на IP для market data -- при агрессивном polling нескольких пар одновременно можно упереться
6. **MEXC новый домен (январь 2026):** MEXC анонсировала миграцию domain. Текущий `contract.mexc.com` может перестать работать. Нужно мониторить
7. **[НЕ ВЕРИФИЦИРОВАНО]** Точный max limit для BingX (1440) взят из Python SDK, не из официальной документации -- official docs недоступны для парсинга

## Recommendations

**Приоритет 1 (высокий) -- Реализация getKlines для 5 бирж:**

Все endpoints найдены и документированы. Можно реализовать по паттерну Binance. Порядок по простоте реализации:

1. **Bitget** -- самый стандартный формат (массив массивов, как Binance)
2. **BingX** -- стандартный JSON, но с дефисом в символе
3. **Phemex** -- стандартный формат, но resolution в секундах
4. **KuCoin** -- стандартный формат, но маппинг BTC->XBT и маленький PAGE size
5. **MEXC** -- нестандартный формат ответа (параллельные массивы)

**Приоритет 2 (средний) -- Обработка spot-типа:**

Текущий интерфейс `getKlines` поддерживает `type: 'spot' | 'futures'`. Для spot нужны другие endpoints:
- MEXC spot: `https://api.mexc.com/api/v3/klines` (как Binance)
- BingX spot: `/openApi/spot/v2/market/kline`
- Bitget spot: `/api/v2/spot/market/candles`
- KuCoin spot: `https://api.kucoin.com/api/v1/market/candles`
- Phemex spot: `/exchange/public/md/v2/kline/last` (symbol: `sBTCUSDT`)

Пока можно ограничиться только futures, так как основной use case -- сравнение futures-цен.

**Приоритет 3 (низкий) -- Мониторинг MEXC домена:**

Следить за анонсами MEXC о миграции domain с `contract.mexc.com`.

## Sources

### MEXC
- Официальная документация: https://www.mexc.com/api-docs/futures/market-endpoints
- GitHub docs: https://mexcdevelop.github.io/apidocs/contract_v1_en/
- CCXT: https://docs.ccxt.com/exchanges/mexc

### Phemex
- GitHub API docs (Hedged Perpetual): https://github.com/phemex/phemex-api-docs/blob/master/Public-Hedged-Perpetual-API.md
- GitHub API docs (Contract): https://github.com/phemex/phemex-api-docs/blob/master/Public-Contract-API-en.md
- API Reference: https://phemex-docs.github.io/
- CCXT issue #8050 (fetchOHLCV bug): https://github.com/ccxt/ccxt/issues/8050

### BingX
- Официальная документация: https://bingx-api.github.io/docs/
- PHP SDK (endpoint reference): https://github.com/tigusigalpa/bingx-php
- Python SDK (response models): https://bingx-py.readthedocs.io/en/latest/_modules/bingx_py/models/swap/market.html
- Rate limit announcement: https://bingx.com/en/support/articles/31103871611289

### Bitget
- Candlestick Data API: https://www.bitget.com/api-doc/contract/market/Get-Candle-Data
- Historical Candlestick API: https://www.bitget.com/api-doc/contract/market/Get-History-Candle-Data
- Rate limits: https://www.bitget.com/wiki/bitget-api-rate-limits
- TypeScript SDK: https://github.com/tiagosiebler/bitget-api

### KuCoin
- Get Klines (new docs): https://www.kucoin.com/docs-new/rest/futures-trading/market-data/get-klines
- Get Klines (old docs): https://www.kucoin.com/docs/rest/futures-trading/market-data/get-klines
- Rate limits: https://www.kucoin.com/docs-new/rate-limit
