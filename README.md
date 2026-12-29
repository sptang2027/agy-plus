<div align="center">
  <h1>AGY Plus</h1>
  <p><b>Quota &amp; context dual-ring monitor, Google AI Studio API spend tracker, and smart <code>/compact</code> reminders for Google Antigravity 2.0 (macOS).</b></p>
  <p>Zero external dependencies · Zero app patching (preserves Google code signature) · 4 standalone visual themes · Built-in Auto / 中文 / EN switcher.</p>
  <p>
    <a href="./README.md"><b>English</b></a> ·
    <a href="./README_ZH.md">简体中文</a>
  </p>
  <p>
    <a href="#features">Features</a> ·
    <a href="#theme-showcase">Themes</a> ·
    <a href="#install">Install</a> ·
    <a href="#privacy--security">Privacy</a> ·
    <a href="#companion-tools">Companion Tools</a>
  </p>
</div>

> **Modular Ecosystem Portals**:
> AGY Plus now focuses purely on **quota, context, API spend, and `/compact` monitoring**. Previously bundled modules have been split into dedicated standalone repositories that coexist seamlessly via shared cold-start locking and bottom-bar dock sync:
> - 🌐 **Real-time Chinese UI Localization** → [**sptang2027/agy-zh**](https://github.com/sptang2027/agy-zh)
> - ✍️ **Non-Blocking Paragraph/Selection &amp; Voice Annotations** → [**sptang2027/agent-mark**](https://github.com/sptang2027/agent-mark)
> - 🔍 **Edge Fisheye Timeline &amp; Cross-Conversation Search** → [**sptang2027/agent-finder**](https://github.com/sptang2027/agent-finder)

<p align="center">
  <img src="./docs/screenshots/theme-sky.png" alt="AGY Plus — Sky Rack theme dual-ring monitor, overview popover, and /compact reminder" width="100%" />
  <br />
  <sub><em>Sky Rack theme preview (synthetic demo data): bottom-bar dual-ring HUD pill, two-column context &amp; quota overview card, and 78% smart <code>/compact</code> reminder.</em></sub>
</p>

---

## Features

| Module | What it solves | Highlights |
| --- | --- | --- |
| **Dual-Ring Context &amp; Quota HUD** | Hard to see current context usage and 5-hour / weekly remaining model quotas at a glance | Compact dual-ring pill anchored cleanly in the Antigravity Desktop composer bar; click to expand a steady two-column overview (no hover jitter) showing used/max tokens, uncached/cached/output/thinking breakdown, cache hit rate, idle cache warmth, and per-pool 5h / weekly reset countdowns |
| **Google AI Studio API Spend &amp; Budget** | Switching to a local Gemini API Key (BYOK) hides per-token cost and budget burn | Automatically detects local Gemini API Key mode (`isUsingLocalGeminiApiKey`) and switches the right ring to live **today's estimated USD spend**; calculates per-chat / today / monthly cost offline from local SQLite using public Gemini rates (with implicit cache discounts &amp; long-context tiers), links directly to Google AI Studio Spend Cap, and adds local red budget alerts |
| **Smart `/compact` &amp; Pass On Reminders** | Long chats silently hit context limits, degrading reasoning and wasting quota | Non-intrusive toast at **75%** (gentle) and **90%** (critical) only when idle; **one-click inserts `/compact`** into the composer without auto-sending and never overwrites an existing unsent draft. When [**Pass On**](https://github.com/sptang2027/pass-on) is installed locally, automatically reveals a secondary **Relay with Pass On** button to hand off smoothly into a fresh window (stays completely hidden if Pass On is not installed) |
| **4 Standalone Themes &amp; Language Switcher** | Zero dependency on any other plugin; ready out of the box worldwide | Right-click the dual-ring pill to switch **Apollo / Mint / Sky / System** themes (light/dark adaptive, persisted in `agyPlusUiThemeV1` and synced across tabs) and language (**Auto / 中文 / EN**, auto-following page/browser locale) |
| **Shared Bottom-Bar Drag &amp; Coexistence** | Multiple composer widgets colliding or restarting Antigravity twice | Fixed bottom-bar dock with smooth horizontal drag-to-reorder and FLIP settle animation; syncs sibling order across `agy-plus`, `agy-zh`, `agent-finder`, and `agent-mark` via `agentDockOrderV1` + `agent-dock:sync` and shares the cold-start relaunch lock |

---

## Theme Showcase

Right-click the dual-ring pill anytime to switch between **4 independent themes** (all light/dark adaptive; screenshots below use purely synthetic demo data):

#### 1. Sky Rack (Default) — Dual-Column Overview &amp; `/compact` Toast
![AGY Plus Sky Rack theme](./docs/screenshots/theme-sky.png)

#### 2. Apollo Console — Warm Instrument Palette &amp; Standalone Theme / Language Menu
![AGY Plus Apollo Console theme](./docs/screenshots/theme-apollo.png)

#### 3. Mint Editorial — Google AI Studio API Spend / Budget Tracking &amp; `/compact` Toast
![AGY Plus Mint Editorial theme](./docs/screenshots/theme-mint.png)

#### 4. System — Native Translucent Minimalism (Light / Dark Adaptive)
![AGY Plus System theme](./docs/screenshots/theme-glass.png)

---

## Why Does Antigravity Restart Once on Cold Launch? (macOS Impossible Triangle)

When opening Antigravity from its original icon after installing AGY Plus, the app automatically closes and reopens once within **3–10 seconds**. This is **expected self-healing behavior** — do not kill the process or re-run the installer.

On macOS, non-invasive desktop enhancement faces an impossible triangle (at most 2 of 3 can hold):

| Goal | Meaning | AGY Plus choice |
| --- | --- | --- |
| **1. Zero app patching** | Never modify `Antigravity.app`, preserving Google's code signature | ✅ Kept |
| **2. Keep original icon** | Launch via your normal Dock / Applications icon with no wrapper app | ✅ Kept |
| **3. Zero cold-start relaunch** | First launch already includes `--remote-debugging-port=0` | ⏭️ Traded for 1 &amp; 2 |

When Antigravity starts without a local CDP debug flag, the background LaunchAgent gracefully quits it and relaunches with `--remote-debugging-port=0` (coordinated via a shared lock file so multiple companion plugins never restart it twice). Official Antigravity updates keep working automatically with zero re-patching.

---

## Install

### Requirements
- **macOS 13+** (Apple Silicon or Intel — macOS only)
- **Node.js 22+** (`22.13+` recommended for built-in `node:sqlite` context &amp; API cost reading)
- **Antigravity Desktop** (`/Applications/Antigravity.app` or `~/Applications/Antigravity.app`)

### Option 1: Terminal One-Step Install

```bash
cd ~
git clone https://github.com/sptang2027/agy-plus.git
cd agy-plus
chmod +x mac/install.sh Install-AGY-Plus.command Update-AGY-Plus.command Uninstall-AGY-Plus.command
./mac/install.sh
```

> ⚠️ Clone into a permanent directory (do **not** use `/tmp`), as the macOS LaunchAgent references this path directly.
> If you are upgrading from an older all-in-one AGY Plus repo in the same folder, `./mac/install.sh` automatically migrates the old same-repo LaunchAgent to `com.sptang.agy-plus` while leaving any independent `agy-zh`, `agent-finder`, or `agent-mark` installs untouched.

### Option 2: Double-Click Launcher

Double-click **`Install-AGY-Plus.command`** (if macOS warns about an unidentified developer, right-click → Open).

### Option 3: Let an AI Agent Install It

Send the repository URL to any coding agent (Claude Code, Codex, Cursor, Antigravity built-in agent, etc.):

> Please install https://github.com/sptang2027/agy-plus following its `AGENTS.md`. Note that Antigravity will restart once with a local debug port.

### Quick Commands

| Task | Command | Double-click |
| --- | --- | --- |
| Install | `./mac/install.sh` | `Install-AGY-Plus.command` |
| Update | `./mac/update.sh` | `Update-AGY-Plus.command` |
| Uninstall | `./mac/uninstall.sh` | `Uninstall-AGY-Plus.command` |
| Read-only status | `node mac/bin/agy-plus.js --status` | — |
| Check LaunchAgent | `launchctl list \| grep agy-plus` | — |

---

## Privacy &amp; Security

- **Read-only on Antigravity DBs; local-only persistence**: Reads Antigravity conversation SQLite databases in read-only mode (`immutable=1` when no WAL is active) and queries the local Antigravity `language_server` strictly on `127.0.0.1` ports verified to belong to its PID. Local writes are strictly limited to user API budget settings (`~/.gemini/antigravity/agy-plus-api-budget.json`) and a deleted-conversation spend ledger (`~/.gemini/antigravity/agy-plus-api-ledger.json`) with `0600` permissions.
- **Never reads API keys**: API spend estimation parses local token counts &amp; response metadata only; it never reads or transmits any API key or Google session credential.
- **Strict CDP boundary**: Binds only to `127.0.0.1` loopback, verifies target process-tree ownership, page origin, and a per-document random token before pushing any telemetry snapshot.
- **Zero external dependencies**: Pure Node.js 22+ standard library. No `npm install`, no analytics, no outbound network calls.

---

## Architecture &amp; Development

```text
agy-plus/
├── Install-AGY-Plus.command / Update-AGY-Plus.command / Uninstall-AGY-Plus.command
├── src/
│   ├── runtime/
│   │   ├── entry.js               # Isolated window.__agyPlus* runtime, 4-theme & lang menu, shared dock drag/sync
│   │   └── hud.js                 # Shadow-DOM dual-ring pill, overview popover, API budget form & /compact toast
│   └── daemon/
│       ├── index.mjs              # CLI (--watch / --status / single-pass)
│       ├── apps.mjs               # Antigravity.app process & loopback port ownership checks
│       ├── targets.mjs            # CDP allowlist & WebSocket validation
│       ├── relaunch-lock.mjs      # Shared cold-start lock (/tmp/antigravity-cdp-relaunch-<appId>.lock)
│       ├── cdp-client.mjs         # Event-driven CDP browser watcher & telemetry pusher
│       └── telemetry*.mjs         # Local quota, SQLite context & Google AI Studio API cost/budget collectors
├── tools/build.mjs                # Zero-dependency overlay bundler (--check supported)
├── tests/                         # Node.js 22 native test suite
└── mac/                           # LaunchAgent (com.sptang.agy-plus), install / update / uninstall scripts
```

```bash
node tools/build.mjs                                   # Build mac/bin/overlay.generated.mjs
node tools/build.mjs --check                           # Verify bundle matches src/runtime/
node --test --test-timeout=30000 tests/*.test.mjs      # Run full regression suite
```

---

## Companion Tools

All tools below are independent repositories that work standalone or seamlessly together:

| Tool | Purpose |
| --- | --- |
| **agy-plus** *(this repo)* | Quota &amp; context dual-ring monitor, Google AI Studio API spend/budget tracker, and 75%/90% `/compact` + Pass On handoff reminders |
| [**agy-zh**](https://github.com/sptang2027/agy-zh) | Real-time lossless Chinese UI localization for Antigravity Desktop &amp; IDE (split out from AGY Plus) |
| [**agent-mark**](https://github.com/sptang2027/agent-mark) | Non-blocking paragraph/selection &amp; native voice annotations with image attachments (split out from AGY Plus) |
| [**agent-finder**](https://github.com/sptang2027/agent-finder) | Edge-reveal fisheye timeline, pre-compact history recovery, and cross-conversation project search |
| [**agy-region-unblock**](https://github.com/sptang2027/agy-region-unblock) | Antigravity region unblock (`403`/`400`) and TUN-free smart proxy routing |
| [**seen-it**](https://github.com/sptang2027/seen-it) | Local media &amp; link memory for coding agents to avoid re-reading and save tokens |
| [**pass-on**](https://github.com/sptang2027/pass-on) | Hot session handoff into fresh windows &amp; cross-project working memory (integrates directly with AGY Plus 75%/90% alerts &amp; Seen It pointers) |

## Acknowledgments &amp; License

- Local Antigravity quota and conversation database protocol references: [Lumidarin/agy-capsule](https://github.com/Lumidarin/agy-capsule) and [wycocoyu/agy-context-dashboard](https://github.com/wycocoyu/agy-context-dashboard) (both MIT licensed). All collectors, Shadow-DOM UI, and runtime orchestration are independently implemented in this repository.
- Released under the [MIT License](./LICENSE). Unofficial community project; not affiliated with Google.
