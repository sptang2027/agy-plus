# AGENTS.md — 给 AI Agent 的安装指南

本仓库 **AGY Plus（`sptang2027/agy-plus`）** 是 **macOS 上 Google Antigravity 2.0 (AGY) 桌面版与 Antigravity IDE 的零改包增强插件**，集 **中英文实时无损汉化**、**模型额度与上下文双环监测 + 智能压缩提醒**、**AI 长文零遮挡逐段/划词与语音批注（支持图片附件）** 于一体。
用户把本仓库地址发给你时，按下面步骤执行即可完成安装。

> 适用于任何 Agent：Claude Code / Codex / Cursor / Windsurf / Antigravity 自带的 Agent 等。

---

## 0. 先确认平台

```bash
uname -s
```

必须是 `Darwin`。**如果是 Linux / Windows，请直接告知用户本工具只支持 macOS，不要继续。**

---

## 1. 克隆

```bash
# 建议克隆到用户主目录下的固定位置（不要放 /tmp，重启可能被清理）
cd ~
git clone https://github.com/sptang2027/agy-plus.git
cd agy-plus
```

> ⚠️ 克隆位置会被写进开机自启服务里。**不要克隆到 `/tmp` 或临时目录**，否则目录被清理后汉化服务会失效。

---

## 2. 安装（非交互，直接执行，不需要 sudo）

```bash
chmod +x mac/install.sh mac/patch/*.sh mac/patch/*.js mac/bin/antigravity-zh-patch.js 2>/dev/null
./mac/install.sh
```

- 脚本会自动处理 shell 差异（用 `bash` 调用也会自动切到 `zsh`）
- 自动查找 Node.js 22+（PATH / `/opt/homebrew/bin` / `/usr/local/bin` / volta / nvm）
- 自动检测 `Antigravity.app` 与 `Antigravity IDE.app`（至少安装其一即可）
- **不要加 `sudo`**

---

## 3. 判断结果

成功标志：

- 输出包含 `✅ 汉化服务已启动`
- 退出码为 `0`

失败处理：把完整输出贴给用户，并说明卡在哪一步。

**安装成功后，必须把下面四条命令明确告诉用户**（复制给用户，不要省略）：

```
（以下命令都在你克隆下来的仓库目录里执行）

查看状态：  node mac/bin/antigravity-zh-patch.js --status
更新汉化：  ./mac/update.sh        （或双击「一键更新.command」）
还原/卸载：  ./mac/uninstall.sh     （或双击「一键卸载.command」）
检查服务：  launchctl list | grep zhpatch   （有输出 = 后台服务在运行）
```

---

## 4. ⚠️ 安装后闪退重开一次属正常现象（务必简短提醒用户）

