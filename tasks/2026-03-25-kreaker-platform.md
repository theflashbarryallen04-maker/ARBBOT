# Task: Kreaker SaaS Platform — Funding Rate Arbitrage

**Created:** 2026-03-25
**Status:** READY_FOR_IMPLEMENTATION
**Complexity:** HIGH
**Estimated files:** ~80 new, ~20 modified
**Execution mode:** parallel (by phase and assignee)

## Objective

Превратить текущий Kreaker (Express + SQLite + React монолит) в полноценную SaaS-платформу для funding rate арбитража. NestJS бэкенд + Supabase PostgreSQL + React фронтенд. Включает торговый движок (перенос из Python в TypeScript), credentials vault, мониторинг, сканер пар и i18n.

## Team

| Assignee | Role | Scope |
| -------- | ---- | ----- |
| **danil** | Backend, trading logic, security | NestJS, trading engine, credentials vault, risk manager, database |
| **maxim** | Frontend, UI, UX | React components, pages, i18n, responsive, bug-fixes |

**Правило:** Максим НЕ трогает торговую логику. Задачи разделены по модулям/файлам чтобы избежать git-конфликтов.

---

## Architecture Decisions

1. **NestJS вместо Express** — модульная архитектура, DI, guards, interceptors, pipes; лучше масштабируется для multi-tenant SaaS
2. **Supabase (PostgreSQL + Auth)** — managed DB, built-in auth с JWT, Row Level Security, free tier для старта
3. **TypeScript trading engine** — единый стек (TS на сервере и клиенте), проще деплой (без Python runtime на Railway)
4. **Per-user AES-256 шифрование API-ключей** — ключ шифрования = PBKDF2(user_password), серверу нельзя расшифровать без пароля пользователя
5. **Railway без Docker** — деплой из git, NestJS start script, Supabase как external DB. URL: `https://kreaker-production.up.railway.app`
6. **Spread recording optimization** — запись каждые 2 секунды вместо 1, агрегация старых данных (>24h: 1 точка/минуту, >3d: 1 точка/5 минут)
7. **Frontend stack** — Tailwind CSS + shadcn/ui + Radix UI (компоненты), Framer Motion (анимации), Zustand + Jotai (state management), RTK Query (серверный стейт/кеширование)

## Frontend Stack

| Library | Purpose |
| ------- | ------- |
| **Tailwind CSS** | Utility-first стили, responsive |
| **shadcn/ui** | Готовые UI компоненты (Button, Dialog, Table, Card, Tabs, etc.) |
| **Radix UI** | Headless accessible примитивы (основа shadcn/ui) |
| **Framer Motion** | Анимации (page transitions, charts, toast, modals) |
| **Zustand** | Глобальный стейт (user, theme, language) |
| **Jotai** | Атомарный стейт (per-component: bot filters, radar filters) |
| **RTK Query** | Серверный стейт, кеширование, автоматический refetch (bots, credentials, balances) |
| **react-i18next** | i18n (EN/RU) |
| **lightweight-charts** | Спред и funding графики (уже используется) |

## Data Sources

| Value | Source | Where used |
| ----- | ------ | ---------- |
| Funding rates | 10 exchange WebSocket adapters | Dashboard, Radar, Trading engine |
| Spread (entry/exit) | Computed from bid/ask of two exchanges | SpreadChart, Trading engine |
| Funding history | Exchange REST API (backfill) + WS (live) | FundingChart |
| Klines (1m candles) | Exchange REST API | Spread backfill |
| Balances | Exchange REST API (user credentials) | Monitoring page |
| Positions | Exchange REST API (user credentials) | Monitoring page, Trading engine |
| Order history | Exchange REST API + local audit log | Monitoring page |

---

## Current File Structure (reference)

```
web/
  client/src/
    pages/         Dashboard.tsx, Login.tsx, Register.tsx, Admin.tsx
    components/    SetupPanel, SpreadChart, FundingChart, EntryPanel, Toast, KreackerLogo
    hooks/         useWebSocket.ts, useToast.ts
    lib/           api.ts, auth.ts
  server/src/
    index.ts       Express entry point
    db.ts          SQLite (better-sqlite3)
    websocket.ts   WS server + spread recording + funding subs
    routes/        auth.ts, setup.ts, symbols.ts, admin.ts, logs.ts
    exchanges/     index.ts + 10 adapters (binance, bybit, okx, gate, mexc, phemex, bingx, bitget, kucoin, aster)
src/               Python trading bot (reference for TS port)
  execution/       arbitrage.py (~570 lines)
  connectors/      executor.py (~880 lines), manager.py, price_feed.py
  risk/            risk_manager.py (~153 lines)
```

---

## Phase 1: Bug Fixes (current site)

**Assignee:** maxim (frontend) + danil (backend)
**Dependencies:** none
**Can parallelize:** yes (bugs independent)

### 1.1 Spread Chart — extend history to 5 days [danil]

**Problem:** `cleanupOldData()` в `web/server/src/db.ts:91` удаляет spread_history старше 2 дней. `backfillSpreadHistory()` в `web/server/src/routes/setup.ts:21` тоже backfill-ит только 2 дня. Фронтенд показывает visible range 2 часа.

**What changes:**
- `web/server/src/db.ts` — изменить retention: `twoDaysAgo` → 5 дней (432000 сек)
- `web/server/src/routes/setup.ts` — backfill 5 дней вместо 2, `getSetup` route: запрашивать за 5 дней
- `web/server/src/websocket.ts:194` — backfill порог: `spanH < 2` → `spanH < 120` (5 дней)
- `web/server/src/websocket.ts:297` — spread recording interval: 1000ms → 2000ms (каждые 2 сек)

