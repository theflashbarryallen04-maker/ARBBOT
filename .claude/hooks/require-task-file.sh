#!/bin/bash
# PreToolUse gate — blocks src/ edits if no active task file exists
# Enforces: /architect → task file → /build flow
# EXIT 1 = block the edit
#
# Skip conditions (quick mode — no task file needed):
#   - Non-src files (config, rules, tasks, docs, research)
#   - Files in .claude/, rules/, tasks/, research/
#   - CLAUDE_SKIP_TASK_GATE=1 env var (escape hatch)

FILE="$CLAUDE_FILE_PATH"

# ============================================================
# SKIP CONDITIONS (quick mode — no ceremony needed)
# ============================================================

# Skip non-src files entirely
if [[ ! "$FILE" == src/* ]]; then
  exit 0
fi

# Escape hatch — user explicitly opted out
if [[ "$CLAUDE_SKIP_TASK_GATE" == "1" ]]; then
  exit 0
fi

# Skip config files
if [[ "$FILE" == src/config/* ]]; then
  exit 0
fi

# Skip type definition files
if [[ "$FILE" == *.d.ts ]] || [[ "$FILE" == *types.py ]] || [[ "$FILE" == *types.ts ]]; then
  exit 0
fi

# Skip __init__.py files
if [[ "$(basename "$FILE")" == "__init__.py" ]]; then
  exit 0
fi

# Skip index.ts barrel files
if [[ "$(basename "$FILE")" == "index.ts" ]]; then
  exit 0
fi

# ============================================================
# CHECK: Does an active task file exist?
# ============================================================

# Look for any task file with READY_FOR_IMPLEMENTATION or IN_PROGRESS
# created in the last 7 days
ACTIVE_TASK=$(find tasks/ -name "*.md" -mtime -7 2>/dev/null | head -20 | xargs grep -l 'READY_FOR_IMPLEMENTATION\|IN_PROGRESS' 2>/dev/null | head -1)

if [ -n "$ACTIVE_TASK" ]; then
  # Active task exists — allow the edit
  exit 0
fi

# ============================================================
# BLOCK: No active task file
# ============================================================
echo "========================================"
echo "WORKFLOW GATE: No active task file found"
echo "========================================"
echo ""
echo "You're editing src/ files without a task spec."
echo "Per the architect-builder protocol:"
echo ""
echo "  1. Run /architect first — produces a task file in tasks/"
echo "  2. Run /build — implements from the task spec"
echo ""
echo "For single-file quick fixes, set: CLAUDE_SKIP_TASK_GATE=1"
echo "Or create a minimal task file manually."
echo ""
echo "Blocked file: $FILE"
echo "========================================"
exit 1
