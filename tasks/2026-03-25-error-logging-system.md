# Task: Logging System -- все серверные логи в БД + тосты ошибок на клиенте

**Created:** 2026-03-25
**Status:** AWAITING_REVIEW
**Complexity:** HIGH
**Estimated files:** 5 new, 18 modified
**Execution mode:** single (phases sequential -- server first, then client, then refactor)

## Objective

Добавить полноценную систему логирования: сервер пишет ВСЕ логи (info, warn, error) в таблицу SQLite `server_logs` с ротацией 7 дней. Это включает успешные ответы от бирж (checkSymbol, getFundingHistory, getKlines), ошибки, предупреждения — всё. Клиент показывает только ОШИБКИ пользователю через тост-уведомления (10 секунд, hover останавливает таймер, текст копируется). Админ видит полные логи всех уровней. Дополнительно: рефакторинг всех молчащих catch-блоков на сервере и клиенте.

## Architecture Decisions

1. **SQLite таблица `server_logs` вместо файлового лога** -- БД уже используется в проекте (better-sqlite3), ротация тривиальна через DELETE по timestamp, не нужен logrotate или сторонние зависимости. Таблица хранит ВСЕ уровни: info, warn, error.

2. **Новый WS-тип `error_event` для доставки ОШИБОК конкретному пользователю** -- существующий WebSocket уже стримит spread/funding/price updates. Добавить новый тип сообщения `error_event` с полями `{ type: 'error_event', source: string, message: string, timestamp: number }`. Ошибка отправляется ТОЛЬКО тому пользователю, чьё действие её вызвало — через уже существующую функцию `notifyUser(userId, msg)`. Фоновые/системные ошибки (WS disconnect, DB error, startup) — только в БД, тосты никому. Info/warn — только в БД и stdout.

3. **Кастомный Toast без библиотек** -- в client нет toast-библиотеки (react-hot-toast и т.д.), минимальные зависимости -- пишем свой Toast-компонент на Tailwind. Стек тостов в правом верхнем углу. Hover на тосте останавливает таймер auto-dismiss. Текст ошибки выделяется и копируется.

4. **ВСЕ логи записываются в БД** -- `logger.info`, `logger.warn`, `logger.error` — все пишут в таблицу `server_logs` с полем `level`. Это позволяет видеть полную картину: какие запросы были сделаны на биржи, какие ответы получены, что успешно, что нет. Тосты на клиенте показывают только ошибки (level=error).

5. **Рефакторинг catch-блоков входит в scope** -- все `catch {}`, `catch { return [] }`, `.catch(() => {})` на сервере и клиенте должны быть обновлены: серверные -- пишут через logger.error (автоматически в БД + WS error_event конкретному пользователю); клиентские -- показывают тост.

7. **Ошибки привязаны к пользователю** -- таблица `server_logs` имеет опциональную колонку `user_id`. `logToDb` принимает опциональный `userId`. При level=error и наличии userId — ошибка доставляется ТОЛЬКО этому пользователю через `notifyUser(userId, msg)`. Без userId — ошибка пишется только в БД, тост никому не отправляется (видна только админу в логах). Никакой логики "найти затронутых пользователей" — только прямая связь: действие пользователя → ошибка → тост ему.

6. **Успешные ответы от бирж логируются** -- checkSymbol, getFundingHistory, getKlines — после успешного ответа вызывают `logger.info` с результатом (кол-во записей, spot/futures availability). Это позволяет ответить на вопрос "что вернула биржа X для монеты Y?".

## Data Sources

