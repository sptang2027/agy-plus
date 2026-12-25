#!/bin/zsh
# Update AGY Plus: git pull + bundle check + refresh LaunchAgent
# Usage: ./mac/update.sh (or double-click Update-AGY-Plus.command)
if [ -z "${ZSH_VERSION:-}" ]; then exec /bin/zsh "$0" "$@"; fi
set -euo pipefail

ROOT="${0:A:h}"
REPO_ROOT="${ROOT:h}"
cd "$REPO_ROOT" || exit 1

say() { printf '%s\n' "$*"; }

say "== Updating AGY Plus =="

command -v git >/dev/null 2>&1 || { say "❌ git is not installed."; exit 1; }

GIT_TOP="$(git rev-parse --show-toplevel 2>/dev/null || true)"
if [[ -z "$GIT_TOP" || "${GIT_TOP:A}" != "${REPO_ROOT:A}" ]]; then
  say "❌ Current directory is not the root of an AGY Plus git repository (downloaded zip archive?)."
  say "   Download the latest release from: https://github.com/sptang2027/agy-plus"
  exit 1
fi

say "→ Fetching latest changes…"
if ! git fetch --all --tags --prune; then
  say "❌ git fetch failed (network issue?). No changes were made."
  exit 1
fi

LOCAL="$(git rev-parse HEAD)"
REMOTE="$(git rev-parse '@{u}' 2>/dev/null || echo "$LOCAL")"

if [[ "$LOCAL" == "$REMOTE" ]]; then
  say "✅ Already up to date ($(cat VERSION 2>/dev/null || echo '?'))"
else
  if ! git pull --ff-only; then
    say "❌ Update failed: local edits or merge conflict detected. Please resolve manually."
    exit 1
  fi
  say "✅ Updated to $(cat VERSION 2>/dev/null || echo 'latest')"
fi

if [[ -f "$REPO_ROOT/tools/build.mjs" ]] && command -v node >/dev/null 2>&1; then
  node "$REPO_ROOT/tools/build.mjs" --check >/dev/null 2>&1 || node "$REPO_ROOT/tools/build.mjs"
fi

say "→ Refreshing LaunchAgent…"
"$ROOT/install.sh"

say ""
say "✅ Update complete. The new overlay hot-reloads automatically via fingerprint verification."
