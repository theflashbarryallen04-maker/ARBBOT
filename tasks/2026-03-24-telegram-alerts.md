# Task: Telegram-алерты при достижении порогового спреда

**Created:** 2026-03-24
**Status:** BACKLOG
**Complexity:** MEDIUM
**Estimated files:** 4 new, 3 modified
**Execution mode:** single
**Blocked by:** `tasks/2026-03-24-fix-chart-ticker-switch.md` (графики должны работать корректно)

## Objective

Пользователь задает порог спреда в процентах. Когда текущий спред пересекает этот порог (entry или exit), бот отправляет уведомление в Telegram. Это критически важно для арбитражного workflow: пользователь не может 24/7 сидеть перед экраном и следить за спредом, но ему нужно знать момент, когда пора входить или выходить из позиции.

## User Context

- Пользователь использует бот для мониторинга спредов между биржами (Binance, Phemex, Bybit и др.)
- EntryPanel используется активно: пользователь вводит цены входа и следит за графиком для определения момента выхода
- Работает как с ПК, так и с мобильного
- Каждая вкладка = одна пара. Несколько пар = несколько вкладок
- Алерты нужны чтобы не сидеть перед экраном 24/7

## Architecture Decisions

1. **Telegram Bot API (не webhook, а polling на сервере)** -- Пользователь получает уведомления в Telegram. Сервер отправляет сообщения через Telegram Bot API (`sendMessage`). Не нужен webhook -- сервер только шлёт сообщения, не принимает. Единственное исключение: для получения `chat_id` пользователя нужен один раз bot polling или команда `/start` с deep link.

2. **Привязка Telegram через deep link** -- Пользователь нажимает кнопку в UI, получает ссылку вида `https://t.me/KreakerBot?start={token}`, переходит, бот получает `/start {token}` и сохраняет `chat_id` для этого user_id. Это стандартный паттерн, не требует ввода chat_id вручную.

3. **Порог задается per-setup** -- Каждый setup (пара монета+биржи) имеет свой порог. Хранится в таблице `alert_settings`. Пользователь задает: `spread_threshold` (в %), `direction` (entry/exit/both), `enabled` (вкл/выкл).

4. **Дедупликация алертов** -- Не спамить. После отправки алерта, следующий по той же паре/направлению не раньше чем через `cooldown_minutes` (по умолчанию 30 минут). Хранить `last_alert_at` в БД.

5. **Проверка спреда на сервере** -- Алерт-логика работает в том же spread-recording interval (`setInterval` в `websocket.ts`, каждую секунду). Если spread пересек порог -- отправить Telegram. Это гарантирует что алерты работают даже когда UI закрыт (background subscriptions уже есть).

## Data Flow

```
Server: spread recording interval (every 1s, websocket.ts)
  --> Compute entry/exit spread for each active setup
  --> Check alert_settings for this setup_id
  --> If spread crosses threshold AND cooldown elapsed:
    --> Look up user's telegram chat_id
    --> Send Telegram message via Bot API
    --> Update last_alert_at in alert_settings
```

```
User links Telegram:
  UI button "Connect Telegram" --> opens t.me/KreakerBot?start={one-time-token}
  User clicks /start in Telegram --> Bot receives /start {token}
  Server: validates token, saves chat_id for user_id
  UI: polls /api/user/telegram-status to show "Connected" badge
```

## Data Sources

| Value | Source | Where used |
|-------|--------|-----------|
| Current spread | `computeSpread()` / `computeExitSpread()` в websocket.ts | Alert check logic |
| Alert threshold | `alert_settings` table (DB) | Alert check logic |
| Telegram chat_id | `users.telegram_chat_id` column (DB) | Telegram send |
| Cooldown timer | `alert_settings.last_alert_at` (DB) | Dedup logic |

## Database Changes

### New column on `users`:
```sql
ALTER TABLE users ADD COLUMN telegram_chat_id TEXT DEFAULT NULL;
```