| Value | Level | Source | Where used |
| ----- | ----- | ------ | ---------- |
| Успешные ответы checkSymbol | INFO | Exchange adapters checkSymbol | `server/src/exchanges/*.ts` |
| Успешные ответы getFundingHistory | INFO | Exchange adapters getFundingHistory | `server/src/exchanges/*.ts` |
| Успешные ответы getKlines | INFO | Exchange adapters getKlines | `server/src/exchanges/*.ts` |
| WS connect/disconnect/reconnect | INFO | Exchange adapters ws.on('open'/'close') | `server/src/exchanges/*.ts` |
| Backfill results | INFO | `server/src/routes/setup.ts` | `server/src/routes/setup.ts` |
| Ошибки exchange WS (битый JSON, disconnect) | ERROR | Exchange adapters ws.on('message') catch | `server/src/exchanges/*.ts` |
| Ошибки REST API (timeout, 429, 5xx) | ERROR | Exchange adapters try/catch | `server/src/exchanges/*.ts` |
| Ошибки WS клиентских сообщений | ERROR | `server/src/websocket.ts` ws.on('message') catch | `server/src/websocket.ts` |
| Ошибки DB write (funding, spread) | ERROR | `server/src/websocket.ts` subscribeFunding, spread-record | `server/src/websocket.ts` |
| Ошибки backfill/setup | ERROR | `server/src/routes/setup.ts` | `server/src/routes/setup.ts` |
| Клиентские API ошибки | — | `client/src/lib/api.ts` request() | Тост на клиенте |
| Клиентские WS parse ошибки | — | `client/src/hooks/useWebSocket.ts` | console.warn |

## Files to Create

| # | File | Type | Purpose | Lines (est.) |
| --- | ---- | ---- | ------- | ------------ |
| 1 | `server/src/server-log.ts` | Module | Модуль логирования: функции `logToDb(level, source, message, details?)`, broadcast error_event (только для level=error) всем WS клиентам | ~60 |
| 2 | `client/src/components/Toast.tsx` | Component | Отдельный тост: 10 секунд, hover останавливает таймер, текст копируется, кнопка закрытия | ~80 |
| 3 | `client/src/components/ToastContainer.tsx` | Component | Контейнер: стек тостов в правом верхнем углу, max 10 видимых, FIFO | ~50 |
| 4 | `client/src/hooks/useToast.ts` | Hook/Context | React context + hook `useToast()` с методом `addToast(message, source?)`. Экспортирует `ToastProvider` | ~50 |
| 5 | `server/src/routes/logs.ts` | Route | GET `/api/logs?limit=100&level=error` -- REST endpoint для получения логов с фильтрацией по level и source (для будущей админки) | ~30 |

## Files to Modify

| # | File | What changes | Risk |
| --- | ---- | ------------ | ---- |
| 6 | `server/src/db.ts` | Добавить CREATE TABLE `server_logs` (id, timestamp, level, source, message, details, user_id). Расширить `cleanupOldData()`: удалять записи старше 7 дней | LOW -- добавляем таблицу, не меняем существующие |
| 7 | `server/src/logger.ts` | Расширить ВСЕ методы: `logger.info` → пишет в БД (level=info), `logger.warn` → пишет в БД (level=warn), `logger.error` → пишет в БД (level=error) + отправляет error_event конкретному пользователю через `notifyUser` (если userId передан) | MEDIUM -- важно не сломать circular import |
| 8 | `server/src/index.ts` | Зарегистрировать роут `app.use('/api/logs', logsRouter)` | LOW |
| 9 | `server/src/websocket.ts` | При инициализации зарегистрировать `notifyUser` в server-log.ts через `registerNotify`. Рефакторинг catch-блоков в WS-подписках — logger.error без userId (системные ошибки, только в БД) | LOW |
| 10 | `server/src/exchanges/binance.ts` | Рефакторинг 3 silent catch: строки 48, 141, 168 -- заменить на logger.error с контекстом (exchange, operation, symbol) | LOW -- только добавляем логирование |
| 11 | `server/src/exchanges/bybit.ts` | Рефакторинг 3 silent catch: строки 52, 86, 140, 166 | LOW |
| 12 | `server/src/exchanges/okx.ts` | Рефакторинг 4 silent catch: строки 51, 88, 159, 172 | LOW |
| 13 | `server/src/exchanges/gate.ts` | Рефакторинг 3 silent catch: строки 63, 98, 150, 186 | LOW |
| 14 | `server/src/exchanges/mexc.ts` | Рефакторинг 4 silent catch: строки 52, 83, 103, 166 | LOW |
| 15 | `server/src/exchanges/bitget.ts` | Рефакторинг 3 silent catch: строки 56, 90, 142 | LOW |
| 16 | `server/src/exchanges/bingx.ts` | Рефакторинг 3 silent catch: строки 52, 89, 124, 153 | LOW |
| 17 | `server/src/exchanges/kucoin.ts` | Рефакторинг 3 silent catch: строки 22, 75, 110, 149, 176 | LOW |
| 18 | `server/src/exchanges/phemex.ts` | Рефакторинг 2 silent catch: строки 22, 103, 196 | LOW |
| 19 | `client/src/hooks/useWebSocket.ts` | Добавить WS-тип `error_event` в `WsMessage`. В onmessage catch (строка 43): вместо `/* ignore */` вызывать `addToast`. Пробросить error_event наружу через onMessage callback | LOW |
| 20 | `client/src/pages/Dashboard.tsx` | Обернуть в `ToastProvider`. В handleWsMessage: обрабатывать `error_event` -- вызывать `addToast`. Рефакторинг: строки 37, 66, 107 -- `.catch(() => {})` заменить на `.catch(e => addToast(e.message))` | MEDIUM -- Dashboard центральный компонент |
| 21 | `client/src/App.tsx` | Обернуть `<BrowserRouter>` в `<ToastProvider>` чтобы тосты были доступны на всех страницах | LOW |
| 22 | `client/src/components/SetupPanel.tsx` | Строка 75: `.catch(() => {})` заменить на `.catch(e => addToast(e.message))` | LOW |
| 23 | `client/src/components/EntryPanel.tsx` | Строка 43: `catch {}` заменить на `catch (e: any) { addToast(e.message || 'Confirm failed') }` | LOW |