| File | What changes | Risk |
| ---- | ------------ | ---- |
| `web/server/src/db.ts` | retention 2d → 5d | DB size grows ~2.5x; на Supabase free tier это 432000/2*setup_count rows |
| `web/server/src/routes/setup.ts` | backfill window 2d → 5d, query window 2d → 5d | Backfill slower (more klines), response larger |
| `web/server/src/websocket.ts` | backfill threshold, recording interval 1s → 2s | Менее гранулярные данные (2s вместо 1s — приемлемо) |

**Acceptance criteria:**
- [ ] `cleanupOldData` удаляет spread_history старше 5 дней
- [ ] `backfillSpreadHistory` загружает 5 дней klines
- [ ] GET `/api/setup` возвращает 5 дней spread_history
- [ ] Spread записывается каждые 2 секунды (не 1)

### 1.2 Spread Chart — frontend visible range [maxim]

**Problem:** `SpreadChart.tsx:127` устанавливает initial visible range = последние 2 часа (`now - 2 * 3600`). Нужно показывать по умолчанию последние 6 часов, но дать возможность скроллить до 5 дней.

**What changes:**
- `web/client/src/components/SpreadChart.tsx` — initial visible range: `now - 6 * 3600` вместо `now - 2 * 3600`
- Добавить кнопки переключения таймфрейма: 1h, 6h, 24h, 3d, 5d

| File | What changes | Risk |
| ---- | ------------ | ---- |
| `web/client/src/components/SpreadChart.tsx` | visible range 2h → 6h, добавить timeframe buttons | none |

**Acceptance criteria:**
- [ ] По умолчанию показывает 6 часов
- [ ] Кнопки 1h/6h/24h/3d/5d переключают visible range
- [ ] Можно скроллить/зумить вручную

### 1.3 Funding Chart — interval detection fix [danil]

**Problem:** `detectIntervalHours()` в `web/server/src/funding-utils.ts` определяет интервал по медиане дельт timestamp-ов, но работает неточно когда мало данных или биржа пропускает записи. Разные биржи имеют разные интервалы: Binance/Bybit = 8h, OKX = 8h, некоторые = 4h. Таймер неправильный когда `nextFundingTime` не приходит с биржи — fallback `next8h` в FundingChart.tsx:167 предполагает 8h для всех.

**What changes:**
- `web/server/src/funding-utils.ts` — добавить хардкод-маппинг известных интервалов по бирже: `{ binance: 8, bybit: 8, okx: 8, gate: 8, mexc: 8, phemex: 8, bingx: 8, bitget: 8, kucoin: 8, aster: 8 }` как fallback, и уточнить для бирж с нестандартными интервалами
- `web/server/src/websocket.ts` — передавать `intervalHours` из маппинга если `detectIntervalHours` возвращает дефолт
- FundingChart.tsx — fallback next funding time: использовать `intervalHours` вместо хардкода 8h

| File | What changes | Risk |
| ---- | ------------ | ---- |
| `web/server/src/funding-utils.ts` | exchange→interval map, улучшенная детекция | none |
| `web/server/src/websocket.ts` | передавать intervalHours из маппинга | none |
| `web/client/src/components/FundingChart.tsx` | fallback next time: use intervalHours prop | none |

**Acceptance criteria:**
- [ ] Каждая биржа показывает правильный интервал (4h/8h)
- [ ] Таймер до следующего фандинга корректный (считает от nextFundingTime, а если нет — от последнего known time + interval)
- [ ] Если nextFundingTime есть с биржи — используется он, а не вычисленный

### 1.4 Funding Chart — timer display fix [maxim]

**Problem:** Таймер countdown в FundingChart.tsx показывает "soon" когда `secs <= 0`, но не обновляет `nextFundingTime` после прошедшего события — остаётся stuck на "soon".

**What changes:**
- `web/client/src/components/FundingChart.tsx` — когда countdown < 0 больше 60 секунд: показывать "updating..." вместо "soon"; когда приходит новый funding_update с новым nextTime — обновить

| File | What changes | Risk |
| ---- | ------------ | ---- |
| `web/client/src/components/FundingChart.tsx` | timer stuck fix, "updating..." state | none |

**Acceptance criteria:**
- [ ] После наступления funding time: показывает "updating..." до получения нового nextTime
- [ ] Новый nextTime корректно обновляет таймер

---

## Phase 2: Migration to NestJS + Supabase

**Assignee:** danil
**Dependencies:** Phase 1 (bug fixes) завершена или cherry-picked
**Can parallelize:** backend modules independent, frontend update after backend ready

### 2.1 NestJS Project Setup [danil]

Создать NestJS проект в `web/server-nest/` (отдельная директория, пока Express живёт в `web/server/`).

**Files to create:**

| # | File | Purpose | Lines (est.) |
| - | ---- | ------- | ------------ |
| 1 | `web/server-nest/package.json` | Dependencies: @nestjs/core, @nestjs/platform-express, @nestjs/websockets, @supabase/supabase-js, ccxt, etc. | 40 |
| 2 | `web/server-nest/tsconfig.json` | Strict TS, ESM compat | 20 |
| 3 | `web/server-nest/nest-cli.json` | NestJS CLI config | 10 |
| 4 | `web/server-nest/src/main.ts` | Bootstrap, CORS, static serve | 30 |
| 5 | `web/server-nest/src/app.module.ts` | Root module, imports all feature modules | 30 |
| 6 | `web/server-nest/src/config/config.module.ts` | ConfigModule (env vars: SUPABASE_URL, SUPABASE_KEY, JWT_SECRET, etc.) | 25 |
| 7 | `web/server-nest/src/config/supabase.service.ts` | Supabase client singleton | 30 |

**Acceptance criteria:**
- [ ] `npm run start:dev` стартует NestJS сервер на порту 3001
- [ ] `/api/health` возвращает `{ ok: true }`
- [ ] Supabase client подключается (проверить `supabase.from('users').select('count')`)

