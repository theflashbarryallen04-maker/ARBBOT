# Research: Bybit V5 & Phemex API — Критические нюансы для арбитражного бота
**Date:** 2026-03-21
**Type:** API
**Status:** VERIFIED

## Executive Summary
- Bybit cancel_order — асинхронный: API возвращает OK немедленно, отмена не гарантирована
- Bybit fetch_positions возвращает deprecated поле `tradeMode=0` — margin mode нужно брать из `/v5/account/info`
- Phemex USDT perpetual в ccxt имеет незакрытые баги: edit_order не меняет size, set_leverage падает с `TE_ERR_INCONSISTENT_POS_MODE`

---

## Bybit V5 (linear/USDT perpetual)

### 1. Коды ошибок
| Сценарий | Код | Сообщение |
|---|---|---|
| Insufficient margin (общий) | `110007` | Available balance is insufficient |
| Insufficient margin (конкретный) | `110012` | Insufficient available balance |
| Insufficient margin (добавление) | `110014` | Insufficient available balance to add additional margin |
| Расчётный недостаток маржи | `110006` | Assets estimated unable to cover position margin |
| Invalid amount (qty→0 после округления) | `110017` | orderQty will be truncated to zero |
| Invalid amount (ниже min) | `170140` | Order value exceeded lower limit |
| Rate limit (API-уровень) | `10006` | Too many visits. Exceeded the API Rate Limit |
| Rate limit (IP-уровень) | `10018` | Exceeded the IP Rate Limit |
| Rate limit (HTTP) | `429` | System level frequency protection |

Источник: https://bybit-exchange.github.io/docs/v5/error

### 2. cancel_order — АСИНХРОННЫЙ
**Официальная документация:** "This request is asynchronous — the acknowledgement indicates the request was accepted, NOT that cancellation is complete. Use WebSocket to confirm order status."

Ответ содержит только `orderId` и `retCode: 0`. Статус ордера после этого ещё не `Cancelled`.

**Риск для бота:** если после cancel_order сразу читать статус ордера через REST — можно получить `PartiallyFilled` или `New` и ошибочно думать, что ордер не отменён.

Источник: https://bybit-exchange.github.io/docs/v5/order/cancel-order

### 3. fetch_order — лимит истории
- Через `/v5/order/realtime` (активные): последние 500 закрытых ордеров в кэше, кэш сбрасывается при перезапуске сервиса
- Через `/v5/order/history`: до **2 лет** истории, но только ордера с исполнением (filled/partially filled) старше 7 дней; отменённые/отклонённые — только за последние 24 часа
- Постраничная выборка: max 50 ордеров на страницу (параметр `cursor`)