## Implementation Phases

### Phase 1: Server Error Logging (files: 1, 5, 6, 7, 8, 9)

**Dependencies:** none
**Can parallelize:** no (db.ts -> server-log.ts -> logger.ts -> websocket.ts -> index.ts)

- [x] Создать таблицу `server_logs` в `db.ts` с полями: `id INTEGER PRIMARY KEY AUTOINCREMENT, timestamp INTEGER NOT NULL DEFAULT (unixepoch()), level TEXT NOT NULL, source TEXT NOT NULL, message TEXT NOT NULL, details TEXT, user_id INTEGER` -- acceptance: таблица создается при запуске, старые записи (>7 дней) удаляются в `cleanupOldData()`
- [x] Создать `server/src/server-log.ts` с функцией `logToDb(level: 'info'|'warn'|'error', source: string, message: string, details?: string, userId?: number): void` -- пишет в server_logs через db.prepare().run(), НЕ async. Если level=error и userId: вызывает `_notifyFn(userId, msg)` (зарегистрированный через `registerNotify`). Без userId — только запись в БД. ВАЖНО: обработать случай когда db или notifyFn еще не инициализированы -- тогда только console -- acceptance: запись появляется в таблице; при error + userId пользователь получает `{ type: 'error_event', source, message, timestamp }`
- [x] Расширить `server/src/logger.ts`: ВСЕ методы пишут в БД. `logger.info(msg, ...args)` → `logToDb('info', ...)`, `logger.warn` → `logToDb('warn', ...)`, `logger.error(msg, ...args, userId?)` → `logToDb('error', ..., userId)`. Последний числовой аргумент в `logger.error` трактуется как userId (если передан) -- acceptance: каждый logger.info/warn/error автоматически пишет в БД
- [x] В `server/src/websocket.ts`: при инициализации зарегистрировать `notifyUser` в server-log.ts через `registerNotify(notifyUser)` -- acceptance: server-log.ts может отправлять ошибки конкретному пользователю без circular import
- [x] Создать `server/src/routes/logs.ts` с GET `/` возвращающим логи из server_logs с фильтрацией: `?limit=100&level=error&source=Binance` -- acceptance: `GET /api/logs` возвращает JSON массив с фильтрацией
- [x] Зарегистрировать роут в `server/src/index.ts` -- acceptance: endpoint доступен

### Phase 2: Client Toast System (files: 2, 3, 4, 21)

**Dependencies:** none (параллельно с Phase 1 -- независимый UI код)
**Can parallelize:** yes (с Phase 1)