### New table `alert_settings`:
```sql
CREATE TABLE IF NOT EXISTS alert_settings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  setup_id INTEGER NOT NULL REFERENCES setups(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  spread_threshold REAL NOT NULL,         -- e.g. 0.05 means 0.05%
  direction TEXT NOT NULL DEFAULT 'both', -- 'entry' | 'exit' | 'both'
  enabled INTEGER NOT NULL DEFAULT 1,
  cooldown_minutes INTEGER NOT NULL DEFAULT 30,
  last_alert_at INTEGER DEFAULT NULL,     -- unix timestamp of last sent alert
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE(setup_id, direction)
);
```

## Files to Create

| # | File | Type | Purpose | Lines (est.) |
|---|------|------|---------|-------------|
| 1 | `server/src/telegram.ts` | Service | Telegram Bot API client: `sendMessage()`, `/start` handler via polling, deep link token generation/validation | ~80 |
| 2 | `server/src/routes/alerts.ts` | Route | CRUD for alert_settings: GET/PUT/DELETE per setup. GET telegram-status. POST generate-link. | ~100 |
| 3 | `server/src/alerts.ts` | Service | Alert check logic: called from spread recording interval, checks thresholds, sends via telegram.ts, manages cooldown | ~60 |
| 4 | `client/src/components/AlertPanel.tsx` | Component | UI: threshold input, direction selector, enable/disable toggle, Telegram connect button, status indicator | ~120 |

## Files to Modify

| # | File | What changes | Risk |
|---|------|-------------|------|
| 1 | `server/src/db.ts` | Add `alert_settings` table, `telegram_chat_id` column on users | LOW -- additive DDL |
| 2 | `server/src/websocket.ts` | In spread recording interval: after computing spread, call `checkAlerts(setupId, entrySpread, exitSpread)` | LOW -- one function call added to existing loop |
| 3 | `server/src/index.ts` | Import and mount alerts router, init telegram bot polling | LOW -- additive |
| 4 | `client/src/pages/Dashboard.tsx` | Add AlertPanel to sidebar below EntryPanel | LOW -- additive UI |
| 5 | `client/src/lib/api.ts` | Add API methods: getAlertSettings, putAlertSettings, getTelegramStatus, generateTelegramLink | LOW -- additive |

## Implementation Phases

### Phase 1: Database + Telegram service (files: db.ts, telegram.ts)

**Dependencies:** none
**Can parallelize:** no

- [ ] Add `telegram_chat_id` column to `users` table (ALTER TABLE with IF NOT EXISTS pattern for SQLite)
- [ ] Create `alert_settings` table
- [ ] Implement `telegram.ts`:
  - `initTelegramBot()` -- start long polling for `/start` commands
  - `sendTelegramMessage(chatId, text)` -- send message via Bot API
  - `generateLinkToken(userId)` -- create one-time token, store in memory with TTL
  - `validateLinkToken(token)` -- return userId if valid, consume token
  - Bot token from env: `TELEGRAM_BOT_TOKEN`
- [ ] Acceptance: bot responds to `/start {token}` and saves chat_id

### Phase 2: Alert logic (files: alerts.ts, websocket.ts)

**Dependencies:** Phase 1
**Can parallelize:** no

- [ ] Implement `alerts.ts`:
  - `checkAlerts(setupId, entrySpread, exitSpread)` -- check all alert_settings for this setup, evaluate threshold, send if needed
  - Cooldown check: `now - last_alert_at > cooldown_minutes * 60`
  - Message format: "[KREAKER] {coin} | {exchange_a}/{exchange_b} | Entry spread: {value}% (threshold: {threshold}%)"
- [ ] In `websocket.ts` spread recording interval: after computing spread, call `checkAlerts()`
- [ ] Acceptance: when spread crosses threshold, Telegram message arrives within ~2 seconds

### Phase 3: API routes (files: routes/alerts.ts, index.ts)

**Dependencies:** Phase 1
**Can parallelize:** yes (with Phase 2)