**Риск:** `fetch_order(id)` для несуществующего или очень старого ордера в ccxt ранее возвращал пустой объект вместо `OrderNotFound` (исправлено в PR #23962).

Источник: https://bybit-exchange.github.io/docs/v5/order/order-list, https://github.com/ccxt/ccxt/issues/23957

### 4. Margin mode в fetch_positions
**Поле `tradeMode` — УСТАРЕЛО.** Документация явно указывает: "Deprecated, always returns `0`, check Get Account Info to know the margin mode."

Актуальный способ: `GET /v5/account/info` → поле **`marginMode`**
Значения: `ISOLATED_MARGIN` | `REGULAR_MARGIN` | `PORTFOLIO_MARGIN`

**Риск:** если код читает `tradeMode` из позиции для определения режима маржи — он всегда получит `0` и не узнает реальный режим.

Источник: https://bybit-exchange.github.io/docs/v5/account/account-info

---

## Phemex (USDT perpetual, g-* endpoints)

### 1. Коды ошибок
| Сценарий | Код | Сообщение |
|---|---|---|
| Insufficient margin | `11001` | TE_NO_ENOUGH_AVAILABLE_BALANCE |
| Qty too small | `11058` | TE_QTY_TOO_SMALL |
| Qty too large | `11056` | TE_QTY_TOO_LARGE |
| Position mode mismatch | `TE_ERR_INCONSISTENT_POS_MODE` | (строковый код, не числовой) |
| Rate limit | HTTP `429` + заголовок `X-RateLimit-Retry-After-CONTRACT` |

Источник: https://github.com/phemex/phemex-api-docs/blob/master/TradingErrorCode.md

### 2. cancel_order — не задокументировано явно
Endpoint: `DELETE /g-orders/cancel?orderID=<id>&posSide=<side>&symbol=<symbol>`
Ответ содержит `transactTimeNs` — время транзакции. Документация **не объявляет явно async/sync**.

Контекст из ccxt issue #17835: были баги с отменой USDT ордеров — ccxt не передавал обязательный параметр `posSide` для USDT perpetual. Это обязательный параметр для g-endpoints.

**Риск:** при вызове cancel без `posSide` ордер не отменяется и ошибка может быть неочевидной.

Источник: https://github.com/phemex/phemex-api-docs/blob/master/Public-Hedged-Perpetual-API.md

### 3. Margin mode в fetch_positions
Для USDT perpetual (hedged/g-endpoints): в positions response нет отдельного поля `marginMode`. Режим определяется через **знак поля `leverageEr`**:
- `leverageEr <= 0` → cross margin mode
- `leverageEr > 0` → isolated margin mode

**Риск:** нет явного enum-поля — нужно интерпретировать число.

Источник: https://phemex-docs.github.io/

### 4. Funding rate endpoint для USDT perpetual
```
GET /exchange/public/data/funding-rate-history?symbol=<symbol>&start=<start>&end=<end>&limit=<limit>
```
- `symbol` — например `.BTCFR8H` (funding rate symbol, не торговый)
- `limit` — default 100, max 100
- Исторические данные до аккаунтовых funding fees: `GET /api-data/futures/funding-fees?symbol=<symbol>`

Источник: https://phemex-docs.github.io/#query-real-funding-rates

---

## CCXT Известные баги (актуальные)

### Phemex USDT perpetual
| Issue | Статус | Суть |
|---|---|---|
| #18624 | Закрыт | `createOrder` для SOL/USDT:USDT, XRP/USDT:USDT падал с `TE_ERR_INCONSISTENT_POS_MODE`. Решение: явно вызывать `set_position_mode()` перед ордером |
| #20910 | [ОТКРЫТ] | `edit_order` для USDT контрактов не меняет size — поле `orderQtyRq` не маппится, вместо него используется `baseQtyEV` |
| #22478 | Закрыт | Формула размера контракта для USDT != USD: не умножать на 1000 |

### Bybit V5
| Issue | Статус | Суть |
|---|---|---|
| #21625 | Закрыт | `fetch_positions` возвращает max 20 позиций по умолчанию. Fix: `params={'limit': 200}` |
| #24159 | Закрыт | `fetch_positions` без symbol возвращает только USDT, не USDC. Fix: `params={'settleCoin': 'USDC'}` |
| #23957 | Закрыт | `fetch_order` с несуществующим ID возвращал пустой объект вместо `OrderNotFound` (исправлено в PR #23962) |
| #27503 | [ОТКРЫТ] | `create_order` с TP/SL параметрами падает `retCode:10001` на Unified account |

Источники: https://github.com/ccxt/ccxt/issues/20910, https://github.com/ccxt/ccxt/issues/27503

---

## Risks & Limitations
- Синхронность cancel_order у Phemex официально не задокументирована — нужно тестировать
- Коды ошибок Phemex для `invalid amount=0` не найдены явно (возможно возвращается `TE_QTY_TOO_SMALL`)
- Данные актуальны на 2026-03-21; API документация меняется без уведомления

## Sources
- https://bybit-exchange.github.io/docs/v5/error
- https://bybit-exchange.github.io/docs/v5/order/cancel-order
- https://bybit-exchange.github.io/docs/v5/order/order-list
- https://bybit-exchange.github.io/docs/v5/account/account-info
- https://github.com/phemex/phemex-api-docs/blob/master/TradingErrorCode.md
- https://github.com/phemex/phemex-api-docs/blob/master/Public-Hedged-Perpetual-API.md
- https://phemex-docs.github.io/#query-real-funding-rates
- https://github.com/ccxt/ccxt/issues/18624
- https://github.com/ccxt/ccxt/issues/20910
- https://github.com/ccxt/ccxt/issues/21625
- https://github.com/ccxt/ccxt/issues/23957
- https://github.com/ccxt/ccxt/issues/24159
- https://github.com/ccxt/ccxt/issues/27503
