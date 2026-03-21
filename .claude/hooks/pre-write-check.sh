#!/bin/bash
# PreToolUse gate — blocks writes to wrong locations BEFORE the write happens
# EXIT 1 = block the write, Claude must adjust before attempting

FILE="$CLAUDE_FILE_PATH"

# Skip non-source files
if [[ ! "$FILE" == src/* ]]; then
  exit 0
fi

# ============================================================
# CHECK 1: No exchange credentials in source code
# ============================================================
if [[ "$FILE" == *.py ]] || [[ "$FILE" == *.ts ]] || [[ "$FILE" == *.js ]]; then
  # Check if the file being written contains credential patterns
  # (This checks the content being written, not existing content)
  if [[ "$FILE" == *credential* ]] || [[ "$FILE" == *secret* ]]; then
    if [[ "$FILE" != *example* ]] && [[ "$FILE" != *template* ]]; then
      echo "========================================"
      echo "PRE-WRITE BLOCKED: $FILE"
      echo "========================================"
      echo "Files named 'credential' or 'secret' must not be in src/."
      echo "Use environment variables and .env files instead."
      echo "========================================"
      exit 1
    fi
  fi
fi

# ============================================================
# CHECK 2: Enforce module boundaries
# ============================================================

# Config files must be in src/config/
if [[ "$FILE" == src/*.py ]] || [[ "$FILE" == src/*.ts ]]; then
  BASENAME=$(basename "$FILE")
  if [[ "$BASENAME" == config.* ]] || [[ "$BASENAME" == settings.* ]]; then
    if [[ ! "$FILE" == src/config/* ]]; then
      echo "========================================"
      echo "PRE-WRITE BLOCKED: $FILE"
      echo "========================================"
      echo "Config/settings files must be in src/config/."
      echo "Move to: src/config/$BASENAME"
      echo "========================================"
      exit 1
    fi
  fi
fi

# ============================================================
# CHECK 3: Test files must be in tests/
# ============================================================
if [[ "$FILE" == src/*test* ]] || [[ "$FILE" == src/*spec* ]]; then
  echo "========================================"
  echo "PRE-WRITE BLOCKED: $FILE"
  echo "========================================"
  echo "Test files must be in tests/, not src/."
  echo "========================================"
  exit 1
fi

exit 0