### 2.2 Supabase Database Schema [danil]

**Files to create:**

| # | File | Purpose | Lines (est.) |
| - | ---- | ------- | ------------ |
| 1 | `web/server-nest/supabase/migrations/001_initial.sql` | Все таблицы | 120 |

**PostgreSQL schema (миграция из SQLite):**

```sql
-- users: управляется Supabase Auth (auth.users), доп. поля в public.profiles
CREATE TABLE public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  username TEXT UNIQUE NOT NULL,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user', 'vip')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE public.setups (
  id BIGSERIAL PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  coin TEXT,
  exchange_a TEXT,
  action_a TEXT,
  exchange_b TEXT,
  action_b TEXT,
  entry_price_a NUMERIC,
  entry_price_b NUMERIC,
  entry_spread NUMERIC,
  confirmed_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(user_id) -- one setup per user (for now)
);

CREATE TABLE public.spread_history (
  id BIGSERIAL PRIMARY KEY,
  setup_id BIGINT NOT NULL REFERENCES public.setups(id) ON DELETE CASCADE,
  timestamp BIGINT NOT NULL, -- unix seconds
  entry_spread NUMERIC(12,6) NOT NULL,
  exit_spread NUMERIC(12,6) NOT NULL,
  UNIQUE(setup_id, timestamp)
);
CREATE INDEX idx_spread_history_setup_ts ON public.spread_history(setup_id, timestamp);

CREATE TABLE public.funding_history (
  id BIGSERIAL PRIMARY KEY,
  exchange TEXT NOT NULL,
  symbol TEXT NOT NULL,
  timestamp BIGINT NOT NULL,
  funding_rate NUMERIC(16,10) NOT NULL,
  next_funding_time BIGINT NOT NULL,
  UNIQUE(exchange, symbol, next_funding_time)
);
CREATE INDEX idx_funding_exchange_symbol ON public.funding_history(exchange, symbol, timestamp);

CREATE TABLE public.credentials (
  id BIGSERIAL PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  exchange TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT 'main',
  api_key_enc BYTEA NOT NULL,
  api_secret_enc BYTEA NOT NULL,
  passphrase_enc BYTEA, -- some exchanges require passphrase
  iv BYTEA NOT NULL, -- AES-256-GCM IV
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(user_id, exchange, label)
);

CREATE TABLE public.bots (
  id BIGSERIAL PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  credential_a_id BIGINT NOT NULL REFERENCES public.credentials(id),
  credential_b_id BIGINT NOT NULL REFERENCES public.credentials(id),
  coin TEXT NOT NULL,
  exchange_a TEXT NOT NULL,
  action_a TEXT NOT NULL,
  exchange_b TEXT NOT NULL,
  action_b TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('open', 'close', 'dual')),
  status TEXT NOT NULL DEFAULT 'stopped' CHECK (status IN ('stopped', 'running', 'error', 'paused')),
  leverage INTEGER NOT NULL DEFAULT 1,
  chunk_size NUMERIC NOT NULL,
  total_size NUMERIC NOT NULL,
  entry_spread NUMERIC,
  filled_size NUMERIC NOT NULL DEFAULT 0,
  config JSONB NOT NULL DEFAULT '{}', -- extra params
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE public.bot_logs (
  id BIGSERIAL PRIMARY KEY,
  bot_id BIGINT NOT NULL REFERENCES public.bots(id) ON DELETE CASCADE,
  timestamp TIMESTAMPTZ NOT NULL DEFAULT now(),
  level TEXT NOT NULL,
  message TEXT NOT NULL,
  details JSONB
);
CREATE INDEX idx_bot_logs_bot_ts ON public.bot_logs(bot_id, timestamp);

CREATE TABLE public.server_logs (
  id BIGSERIAL PRIMARY KEY,
  timestamp TIMESTAMPTZ NOT NULL DEFAULT now(),
  level TEXT NOT NULL,
  source TEXT NOT NULL,
  message TEXT NOT NULL,
  details JSONB,
  user_id UUID
);
CREATE INDEX idx_server_logs_timestamp ON public.server_logs(timestamp);

-- RLS policies
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.setups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bot_logs ENABLE ROW LEVEL SECURITY;

-- Users can only read/write their own data
CREATE POLICY profiles_self ON public.profiles FOR ALL USING (id = auth.uid());
CREATE POLICY setups_self ON public.setups FOR ALL USING (user_id = auth.uid());
CREATE POLICY credentials_self ON public.credentials FOR ALL USING (user_id = auth.uid());
CREATE POLICY bots_self ON public.bots FOR ALL USING (user_id = auth.uid());
CREATE POLICY bot_logs_self ON public.bot_logs FOR ALL
  USING (bot_id IN (SELECT id FROM public.bots WHERE user_id = auth.uid()));

-- spread_history and funding_history are server-written (service role), no RLS needed for reads
```

**Acceptance criteria:**
- [ ] Миграция применяется без ошибок на свежем Supabase
- [ ] RLS policies работают: user A не видит данные user B
- [ ] `NUMERIC` типы используются для всех финансовых значений

### 2.3 NestJS Auth Module [danil]

Перенос аутентификации на Supabase Auth.

| # | File | Purpose | Lines (est.) |
| - | ---- | ------- | ------------ |
| 1 | `web/server-nest/src/auth/auth.module.ts` | Module definition | 15 |
| 2 | `web/server-nest/src/auth/auth.controller.ts` | register, login, logout, me | 60 |
| 3 | `web/server-nest/src/auth/auth.service.ts` | Supabase Auth wrapper | 50 |
| 4 | `web/server-nest/src/auth/auth.guard.ts` | JWT guard (verify Supabase JWT) | 30 |
| 5 | `web/server-nest/src/auth/decorators.ts` | @CurrentUser() param decorator | 10 |

