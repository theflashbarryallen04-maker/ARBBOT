# CLAUDE.md — Funding Rate Arbitrage Bot (Binance / Phemex / Bybit)

## ЯЗЫК ОБЩЕНИЯ

Всё общение, отчёты, комментарии и ответы — **только на русском языке**. Это правило действует всегда и без исключений. Код и технические идентификаторы остаются как есть.

---

## ОБЪЯСНЕНИЕ БАГОВ И ПРОБЛЕМ

При обсуждении любого бага, ошибки или проблемы с ботом — **всегда**:

1. Объяснить проблему одним предложением
2. Привести реальный пример: конкретная пара, цена, объём, что происходит на каждом шаге, итог в деньгах
3. Только после этого — предлагать решения или задавать вопрос

Абстрактные описания без примеров запрещены. Это правило действует для всех агентов: architect, builder, reviewer, researcher.

---

## TEAM — СОВМЕСТНАЯ РАБОТА

**Проект ведётся вдвоём.** Claude Code выступает координатором команды.

| Кто     | GitHub                          | Роль                        | Стиль общения              |
| ------- | ------------------------------- | --------------------------- | -------------------------- |
| Данил   | `malzahar1509`                  | Лид, архитектура, разработка | Неформально, можно термины |
| Максим  | `theflashbarryallen04-maker`    | Напарник, задачи по назначению | Подробные объяснения, простой язык |

### При старте каждой сессии — ОБЯЗАТЕЛЬНО:

1. Определи кто перед тобой (Данил или Максим)
2. Покажи что сделал напарник (git log + tasks/)
3. Покажи активные задачи и кто что делает
4. Расскажи о найденных граблях и багах
5. Предложи чем заняться

### Git-воркфлоу:

- Ветки: `danil/task-name`, `maxim/task-name`
- Перед работой: `git pull origin main`
- Готово → PR в main
- Не лезь в файлы напарника без согласования

**Полные правила:** `.claude/rules/workflow/teamwork.md`

---

## HOW RULES WORK IN THIS PROJECT

Rules are enforced via **three layers**:

1. **`.claude/rules/`** — Auto-injected by file path (globs). Condensed NEVER lists and checklists.
2. **`rules/`** — Full reference docs. Read when `.claude/rules/` says "Full reference: ..."
3. **This file (CLAUDE.md)** — Working protocol and routing. Always loaded.

---

## CONTEXT RECOVERY (AFTER COMPACTION)

1. Read `rules/LESSONS.md`
2. Read the **active task file** from `tasks/`
3. `.claude/rules/` auto-injects when you touch files — read full docs if context is unclear

---

## MANDATORY ROUTING (before ANY action)

**This is the FIRST thing you evaluate. Before reading code, before exploring, before planning.**

Classify the user's request:

| Signal                                                                   | Route            | What you do                                                                                                                             |
| ------------------------------------------------------------------------ | ---------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Describes a new feature, strategy, or behavior change touching 2+ files  | **`/architect`** | Invoke `/architect` immediately. Do NOT read code, do NOT explore, do NOT ask questions yourself. The architect agent does all of that. |
| Says `/build` or there's a `READY_FOR_IMPLEMENTATION` task file          | **`/build`**     | Invoke `/build` immediately. Do NOT implement manually.                                                                                 |
| Says `/review` or build just completed and user wants to audit           | **`/review`**    | Invoke `/review`. Runs automated audit + collects user feedback + routes each finding.                                                  |
| Says `/research` or asks to investigate markets, APIs, rates, exchanges  | **`/research`**  | Invoke `/research`. Deep investigation agent with web access.                                                                           |
| Single-file fix, typo, config tweak, question, or says "quick fix"       | **Quick mode**   | Edit directly. No ceremony needed.                                                                                                      |

### Fast Triage Escalation

If you initially classify a request as **Quick mode** (looks like a small fix), you may begin lightweight exploration (Glob/Grep/Read). But **monitor complexity as you go:**

- Touches strategy engine + exchange connector → **2+ files**
- Requires adding parameters that propagate through layers → **2+ files**
- Needs changes in connectors + strategy + risk manager → **2+ files**

**The moment you discover 2+ files will change: STOP exploring, invoke `/architect`, and pass along what you've already learned.** Do NOT continue researching or start implementing. The architect agent takes over from that point.

This is a one-way escalation — once you escalate, you don't come back to Quick mode.

**NEVER do the architect's job yourself.** If the request needs research + planning, invoke `/architect` — don't start reading code and asking questions in the main conversation. The architect agent has scoped tools and constraints that you don't.

**NEVER implement manually when `/build` exists.** The builder has self-correction loops, decision audits, and deterministic gates that manual implementation skips.

