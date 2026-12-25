# CLAUDE.md

**AGY Plus** (`sptang2027/agy-plus`) is a zero-dependency, zero-patch macOS monitor for Google Antigravity 2.0 Desktop: dual-ring quota & context HUD, Google AI Studio API spend/budget tracking, smart `/compact` reminders, 4 standalone themes (Apollo / Mint / Sky / System), and Auto / 中文 / EN switching.

Follow [AGENTS.md](./AGENTS.md) for installation, maintenance, and verification:

1. **macOS only** (`uname -s` == `Darwin`), Node.js 22+ (22.13+ recommended for `node:sqlite`), zero external dependencies.
2. Install via `./mac/install.sh` — **never use `sudo`** and **never modify `/Applications/Antigravity.app`**.
3. Cold launch restarts Antigravity once within 3–10s to attach loopback CDP (`--remote-debugging-port=0`); warn users before installing from inside Antigravity.
4. LaunchAgent label is `com.sptang.agy-plus`; read-only status check: `node mac/bin/agy-plus.js --status`.
5. Verify changes with: `node tools/build.mjs && node tools/build.mjs --check && node --test --test-timeout=30000 tests/*.test.mjs`.