**Key changes from Express:**
- Вместо bcrypt + manual JWT — Supabase `auth.signUp()` / `auth.signInWithPassword()`
- JWT verification через Supabase JWT secret
- `SITE_PASSWORD` остаётся как дополнительный барьер при регистрации (Supabase Auth + SITE_PASSWORD combo)
- Rate limiting через @nestjs/throttler вместо ручного Map

**Acceptance criteria:**
- [ ] POST `/api/auth/register` — создаёт user в Supabase Auth + profiles
- [ ] POST `/api/auth/login` — возвращает Supabase JWT
- [ ] GET `/api/auth/me` — возвращает user info (guard проверяет JWT)
- [ ] Rate limiting: 10 попыток / 15 минут на IP

### 2.4 NestJS Exchange Module [danil]

Перенос 10 exchange adapters из Express.

| # | File | Purpose | Lines (est.) |
| - | ---- | ------- | ------------ |
| 1 | `web/server-nest/src/exchanges/exchanges.module.ts` | Module | 15 |
| 2 | `web/server-nest/src/exchanges/exchanges.service.ts` | Registry (getExchange, getAllExchanges) | 30 |
| 3 | `web/server-nest/src/exchanges/exchange.interface.ts` | ExchangeAdapter interface (copy from index.ts) | 40 |
| 4-13 | `web/server-nest/src/exchanges/adapters/*.ts` | 10 adapters (binance, bybit, okx, gate, mexc, phemex, bingx, bitget, kucoin, aster) | ~150 each |

**Note:** Адаптеры копируются 1:1 из `web/server/src/exchanges/`, только оборачиваются в NestJS Injectable.

**Acceptance criteria:**
- [ ] Все 10 адаптеров зарегистрированы
- [ ] `exchangesService.getExchange('binance').subscribePrice(...)` работает
- [ ] `exchangesService.getExchange('binance').getFundingHistory(...)` возвращает данные

### 2.5 NestJS Setup + Symbols + Admin + Logs Modules [danil]

| # | File | Purpose | Lines (est.) |
| - | ---- | ------- | ------------ |
| 1 | `web/server-nest/src/setup/setup.module.ts` | Module | 10 |
| 2 | `web/server-nest/src/setup/setup.controller.ts` | GET/PUT setup, POST/DELETE confirm | 80 |
| 3 | `web/server-nest/src/setup/setup.service.ts` | Business logic, backfill, spread history | 120 |
| 4 | `web/server-nest/src/symbols/symbols.module.ts` | Module | 10 |
| 5 | `web/server-nest/src/symbols/symbols.controller.ts` | Check symbol availability | 30 |
| 6 | `web/server-nest/src/admin/admin.module.ts` | Module | 10 |
| 7 | `web/server-nest/src/admin/admin.controller.ts` | Users, stats, admin guard | 50 |
| 8 | `web/server-nest/src/logs/logs.module.ts` | Module | 10 |
| 9 | `web/server-nest/src/logs/logs.controller.ts` | Server logs endpoint | 30 |

**Acceptance criteria:**
- [ ] Все API endpoints из Express работают идентично в NestJS
- [ ] Supabase queries вместо SQLite
- [ ] Auth guard на всех protected routes

### 2.6 NestJS WebSocket Gateway [danil]

| # | File | Purpose | Lines (est.) |
| - | ---- | ------- | ------------ |
| 1 | `web/server-nest/src/ws/ws.module.ts` | Module | 10 |
| 2 | `web/server-nest/src/ws/ws.gateway.ts` | WebSocket gateway (auth, subscribe, spread updates) | 200 |
| 3 | `web/server-nest/src/ws/spread-recorder.service.ts` | Background spread recording every 2s | 80 |
| 4 | `web/server-nest/src/ws/funding-subscriber.service.ts` | Funding rate subscriptions | 80 |

**Key difference from Express:** NestJS `@WebSocketGateway()` instead of raw `ws` library. Сохранить тот же протокол сообщений (auth, subscribe, spread_update, funding_update, backfill_done, error_event).

**Acceptance criteria:**
- [ ] WS подключение на `/ws`
- [ ] `{ type: 'auth', token }` → `{ type: 'auth_ok' }`
- [ ] spread_update / funding_update / backfill_done работают
- [ ] Background spread recording каждые 2 секунды

### 2.7 Frontend API Update [maxim]

После того как NestJS backend готов и задеплоен.

| # | File | What changes | Risk |
| - | ---- | ------------ | ---- |
| 1 | `web/client/src/lib/api.ts` | BASE URL: configurable (env var), Supabase JWT format | Low |
| 2 | `web/client/src/lib/auth.ts` | Store Supabase JWT, parse user from JWT | Low |
| 3 | `web/client/src/hooks/useWebSocket.ts` | WS URL from env var | Low |
| 4 | `web/client/src/pages/Login.tsx` | If API response format changes | Low |
| 5 | `web/client/src/pages/Register.tsx` | Site password field stays | Low |

**Acceptance criteria:**
- [ ] Фронтенд работает с NestJS backend
- [ ] Login/Register через Supabase Auth
- [ ] WebSocket подключается к NestJS gateway
- [ ] Dashboard, Admin — всё работает как раньше

---

## Phase 3: Credentials Vault + Trading Engine

**Dependencies:** Phase 2 (NestJS + Supabase working)
**Can parallelize:** Credentials (danil backend + maxim frontend) || Trading engine (danil only)

### 3.1 Credentials Vault — Backend [danil]

| # | File | Purpose | Lines (est.) |
| - | ---- | ------- | ------------ |
| 1 | `web/server-nest/src/credentials/credentials.module.ts` | Module | 10 |
| 2 | `web/server-nest/src/credentials/credentials.controller.ts` | CRUD API keys | 60 |
| 3 | `web/server-nest/src/credentials/credentials.service.ts` | Encrypt/decrypt logic | 80 |
| 4 | `web/server-nest/src/credentials/crypto.service.ts` | AES-256-GCM encrypt/decrypt, PBKDF2 key derivation | 60 |