- [x] Создать `client/src/hooks/useToast.ts`: React context `ToastContext` с `addToast(message: string, source?: string)` и массивом тостов. `ToastProvider` оборачивает children и рендерит `ToastContainer`. Каждый тост имеет `id` (crypto.randomUUID или counter), `message`, `source`, `createdAt` -- acceptance: `useToast()` доступен в любом компоненте внутри Provider
- [x] Создать `client/src/components/Toast.tsx`: один тост. Стили: тёмный фон (`bg-red-950/90 border border-red-800`), текст белый, source серый. Auto-dismiss через 10 секунд. `onMouseEnter` останавливает таймер, `onMouseLeave` возобновляет (с оставшимся временем). Кнопка X для ручного закрытия. Весь текст `user-select: text` для копирования -- acceptance: тост висит 10 секунд, hover останавливает, текст выделяется мышкой
- [x] Создать `client/src/components/ToastContainer.tsx`: fixed-позиция top-4 right-4, z-50, стек тостов с gap-2. Максимум 10 видимых, остальные удаляются (FIFO). Анимация появления: `animate-slide-in` (slide from right) -- acceptance: тосты стекаются сверху вниз, старые исчезают
- [x] Обернуть `<BrowserRouter>` в `<ToastProvider>` в `client/src/App.tsx` -- acceptance: useToast работает на всех страницах

### Phase 3: Wire WS errors to Toasts (files: 19, 20)

**Dependencies:** Phase 1 + Phase 2
**Can parallelize:** no

- [x] Добавить `error_event` в тип `WsMessage` в `useWebSocket.ts`. Убрать молчащий catch на строке 43 -- если JSON.parse падает, вызвать console.warn (не тост, т.к. это raw WS data) -- acceptance: WsMessage типизирован, error_event проходит через onMessage
- [x] В `Dashboard.tsx` handleWsMessage: добавить обработку `msg.type === 'error_event'` -> вызвать `addToast(msg.message, msg.source)` -- acceptance: серверные ошибки появляются как тосты на дашборде

### Phase 4: Refactor Silent Catch Blocks -- Server (files: 10-18)

**Dependencies:** Phase 1 (logger.error должен быть расширен)
**Can parallelize:** yes (все exchange файлы независимы друг от друга)

Для КАЖДОГО exchange adapter — два типа изменений:

**A) Добавить logger.info для УСПЕШНЫХ ответов:**
- [x] **checkSymbol** — после успешного ответа: `logger.info(\`[{Exchange}] checkSymbol ${coin}: spot=${result.spot}, futures=${result.futures}\`)` -- acceptance: в логах видно что биржа ответила для конкретной монеты
- [x] **getFundingHistory** — после успешного ответа: `logger.info(\`[{Exchange}] getFundingHistory ${coin}: ${result.length} records\`)` -- acceptance: видно сколько записей вернулось
- [x] **getKlines** — после успешного ответа: `logger.info(\`[{Exchange}] getKlines ${coin}: ${result.length} candles\`)` -- acceptance: видно сколько свечей загрузилось
- [x] **WS connect/reconnect** — в ws.on('open'): `logger.info(\`[{Exchange}] WS connected\`)`, в ws.on('close'): `logger.warn(\`[{Exchange}] WS disconnected, reconnecting...\`)` -- acceptance: видна история подключений

**B) Заменить молчащие catch на logger.error:**
- [x] **WS message parse catch** (binance.ts:48, bybit.ts:52, okx.ts:51, etc.) -- `catch {}` → `catch (e: unknown) { logger.error(\`[{Exchange}] WS parse error:\`, e) }`
- [x] **checkSymbol catch** (bybit.ts:86, okx.ts:88, etc.) -- `catch { return {...} }` → `catch (e: unknown) { logger.error(\`[{Exchange}] checkSymbol failed for ${coin}:\`, e); return { spot: false, futures: false } }`
- [x] **getFundingHistory catch** (binance.ts:141, bybit.ts:140, etc.) -- `catch { return [] }` → `catch (e: unknown) { logger.error(\`[{Exchange}] getFundingHistory failed:\`, e); return [] }`
- [x] **getKlines catch** (binance.ts:168, bybit.ts:166, okx.ts:159) -- аналогичный паттерн
- [x] **Особые случаи:** `phemex.ts:22` (parsePriceUpdate), `kucoin.ts:22` (getWsToken), `mexc.ts:83` (polling), `bingx.ts:124` (polling), `gate.ts:186` (klines inner) -- каждый получает logger.error с контекстом