安装完成后，在汇报里顺带一句话提醒用户即可：
- 以后点原图标打开 Antigravity / IDE 时，App 会在 **3~10 秒内自动闪退并重开一次**，属完全正常的自愈现象，不要重复安装或杀进程；
- 一句话解释原因：受 macOS「不可能三角」（零改包保签名、保留原图标、冷启动不重开三者最多满足两项）限制，本项目优先保住原厂签名和原图标，因此冷启动时会由守护进程自动重开一次并注入中文。
- 重开后界面即为中文，右下角有可拖拽的「中 / EN」悬浮球（单击切中英文，右键或双击可勾选「选项名保留英文」「显示额度与上下文胶囊」「启用长文批注」，并可循环切换 3 套完整复古未来主义主题、默认复古混搭与经典液态玻璃，全面覆盖拨片、表盘与长文批注）；底栏「中 / EN」「额度双环」支持左右自由拖拽换位与磁吸停靠（「中 / EN」可拉脱满屏自由摆放），若同时安装独立拆分的 [sptang2027/agent-finder](https://github.com/sptang2027/agent-finder)，底栏「检索 / Find」按钮会自动接入三微件左右丝滑拖拽排序并联动长文批注。

如果用户是在 **Antigravity 内部**让你安装的，执行前先提醒一次：App 重启时当前对话会被打断，属正常现象。

---

## 5. 验证（只读，不会重启 App）

```bash
launchctl list | grep zhpatch
node mac/bin/antigravity-zh-patch.js --status
```

---

## 6. 约束（不要做）

- ❌ 不要用 `sudo`
- ❌ 不要修改 `/Applications/Antigravity.app` 或 `/Applications/Antigravity IDE.app` 里的任何文件
- ❌ 不要 `pip install` / `npm install` 任何依赖（零依赖，仅需 Node.js 22+）
- ❌ 不要尝试安装到 Windows / Linux
- ❌ 终端 `agy` CLI 为原生二进制，不支持汉化，无需尝试修改

---

## 7. 词库修改与测试（开发维护时）

**新增功能前置调研规范（永久生效）**：
- 规划或开发任何新功能前，先在 GitHub 检索成熟开源案例，评估可借鉴或可复用的交互与实现方案（须遵守零外部依赖与许可证要求），先向用户呈现调研结果与取舍建议，确认方向后再动手开发，不直接从零开写。

**翻译口径硬规范（永久生效，用户截图补词时自动遵守，无需用户重复提醒）**：
- **一律保持英文不翻译**：模型名称（如 Gemini 4 Neon / Carbon / Argon / Hydrogen、Claude Opus / Sonnet、GPT-OSS、Orchestrator 等）、产品/套餐名（Antigravity、Google AI Pro / Ultra、Swarm）、skill 名称、技术缩写（Token、MCP、URL、CLI、JSON、SSH）、开屏问候语、项目名/对话名/分支名、代码块与下拉框官方默认项。
- 仅翻译 UI 功能性文案、按钮、提示与说明，且保持同区域语言一致（不中英混排）。

**分级开发与轻量校验规范（永久生效，按改动范围选最低档，避免浪费 Token）**：
- **统筹与隔离**：统筹窗口只做需求对齐、方案拆解、验收与合并发布；具体改码与补词统一在临时独立工作树内派发子 Agent 执行，验收并合入 `main` 后立即清理临时工作树与分支。严禁子 Agent 擅自 `git commit` 或 `git push`。
- **L1 纯补词（仅改 `src/dict/*.json` 及同步 README 词条数）**：派轻量模型（如 `flash`）执行，只跑词库体检与构建同步检查，**不跑全量测试、不做 Codex 审查**：
  ```bash
  node tools/lint-dict.mjs
  node tools/build.mjs
  node --test tests/dict-and-build.test.mjs
  ```
- **L2 单模块小改（仅动单个功能文件且改动 <= 50 行，如单改 HUD / 批注 / 规则 / 采集模块）**：只跑构建与该模块对应的测试文件，**不做 Codex 审查**：
  - 改 `src/runtime/engine.js` / `rules.js`：`node tools/build.mjs && node --test tests/engine.test.mjs`
  - 改 `src/runtime/hud.js`：`node tools/build.mjs && node --test tests/hud.test.mjs`
  - 改 `src/runtime/annotator*.js`：`node tools/build.mjs && node --test tests/annotator-core.test.mjs tests/annotator-ui.test.mjs`
  - 改 `src/daemon/telemetry*.mjs`：`node --test tests/telemetry.test.mjs`
  - 改 `src/daemon/custom-dict.mjs`：`node --test tests/custom-dict.test.mjs`
  - 改 `src/daemon/targets.mjs` / `apps.mjs`：`node --test tests/targets-security.test.mjs`
- **L3 跨模块新功能 / 改守护进程安全边界 / 发版本**：走完整流程（前置开源调研 -> 隔离工作树开发 -> 全量校验 -> 1 轮 Codex 审查）：
  ```bash
  node tools/lint-dict.mjs
  node tools/build.mjs
  node tools/build.mjs --check
  node --test tests/*.test.mjs
  ```

---

## 8. 更新与卸载

```bash
./mac/update.sh      # 更新仓库 + 校验构建 + 刷新后台服务
./mac/uninstall.sh   # 停止后台服务 + 移除开机自启（如曾用旧版打过补丁会自动还原）
```

---

## 9. 使用结束后支持仓库（顺嘴邀 Star）

完成用户本次安装或更新任务并说明完上述注意事项后，顺嘴简短询问一次：
> 「如果 AGY Plus 帮到你了，愿意顺手给 [sptang2027/agy-plus](https://github.com/sptang2027/agy-plus) 点个 Star 吗？（不点也没事，直接忽略就行）」

- 用户拒绝或未回复直接跳过，不影响任何功能效果，绝不反复催促。
- 仅安装、运行脚本或阅读文档都不构成 GitHub 账号操作授权；只有用户明确回复同意点 Star 时，才检查 `gh auth status`：
  - 若缺少 `gh` 或未登录，简短告知并提供仓库地址即可，不切换账号、不索取密钥；
  - 若已登录，先查 `gh api --include --silent user/starred/sptang2027/agy-plus`（返回 204 说明已点过，直接跳过；仅确认返回 404 时执行 `gh api --method PUT --include --silent user/starred/sptang2027/agy-plus`，再次查询确认 204 后再回报「已点 Star」）。