**Encryption flow:**
1. User submits: `{ exchange, api_key, api_secret, passphrase?, password }`
2. Server derives encryption key: `PBKDF2(password, user_id_as_salt, 100000, 32, 'sha256')`
3. Encrypts: `AES-256-GCM(derived_key, random_iv, api_key)` → stores `api_key_enc`, `iv`
4. Same for api_secret and passphrase
5. **Server NEVER stores password or derived key** — only encrypted blobs
6. To use keys (trading): user must provide password → server derives key → decrypts → uses → discards

**Acceptance criteria:**
- [ ] POST `/api/credentials` — добавить ключи (encrypt + store)
- [ ] GET `/api/credentials` — список (exchange, label, created_at — WITHOUT decrypted keys)
- [ ] DELETE `/api/credentials/:id` — удалить
- [ ] POST `/api/credentials/:id/verify` — decrypt + test connection (user provides password)
- [ ] Encrypted data нечитаема без пароля пользователя
- [ ] Несколько аккаунтов на биржу (label: "main", "sub1", etc.)

### 3.2 Credentials Vault — Frontend [maxim]

| # | File | Purpose | Lines (est.) |
| - | ---- | ------- | ------------ |
| 1 | `web/client/src/pages/Credentials.tsx` | Page: list credentials, add/delete/verify | 150 |
| 2 | `web/client/src/components/AddCredentialModal.tsx` | Modal form: exchange, label, api_key, secret, passphrase, password | 100 |
| 3 | `web/client/src/components/CredentialCard.tsx` | Card: exchange icon, label, status, actions | 50 |

**Acceptance criteria:**
- [ ] Страница Credentials доступна из навигации
- [ ] Добавление API ключей: form с exchange selector, api key, secret, (passphrase), password
- [ ] Список добавленных credentials (без показа ключей)
- [ ] Кнопка Verify — проверяет подключение (запрашивает пароль)
- [ ] Кнопка Delete — удаляет с подтверждением
- [ ] Несколько credentials на биржу

### 3.3 Trading Engine — ArbitrageEngine [danil]

Порт из Python `src/execution/arbitrage.py` (~570 строк).

| # | File | Purpose | Lines (est.) |
| - | ---- | ------- | ------------ |
| 1 | `web/server-nest/src/trading/trading.module.ts` | Module | 15 |
| 2 | `web/server-nest/src/trading/engine/arbitrage-engine.ts` | Spread monitoring, chunk execution, modes (open/close/dual) | 300 |
| 3 | `web/server-nest/src/trading/engine/order-executor.ts` | Dual-leg orders, fill tracking, leg-out protection, flatten | 400 |
| 4 | `web/server-nest/src/trading/engine/risk-manager.ts` | Pre-trade check, circuit breakers, margin validation | 100 |
| 5 | `web/server-nest/src/trading/trading.service.ts` | Bot lifecycle: create, start, stop, status | 150 |
| 6 | `web/server-nest/src/trading/trading.controller.ts` | REST API for bot management | 80 |
| 7 | `web/server-nest/src/trading/models/bot.interface.ts` | Bot, ChunkResult, TradeLog interfaces | 40 |
| 8 | `web/server-nest/src/trading/models/order.interface.ts` | OrderRequest, OrderResponse, FillStatus | 30 |

**Key logic to port from Python:**
- `ArbitrageEngine.__init__` → constructor (state, exchanges, risk manager)
- `ArbitrageEngine.run()` → main loop: monitor spread → trigger chunk → confirm fills
- `ArbitrageEngine.execute_chunk()` → place both legs via OrderExecutor
- `OrderExecutor.execute_chunk()` → aggressive limit orders, fill tracking, cancel/retry
- `OrderExecutor.flatten()` → emergency close if one leg fails
- `RiskManager.pre_trade_check()` → validate position size, margin, circuit breakers
- Modes: `open` (enter position), `close` (exit position), `dual` (auto open/close)
- **CRITICAL:** Use `Decimal` equivalent (`decimal.js` or native BigInt math) for all financial calculations

**Per-user bot management:**
- Max 2-3 bots per user
- Bot states: stopped → running → paused/error → stopped
- Each bot has its own decrypted credentials (in memory while running, discarded on stop)
- Bot logs записываются в `bot_logs` table

**Acceptance criteria:**
- [x] Bot CRUD: create, start, stop, get status
- [x] Open mode: monitors spread → executes chunks when spread > threshold
- [x] Close mode: monitors spread → closes when spread < threshold
- [x] Dual mode: auto open/close
- [x] Chunk execution: aggressive limit orders on both exchanges
- [x] Leg-out protection: if one leg fails, flatten the other
- [x] Risk checks before every trade
- [x] Circuit breakers: >3 API failures → pause, spread anomaly → pause
- [ ] Bot logs: every action logged with timestamp and details
- [ ] Max 3 bots per user
- [ ] Financial math uses decimal.js (NEVER float)

### 3.4 Trading UI — Bot Management [maxim]

| # | File | Purpose | Lines (est.) |
| - | ---- | ------- | ------------ |
| 1 | `web/client/src/pages/Trading.tsx` | Page: bot table + create bot form | 180 |
| 2 | `web/client/src/components/BotCard.tsx` | Bot row: ID, Leverage, Mode, Status, Size, Spread, Duration, Actions | 80 |
| 3 | `web/client/src/components/CreateBotModal.tsx` | Modal: pair selection, credentials, mode, chunk/total size, entry spread, leverage | 120 |
| 4 | `web/client/src/components/BotLogs.tsx` | Expandable log viewer per bot | 60 |

