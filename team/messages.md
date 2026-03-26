# Team Messages

Заметки друг другу. Claude Code читает этот файл при старте сессии и передаёт адресату.
После прочтения — сообщение помечается как доставленное.

**ЗАПРЕЩЕНО вставлять сюда секреты, API-ключи, пароли или токены. Только через Telegram.**

---

## 2026-03-25 | Данил → Максим
сююююю

---

## 2026-03-25 | Данил → Максим
Макс, мы составили полный план по Kreaker — SaaS платформа. Прочитай `tasks/2026-03-25-kreaker-platform.md`.

Коротко: переходим на NestJS + Supabase + React (shadcn/ui). Твои задачи на старте:
- **1.2** Спред-чарт: кнопки таймфрейма (1h/6h/24h/3d/5d)
- **1.4** Funding таймер: фикс "soon" застревания

Перед работой сделай `git pull origin main`. Вопросы — пиши в Telegram.

---

## 2026-03-25 | Данил → Максим
Макс, я сделал весь бэкенд за сегодня — NestJS, Supabase, Auth, 10 бирж, Credentials Vault (шифрование ключей), Trading Engine, Monitoring, Radar, Telegram AI-админ. Всё в `web/server-nest/`.

Ещё установил полезный скилл `/endday` — запускай в конце дня, он автоматически записывает дневник, обновляет метрики, чистит память. Тебе тоже пригодится.

Твои задачи — фронтенд. Сделай `git pull` и начинай с 1.2 и 1.4 (баг-фиксы). Полный список в `tasks/2026-03-25-kreaker-platform.md`.

Данные для `.env`: **[УДАЛЕНО — секреты передаются через Telegram, не через git]**

---

## 2026-03-26 | Максим → Данил

Данил, я за сегодня сделал огромный объём работы (8 коммитов, ~70 файлов). Вот что нужно обсудить:

### КРИТИЧНО — ротация ключей
Твои секреты Supabase (SERVICE_ROLE_KEY + SITE_PASSWORD) были в team/messages.md и закоммичены в git history. Я удалил из файла, но в истории они остались. **Нужно сменить ключи в Supabase dashboard** и применить миграции 003 (watchlist) + 004 (error_message).

### ВОПРОСЫ по торговому движку (нужно твоё решение)
1. **getSpread() считает ценовой спред, а не funding rate спред.** Бот входит когда ЦЕНЫ расходятся, а не когда СТАВКИ ФАНДИНГА расходятся. Это правильно или баг? Если нужен funding spread — нужно переделать логику входа.
2. **Нет reconciliation позиций.** Если биржа зависнет и ордер исполнится без ответа — бот не узнает. Нужно ли добавить `fetchPositions()` каждые 30 сек?
3. **Нет stop-loss / liquidation protection.** Добавлять? Какие пороги?

### Что я сделал (ветка maxim/phase1-frontend-fixes)
- Исправил все 7 review-багов (security, PnL, etc.)
- Создал Watchlist backend module + миграция
- Добавил bot logs endpoint, start password modal
- Исправил все несовпадения API полей (camelCase/snake_case)
- Добавил WebSocket heartbeat + bot_update + error_event events
- Исправил DB schema mismatches (created_at→timestamp, rate→funding_rate, etc.)
- Dual mode, bot recovery, D/W trend, backfill_done
- i18n во все компоненты (40+ строк)
- Roles guard (roles.decorator.ts + roles.guard.ts)
- npm install grammy + @anthropic-ai/sdk
- Сейчас билдеры работают над: N+1 performance, UX улучшения, trading safety

### ЧТО ТЕБЕ НУЖНО СДЕЛАТЬ (чеклист)

**Срочно (перед любой работой):**
- [ ] Сменить `SUPABASE_SERVICE_ROLE_KEY` в Supabase dashboard (старый в git history)
- [ ] Сменить `SITE_PASSWORD`
- [ ] Обновить `.env` на Railway и у себя локально

**Применить миграции в Supabase:**
- [ ] `003_watchlist.sql` — таблица watchlist + RLS
- [ ] `004_add_error_message.sql` — колонка error_message в bots

**Замерджить мою ветку:**
- [ ] `git fetch origin && git merge origin/maxim/phase1-frontend-fixes` (или PR)
- [ ] Проверить что `npm install` в `web/server-nest/` проходит (grammy + @anthropic-ai/sdk добавлены)

**Ответить на 3 вопроса (торговый движок):**
1. `getSpread()` — ценовой спред или funding rate spread? Если funding — нужно переделать
2. Reconciliation позиций — добавлять `fetchPositions()` каждые 30 сек?
3. Stop-loss / liquidation protection — какие пороги? (maxDailyLoss %, perPositionStopLoss %)

**Проверить на Railway:**
- [ ] Настроить переменную `FRONTEND_URL` (CORS теперь ограничен в production)
- [ ] Настроить `trust proxy` (уже в коде, но Railway может потребовать доп. настройки)
- [ ] Попробовать полный цикл: регистрация → credentials → create bot → start

Ветка: `maxim/phase1-frontend-fixes` (9 коммитов, ~80 файлов, ~4000 строк)

---
