#!/bin/bash
# Context Resolver — returns ONLY the rules relevant to a given file path
# Usage: bash .claude/hooks/resolve-context.sh <file-path> [--content]
#   Without --content: returns rule file paths (one per line)
#   With --content: returns the actual rule content (for injecting into agent prompts)

FILE="$1"
CONTENT_MODE="$2"
RULES_DIR=".claude/rules"
MATCHED_RULES=()

# ============================================================
# RULE MATCHING
# ============================================================

# Always applicable to any src/ file
if [[ "$FILE" == src/* ]]; then
  if [ -f "$RULES_DIR/architecture/project-structure.md" ]; then
    MATCHED_RULES+=("$RULES_DIR/architecture/project-structure.md")
  fi
  if [ -f "$RULES_DIR/architecture/code-style.md" ]; then
    MATCHED_RULES+=("$RULES_DIR/architecture/code-style.md")
  fi
fi

# Exchange connector files
if [[ "$FILE" == *connector* ]] || [[ "$FILE" == *exchange* ]] || [[ "$FILE" == *binance* ]] || [[ "$FILE" == *phemex* ]] || [[ "$FILE" == *bybit* ]]; then
  if [ -f "$RULES_DIR/trading/exchange-api.md" ]; then
    MATCHED_RULES+=("$RULES_DIR/trading/exchange-api.md")
  fi
fi

# Strategy files
if [[ "$FILE" == *strategy* ]] || [[ "$FILE" == *signal* ]] || [[ "$FILE" == *funding* ]]; then
  if [ -f "$RULES_DIR/trading/funding-rate.md" ]; then
    MATCHED_RULES+=("$RULES_DIR/trading/funding-rate.md")
  fi
fi

# Risk management files
if [[ "$FILE" == *risk* ]] || [[ "$FILE" == *position* ]] || [[ "$FILE" == *limit* ]]; then
  if [ -f "$RULES_DIR/trading/risk-management.md" ]; then
    MATCHED_RULES+=("$RULES_DIR/trading/risk-management.md")
  fi
fi

# Order execution files
if [[ "$FILE" == *order* ]] || [[ "$FILE" == *execution* ]] || [[ "$FILE" == *trade* ]]; then
  if [ -f "$RULES_DIR/trading/order-execution.md" ]; then
    MATCHED_RULES+=("$RULES_DIR/trading/order-execution.md")
  fi
fi

# Error handling files
if [[ "$FILE" == *error* ]] || [[ "$FILE" == *exception* ]] || [[ "$FILE" == *handler* ]]; then
  if [ -f "$RULES_DIR/architecture/error-handling.md" ]; then
    MATCHED_RULES+=("$RULES_DIR/architecture/error-handling.md")
  fi
fi

# Config files
if [[ "$FILE" == *config* ]] || [[ "$FILE" == *settings* ]]; then
  if [ -f "$RULES_DIR/architecture/project-structure.md" ]; then
    MATCHED_RULES+=("$RULES_DIR/architecture/project-structure.md")
  fi
fi

# Research files
if [[ "$FILE" == research/* ]]; then
  if [ -f "$RULES_DIR/research/research-protocol.md" ]; then
    MATCHED_RULES+=("$RULES_DIR/research/research-protocol.md")
  fi
fi

# ============================================================
# OUTPUT
# ============================================================

if [ ${#MATCHED_RULES[@]} -eq 0 ]; then
  echo "# No rules matched for: $FILE"
  exit 0
fi

# Deduplicate
UNIQUE_RULES=($(printf '%s\n' "${MATCHED_RULES[@]}" | sort -u))

if [[ "$CONTENT_MODE" == "--content" ]]; then
  echo "# ============================================"
  echo "# SCOPED RULES for: $FILE"
  echo "# ${#UNIQUE_RULES[@]} rules matched"
  echo "# ============================================"
  echo ""
  for rule in "${UNIQUE_RULES[@]}"; do
    echo "# --- $(basename "$rule") ---"
    cat "$rule"
    echo ""
    echo ""
  done
else
  for rule in "${UNIQUE_RULES[@]}"; do
    echo "$rule"
  done
fi