**Acceptance criteria:**
- [ ] Таблица ботов: ID, Coin, Exchanges, Mode, Status, Filled/Total, Current Spread, Duration, Actions (Start/Stop/Delete)
- [ ] Create bot: выбор пары, credentials, mode, chunk size, total size, entry spread, leverage
- [ ] Start/Stop кнопки (Stop запрашивает подтверждение)
- [ ] Realtime status updates через WebSocket
- [ ] Expandable логи каждого бота

---

## Phase 4: Monitoring

**Dependencies:** Phase 3 (credentials + trading engine)
**Assignee:** maxim (frontend) + danil (backend endpoints)

### 4.1 Monitoring Backend [danil]

| # | File | Purpose | Lines (est.) |
| - | ---- | ------- | ------------ |
| 1 | `web/server-nest/src/monitoring/monitoring.module.ts` | Module | 10 |
| 2 | `web/server-nest/src/monitoring/monitoring.controller.ts` | Balances, positions, order history, P&L | 80 |
| 3 | `web/server-nest/src/monitoring/monitoring.service.ts` | Fetch from exchanges via user credentials | 100 |

**Endpoints:**
- GET `/api/monitoring/balances` — балансы на всех подключённых биржах (requires password для decrypt)
- GET `/api/monitoring/positions` — открытые позиции
- GET `/api/monitoring/orders?bot_id=X` — order history
- GET `/api/monitoring/pnl?bot_id=X` — P&L calculation

**Acceptance criteria:**
- [ ] Балансы по всем биржам с credentials
- [ ] Позиции (coin, side, size, entry price, unrealized PnL)
- [ ] Order history с детализацией (fills, fees)
- [ ] P&L: realized + unrealized + funding payments

### 4.2 Monitoring Frontend [maxim]

| # | File | Purpose | Lines (est.) |
| - | ---- | ------- | ------------ |
| 1 | `web/client/src/pages/Monitoring.tsx` | Page: tabs (Balances, Positions, Orders, P&L) | 150 |
| 2 | `web/client/src/components/BalanceTable.tsx` | Table: exchange, asset, free, locked, total, USD value | 60 |
| 3 | `web/client/src/components/PositionTable.tsx` | Table: exchange, coin, side, size, entry, mark, PnL | 60 |
| 4 | `web/client/src/components/OrderHistory.tsx` | Table: time, exchange, coin, side, type, price, size, status, fees | 80 |
| 5 | `web/client/src/components/PnLSummary.tsx` | Summary: realized, unrealized, funding, fees, net | 50 |

**Acceptance criteria:**
- [ ] Балансы отображаются в реальном времени (refresh каждые 30с или manual)
- [ ] Позиции с unrealized PnL
- [ ] Order history с фильтром по bot
- [ ] P&L summary per bot и total

---

## Phase 5: Radar (Pair Scanner)

**Dependencies:** Phase 2 (exchange adapters)
**Assignee:** danil (backend) + maxim (frontend)

### 5.1 Radar Backend [danil]

| # | File | Purpose | Lines (est.) |
| - | ---- | ------- | ------------ |
| 1 | `web/server-nest/src/radar/radar.module.ts` | Module | 10 |
| 2 | `web/server-nest/src/radar/radar.controller.ts` | GET /api/radar with filters | 40 |
| 3 | `web/server-nest/src/radar/radar.service.ts` | Scan all pairs across exchanges, compute spreads | 150 |

**Logic:**
- Периодически (каждые 30с) сканирует top-N пар на всех биржах
- Вычисляет funding rate spread для каждой пары exchange A vs exchange B
- Фильтры: min/max spread, exchanges, funding value, funding time, interval, history

**Radar data per pair:**
- coin, exchangeA, exchangeB
- spread (current)
- **F Spread APR** (annualized: spread × periods_per_day × 365)
- fundingA, fundingB
- intervalA, intervalB
- nextFundingA, nextFundingB
- **D/W trend** (day/week trend: up/down/flat — based on historical spread)

**Acceptance criteria:**
- [ ] GET `/api/radar?min_spread=0.01&exchanges=binance,bybit` — возвращает отсортированный список пар
- [ ] Каждая пара содержит все поля из списка выше
- [ ] F Spread APR рассчитывается на сервере
- [ ] D/W trend вычисляется из истории (сравнение среднего спреда 1d/7d назад с текущим)
- [ ] Данные обновляются каждые 30 секунд
- [ ] Фильтры работают на сервере

### 5.2 Radar Frontend [maxim]

| # | File | Purpose | Lines (est.) |
| - | ---- | ------- | ------------ |
| 1 | `web/client/src/pages/Radar.tsx` | Page: filter panel + results table + update interval selector | 200 |
| 2 | `web/client/src/components/RadarFilters.tsx` | Filters: exchanges, min/max spread, funding, interval | 80 |
| 3 | `web/client/src/components/RadarTable.tsx` | Sortable table with F Spread APR, D/W trend icons | 100 |
| 4 | `web/client/src/components/UpdateIntervalSelector.tsx` | Selector: 1s / 2s / 5s / 10s update frequency | 30 |

**Acceptance criteria:**
- [ ] Отдельная вкладка "Radar" в навигации
- [ ] Фильтры: multi-select exchanges, min/max spread, funding value range, interval (4h/8h), sort by
- [ ] **F Spread APR** колонка — годовая доходность спреда
- [ ] **D/W trend** — иконка вверх/вниз/нейтрально для каждой пары
- [ ] **Выбор интервала обновления** — 1s / 2s / 5s / 10s
- [ ] Клик на пару → подставляется в Dashboard (navigate + prefill setup)
- [ ] Ручной ввод пары тоже возможен
- [ ] Auto-refresh с выбранным интервалом

### 5.3 Watchlist [maxim + danil]

