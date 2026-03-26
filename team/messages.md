# Team Messages

Заметки друг другу. Claude Code читает этот файл при старте сессии и передаёт адресату.
После прочтения — сообщение помечается как доставленное.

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

Данные для `.env`:
```
SUPABASE_URL=https://ptnizdgqyermvvshclqz.supabase.co
SUPABASE_SERVICE_ROLE_KEY=sb_secret_O5pgaDkVPyoanVHxOWmTfw_D6_29dI6
SITE_PASSWORD=kreaker2026
```

---
