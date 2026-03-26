#!/usr/bin/env bash
# ============================================
# Установка настроек безопасности Claude Code
# Запуск: bash .claude/setup-security.sh
# ============================================

set -e

CLAUDE_DIR="$HOME/.claude"
HOOKS_DIR="$CLAUDE_DIR/hooks"
SKILLS_DIR="$CLAUDE_DIR/skills"

echo ""
echo "=== Установка безопасности Claude Code ==="
echo ""

# ============================================
# 1. Создание директорий
# ============================================
mkdir -p "$HOOKS_DIR"
mkdir -p "$SKILLS_DIR/critic"
mkdir -p "$SKILLS_DIR/test"
mkdir -p "$SKILLS_DIR/monitor"

echo "[1/4] Директории созданы"

# ============================================
# 2. Хук: блокировка опасных bash-команд
# ============================================
cat > "$HOOKS_DIR/block-dangerous.sh" << 'HOOK_END'
#!/usr/bin/env bash
INPUT=$(cat)
COMMAND=$(echo "$INPUT" | node -e "
  try {
    const d = JSON.parse(require('fs').readFileSync('/dev/stdin','utf8'));
    console.log(d.tool_input?.command || '');
  } catch(e) {
    console.log('');
  }
" 2>/dev/null)

if [ -z "$COMMAND" ]; then
  COMMAND=$(echo "$INPUT" | grep -oP '"command"\s*:\s*"\K[^"]+' 2>/dev/null || echo "")
fi

[ -z "$COMMAND" ] && exit 0

NORM=$(echo "$COMMAND" | tr '\t' ' ' | sed 's/  */ /g')
LOWER=$(echo "$NORM" | tr '[:upper:]' '[:lower:]')

if echo "$LOWER" | grep -qE '^git\s+(.*\s+)?commit\s'; then
  exit 0
fi

DANGEROUS_PATTERNS=(
  "rm -rf /"
  "rm -rf ~"
  "rm -rf ."
  "rm -rf *"
  "rmdir /s"
  "del /f /s /q"
  "drop table"
  "drop database"
  "drop schema"
  "truncate table"
  "git push --force"
  "git push -f "
  "git reset --hard"
  "chmod 777"
  "crontab -r"
)

for pattern in "${DANGEROUS_PATTERNS[@]}"; do
  if echo "$LOWER" | grep -qF "$pattern"; then
    echo "BLOCKED: опасная команда ($pattern). Спроси разрешение." >&2
    exit 2
  fi
done

if echo "$LOWER" | grep -qE '\|\s*(bash|sh|eval|source)'; then
  echo "BLOCKED: pipe в интерпретатор запрещён." >&2
  exit 2
fi

if echo "$LOWER" | grep -qE '(node\s+-e|python\s+-c)'; then
  if echo "$LOWER" | grep -qiE '(fs\.unlink|fs\.rmdir|process\.env|child_process|subprocess|os\.remove|shutil\.rmtree)'; then
    echo "BLOCKED: деструктивная операция через eval." >&2
    exit 2
  fi
fi

exit 0
HOOK_END

# ============================================
# 3. Хук: защита файлов + проверка секретов
# ============================================
cat > "$HOOKS_DIR/protect-files.sh" << 'HOOK_END'
#!/usr/bin/env bash
INPUT=$(cat)

FILE_PATH=$(echo "$INPUT" | node -e "
  try {
    const d = JSON.parse(require('fs').readFileSync('/dev/stdin','utf8'));
    console.log(d.tool_input?.file_path || d.tool_input?.path || '');
  } catch(e) {
    console.log('');
  }
" 2>/dev/null)

if [ -z "$FILE_PATH" ]; then
  FILE_PATH=$(echo "$INPUT" | grep -oP '"file_path"\s*:\s*"\K[^"]+' 2>/dev/null || echo "")
fi

[ -z "$FILE_PATH" ] && exit 0

CONTENT=$(echo "$INPUT" | node -e "
  try {
    const d = JSON.parse(require('fs').readFileSync('/dev/stdin','utf8'));
    console.log(d.tool_input?.content || d.tool_input?.new_string || '');
  } catch(e) {
    console.log('');
  }
" 2>/dev/null)

NORM_PATH=$(echo "$FILE_PATH" | sed 's|\\|/|g')
LOWER_PATH=$(echo "$NORM_PATH" | tr '[:upper:]' '[:lower:]')

PROTECTED=(
  "/.env"
  ".env.local"
  ".env.production"
  ".env.staging"
  ".env.development"
  "credentials.json"
  "credentials.yaml"
  "id_rsa"
  "id_ed25519"
  ".npmrc"
  ".netrc"
  ".htpasswd"
  "service-account.json"
  "/.git/"
  "/.ssh/"
  "/secrets/"
  "/.claude/hooks/"
)

if echo "$LOWER_PATH" | grep -qE '\.(example|template|sample)$'; then
  exit 0
fi

for pattern in "${PROTECTED[@]}"; do
  if echo "$LOWER_PATH" | grep -qiF "$pattern"; then
    echo "BLOCKED: файл $FILE_PATH защищён от записи. Спроси разрешение." >&2
    exit 2
  fi
done

if echo "$LOWER_PATH" | grep -qE '\.claude/skills/|/rules/'; then
  exit 0
fi

if [ -n "$CONTENT" ]; then
  FILE_DIR=$(dirname "$FILE_PATH" 2>/dev/null)
  if [ -z "$FILE_DIR" ] || [ ! -d "$FILE_DIR" ]; then
    exit 0
  fi

  REPO_DIR=$(cd "$FILE_DIR" 2>/dev/null && git rev-parse --show-toplevel 2>/dev/null || echo "")
  [ -z "$REPO_DIR" ] && exit 0

  REL_PATH=$(realpath --relative-to="$REPO_DIR" "$FILE_PATH" 2>/dev/null || echo "")
  if [ -n "$REL_PATH" ]; then
    if git -C "$REPO_DIR" check-ignore -q "$REL_PATH" 2>/dev/null; then
      exit 0
    fi
  fi

  if echo "$CONTENT" | grep -qE 'sb_secret_[a-zA-Z0-9_\-]{8,}'; then
    echo "BLOCKED: Supabase Service Role Key обнаружен. Секреты нельзя писать в git-трекаемые файлы." >&2
    exit 2
  fi

  if echo "$CONTENT" | grep -qE 'sk-[a-zA-Z0-9]{20,}'; then
    echo "BLOCKED: API ключ (sk-...) обнаружен. Секреты нельзя писать в git-трекаемые файлы." >&2
    exit 2
  fi

  if echo "$CONTENT" | grep -qE 'AKIA[0-9A-Z]{16}'; then
    echo "BLOCKED: AWS Access Key обнаружен. Секреты нельзя писать в git-трекаемые файлы." >&2
    exit 2
  fi

  if echo "$CONTENT" | grep -qE 'gh[ps]_[a-zA-Z0-9]{36}'; then
    echo "BLOCKED: GitHub token обнаружен. Секреты нельзя писать в git-трекаемые файлы." >&2
    exit 2
  fi

  if echo "$CONTENT" | grep -qE '[0-9]{8,}:[a-zA-Z0-9_\-]{35}'; then
    echo "BLOCKED: Telegram Bot Token обнаружен. Секреты нельзя писать в git-трекаемые файлы." >&2
    exit 2
  fi

  if echo "$CONTENT" | grep -qiE '(api[_-]?key|api[_-]?secret|password|secret[_-]?key|access[_-]?token|private[_-]?key|service[_-]?role[_-]?key)[[:space:]]*[:=][[:space:]]*['"'"'""]?[a-zA-Z0-9_\-]{12,}'; then
    echo "BLOCKED: секрет (key=value) обнаружен. Секреты нельзя писать в git-трекаемые файлы." >&2
    exit 2
  fi
fi

exit 0
HOOK_END

echo "[2/4] Хуки безопасности установлены"

# ============================================
# 4. Глобальные скиллы
# ============================================

# /critic
cat > "$SKILLS_DIR/critic/SKILL.md" << 'SKILL_END'
---
name: critic
description: "Верификатор информации. Проверяет достоверность данных, логику выводов и источники. Используй после /research или отдельно для проверки любого отчёта/утверждения."
user_invocable: true
---

# /critic — Верификация информации

Проверяет достоверность данных, корректность расчётов и логику выводов.

## Когда вызывать

- После `/research` — автоматически
- Вручную — `/critic path/to/report.md`
- Перед архитектурным решением на основе данных

## Что проверяет

1. Фактические утверждения — ищет первоисточник, сравнивает
2. Числовые расчёты — пересчитывает каждую формулу
3. Логику выводов — следует ли вывод из данных
4. URL и источники — открывает, проверяет

## Метки

- [VERIFIED] — подтверждено первоисточником
- [UNVERIFIED] — не удалось проверить
- [CONTRADICTS: ...] — противоречит источнику
- [LOGIC ERROR: ...] — ошибка в расчёте/логике
- [FABRICATED?] — данные не найдены нигде

## NEVER

- Подтверждать без проверки источника
- Помечать VERIFIED если источник недоступен
- Скрывать противоречия

## Input

{{input}}
SKILL_END

# /test
cat > "$SKILLS_DIR/test/SKILL.md" << 'SKILL_END'
---
name: test
description: "Генерация и запуск тестов для изменённого кода. Сам определяет стек (Jest/Vitest/pytest), генерит тесты, запускает, чинит до 3 попыток."
user_invocable: true
---

# /test — Генерация и запуск тестов

## БЕЗОПАСНОСТЬ

- Тесты НЕ вызывают реальные API (биржи, платёжные системы)
- Тесты НЕ используют реальные API ключи
- Все внешние зависимости — ТОЛЬКО моки
- Реальный вызов к бирже = реальные деньги = ЗАПРЕЩЕНО

## Что делает

1. Определяет стек (Jest/Vitest/pytest) по конфигам проекта
2. Генерит тесты для изменённого кода (git diff)
3. Запускает тесты
4. Если тест падает из-за ошибки в тесте — чинит (макс 3 попытки)

## NEVER

- Запускать тесты с реальными API ключами
- Делать реальные HTTP запросы
- Подключаться к продакшен БД
- Удалять существующие тесты

## Input

{{input}}
SKILL_END

# /monitor
cat > "$SKILLS_DIR/monitor/SKILL.md" << 'SKILL_END'
---
name: monitor
description: "Диагностика здоровья проекта: компиляция, линтер, тесты, размер файлов. Только диагностика — не чинит, уведомляет."
user_invocable: true
---

# /monitor — Диагностика здоровья проекта

Быстрая проверка состояния проекта. Не чинит — только сообщает.

## Что проверяет

1. Компиляция (tsc / py_compile)
2. Линтер (если настроен)
3. Тесты (Jest / Vitest / pytest)
4. Размер файлов (макс 200 строк)

## Формат вывода

- ✅ — всё ок
- ⚠️ — работает, но есть замечания
- ❌ — сломано
- ⬚ — не настроено

## NEVER

- Чинить что-либо самостоятельно
- Скрывать проблемы

## Input

{{input}}
SKILL_END

echo "[3/4] Скиллы установлены (/critic, /test, /monitor)"

# ============================================
# 5. Обновление settings.json
# ============================================

SETTINGS_FILE="$CLAUDE_DIR/settings.json"

if [ ! -f "$SETTINGS_FILE" ]; then
  # Создаём минимальный settings.json
  cat > "$SETTINGS_FILE" << 'SETTINGS_END'
{
  "permissions": {
    "deny": [
      "Bash(rm -rf /)",
      "Bash(rm -rf ~)",
      "Bash(rm -rf .)",
      "Bash(rm -rf *)",
      "Bash(git push --force:*)",
      "Bash(git push -f:*)",
      "Bash(git reset --hard:*)",
      "Bash(drop database:*)",
      "Bash(DROP TABLE:*)",
      "Bash(curl * | bash)",
      "Bash(wget * | bash)"
    ]
  },
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Bash",
        "hooks": [
          {
            "type": "command",
            "command": "bash $HOME/.claude/hooks/block-dangerous.sh",
            "timeout": 10
          }
        ]
      },
      {
        "matcher": "Edit|Write",
        "hooks": [
          {
            "type": "command",
            "command": "bash $HOME/.claude/hooks/protect-files.sh",
            "timeout": 10
          }
        ]
      }
    ]
  }
}
SETTINGS_END
  echo "[4/4] settings.json создан с настройками безопасности"
else
  echo "[4/4] settings.json уже существует — проверь вручную что хуки настроены"
  echo "      Нужные хуки в PreToolUse:"
  echo "        - Bash → bash \$HOME/.claude/hooks/block-dangerous.sh"
  echo "        - Edit|Write → bash \$HOME/.claude/hooks/protect-files.sh"
fi

echo ""
echo "=== Установка завершена ==="
echo ""
echo "Что установлено:"
echo "  - Хук block-dangerous.sh — блокирует rm -rf, force push, curl|bash"
echo "  - Хук protect-files.sh — блокирует запись секретов в git-файлы"
echo "  - Скилл /critic — проверка достоверности данных"
echo "  - Скилл /test — генерация и запуск тестов (без реальных API!)"
echo "  - Скилл /monitor — диагностика здоровья проекта"
echo ""
echo "Перезапусти Claude Code чтобы изменения вступили в силу."
echo ""