Юзер добавляет пары в избранное — видит их графики спредов на одной странице.

**Backend [danil]:** DONE (2026-03-25)

| # | File | Purpose | Lines (est.) | Status |
| - | ---- | ------- | ------------ | ------ |
| 1 | `web/server-nest/src/watchlist/watchlist.module.ts` | Module | 13 | DONE |
| 2 | `web/server-nest/src/watchlist/watchlist.controller.ts` | CRUD watchlist items | 86 | DONE |
| 3 | `web/server-nest/src/watchlist/watchlist.service.ts` | Add/remove pairs, get with spread data | 87 | DONE |
| 4 | `web/server-nest/supabase/migrations/003_watchlist.sql` | DB migration | 16 | DONE |
| 5 | `web/server-nest/src/watchlist/watchlist.service.spec.ts` | Unit tests (9 tests) | 133 | DONE |

DB table (добавить в миграцию):
```sql
CREATE TABLE public.watchlist (
  id BIGSERIAL PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  coin TEXT NOT NULL,
  exchange_a TEXT NOT NULL,
  exchange_b TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(user_id, coin, exchange_a, exchange_b)
);
ALTER TABLE public.watchlist ENABLE ROW LEVEL SECURITY;
CREATE POLICY watchlist_self ON public.watchlist FOR ALL USING (user_id = auth.uid());
```

**Frontend [maxim]:**

| # | File | Purpose | Lines (est.) |
| - | ---- | ------- | ------------ |
| 1 | `web/client/src/pages/Watchlist.tsx` | Page: grid of mini spread charts for saved pairs | 150 |
| 2 | `web/client/src/components/WatchlistCard.tsx` | Card: mini spread chart + current spread + APR + actions | 80 |

**Acceptance criteria:**
- [ ] Кнопка "Add to Watchlist" в Radar и Dashboard
- [ ] Страница Watchlist с grid мини-графиков спредов
- [ ] Каждая карточка: coin, exchanges, текущий спред, APR, мини-график
- [ ] Remove из watchlist
- [ ] Live обновление через WebSocket

---

## Phase 6: UX + Extras

**Dependencies:** Phase 2 (NestJS working)
**Can parallelize:** i18n and responsive are independent

### 6.1 i18n [maxim]

| # | File | Purpose | Lines (est.) |
| - | ---- | ------- | ------------ |
| 1 | `web/client/src/i18n/index.ts` | react-i18next setup | 20 |
| 2 | `web/client/src/i18n/en.json` | English translations | 100 |
| 3 | `web/client/src/i18n/ru.json` | Russian translations | 100 |
| 4 | `web/client/src/components/LanguageSwitcher.tsx` | EN/RU toggle in header | 20 |

**Acceptance criteria:**
- [ ] EN по умолчанию
- [ ] Переключатель EN/RU в header
- [ ] Все UI строки через `t()`, не хардкод
- [ ] Язык сохраняется в localStorage

### 6.2 Responsive (Mobile) [maxim]

Все существующие и новые страницы должны работать на мобильных.

| File | What changes |
| ---- | ------------ |
| `web/client/src/pages/Dashboard.tsx` | Sidebar → bottom sheet или collapsible на mobile |
| `web/client/src/components/SpreadChart.tsx` | Touch-friendly zoom/scroll |
| `web/client/src/pages/Trading.tsx` | Bot cards вместо таблицы на mobile |
| `web/client/src/pages/Monitoring.tsx` | Horizontal scroll tables |
| `web/client/src/pages/Radar.tsx` | Stackable filters |
| `web/client/src/index.css` | Tailwind responsive utilities |

**Acceptance criteria:**
- [ ] Все страницы юзабельны на 375px (iPhone SE)
- [ ] Charts touch-friendly
- [ ] Sidebar на Dashboard — collapsible по умолчанию на mobile
- [ ] Таблицы: horizontal scroll или card layout

### 6.3 Navigation + Roles [danil + maxim]

| # | File | Purpose | Lines (est.) |
| - | ---- | ------- | ------------ |
| 1 | `web/client/src/components/Navigation.tsx` | Tab bar: Dashboard, Trading, Monitoring, Radar, Credentials, Admin | 60 |
| 2 | `web/client/src/App.tsx` | Updated routes | modify |
| 3 | `web/server-nest/src/auth/roles.guard.ts` | Role-based guard (admin/user/vip) | 30 |

**Acceptance criteria:**
- [ ] Navigation component с вкладками
- [ ] Admin panel доступен только admin role
- [ ] VIP role заложен (пока = user)
- [ ] Routes защищены auth guard

---

## Phase 7: Telegram AI-Admin Bot (parallel)

**Dependencies:** Phase 2 (NestJS API available)
**Assignee:** danil

| # | File | Purpose | Lines (est.) |
| - | ---- | ------- | ------------ |
| 1 | `web/server-nest/src/telegram/telegram.module.ts` | Module | 10 |
| 2 | `web/server-nest/src/telegram/telegram.service.ts` | Bot init, message handling | 80 |
| 3 | `web/server-nest/src/telegram/ai.service.ts` | Claude API integration | 60 |
| 4 | `web/server-nest/src/telegram/context.service.ts` | Project context builder for Claude | 40 |

**Scope:**
- Telegram бот (grammy или telegraf)
- Только для admin Telegram IDs (whitelist в env)
- Claude API: system prompt с контекстом проекта
- Команды: /stats (online users, active bots, errors), /bots (list running bots), /ask (free-form question)
- Бюджет: ~$1-3/month (haiku model, short context)

**Acceptance criteria:**
- [ ] Бот отвечает на /stats, /bots, /ask
- [ ] Только whitelist-ed Telegram IDs могут использовать
- [ ] Claude API: haiku model, max 1000 tokens per response
- [ ] Контекст включает: active bots count, recent errors, system status

