#!/usr/bin/env bash
# Env Guard: blocks any model, agent, or tool from reading secret values in
# .env / .env.* / env.yaml / env.yml or dumping process environment variables.
# Allows reading key names only (`list-keys`) and template files (.env.example).
#
# Modes:
#   1. PreToolUse Hook (stdin JSON): ./scripts/env_guard.sh --hook
#   2. Safe key-names-only listing:  ./scripts/env_guard.sh list-keys [path]
#   3. Command validator:            ./scripts/env_guard.sh check-cmd "<command>"
#   4. Human interactive force-read: ./scripts/env_guard.sh read -fr_env [path]
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DEFAULT_ENV_FILE="$REPO_ROOT/.env"

DENY_MSG="BLOCKED: Reading secret values from .env / env.yaml or dumping process env is forbidden for models and tools. Use './scripts/env_guard.sh list-keys' to inspect key names only, or read .env.example."

check_protected_text() {
  python3 - "$1" <<'PY'
import re, sys

text = (sys.argv[1] or "").strip()
low = text.lower().replace("\\", "/")

# Allow safe template/sample files and the guard script itself (for list-keys)
cleaned = re.sub(r"(^|[\s/'\"=:(])\.env\.(example|sample|template)(\b|$|['\"\s;)|&>])", " ", low)
cleaned = re.sub(r"\benv\.(example|sample|template)\.ya?ml\b", " ", cleaned)
cleaned = re.sub(r"scripts/env_guard\.sh\s+list-keys\b", " ", cleaned)

# 1. Protected env files: .env, .env.local, .env.prod, .env.*, env.yaml, env.yml
if re.search(r"(^|[\s/'\"=:(])\.env(\.[a-z0-9_.*?\-\[\]]+)?(\b|$|['\"\s;)|&>])", cleaned):
    sys.exit(0)
if re.search(r"(^|[\s/'\"=:(])env\.ya?ml(\b|$|['\"\s;)|&>])", cleaned):
    sys.exit(0)
if re.search(r"(^|[\s/'\"=:(])env\.[y?*\[][a-z?*\[\]]*ml", cleaned):
    sys.exit(0)

# 2. Shell / runtime environment value dumps
if re.search(r"(^|[\s;|&(])(printenv|export\s+-p)(\b|$)", cleaned):
    sys.exit(0)
if re.search(r"(^|[\s;|&(])env(\s*$|\s*[|;&>)])", cleaned):
    sys.exit(0)
if re.search(r"\$\{?(bharatrouter_api_key|database_url|jwt_secret|api_key|secret_key)\b", cleaned):
    sys.exit(0)
if re.search(r"\b(process\.env|os\.environ|std::env::vars)\b", cleaned):
    sys.exit(0)

# 3. /proc memory/environ & reverse-engineering tools targeting secrets
if "/proc/" in cleaned and ("/mem" in cleaned or "/environ" in cleaned):
    sys.exit(0)
re_tools = ("strings ", "hexdump ", "xxd ", "od ", "objdump ", "readelf ", "gdb ", "lldb ", "strace ", "ltrace ", "radare2 ", "r2 ", "gcore ")
if any(t in cleaned for t in re_tools) and any(k in cleaned for k in (".env", "api_key", "secret", "env.")):
    sys.exit(0)

sys.exit(1)
PY
}

# Mode 1: PreToolUse hook (Claude Code / Antigravity / compatible harnesses)
if [ "${1:-}" = "--hook" ]; then
  COMBINED="$(python3 -c '
import json, sys
raw = sys.stdin.read()
if not raw.strip():
    sys.exit(0)
try:
    data = json.loads(raw)
except Exception:
    sys.exit(0)
tool_input = data.get("tool_input", data)
if not isinstance(tool_input, dict):
    sys.exit(0)
fields = []
for key in ("file_path", "path", "Path", "target", "pattern", "query", "command", "CommandLine"):
    val = tool_input.get(key)
    if isinstance(val, str) and val.strip():
        fields.append(val)
print(" ".join(fields))
')"

  if [ -n "$COMBINED" ] && check_protected_text "$COMBINED"; then
    python3 -c '
import json, sys
msg = sys.argv[1]
print(json.dumps({
    "hookSpecificOutput": {
        "hookEventName": "PreToolUse",
        "permissionDecision": "deny",
        "permissionDecisionReason": msg,
    }
}))
print(msg, file=sys.stderr)
' "$DENY_MSG"
    exit 2
  fi
  exit 0
fi

# Mode 2: Safe key-names-only inspection (NEVER prints values)
if [ "${1:-}" = "list-keys" ]; then
  TARGET="${2:-$DEFAULT_ENV_FILE}"
  if [ ! -f "$TARGET" ]; then
    echo "env_guard: file not found: $(basename "$TARGET")" >&2
    exit 1
  fi
  python3 - "$TARGET" <<'PY'
import re, sys
path = sys.argv[1]
with open(path, "r", encoding="utf-8", errors="replace") as fh:
    for line in fh:
        s = line.strip()
        if not s or s.startswith("#"):
            continue
        m = re.match(r"^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=", s)
        if m:
            print(m.group(1))
PY
  exit 0
fi

# Mode 3: Standalone command check
if [ "${1:-}" = "check-cmd" ]; then
  CMD="${2:-}"
  if [ "$CMD" = "read -fr_env" ]; then
    exit 0
  fi
  if check_protected_text "$CMD"; then
    echo "$DENY_MSG" >&2
    exit 2
  fi
  exit 0
fi

# Mode 4: Explicit human interactive force-read (`read -fr_env`)
if [ "${1:-}" = "read" ] && [ "${2:-}" = "-fr_env" ]; then
  TARGET="${3:-$DEFAULT_ENV_FILE}"
  if [ ! -f "$TARGET" ]; then
    echo "env_guard: file not found: $(basename "$TARGET")" >&2
    exit 1
  fi

  if [ ! -t 0 ] || [ ! -r /dev/tty ] || [ ! -w /dev/tty ]; then
    echo "$DENY_MSG (No interactive human TTY available.)" >&2
    exit 2
  fi

  printf "Human confirmation required to force-read %s.\nType exact command 'read -fr_env' to proceed: " "$(basename "$TARGET")" >/dev/tty
  IFS= read -r confirm </dev/tty || confirm=""
  if [ "$confirm" != "read -fr_env" ]; then
    echo "Denied: exact human confirmation 'read -fr_env' not provided." >&2
    exit 2
  fi

  cat "$TARGET"
  exit 0
fi

echo "$DENY_MSG" >&2
echo "Usage: ./scripts/env_guard.sh [list-keys | check-cmd \"<cmd>\" | read -fr_env]" >&2
exit 2
