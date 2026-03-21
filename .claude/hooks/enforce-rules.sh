#!/bin/bash
# Deterministic rule enforcement hook
# Runs after every Edit/Write on source files
# EXIT 1 = block the edit, Claude must fix before continuing

FILE="$CLAUDE_FILE_PATH"
ERRORS=()

# Skip non-source files
if [[ ! "$FILE" == *.py ]] && [[ ! "$FILE" == *.ts ]] && [[ ! "$FILE" == *.js ]]; then
  exit 0
fi

# Skip test files, config files
if [[ "$FILE" == *test_* ]] || [[ "$FILE" == *_test.* ]] || [[ "$FILE" == *.test.* ]] || [[ "$FILE" == *.spec.* ]] || [[ "$FILE" == *.config.* ]]; then
  exit 0
fi

# ============================================================
# GATE 1: File length
# ============================================================
LINE_COUNT=$(wc -l < "$FILE")

if [[ "$FILE" == *.py ]]; then
  if [ "$LINE_COUNT" -gt 200 ]; then
    ERRORS+=("VIOLATION: Python file exceeds 200 lines ($LINE_COUNT lines). Split into focused modules.")
  fi
fi

if [[ "$FILE" == *.ts ]] || [[ "$FILE" == *.js ]]; then
  if [ "$LINE_COUNT" -gt 200 ]; then
    ERRORS+=("VIOLATION: File exceeds 200 lines ($LINE_COUNT lines). Split into focused modules.")
  fi
fi

# ============================================================
# GATE 2: No hardcoded API keys/secrets
# ============================================================
SECRETS=$(grep -nP '(api_key|api_secret|apiKey|apiSecret|password|token)\s*=\s*["\x27][A-Za-z0-9]{16,}' "$FILE" 2>/dev/null | grep -v '#.*api_key\|//.*api_key\|\.env\|os\.environ\|process\.env\|getenv' || true)
if [ -n "$SECRETS" ]; then
  ERRORS+=("CRITICAL: Hardcoded API key/secret detected. Use environment variables:")
  ERRORS+=("$SECRETS")
fi

# ============================================================
# GATE 3: No float for financial calculations (Python)
# ============================================================
if [[ "$FILE" == *.py ]]; then
  # Detect float() in calculation context
  FLOAT_CALC=$(grep -nP '\bfloat\s*\(' "$FILE" 2>/dev/null | grep -v '#.*float\|import\|typing\|# type' || true)
  if [ -n "$FLOAT_CALC" ]; then
    # Check if Decimal is imported — if not, it's likely misuse
    HAS_DECIMAL=$(grep -c 'from decimal import\|import decimal' "$FILE" 2>/dev/null || echo "0")
    if [ "$HAS_DECIMAL" -eq 0 ]; then
      ERRORS+=("WARNING: float() used without Decimal import. For financial calculations, use Decimal:")
      ERRORS+=("$FLOAT_CALC")
    fi
  fi
fi

# ============================================================
# GATE 4: No bare except (Python)
# ============================================================
if [[ "$FILE" == *.py ]]; then
  BARE_EXCEPT=$(grep -nP '^\s*except\s*:' "$FILE" 2>/dev/null || true)
  if [ -n "$BARE_EXCEPT" ]; then
    ERRORS+=("VIOLATION: Bare 'except:' detected. Always catch specific exceptions:")
    ERRORS+=("$BARE_EXCEPT")
  fi
fi

# ============================================================
# GATE 5: No import * (Python)
# ============================================================
if [[ "$FILE" == *.py ]]; then
  STAR_IMPORT=$(grep -nP '^\s*from\s+\S+\s+import\s+\*' "$FILE" 2>/dev/null || true)
  if [ -n "$STAR_IMPORT" ]; then
    ERRORS+=("VIOLATION: 'from X import *' detected. Use explicit imports:")
    ERRORS+=("$STAR_IMPORT")
  fi
fi

# ============================================================
# GATE 6: No print() for logging (Python)
# ============================================================
if [[ "$FILE" == *.py ]]; then
  PRINTS=$(grep -nP '^\s*print\s*\(' "$FILE" 2>/dev/null | grep -v '#.*print\|# debug\|if __name__' || true)
  if [ -n "$PRINTS" ]; then
    HAS_LOGGING=$(grep -c 'import logging\|from logging' "$FILE" 2>/dev/null || echo "0")
    if [ "$HAS_LOGGING" -eq 0 ]; then
      ERRORS+=("VIOLATION: print() used instead of logging module:")
      ERRORS+=("$PRINTS")
    fi
  fi
fi

# ============================================================
# GATE 7: No 'any' type (TypeScript)
# ============================================================
if [[ "$FILE" == *.ts ]]; then
  ANY_TYPE=$(grep -nP ':\s*any\b' "$FILE" 2>/dev/null | grep -v '//.*any\|/\*.*any' || true)
  if [ -n "$ANY_TYPE" ]; then
    ERRORS+=("VIOLATION: 'any' type detected. Use specific types:")
    ERRORS+=("$ANY_TYPE")
  fi
fi

# ============================================================
# GATE 8: No console.log for logging (TypeScript/JS)
# ============================================================
if [[ "$FILE" == *.ts ]] || [[ "$FILE" == *.js ]]; then
  CONSOLE_LOG=$(grep -nP '^\s*console\.(log|info|warn|error)\s*\(' "$FILE" 2>/dev/null | grep -v '//.*console' || true)
  if [ -n "$CONSOLE_LOG" ]; then
    ERRORS+=("WARNING: console.log used. Consider using a structured logger:")
    ERRORS+=("$CONSOLE_LOG")
  fi
fi

# ============================================================
# GATE 9: Missing type hints on functions (Python)
# ============================================================
if [[ "$FILE" == *.py ]]; then
  # Functions without return type hint
  NO_RETURN_HINT=$(grep -nP '^\s*def\s+[a-zA-Z_]\w*\s*\([^)]*\)\s*:' "$FILE" 2>/dev/null | grep -v '\->' | grep -v '__init__\|__str__\|__repr__' || true)
  if [ -n "$NO_RETURN_HINT" ]; then
    ERRORS+=("WARNING: Function missing return type hint:")
    ERRORS+=("$NO_RETURN_HINT")
  fi
fi

# ============================================================
# GATE 10: Architecture — no cross-layer imports
# ============================================================
# Strategy should not import from connectors directly (use interfaces)
if [[ "$FILE" == src/strategy/* ]] || [[ "$FILE" == src/strategies/* ]]; then
  CONNECTOR_IMPORT=$(grep -nP 'from\s+.*connectors?\.' "$FILE" 2>/dev/null | grep -v '#.*from\|interface\|abc\|protocol' || true)
  if [ -n "$CONNECTOR_IMPORT" ]; then
    ERRORS+=("WARNING: Strategy importing directly from connector. Use exchange interface/protocol instead:")
    ERRORS+=("$CONNECTOR_IMPORT")
  fi
fi

# ============================================================
# OUTPUT
# ============================================================
if [ ${#ERRORS[@]} -gt 0 ]; then
  echo "========================================"
  echo "RULE ENFORCEMENT FAILED: $FILE"
  echo "========================================"
  for err in "${ERRORS[@]}"; do
    echo "$err"
  done
  echo "========================================"
  echo "FIX ALL VIOLATIONS before continuing."
  echo "========================================"
  exit 1
fi

exit 0