### Phase 5: Refactor Silent Catch Blocks -- Client (files: 20, 22, 23)

**Dependencies:** Phase 2 (useToast должен быть доступен)
**Can parallelize:** no

- [x] `Dashboard.tsx` строка 37: `.catch(() => {})` -> `.catch((e: any) => addToast(e?.message || 'Failed to load setup'))` -- acceptance: ошибка загрузки сетапа показывается тостом
- [x] `Dashboard.tsx` строка 66: `.catch(() => {})` -> `.catch((e: any) => addToast(e?.message || 'Failed to reload after backfill'))` -- acceptance: ошибка перезагрузки показывается тостом
- [x] `Dashboard.tsx` строка 107: `.catch(() => {})` при logout -- оставить как есть (logout ошибка не критична, и пользователь уже уходит со страницы) -- acceptance: без изменений
- [x] `SetupPanel.tsx` строка 75: `.catch(() => {})` -> `.catch((e: any) => console.warn('checkSymbol re-check failed:', e))` -- тост НЕ нужен здесь, т.к. это фоновая проверка при initialSetup, ошибка не блокирует работу -- acceptance: ошибка попадает в консоль, не раздражает пользователя
- [x] `EntryPanel.tsx` строка 43: `catch {}` -> `catch (e: any) { addToast(e?.message || 'Confirm failed') }` -- acceptance: ошибка подтверждения entry показывается тостом

**Примечание по client catch-блокам:** НЕ все `.catch(() => {})` нужно заменять на тосты. Решение по каждому:
- `Dashboard.tsx:37` (getSetup при загрузке) -- ТОСТ: пользователь должен знать что данные не загрузились
- `Dashboard.tsx:66` (getSetup после backfill) -- ТОСТ: пользователь должен знать
- `Dashboard.tsx:107` (logout) -- БЕЗ ТОСТА: пользователь уже уходит
- `SetupPanel.tsx:75` (checkSymbol re-check) -- CONSOLE.WARN: фоновая операция, тост раздражает
- `EntryPanel.tsx:43` (confirmSetup) -- ТОСТ: пользователь нажал кнопку и ждет результат
- `client/src/hooks/useWebSocket.ts:43` (WS JSON parse) -- CONSOLE.WARN: битые сообщения от WS -- это инфраструктурный шум
- `client/src/components/SpreadChart.tsx:161,182` (removePriceLine) -- БЕЗ ИЗМЕНЕНИЙ: это defensive coding для lightweight-charts API, ошибка не имеет значения для пользователя
- `client/src/components/FundingChart.tsx:63,68` (series.update) -- БЕЗ ИЗМЕНЕНИЙ: аналогично, defensive coding для charts

## Edge Cases

| Case | Expected behavior |
| ---- | ----------------- |
| Ошибка в самом server-log.ts (db.prepare.run падает) | try/catch внутри logToDb, fallback на console.error. Не должен крашить приложение |
| notifyUser вызван до initWebSocket | _notifyFn не зарегистрирован -- logToDb пишет только в БД, WS отправка пропускается |
| 1000 ошибок за секунду (flood от биржи) | Без rate-limiting в v1. Если станет проблемой -- добавить debounce в следующей итерации. В БД пишутся все, в WS шлются все |
| WebSocket клиент отключен | notifyUser проверяет readyState, пропускает закрытые соединения |
| Circular import logger -> error-log -> db -> ... | server-log.ts импортирует только db.ts. logger.ts импортирует server-log.ts. websocket.ts экспортирует broadcastAll. server-log.ts импортирует broadcastAll из websocket.ts. Проверить нет ли цикла: logger -> error-log -> websocket -> logger. РЕШЕНИЕ: server-log.ts использует lazy import для broadcastAll (require() при первом вызове) или websocket.ts регистрирует callback в server-log.ts при инициализации |
| Toast container перекрывает UI элементы | z-50 + pointer-events-none на контейнере, pointer-events-auto на каждом тосте. Не перекрывает клики по основному UI |
| Тост с очень длинным текстом ошибки | max-width: 400px, overflow-wrap: break-word, max-height с scroll если больше 4 строк |

## Risk Scenarios