**When in doubt:** ask the user "Should I run `/architect` on this, or is it a quick fix?"

---

## FOUR-ROLE PROTOCOL

### Role 1: Architect (`/architect`)

Interactive researcher + planner. Challenges assumptions, maps impact, produces a task spec in `tasks/`. **Writes zero code.**

Triggers: new features, multi-file changes, architectural questions, "how should we build X?"

### Role 2: Builder (`/build`)

Self-correcting implementor. Takes a task spec → implements → enforces rules → tests → decision-audits → fixes. Max 3 correction rounds, then asks user for guidance.

Blueprint: context analysis → implement → enforce-rules.sh → test → self-audit → decision audit → fix → repeat.

### Role 3: Reviewer (`/review`)

Post-build audit + feedback router. Runs automated audit, collects user observations, classifies each finding, routes to the right action.

Classification: quick fix (edit now) → builder correction (resume `/build`) → re-architect (resume `/architect`) → new feature (fresh `/architect`).

### Role 4: Researcher (`/research`)

Deep investigation agent with web access. Researches exchange APIs, funding rate data, market conditions, competitor strategies. Produces structured research reports in `research/`.

Triggers: "research X", "investigate Y", "what are the funding rates for...", API documentation questions, market analysis.

### Quick Mode (lightweight pipeline)

For single-file fixes, typos, config tweaks: edit directly. Hooks still enforce rules. Then run `/review` — it auto-scales to light mode (enforce-rules + quick context check + "looks good?"). Every change goes through the pipeline, but small changes go fast.

### Deterministic Gates (automatic)

- **PreToolUse:** `require-task-file.sh` blocks `src/` edits without an active task file (forces `/architect` first)
- **PreToolUse:** `pre-write-check.sh` blocks writes to wrong locations before they happen
- **PostToolUse:** `enforce-rules.sh` blocks rule violations after every Edit/Write
- **resolve-context.sh:** Returns scoped rules per file (used by `/build` for focused agent prompts)

---

## TASK MANAGEMENT

**Create a task file for:** features, strategies, refactors, bug fixes touching 2+ files, architectural decisions.
**Skip for:** single-line fixes, typos, config tweaks, questions.

```
tasks/{YYYY-MM-DD}-{name-of-task}.md          # single task
tasks/{domain}/                                # multi-part: folder grouped by domain
```

Task lifecycle: `READY_FOR_IMPLEMENTATION` → `IN_PROGRESS` → `AWAITING_REVIEW` → `DONE`

`/build` sets `AWAITING_REVIEW` when complete. Only `/review` can set `DONE`.

---

## RESEARCH MANAGEMENT

Research output goes to `research/`:

```
research/{YYYY-MM-DD}-{topic}.md              # research report
research/data/                                 # raw data, API responses, rate snapshots
```

Research lifecycle: `/research` produces a report → user reviews → findings feed into `/architect` for implementation.

---

## PROJECT DOMAIN

This is a **funding rate arbitrage bot** operating across **Binance**, **Phemex**, and **Bybit** centralized exchanges.

**Core concept:** Funding rates on perpetual futures differ between exchanges. When one exchange's funding rate is significantly higher than another's, we open opposing positions on both exchanges to capture the funding rate differential while remaining market-neutral.

**Key components:**
- **Exchange connectors** — Binance, Phemex, Bybit API integrations via CCXT (REST + WebSocket)
- **Funding rate monitor** — Real-time tracking of funding rates across both exchanges
- **Strategy engine** — Identifies profitable funding rate differentials, calculates entry/exit
- **Risk manager** — Position sizing, exposure limits, max drawdown, correlation checks
- **Order executor** — Simultaneous order placement on both exchanges
- **Portfolio tracker** — P&L tracking, position management, balance reconciliation

---

## DOC VERSIONING

Each rules doc has a version. Bump patch on modify, minor for new sections, major on user request.

---

## REFERENCES

| Document                        | Path                             |
| ------------------------------- | -------------------------------- |
| Funding rate arb mechanics      | `rules/FUNDING_RATE_ARB.md`      |
| Risk management                 | `rules/RISK_MANAGEMENT.md`       |
| Exchange API patterns           | `rules/EXCHANGE_API.md`          |
| Research protocol               | `rules/RESEARCH_PROTOCOL.md`     |
| Project structure               | `rules/architecture/PROJECT_STRUCTURE.md` |
| Code style                      | `rules/architecture/CODE_STYLE.md` |
| Bot identity                    | `rules/BOT_IDENTITY.md`          |
| Bot identity (RU)               | `rules/BOT_IDENTITY_RU.md`       |
| Lessons log                     | `rules/LESSONS.md`               |
| Decision log                    | `rules/DECISION_LOG.md`          |
