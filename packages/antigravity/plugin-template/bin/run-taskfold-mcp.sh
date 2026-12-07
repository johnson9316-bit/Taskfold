#!/usr/bin/env bash
set -euo pipefail

PLUGIN_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LOCKED_NODE_BIN="__TASKFOLD_NODE_BIN__"
MCP_SERVER_ENTRY="${PLUGIN_ROOT}/dist/mcp-server.mjs"

is_supported_node() {
  local candidate="$1"
  [[ -n "$candidate" && -x "$candidate" ]] || return 1
  local version
  version="$("$candidate" -p 'process.versions.node' 2>/dev/null || true)"
  [[ -n "$version" ]] || return 1
  local clean_version="${version%%-*}"
  local major minor patch
  IFS='.' read -r major minor patch <<< "$clean_version"
  [[ "$major" =~ ^[0-9]+$ && "$minor" =~ ^[0-9]+$ ]] || return 1
  (( major > 24 || (major == 24 && minor >= 16) ))
}

NODE_BIN=""

# 1. Explicit runtime override
if [[ -n "${TASKFOLD_NODE_BIN:-}" ]]; then
  if is_supported_node "${TASKFOLD_NODE_BIN}"; then
    NODE_BIN="${TASKFOLD_NODE_BIN}"
  else
    echo "[taskfold-mcp] Warning: TASKFOLD_NODE_BIN='${TASKFOLD_NODE_BIN}' is missing or < 24.16.0; probing fallback." >&2
  fi
fi

# 2. Locked path stamped by install-plugin.mjs
if [[ -z "$NODE_BIN" && -n "$LOCKED_NODE_BIN" && "$LOCKED_NODE_BIN" != "__TASKFOLD_NODE""_BIN__" ]]; then
  if is_supported_node "$LOCKED_NODE_BIN"; then
    NODE_BIN="$LOCKED_NODE_BIN"
  fi
fi

# 3. Search all entries on PATH
if [[ -z "$NODE_BIN" && -n "${PATH:-}" ]]; then
  IFS=':' read -ra path_dirs <<< "$PATH"
  for dir in "${path_dirs[@]}"; do
    [[ -n "$dir" ]] || continue
    candidate="${dir%/}/node"
    if is_supported_node "$candidate"; then
      NODE_BIN="$candidate"
      break
    fi
  done
fi

# 4. Probe nvm v24+ installations (newest version first)
if [[ -z "$NODE_BIN" && -n "${HOME:-}" && -d "${HOME}/.nvm/versions/node" ]]; then
  while IFS= read -r candidate; do
    if is_supported_node "$candidate"; then
      NODE_BIN="$candidate"
      break
    fi
  done < <(
    for dir in "${HOME}/.nvm/versions/node"/v24* "${HOME}/.nvm/versions/node"/v*; do
      [[ -e "$dir" ]] || continue
      if [[ -x "${dir}/bin/node" ]]; then
        printf '%s\n' "${dir}/bin/node"
      fi
    done | awk '!seen[$0]++' | sort -V -r
  )
fi

if [[ -z "$NODE_BIN" ]]; then
  echo "[taskfold-mcp] Error: Node.js >= 24.16.0 is required to run Taskfold MCP server." >&2
  echo "[taskfold-mcp] Set TASKFOLD_NODE_BIN or reinstall with a Node >= 24.16.0 runtime." >&2
  exit 1
fi

if [[ ! -f "$MCP_SERVER_ENTRY" ]]; then
  echo "[taskfold-mcp] Error: MCP server bundle not found at ${MCP_SERVER_ENTRY}." >&2
  exit 1
fi

exec "$NODE_BIN" "$MCP_SERVER_ENTRY" "$@"