- [ ] `GET /api/alerts/:setupId` -- return alert_settings for setup
- [ ] `PUT /api/alerts/:setupId` -- create/update alert_settings
- [ ] `DELETE /api/alerts/:setupId` -- remove alert_settings
- [ ] `GET /api/user/telegram-status` -- return { connected: bool, username?: string }
- [ ] `POST /api/user/telegram-link` -- generate and return deep link URL
- [ ] All routes require `verifyToken` middleware
- [ ] Acceptance: CRUD operations work, telegram-link returns valid URL

### Phase 4: UI (files: AlertPanel.tsx, Dashboard.tsx, api.ts)

**Dependencies:** Phase 3
**Can parallelize:** no

- [ ] `AlertPanel.tsx`:
  - Threshold input (number, step 0.01, placeholder "0.05")
  - Direction selector: entry / exit / both (segmented control)
  - Enable/disable toggle
  - Cooldown setting (select: 5min, 15min, 30min, 1h, 2h)
  - Telegram section: "Connect Telegram" button if not linked, "Connected" badge if linked
  - Save button with loading state
- [ ] Add to Dashboard sidebar below EntryPanel (only show when setup exists)
- [ ] Add API methods to `api.ts`
- [ ] Acceptance: user can set threshold, connect Telegram, receive alert when spread crosses threshold

## Edge Cases

| Case | Expected behavior |
|------|-------------------|
| User not connected to Telegram | Alert settings saved, but messages not sent. UI shows "Connect Telegram to receive alerts" |
| Spread oscillates around threshold | Cooldown prevents spam. Only first crossing triggers alert, next after cooldown |
| Setup deleted/changed | alert_settings CASCADE DELETE via setup_id FK. Old alerts stop, user must re-configure for new pair |
| Telegram bot token not configured | `telegram.ts` logs warning at startup, all send operations silently skip. UI shows "Alerts unavailable (Telegram not configured)" |
| Server restart | Long polling restarts. alert_settings persist in DB. No alert loss (cooldown resets, which is acceptable) |
| Multiple users with alerts on same pair | Each user has independent alert_settings and telegram_chat_id. No interference |
| Spread crosses threshold while user is offline | Alert fires from background subscription (already exists in websocket.ts). User gets Telegram notification even with browser closed |

## Risk Scenarios

| Scenario | Max loss | Mitigation |
|----------|----------|------------|
| Telegram API down | Missed alerts during downtime | Log failed sends, retry once after 5s. User also has live charts as backup |
| Alert triggers on stale spread data | False alert on old data | Existing stale-price check (>30s threshold) in websocket.ts already filters stale data before recording |
| Telegram bot token leaked | Someone can send messages as bot | Token in .env only, never logged, never sent to client |
| Cooldown too long, user misses opportunity | Delayed second alert | Configurable cooldown (min 5 minutes). User can also watch charts |

## Environment Variables (new)

| Variable | Required | Description |
|----------|----------|-------------|
| `TELEGRAM_BOT_TOKEN` | No (feature disabled if absent) | Telegram Bot API token from @BotFather |

## Rules to Enforce

1. `rules/architecture/error-handling.md` -- Telegram API calls must handle timeout, network errors, rate limits. Never crash the spread recording loop.
2. `rules/architecture/code-style.md` -- async/await, type annotations, max 200 lines per file
3. `rules/trading/exchange-api.md` -- explicit timeouts on all HTTP calls to Telegram API
4. `rules/architecture/project-structure.md` -- new files in correct locations (services in `server/src/`, routes in `server/src/routes/`)

## NOT in Scope

- Telegram bot commands beyond `/start` (no `/help`, `/status`, etc. -- keep it minimal)
- Push notifications (web push, PWA) -- user explicitly said site is enough, no PWA
- Email alerts -- Telegram only
- Auto-scanning alerts (separate page, not touching now)
- Alert history/log in UI -- just current settings
- Mobile-responsive sidebar -- separate task
- Admin panel integration -- separate task