| Scenario | Max loss | Mitigation |
| -------- | -------- | ---------- |
| server-log.ts крашит при записи в БД | Нет финансового риска (это мониторинг-система, не торговля). Максимум: потеря лога. | try/catch внутри logToDb, fallback на console.error |
| Flood ошибок забивает SQLite WAL | Диск может заполниться за дни непрерывного флуда. | Ротация 7 дней. На будущее: добавить MAX_ERRORS_PER_HOUR лимит |
| Тосты заваливают экран | UX degradation, пользователь не видит графики. | Max 10 тостов видимых, FIFO. Старые удаляются автоматически |
| Circular import ломает запуск сервера | Сервер не стартует. | registerNotify callback pattern. Тест: запустить сервер после изменений |

## Rules to Enforce

1. `rules/architecture/CODE_STYLE.md` -- structured logger, no console.log на сервере (все через logger)
2. `rules/architecture/ERROR_HANDLING.md` -- каждый catch должен логировать с контекстом (exchange, endpoint, symbol)
3. `rules/architecture/PROJECT_STRUCTURE.md` -- новые файлы в правильных директориях (server/src/, client/src/components/, client/src/hooks/)
4. `rules/trading/exchange-api.md` -- "Log every API call: method, endpoint, params (redact secrets), response time, status" -- в данном случае логируем только ошибки (по решению пользователя), но с полным контекстом

## NOT in Scope

- UI для просмотра логов в админке (таблица, фильтрация) -- только REST API готов, UI в отдельной задаче
- Rate limiting логов (debounce flood) -- v2
- Telegram/email алерты на критические ошибки -- отдельная задача
- Изменение SpreadChart.tsx и FundingChart.tsx catch-блоков -- это defensive coding для chart library, не нуждается в тостах
- Логирование тел ответов от бирж (слишком большой объём) -- логируем только summary (кол-во записей, spot/futures boolean)

## Implementation Notes for Builder

### Circular Import Prevention

Ключевая архитектурная проблема: `logger.ts` → `server-log.ts` → `websocket.ts` → `logger.ts`. Решение:

```
// server-log.ts
let _notifyFn: ((userId: number, msg: object) => void) | null = null

export function registerNotify(fn: (userId: number, msg: object) => void) {
  _notifyFn = fn
}

export function logToDb(level: 'info'|'warn'|'error', source: string, message: string, details?: string, userId?: number) {
  // write to DB (all levels, with optional user_id)
  // if level === 'error' && userId && _notifyFn:
  //   _notifyFn(userId, { type: 'error_event', source, message, timestamp })
}
```

```
// websocket.ts -- в initWebSocket():
import { registerNotify } from './server-log'
registerNotify((userId, msg) => notifyUser(userId, msg))
```

Это разрывает цикл: server-log.ts не импортирует websocket.ts напрямую.
Ошибка отправляется только конкретному пользователю через `notifyUser`.

### Как определить userId

- **REST запросы** (checkSymbol, setup, confirm, backfill) — userId доступен из `(req as any).userId` (через verifyToken middleware). Передаётся в logger.error как последний аргумент → тост этому пользователю.
- **Фоновые процессы** (WS disconnect, reconnect, DB ошибки, startup) — без userId → только запись в БД, тост никому. Видно только админу в логах.

Простое правило: **есть userId → тост ему. Нет userId → только в БД.**

### Toast CSS Animation

Добавить в `client/src/index.css` (или tailwind config):

```css
@keyframes slide-in-right {
  from { transform: translateX(100%); opacity: 0; }
  to { transform: translateX(0); opacity: 1; }
}
.animate-slide-in { animation: slide-in-right 0.2s ease-out; }
```

### Toast Hover Behavior -- Detailed Spec

1. Toast появляется, запускается таймер 10000ms
2. onMouseEnter: clearTimeout, запомнить оставшееся время (10000 - elapsed)
3. onMouseLeave: setTimeout с оставшимся временем
4. Текст внутри тоста: `user-select: text`, `cursor: text`
5. Кнопка X: `cursor: pointer`, вызывает dismiss

### Error Event WS Message Format

```typescript
{ type: 'error_event', source: string, message: string, timestamp: number }
```

Где `source` -- это тег вроде `[Binance]`, `[websocket]`, `[setup]`, etc. Берется из первого аргумента logger.error. Отправляется ТОЛЬКО при level=error.
