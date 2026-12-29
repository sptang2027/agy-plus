<div align="center">
  <h1>AGY Plus</h1>
  <p><b>面向 Google Antigravity 2.0 (macOS) 的额度与上下文双环监测、Google AI Studio API 花费追踪与智能 <code>/compact</code> 压缩提醒插件。</b></p>
  <p>零外部依赖 · 零改包保原厂签名 · 独立 4 套视觉主题 · 内置 自动 / 中文 / EN 界面语言切换。</p>
  <p>
    <a href="./README.md">English</a> ·
    <a href="./README_ZH.md"><b>简体中文</b></a>
  </p>
  <p>
    <a href="#核心功能">核心功能</a> ·
    <a href="#4-套独立外观预览">主题预览</a> ·
    <a href="#安装方式">安装方式</a> ·
    <a href="#隐私与安全">隐私与安全</a> ·
    <a href="#同系列独立工具">同系列工具</a>
  </p>
</div>

> **模块化独立生态传送门**：
> AGY Plus 现已彻底精简聚焦于 **模型额度、上下文监测、API 花费/预算追踪与 `/compact` 智能提醒**。原内置的其他模块已拆分为独立开源仓库，各插件共享冷启动防双重启锁与底栏拖拽排序协议，可按需自由搭配、互不干扰：
> - 🌐 **中英文实时无损汉化** → [**sptang2027/agy-zh**](https://github.com/sptang2027/agy-zh)
> - ✍️ **AI 长文零遮挡逐段/划词与语音批注** → [**sptang2027/agent-mark**](https://github.com/sptang2027/agent-mark)
> - 🔍 **右侧鱼眼时间轴与同项目跨对话全文检索** → [**sptang2027/agent-finder**](https://github.com/sptang2027/agent-finder)

<p align="center">
  <img src="./docs/screenshots/theme-sky.png" alt="AGY Plus — 加州晴空机柜主题实景预览（双环监测、总览卡与 78% 智能压缩提醒）" width="100%" />
  <br />
  <sub><em>晴空机柜主题实景预览（纯虚构演示数据）：底栏双环微岛、双列上下文与额度总览卡及 78% 智能 <code>/compact</code> 轻提醒。</em></sub>
</p>

---

## 核心功能

| 模块 | 解决什么问题 | 核心亮点 |
| --- | --- | --- |
| **额度与上下文双环监测** | 不知道当前对话上下文占了多少、各模型池 5 小时 / 每周还剩多少额度 | 固定停靠在 Antigravity 桌面版输入框底栏的极简双环微岛；单击无晃动展开双列总览卡，查看已用/上限 Token、新输入/缓存读取/回复输出/深度思考明细、缓存命中率与保温状态，以及各池 5h / 每周剩余与重置倒计时 |
| **Google AI Studio API 花费与预算** | 切到本地 Gemini API Key (BYOK) 后看不清按 Token 花了多少钱、怕超预算 | 自动识别本地 API Key 模式（`isUsingLocalGeminiApiKey`），右环无缝切换为实时**今日预估花费（USD）**；离线读取本机 SQLite 按公开费率（含 95% 隐式缓存折扣与长上下文阶梯价）汇总本对话 / 今日 / 本月开销，直达 Google AI Studio Spend Cap 并支持本地标红预算预警 |
| **75% / 90% 智能 `/compact` 与 Pass On 换窗提醒** | 长对话悄无声息触顶，响应变慢、推理变差、浪费额度 | 上下文跨过 **75%**（温和）与 **90%**（临界）且空闲待输入时弹出轻提醒；支持**一键填入 `/compact`**（仅填入绝不擅自发送，且绝不覆盖已有未发草稿）；检测到本机装有 [**Pass On**](https://github.com/sptang2027/pass-on) 时自动显示「用 Pass On 换新窗」联动按钮（未安装完全隐藏、零打扰） |
| **独立 4 套外观 + 界面语言切换** | 不依赖汉化插件或其他工具，全球用户开箱即用 | 右键点击双环胶囊直接弹出独立外观菜单，一键切换 **阿波罗 / 薄荷 / 晴空 / 系统** 4 套主题（浅/深色自适应，存 `agyPlusUiThemeV1` 且跨标签同步），并支持 `自动 / 中文 / EN` 语言切换（默认自动跟随页面/浏览器语言） |
| **底栏固定停靠 + 共享拖拽排序** | 多个底栏插件顺序错乱或互相覆盖 | 保持底栏固定停靠（不拉脱），支持左右丝滑拖拽换位与 FLIP 回弹；通过共享 `agentDockOrderV1` 与 `agent-dock:sync` 事件与 `agy-zh` / `agent-finder` / `agent-mark` 实时同步所有 `[data-agent-dock-id]` 兄弟顺序 |

---

## 4 套独立外观预览

右键点击底栏双环胶囊即可随时在 **4 套独立主题**（全套浅/深色自适应）间切换（以下截图均使用纯虚构演示数据）：

#### 1. 晴空机柜（Sky · 默认）— 双列监测与智能压缩提醒
![AGY Plus 晴空机柜主题](./docs/screenshots/theme-sky.png)

#### 2. 阿波罗（Apollo）— 复古控制台质感与右键独立外观/语言菜单
![AGY Plus 阿波罗主题](./docs/screenshots/theme-apollo.png)

#### 3. 薄荷画报（Mint）— Google AI Studio API 花费/预算追踪与智能压缩提醒
![AGY Plus 薄荷画报主题](./docs/screenshots/theme-mint.png)

#### 4. 系统（System）— 原生通透极简风格（浅/深色自适应）
![AGY Plus 系统主题](./docs/screenshots/theme-glass.png)

---

## ⚠️ 冷启动“闪退重开”为什么正常？（macOS 不可能三角）

安装后，**每次冷启动点原图标打开 Antigravity 时，App 会在 3~10 秒内自动关闭并重新打开一次**——这是**完全正常的自愈行为**，请勿手动杀进程或重复安装。

| 目标 | 含义 | AGY Plus 默认选择 |
| --- | --- | --- |
| ① **零改包保签名** | 不改动 `Antigravity.app` 内部文件，永远不会报「已损坏」 | ✅ 坚持 |
| ② **继续点原图标** | 保留原有 Dock / 应用程序图标，不多建启动包装 App | ✅ 坚持 |
| ③ **冷启动零重开** | 第一次点开进程就自带 `--remote-debugging-port=0` | ⏭️ 为保 ①② 主动让渡 |

后台守护进程检测到无参冷启动后，通过跨插件共享锁协调优雅重启并附带 `--remote-debugging-port=0`（同时装多个配套插件也绝不会重复重启两次）；Antigravity 官方自动更新后无需重装，自动恢复生效。

---

## 安装方式

### 环境要求
- **系统**：macOS 13 或更高（仅支持 macOS，Apple Silicon 与 Intel 均可）
- **Node.js**：22 或更高（推荐 **22.13+** 以启用内置 `node:sqlite` 上下文与 API 花费统计）
- **应用**：已安装 `Antigravity.app`（`/Applications` 或 `~/Applications`）

### 方式一：命令行一键安装

```bash
cd ~
git clone https://github.com/sptang2027/agy-plus.git
cd agy-plus
chmod +x mac/install.sh Install-AGY-Plus.command Update-AGY-Plus.command Uninstall-AGY-Plus.command
./mac/install.sh
```

> ⚠️ 请克隆到用户主目录下的固定位置（不要放 `/tmp`），开机自启服务会直接引用该路径。
> 若此前在同一目录安装过旧版 AGY Plus，`./mac/install.sh` 仅会在确认旧 LaunchAgent 仍指向本仓库路径时自动平滑迁移至 `com.sptang.agy-plus`，绝不误删独立的 `agy-zh` / `agent-finder` / `agent-mark`。

### 方式二：双击安装

双击 **`Install-AGY-Plus.command`**（如提示「来自身份不明的开发者」，右键 → 打开）。

### 方式三：让 AI Agent 帮你安装

把仓库地址发给任意 Agent（Claude Code / Codex / Cursor / Antigravity 内置 Agent 等）：

> 帮我安装 https://github.com/sptang2027/agy-plus ，按仓库里的 `AGENTS.md` 执行即可。注意安装后 App 会自动带调试端口重启一次，属正常现象。

### 常用命令速查

| 想做什么 | 命令 | 或双击 |
| --- | --- | --- |
| 安装插件 | `./mac/install.sh` | `Install-AGY-Plus.command` |
| 更新插件 | `./mac/update.sh` | `Update-AGY-Plus.command` |
| 卸载插件 | `./mac/uninstall.sh` | `Uninstall-AGY-Plus.command` |
| 查看运行状态（只读） | `node mac/bin/agy-plus.js --status` | — |
| 检查后台服务 | `launchctl list \| grep agy-plus` | — |

---

## 隐私与安全

- **对话数据库只读，仅写本机配置**：以只读模式读取 Antigravity 对话 SQLite（无 WAL 时优先 `immutable=1`），仅在已验证属于当前 `language_server` PID 的 `127.0.0.1` 回环端口上读取额度状态；本机写入仅限 `~/.gemini/antigravity/agy-plus-api-budget.json`（用户自设 API 预算配置）与 `~/.gemini/antigravity/agy-plus-api-ledger.json`（已删除对话的本地费用账本，文件权限 `0600`）。
- **绝不触碰 API Key**：API 花费仅依据本机对话 Token 统计与公开费率离线估算，绝不读取、存储或上传任何 API Key 或账号凭据。
- **严格回环与进程归属校验**：CDP 调试端口仅监听 `127.0.0.1`，推送遥测快照前双重校验进程树归属、页面 Origin 与每文档随机令牌。
- **零外部依赖**：纯 Node.js 22+ 原生实现，无需 `npm install`，无任何外部联网请求。

---

## 目录结构与开发测试

```text
agy-plus/
├── Install-AGY-Plus.command / Update-AGY-Plus.command / Uninstall-AGY-Plus.command
├── src/
│   ├── runtime/
│   │   ├── entry.js               # 独立 window.__agyPlus* 入口、4 主题与语言右键菜单、共享底栏拖拽排序
│   │   └── hud.js                 # Shadow DOM 双环胶囊、总览浮层、API 预算设置与 /compact 提醒
│   └── daemon/
│       ├── index.mjs              # CLI 入口（--watch / --status / 单次注入）
│       ├── apps.mjs               # Antigravity.app 进程探测与端口归属校验
│       ├── targets.mjs            # CDP 目标白名单与 WebSocket 校验
│       ├── relaunch-lock.mjs      # 跨插件共享冷启动锁（/tmp/antigravity-cdp-relaunch-<appId>.lock）
│       ├── cdp-client.mjs         # 事件驱动 CDP 守护与遥测快照推送
│       └── telemetry*.mjs         # 本机只读额度、上下文与 Google AI Studio API 花费采集器
├── tools/build.mjs                # 零依赖前端构建与 --check 同步校验
├── tests/                         # Node.js 22 原生回归测试
└── mac/                           # LaunchAgent (com.sptang.agy-plus) 与安装/更新/卸载脚本
```

```bash
node tools/build.mjs                                   # 构建 mac/bin/overlay.generated.mjs
node tools/build.mjs --check                           # 校验产物与源码完全同步
node --test --test-timeout=30000 tests/*.test.mjs      # 运行全套回归测试
```

---

## 同系列独立工具

以下工具均为独立开源仓库，可单独安装，也能无缝协同使用：

| 工具 | 解决什么问题 |
| --- | --- |
| **agy-plus**（当前仓库） | 额度与上下文双环监测、Google AI Studio API 花费/预算追踪与 75%/90% 智能 `/compact` 及 Pass On 换窗提醒 |
| [**agy-zh**](https://github.com/sptang2027/agy-zh) | Antigravity 桌面版与 IDE 中英文实时无损汉化（原 AGY Plus 汉化模块独立拆分） |
| [**agent-mark**](https://github.com/sptang2027/agent-mark) | AI 长文零遮挡逐段/划词与原生语音批注，支持图片与文件附件（原 AGY Plus 批注模块独立拆分） |
| [**agent-finder**](https://github.com/sptang2027/agent-finder) | 右侧边缘鱼眼时间轴、压缩前完整历史找回与同项目跨对话全文检索 |
| [**agy-region-unblock**](https://github.com/sptang2027/agy-region-unblock) | 解除 Antigravity 地区限制（`403`/`400`）与免 TUN 智能代理分流 |
| [**seen-it**](https://github.com/sptang2027/seen-it) | 给编程 Agent 省 Token 的本地网页/视频/文档记忆库 |
| [**pass-on**](https://github.com/sptang2027/pass-on) | 长对话一键热交接开新窗与跨项目工作记忆（与 AGY Plus 75%/90% 浮窗直连联动，自动挂载 Seen It 资料指针） |

## 致谢与开源协议

- 本机额度与对话数据库字段协议参考社区项目 [Lumidarin/agy-capsule](https://github.com/Lumidarin/agy-capsule) 与 [wycocoyu/agy-context-dashboard](https://github.com/wycocoyu/agy-context-dashboard)（均为 MIT 协议），采集模块与 Shadow DOM 交互界面均为本项目独立实现。
- 采用 [MIT License](./LICENSE) 开源；非官方社区项目，与 Google 无关。