---

## NOT in Scope (заложить на будущее)

- **Proxies** — per-user proxy configuration для API calls (table `proxies` в схеме не создавать, но не блокировать архитектурно)
- **Notifications** — email/telegram alerts при событиях (bot error, funding rate spike, etc.)
- **News** — market news feed integration
- **Sub-accounts** — one user managing multiple sub-accounts with different strategies
- **Backtesting** — historical spread simulation

## Design Process

Перед кодингом UI — сначала HTML-макет через `/frontend-design`. Макет утверждается Данилом, потом кодится.
После завершения порта на TypeScript — папка `src/` (Python бот) удаляется из проекта.

---

## Edge Cases

| Case | Expected behavior |
| ---- | ----------------- |
| User provides wrong password for credential decryption | 401 error, "Invalid password", do NOT reveal if key exists |
| Exchange API rate limit hit during trading | Exponential backoff (1s, 2s, 4s), max 3 retries, then pause bot |
| One leg filled, other rejected | Flatten filled leg immediately (market order), log as CRITICAL, pause bot |
| WebSocket disconnect during bot operation | Reconnect with backoff, bot pauses spread monitoring, resumes after reconnect |
| Supabase free tier storage limit | Spread history aggregation (>24h: 1/min, >3d: 1/5min), alert admin at 80% |
| User tries to start 4th bot | 400 error, "Maximum 3 bots per user" |
| Concurrent bot start requests for same pair | Mutex/lock per user, second request gets 409 Conflict |
| Railway deployment cold start | Graceful startup: restore running bots from DB state (status=running → restart) |
| Password change | Re-encrypt all credentials with new password-derived key |

## Risk Scenarios

| Scenario | Max loss | Mitigation |
| -------- | -------- | ---------- |
| Leg-out: one exchange fills, other doesn't | Up to chunk_size * max_slippage (e.g., $30 * 0.05% = $0.015 per chunk) | Flatten immediately, circuit breaker pauses bot |
| Exchange goes down mid-trade | Unrealized loss on open position until exchange resumes | Stop-loss on each leg, manual intervention alert |
| API key compromised (DB breach) | None — keys are AES-256-GCM encrypted, useless without user password | Per-user encryption, password never stored |
| Supabase outage | Trading pauses (can't read/write state) | Bot keeps in-memory state, writes to DB when available |
| Spread flash spike → bot enters bad trade | chunk_size * actual_spread_deviation | Spread persistence check (N consecutive readings), circuit breaker for >3 std dev |
| All users max bots simultaneously (300 bots) | High CPU/memory on Railway | Rate limit bot creation, monitor Railway metrics, scale vertically |

## Rules to Enforce

1. `rules/architecture/CODE_STYLE.md` — Decimal для финансовых вычислений, type hints, max 200 lines/file
2. `rules/trading/order-execution.md` — dual-leg execution, leg-out protection, fill management
3. `rules/trading/risk-management.md` — pre-trade validation, circuit breakers, position limits
4. `rules/trading/exchange-api.md` — async, timeouts, rate limits, error handling
5. `rules/architecture/error-handling.md` — specific exceptions, retry logic, never bare catch
6. `rules/architecture/project-structure.md` — module boundaries, dependency direction

## Implementation Priority

```
Phase 1 (bug fixes) ─────────────────── ASAP, both work in parallel
  │
Phase 2 (NestJS + Supabase) ─────────── danil backend, then maxim frontend update
  │
  ├── Phase 3 (Credentials + Trading) ── danil backend + maxim frontend parallel
  │
  ├── Phase 5 (Radar) ───────────────── can start after exchange module (2.4)
  │
  ├── Phase 7 (Telegram) ────────────── parallel, danil only
  │
Phase 4 (Monitoring) ────────────────── after Phase 3 (needs credentials)
  │
Phase 6 (UX + Extras) ───────────────── maxim, can start i18n/responsive anytime after Phase 2
```

## Task Assignment Summary

| Phase | Task | Assignee | Dependencies |
| ----- | ---- | -------- | ------------ |
| 1.1 | Spread history 5 days (backend) | danil | none |
| 1.2 | Spread chart visible range (frontend) | maxim | none |
| 1.3 | Funding interval detection fix | danil | none |
| 1.4 | Funding timer display fix | maxim | none |
| 2.1 | NestJS project setup | danil | Phase 1 |
| 2.2 | Supabase DB schema | danil | 2.1 |
| 2.3 | Auth module | danil | 2.1, 2.2 |
| 2.4 | Exchange module | danil | 2.1 |
| 2.5 | Setup/Symbols/Admin/Logs modules | danil | 2.1, 2.2, 2.3 |
| 2.6 | WebSocket gateway | danil | 2.1, 2.4, 2.5 |
| 2.7 | Frontend API update | maxim | 2.3, 2.5, 2.6 |
| 3.1 | Credentials vault backend | danil | 2.2, 2.3 |
| 3.2 | Credentials vault frontend | maxim | 3.1 |
| 3.3 | Trading engine | danil | 2.4, 3.1 |
| 3.4 | Trading UI | maxim | 3.3 |
| 4.1 | Monitoring backend | danil | 3.1 |
| 4.2 | Monitoring frontend | maxim | 4.1 |
| 5.1 | Radar backend (+ F Spread APR, D/W trend) | danil | 2.4 |
| 5.2 | Radar frontend (+ APR, trend, update interval) | maxim | 5.1 |
| 5.3 | Watchlist backend + frontend | danil + maxim | 2.4, 5.1 |
| 6.1 | i18n | maxim | 2.7 |
| 6.2 | Responsive | maxim | 2.7 |
| 6.3 | Navigation + Roles | danil + maxim | 2.3, 2.7 |
| 7.1 | Telegram AI bot | danil | 2.1 |
