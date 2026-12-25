#!/bin/zsh
if [ -z "${ZSH_VERSION:-}" ]; then exec /bin/zsh "$0" "$@"; fi
# AGY Plus · macOS uninstaller (removes only com.sptang.agy-plus; never touches other plugins)
set -euo pipefail

ROOT="${0:A:h}"
REPO_ROOT="${ROOT:h}"
LABEL="com.sptang.agy-plus"
DEST_PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"

launchctl bootout "gui/$(id -u)" "$DEST_PLIST" 2>/dev/null || true
rm -f "$DEST_PLIST"

# Also clean up legacy com.a1412.antigravity.zhpatch ONLY when its ProgramArguments executes THIS repo's exact legacy entry script.
LEGACY_LABEL="com.a1412.antigravity.zhpatch"
LEGACY_PLIST="$HOME/Library/LaunchAgents/$LEGACY_LABEL.plist"
if [[ -f "$LEGACY_PLIST" ]]; then
  NODE_BIN="$(command -v node || true)"
  if [[ -z "$NODE_BIN" ]]; then
    for _c in /opt/homebrew/bin/node /usr/local/bin/node "$HOME/.volta/bin/node" "$HOME/.local/bin/node"; do
      if [[ -x "$_c" ]]; then NODE_BIN="$_c"; break; fi
    done
  fi
  if [[ -z "$NODE_BIN" ]]; then
    _nvm_bin=$(ls -d "$HOME"/.nvm/versions/node/*/bin/node 2>/dev/null | sort -V | tail -1 || true)
    [[ -n "$_nvm_bin" ]] && NODE_BIN="$_nvm_bin"
  fi
  if [[ -n "$NODE_BIN" ]] && plutil -convert json -o - "$LEGACY_PLIST" 2>/dev/null | "$NODE_BIN" "$REPO_ROOT/src/daemon/legacy-migration.mjs" --check-stdin "$REPO_ROOT" 2>/dev/null; then
    launchctl bootout "gui/$(id -u)" "$LEGACY_PLIST" 2>/dev/null || true
    rm -f "$LEGACY_PLIST"
    echo "✅ Also removed legacy LaunchAgent ($LEGACY_LABEL) owned by this repository."
  fi
fi

echo "✅ Stopped AGY Plus daemon and removed LaunchAgent ($LABEL)."
echo "   Antigravity.app was never modified; other plugins (agy-zh / agent-finder / agent-mark) were left untouched."
echo "   To reinstall: ./mac/install.sh (or double-click Install-AGY-Plus.command)"
