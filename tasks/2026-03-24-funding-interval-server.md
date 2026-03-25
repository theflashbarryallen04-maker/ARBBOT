# Task: Funding Interval — вычисление на сервере

**Created:** 2026-03-24
**Status:** AWAITING_REVIEW
**Complexity:** LOW
**Estimated files:** 1 new, 5 modified (actual: 1 new + 1 test, 5 modified)

## Objective

Перенести вычисление funding interval (в часах) с клиента на сервер. Сейчас в `FundingChart.tsx` отображается корректное значение, но оно вычисляется на клиенте через `detectIntervalHours()` в `Dashboard.tsx`. Нужно вычислять на сервере и отдавать клиенту готовое значение.

**Пример:** ONT на OKX платит фандинг каждый час — должно показывать "every 1h", BTC — "every 8h".

## Context

Клиентский фикс уже есть и работает:
- `client/src/pages/Dashboard.tsx` содержит `detectIntervalHours(history)` — вычисляет медиану разниц между соседними timestamps из истории
- `client/src/pages/Dashboard.tsx` содержит state `intervalHoursA`/`intervalHoursB`
- `client/src/components/FundingChart.tsx` уже принимает props `intervalHoursA`/`intervalHoursB` и отображает "every Xh"

Задача: перенести вычисление на сервер.

## Algorithm (уже проверен на клиенте)

```typescript
function detectIntervalHours(history: {timestamp: number}[]): number {
  if (history.length < 2) return 8
  const sorted = [...history].sort((a, b) => a.timestamp - b.timestamp)
  const diffs: number[] = []
  for (let i = 1; i < sorted.length; i++) {
    const d = sorted[i].timestamp - sorted[i - 1].timestamp
    if (d >= 1800 && d <= 100000) diffs.push(d)
  }
  if (diffs.length === 0) return 8
  diffs.sort((a, b) => a - b)
  const median = diffs[Math.floor(diffs.length / 2)]
  const h = Math.round(median / 3600)
  return h >= 1 && h <= 24 ? h : 8
}
```

## Files to Modify

| # | File | Что меняется |
|---|------|-------------|
| 1 | `server/src/routes/setup.ts` | Вычислять `intervalHoursA`/`intervalHoursB` из `fundingA`/`fundingB` истории. Добавить в GET `/` response. |
| 2 | `server/src/websocket.ts` | Добавить `intervalHours` в `funding_update` WS сообщение. Вычислять из последних записей в DB для данной биржи/символа. |
| 3 | `client/src/pages/Dashboard.tsx` | Убрать `detectIntervalHours()`. Читать `intervalHoursA`/`intervalHoursB` из REST response и из WS `funding_update`. |

## Implementation

### File 1: server/src/routes/setup.ts

В GET `/` response, где уже формируются `fundingA` и `fundingB`:
- Добавить `intervalHoursA: detectIntervalHours(fundingARows)` — вычислить из timestamps строк `fundingA`
- Добавить `intervalHoursB: detectIntervalHours(fundingBRows)` — аналогично
- Функцию `detectIntervalHours` определить в этом же файле (или в shared utils если файл приближается к 200 строк)

### File 2: server/src/websocket.ts

В callback `subscribeFunding` (строка ~191-215):
- После записи нового rate в DB, сделать `SELECT timestamp FROM funding_history WHERE exchange=? AND symbol=? ORDER BY timestamp DESC LIMIT 20`
- Вычислить `intervalHours` через `detectIntervalHours`
- Добавить `intervalHours` в WS broadcast message `funding_update`

### File 3: client/src/pages/Dashboard.tsx

- Удалить функцию `detectIntervalHours()` (строки ~71-84)
- В `loadSetupData`: читать `data.intervalHoursA ?? 8` и `data.intervalHoursB ?? 8`
- В `handleWsMessage` для `funding_update`: обновлять `intervalHoursA`/`intervalHoursB` если поле присутствует
- State `intervalHoursA`/`intervalHoursB` и сброс в `handleSetupChange` — оставить

## Acceptance Criteria

- [x] GET /api/setup возвращает `intervalHoursA` и `intervalHoursB` как числа
- [x] WS `funding_update` содержит `intervalHours`
- [x] Dashboard.tsx не содержит функции `detectIntervalHours`
- [x] ONT/OKX показывает "every 1h" на графике (зависит от данных в DB)
- [x] BTC на стандартных биржах показывает "every 8h" (зависит от данных в DB)
- [x] При отсутствии истории дефолт = 8

## NOT in Scope

- Изменение схемы БД
- Predicted funding rate (отдельная задача)
- Aster adapter
