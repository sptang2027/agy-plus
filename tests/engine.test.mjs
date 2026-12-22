import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { MAIN_FINGERPRINT, MAIN_OVERLAY, SWARM_FINGERPRINT, SWARM_OVERLAY } from '../mac/bin/overlays.generated.mjs';
import { formatCompactDuration, formatDuration, translateDynamic, translateWithShortcut } from '../src/runtime/rules.js';
import { buildArtifacts } from '../tools/build.mjs';

// ========== 1. 动态规则纯函数测试 ==========
test('动态规则：耗时、工具摘要、额度、权限与快捷键后缀', () => {
  assert.equal(formatDuration('2 hours 15 minutes'), '2 小时 15 分钟');
  assert.equal(formatCompactDuration('<1s'), '不到 1 秒');
  assert.equal(formatCompactDuration('12s'), '12 秒');

  assert.equal(translateDynamic('Thought for 5s'), '已思考 5 秒');
  assert.equal(translateDynamic('Explored 3 files, ran 2 commands'), '已探索 3 个文件，已运行 2 个命令');
  assert.equal(translateDynamic('78.5% left'), '剩余 78.5%');
  assert.equal(translateDynamic('21.5% used'), '已用 21.5%');
  assert.equal(translateDynamic('Select model, current: Gemini 4 Neon High'), '选择模型，当前：Gemini 4 Neon 高');
  assert.equal(
    translateDynamic('Select model, current: Gemini 4 Neon High', null, { keepEnglishLabels: true }),
    '选择模型，当前：Gemini 4 Neon High'
  );
  assert.equal(translateDynamic('3 tools enabled'), '3 个工具已启用');
  assert.equal(
    translateDynamic('The original Gemini 4 model for advanced workflows. Leaving on Dec 15.'),
    '面向进阶工作流的初代 Gemini 4 模型。将于 12 月 15 日下线。'
  );
  assert.equal(
    translateDynamic('GPT-OSS will be removed from Antigravity on November 30, 2026.'),
    'GPT-OSS 将于 2026 年 11 月 30 日从 Antigravity 下线。'
  );
  assert.equal(
    translateDynamic('Neon that may offload routine steps to Hydrogen. Same Neon-level quality, fewer tokens used.'),
    '以 Neon 为主，可将常规步骤分流给 Hydrogen。保持 Neon 级质量，消耗更少 Token。'
  );
  assert.equal(translateDynamic('Gemini 4 Neon (XHigh)'), 'Gemini 4 Neon (超高)');
  assert.equal(translateDynamic('Resets in 6d 23h'), '6d 23h 后重置');
  assert.equal(translateDynamic('Resets in <1m'), '<1m 后重置');
  assert.equal(translateDynamic('Hide 3 breakdowns'), '隐藏 3 项明细');
  assert.equal(
    translateDynamic(
      'You have hit your weekly limit, it refreshes in 3 days, 21 hours. If on a supported paid plan, you can use AI credits in the interim or upgrade to a higher tier.'
    ),
    '您的每周额度已耗尽，将在 3 天 21 小时后刷新。若您使用受支持的付费套餐，在此期间可使用 AI 额度或升级至更高档位。'
  );
  assert.equal(
    translateDynamic(
      'You have hit your weekly limit, the 5-hour limit does not currently apply. Your weekly limit will fully refresh in 3 days, 21 hours.'
    ),
    '您的每周额度已耗尽，5 小时额度当前不适用。您的每周额度将在 3 天 21 小时后完全重置。'
  );

  const shortcutRes = translateWithShortcut('Cancel (⌃C)', (k) => (k === 'Cancel' ? '取消' : null));
  assert.equal(shortcutRes, '取消 (⌃C)');
});

// ========== 2. 轻量级 DOM 沙箱（零依赖端到端执行浏览器 Overlay） ==========
function createMiniDom({ protocol = 'http:', hostname = '127.0.0.1', pathname = '/' } = {}) {
  const NodeConsts = { ELEMENT_NODE: 1, TEXT_NODE: 3, DOCUMENT_NODE: 9, DOCUMENT_FRAGMENT_NODE: 11 };

  class MiniNode {
    constructor(nodeType) {
      this.nodeType = nodeType;
      this.parentNode = null;
      this.childNodes = [];
      this.isConnected = true;
    }
    get parentElement() {
      return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null;
    }
    appendChild(child) {
      child.parentNode = this;
      this.childNodes.push(child);
      return child;
    }
    remove() {
      if (!this.parentNode) return;
      const idx = this.parentNode.childNodes.indexOf(this);
      if (idx !== -1) this.parentNode.childNodes.splice(idx, 1);
      this.parentNode = null;
      this.isConnected = false;
    }
    getRootNode() {
      let cur = this;
      while (cur.parentNode) cur = cur.parentNode;
      return cur;
    }
  }

  class MiniText extends MiniNode {
    constructor(val) {
      super(3);
      this.nodeValue = val;
    }
  }

  function matchesSimpleSelector(el, sel) {
    const s = sel.trim();
    if (!s || el.nodeType !== 1) return false;
    // 组合后代选择器仅做简单末尾匹配（足够覆盖测试）
    if (s.includes(' ')) {
      const parts = s.split(/\s+/);
      if (!matchesSimpleSelector(el, parts[parts.length - 1])) return false;
      let p = el.parentElement;
      while (p) {
        if (matchesSimpleSelector(p, parts[0])) return true;
        p = p.parentElement;
      }
      return false;
    }
    if (s.startsWith('.')) {
      const cls = (el.getAttribute('class') || '').split(/\s+/);
      return cls.includes(s.slice(1));
    }
    const attrEq = s.match(/^\[([^=\]]+)="([^"]*)"\]$/);
    if (attrEq) return el.getAttribute(attrEq[1]) === attrEq[2];
    const attrHas = s.match(/^\[([^=\]]+)\]$/);
    if (attrHas) return el.attrs.has(attrHas[1]);
    return el.tagName === s.toUpperCase();
  }

  class MiniElement extends MiniNode {
    constructor(tagName) {
      super(1);
      this.tagName = tagName.toUpperCase();
      this.attrs = new Map();
      this.style = {};
      this.listeners = new Map();
      this.isContentEditable = false;
      this.checked = false;
    }
    setAttribute(k, v) {
      this.attrs.set(k, String(v));
      if (k === 'contenteditable' && (v === 'true' || v === '' || v === 'plaintext-only')) {
        this.isContentEditable = true;
      }
    }
    getAttribute(k) {
      return this.attrs.has(k) ? this.attrs.get(k) : null;
    }
    removeAttribute(k) {
      this.attrs.delete(k);
    }
    set lang(v) {
      this.setAttribute('lang', v);
    }
    get lang() {
      return this.getAttribute('lang') || '';
    }
    set textContent(v) {
      this.childNodes = [];
      if (v !== '') this.appendChild(new MiniText(String(v)));
    }
    get textContent() {
      return this.childNodes.map((c) => (c.nodeType === 3 ? c.nodeValue : c.textContent)).join('');
    }
    closest(selectorList) {
      const sels = selectorList.split(',').map((s) => s.trim());
      let cur = this;
      while (cur && cur.nodeType === 1) {
        for (const s of sels) {
          if (matchesSimpleSelector(cur, s)) return cur;
        }
        cur = cur.parentElement;
      }
      return null;
    }
    querySelectorAll(sel) {
      const out = [];
      const walk = (node) => {
        for (const c of node.childNodes) {
          if (c.nodeType === 1) {
            if (matchesSimpleSelector(c, sel)) out.push(c);
            walk(c);
          }
        }
      };
      walk(this);
      return out;
    }
    querySelector(sel) {
      return this.querySelectorAll(sel)[0] || null;
    }
    contains(other) {
      let cur = other;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentNode;
      }
      return false;
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type).add(fn);
    }
    removeEventListener(type, fn) {
      this.listeners.get(type)?.delete(fn);
    }
    getBoundingClientRect() {
      return { left: 900, top: 700, right: 932, bottom: 732, width: 32, height: 32 };
    }
  }

  const documentElement = new MiniElement('html');
  documentElement.setAttribute('lang', 'en');
  const body = new MiniElement('body');
  documentElement.appendChild(body);

  const document = {
    nodeType: 9,
    readyState: 'complete',
    documentElement,
    body,
    activeElement: null,
    createElement: (tag) => new MiniElement(tag),
    createTextNode: (t) => new MiniText(t),
    querySelectorAll: (sel) => documentElement.querySelectorAll(sel),
    querySelector: (sel) => documentElement.querySelector(sel),
    addEventListener: () => {},
    removeEventListener: () => {},
    createTreeWalker(root) {
      const flat = [];
      const visit = (n) => {
        const children = n === document ? [documentElement] : n.childNodes || [];
        for (const c of children) {
          flat.push(c);
          visit(c);
        }
      };
      visit(root);
      let i = 0;
      return {
        nextNode: () => (i < flat.length ? flat[i++] : null),
      };
    },
  };

  const storageData = new Map();
  const localStorage = {
    getItem: (k) => (storageData.has(k) ? storageData.get(k) : null),
    setItem: (k, v) => storageData.set(k, String(v)),
  };

  let observerInstances = 0;
  let disconnectedObservers = 0;
  let lastObserver = null;
  class FakeMutationObserver {
    constructor(cb) {
      this.cb = cb;
      observerInstances += 1;
      lastObserver = this;
    }
    observe() {}
    disconnect() {
      disconnectedObservers += 1;
    }
  }

  const windowObj = {
    document,
    localStorage,
    innerWidth: 1200,
    innerHeight: 800,
    addEventListener: () => {},
    removeEventListener: () => {},
    location: { protocol, hostname, pathname },
  };
  windowObj.window = windowObj;
  windowObj.self = windowObj;
  windowObj.top = windowObj;

  const sandbox = {
    window: windowObj,
    document,
    location: windowObj.location,
    Node: NodeConsts,
    NodeFilter: { SHOW_TEXT: 4, SHOW_ELEMENT: 1 },
    MutationObserver: FakeMutationObserver,
    setTimeout,
    clearTimeout,
    console,
  };

  return {
    sandbox,
    window: windowObj,
    document,
    body,
    getObserverStats: () => ({ observerInstances, disconnectedObservers }),
    triggerMutations: (mutations) => lastObserver?.cb?.(mutations),
  };
}

test('前端主引擎：静态/动态翻译、安全隔离、WeakMap 无损还原、自定义词表与热更新清理', () => {
  const env = createMiniDom();
  const { document, body } = env;

  // 普通 UI 节点
  const btn = document.createElement('button');
  btn.setAttribute('aria-label', 'Archive conversation');
  const btnText = document.createTextNode('Cancel');
  btn.appendChild(btnText);

  const labelEl = document.createElement('span');
  const labelText = document.createTextNode('Request Review');
  labelEl.appendChild(labelText);

  const customKeepEl = document.createElement('span');
  const customKeepText = document.createTextNode('Artifacts');
  customKeepEl.appendChild(customKeepText);

  const customOverrideEl = document.createElement('span');
  const customOverrideText = document.createTextNode('Advanced');
  customOverrideEl.appendChild(customOverrideText);

  // 模型徽章里的 New 译为「新」，普通按钮里的 New 译为「新建」
  const badgeWrap = document.createElement('div');
  badgeWrap.setAttribute('data-tooltip-id', 'model-tag-1');
  const badgeNewText = document.createTextNode('New');
  badgeWrap.appendChild(badgeNewText);

  const normalNewBtn = document.createElement('button');
  const normalNewText = document.createTextNode('New');
  normalNewBtn.appendChild(normalNewText);

  // 斜杠命令说明（验证带末尾句号容错回退 & /swarm 详情 & 句号边界）
  const slashGoal = document.createElement('span');
  const slashGoalText = document.createTextNode('Run until the specified goal is completely finished.');
  slashGoal.appendChild(slashGoalText);

  const customKeepDot = document.createElement('span');
  const customKeepDotText = document.createTextNode('Artifacts.');
  customKeepDot.appendChild(customKeepDotText);

  const customPunctDot = document.createElement('span');
  const customPunctDotText = document.createTextNode('Advanced.');
  customPunctDot.appendChild(customPunctDotText);

  const ellipsisEl = document.createElement('span');
  const ellipsisText = document.createTextNode('Cancel...');
  ellipsisEl.appendChild(ellipsisText);

  const defaultDotEl = document.createElement('span');
  const defaultDotText = document.createTextNode('Default.');
  defaultDotEl.appendChild(defaultDotText);

  const slashSwarm = document.createElement('p');
  const slashSwarmText = document.createTextNode(
    "(Preview & Quota Heavy) Run a swarm: several agents working in parallel on one task, each in its own conversation, collaborating through a shared message board. Use when the work splits into pieces that can be done at the same time, or when a second pair of eyes should check the first pair's work."
  );
  slashSwarm.appendChild(slashSwarmText);

  // React 多 TextNode 拆段（模拟 "No " + "automations" + " yet" 与搜索无匹配）
  const emptyAutoP = document.createElement('p');
  emptyAutoP.appendChild(document.createTextNode('No '));
  emptyAutoP.appendChild(document.createTextNode('automations'));
  emptyAutoP.appendChild(document.createTextNode(' yet'));

  const noMatchP = document.createElement('p');
  noMatchP.appendChild(document.createTextNode('No '));
  noMatchP.appendChild(document.createTextNode('automations'));
  noMatchP.appendChild(document.createTextNode(' match “'));
  noMatchP.appendChild(document.createTextNode('daily'));
  noMatchP.appendChild(document.createTextNode('”.'));

  // 必须严格跳过的区域（代码块 & AI 回复正文）
  const codeEl = document.createElement('code');
  const codeText = document.createTextNode('Cancel');
  codeEl.appendChild(codeText);

  const aiEl = document.createElement('div');
  aiEl.setAttribute('data-testid', 'planner-response-text');
  const aiText = document.createTextNode('Settings');
  aiEl.appendChild(aiText);

  // 开屏问候语（按规范保持英文）
  const greetEl = document.createElement('h1');
  const greetText = document.createTextNode("Good to see you, Will. What's next?");
  greetEl.appendChild(greetText);

  // 设置页搜索框占位符、API Key 输入框、Google AI Studio 拆段、下拉框默认项、明细按钮与远程自动化文案
  const searchSettingsInput = document.createElement('input');
  searchSettingsInput.setAttribute('placeholder', 'Search settings');
  searchSettingsInput.setAttribute('title', 'Settings');
  document.activeElement = searchSettingsInput;

  const apiKeyInput = document.createElement('input');
  apiKeyInput.setAttribute('placeholder', 'Enter API key');

  const apiKeyHint = document.createElement('p');
  apiKeyHint.appendChild(document.createTextNode('Add '));
  const apiKeyLink = document.createElement('a');
  apiKeyLink.appendChild(document.createTextNode('your Google AI Studio key'));
  apiKeyHint.appendChild(apiKeyLink);
  apiKeyHint.appendChild(document.createTextNode(' to use Gemini models at API pricing for chats on this computer.'));

  const presetCombo = document.createElement('button');
  presetCombo.setAttribute('role', 'combobox');
  const presetText = document.createTextNode('Default Light');
  presetCombo.appendChild(presetText);

  const hideBreakdownBtn = document.createElement('button');
  const hideBreakdownText = document.createTextNode('Hide breakdown');
  hideBreakdownBtn.appendChild(hideBreakdownText);

  const remoteConnectBtn = document.createElement('button');
  const remoteConnectText = document.createTextNode('Connect');
  remoteConnectBtn.appendChild(remoteConnectText);

  for (const el of [btn, labelEl, customKeepEl, customOverrideEl, badgeWrap, normalNewBtn, slashGoal, customKeepDot, customPunctDot, ellipsisEl, defaultDotEl, slashSwarm, emptyAutoP, noMatchP, codeEl, aiEl, greetEl, searchSettingsInput, apiKeyInput, apiKeyHint, presetCombo, hideBreakdownBtn, remoteConnectBtn]) {
    body.appendChild(el);
  }

  // 注入自定义词表：Artifacts 强制保留英文，Advanced 改为“进阶配置。”（同时检验句号不重复拼接）
  env.window.__agZhCustom = [
    ['artifacts', ''],
    ['advanced', '进阶配置。'],
  ];

  vm.runInNewContext(MAIN_OVERLAY, env.sandbox);

  // 1) 验证翻译结果与隔离
  assert.equal(btnText.nodeValue, '取消');
  assert.equal(btn.getAttribute('aria-label'), '归档对话');
  assert.equal(labelText.nodeValue, '请求审核');
  assert.equal(customKeepText.nodeValue, 'Artifacts', '自定义空译文必须强制保留英文');
  assert.equal(customOverrideText.nodeValue, '进阶配置。', '自定义覆盖译文必须生效');
  assert.equal(badgeNewText.nodeValue, '新', '模型徽章里的 New 应译为「新」');
  assert.equal(normalNewText.nodeValue, '新建', '普通按钮里的 New 应保持「新建」');
  assert.equal(slashGoalText.nodeValue, '持续运行，直到指定的目标完全完成。', '末尾带句号的斜杠命令描述必须通过容错回退命中');
  assert.equal(customKeepDotText.nodeValue, 'Artifacts.', '自定义保留英文词条带句号时仍必须保留英文');
  assert.equal(customPunctDotText.nodeValue, '进阶配置。', '基础译文已含中文句末标点时不得拼出双句号');
  assert.equal(ellipsisText.nodeValue, 'Cancel...', '省略号结尾不得误触发单句号容错');
  assert.equal(defaultDotText.nodeValue, '默认。', '未开启保留英文选项时 Default. 应正常翻译');
  assert.ok(slashSwarmText.nodeValue.startsWith('（预览功能 · 较耗额度）启动 Swarm：'), 'Swarm 斜杠命令描述必须完整翻译并保留 Swarm 原名');
  assert.equal(emptyAutoP.textContent, '暂无自动化', 'React 多 TextNode 拆段必须整句全中文无混排');
  assert.equal(noMatchP.textContent, '未找到匹配的自动化：“daily”。', '搜索无匹配拆段必须全中文且保留搜索词');
  assert.equal(codeText.nodeValue, 'Cancel', 'code 标签内不得翻译');
  assert.equal(aiText.nodeValue, 'Settings', 'AI 回复正文不得翻译');
  assert.equal(greetText.nodeValue, "Good to see you, Will. What's next?", '开屏问候语必须保持英文');
  assert.equal(searchSettingsInput.getAttribute('placeholder'), '搜索设置', '聚焦状态下的 Search settings 占位符也必须翻译');
  assert.equal(searchSettingsInput.getAttribute('title'), 'Settings', '聚焦状态下同元素的非豁免 title 属性不得被误翻');
  // 模拟聚焦态输入框收到属性重写时，MutationObserver 也仅按单个属性豁免翻译 placeholder
  searchSettingsInput.setAttribute('placeholder', 'Search settings');
  searchSettingsInput.setAttribute('title', 'Settings');
  env.triggerMutations([{ type: 'attributes', target: searchSettingsInput }]);
  assert.equal(searchSettingsInput.getAttribute('placeholder'), '搜索设置', '聚焦态收到 placeholder 属性变更时仍必须翻译');
  assert.equal(searchSettingsInput.getAttribute('title'), 'Settings', '聚焦态收到属性变更时同元素 title 不得被误翻');
  assert.equal(apiKeyInput.getAttribute('placeholder'), '输入 API 密钥');
  assert.equal(
    apiKeyHint.textContent,
    '添加 您的 Google AI Studio 密钥 即可在本机的对话中按 API 定价使用 Gemini 模型。',
    'API Keys 说明拆段必须完整翻译'
  );
  assert.equal(presetText.nodeValue, 'Default Light', '下拉框官方默认项必须保持英文');
  assert.equal(hideBreakdownText.nodeValue, '隐藏明细');
  assert.equal(remoteConnectText.nodeValue, '连接');
  assert.equal(document.documentElement.lang, 'zh-CN');

  // 2) 验证悬浮球已挂载且数量唯一
  const toggleBtns = body.querySelectorAll('button');
  const zhUiBtns = toggleBtns.filter((b) => b.getAttribute('data-ag-zh-ui') === '1');
  assert.ok(zhUiBtns.length >= 1, '悬浮球未挂载');

  // 3) 验证 WeakMap 无损还原 + 不覆写 React 新内容
  // 模拟 React 把 labelText 改写成了动态新内容
  labelText.nodeValue = 'React Updated Text';
  env.window.__agZhSetLang('en');
  assert.equal(btnText.nodeValue, 'Cancel', '切回英文必须精准还原原文');
  assert.equal(btn.getAttribute('aria-label'), 'Archive conversation', '切回英文必须还原属性原文');
  assert.equal(labelText.nodeValue, 'React Updated Text', 'App 更新后的文本绝不能被旧原文覆写');
  assert.equal(emptyAutoP.textContent, 'No automations yet', '切回英文时拆段节点必须无损还原');
  assert.equal(noMatchP.textContent, 'No automations match “daily”.', '切回英文时搜索无匹配拆段必须无损还原');
  assert.equal(searchSettingsInput.getAttribute('placeholder'), 'Search settings', '切回英文时占位符必须还原');
  assert.equal(apiKeyHint.textContent, 'Add your Google AI Studio key to use Gemini models at API pricing for chats on this computer.');
  assert.equal(document.documentElement.lang, 'en');

  // 再切回中文
  env.window.__agZhSetLang('zh');
  assert.equal(btnText.nodeValue, '取消');

  // 4) 验证热更新指纹升级会先 cleanup 旧实例（不泄露 observer、不叠双悬浮球）
  env.window.__agZhRequestedFingerprint = `${MAIN_FINGERPRINT}-hot`;
  vm.runInNewContext(MAIN_OVERLAY, env.sandbox);
  assert.equal(env.window.__agZhFingerprint, `${MAIN_FINGERPRINT}-hot`);
  const obs = env.getObserverStats();
  assert.equal(obs.observerInstances, 2);
  assert.equal(obs.disconnectedObservers, 1, '热更新必须断开旧 MutationObserver');

  // 5) 验证旧版热接管遗留的未入 WeakMap 中文 UI 节点也能 100% 反向还原为英文，且项目名/AI正文不受影响
  const legacyNewConv = document.createElement('span');
  const legacyNewConvText = document.createTextNode('新建对话');
  legacyNewConv.appendChild(legacyNewConvText);

  const legacyAuto = document.createElement('span');
  const legacyAutoText = document.createTextNode('自动化');
  legacyAuto.appendChild(legacyAutoText);

  const legacyCustom = document.createElement('span');
  const legacyCustomText = document.createTextNode('自定义');
  legacyCustom.appendChild(legacyCustomText);

  const legacyProj = document.createElement('span');
  const legacyProjText = document.createTextNode('项目');
  legacyProj.appendChild(legacyProjText);

  const legacySidebar = document.createElement('div');
  legacySidebar.setAttribute('aria-label', '侧边栏');

  const projectCard = document.createElement('div');
  projectCard.setAttribute('data-project-card', 'true');
  const projectCardText = document.createTextNode('项目');
  projectCard.appendChild(projectCardText);

  for (const el of [legacyNewConv, legacyAuto, legacyCustom, legacyProj, legacySidebar, projectCard]) {
    body.appendChild(el);
  }

  env.window.__agZhSetLang('en');
  assert.equal(legacyNewConvText.nodeValue, 'New conversation');
  assert.equal(legacyAutoText.nodeValue, 'Automations');
  assert.equal(legacyCustomText.nodeValue, 'Customizations');
  assert.equal(legacyProjText.nodeValue, 'Projects');
  assert.equal(legacySidebar.getAttribute('aria-label'), 'Sidebar');
  assert.equal(projectCardText.nodeValue, '项目', '项目名卡片内容绝不可被反向改写');

  // 6) 验证开启「选项名保留英文」后，带末尾句号的选项名也不得被容错回退强行翻译
  env.window.localStorage.setItem('agZhKeepEnLabels', '1');
  env.window.localStorage.setItem('agZhLang', 'zh');
  env.window.__agZhRequestedFingerprint = `${MAIN_FINGERPRINT}-keep-en`;
  vm.runInNewContext(MAIN_OVERLAY, env.sandbox);
  assert.equal(defaultDotText.nodeValue, 'Default.', '开启选项名保留英文时 Default. 必须保持英文');
});

test('Swarm 子帧引擎：非 Swarm 协议绝不注入，合法 Swarm 帧正常翻译并支持切换还原', () => {
  // 1) 非 plugin:// 必须直接退出不标记安装
  const badEnv = createMiniDom({ protocol: 'https:', hostname: 'swarm--swarm_board-abc123', pathname: '/' });
  vm.runInNewContext(SWARM_OVERLAY, badEnv.sandbox);
  assert.equal(badEnv.window.__agZhInstalled, undefined);

  // 2) 合法 plugin://swarm--swarm_board-a1b2c3 + DOM marker 正常翻译与还原
  const okEnv = createMiniDom({ protocol: 'plugin:', hostname: 'swarm--swarm_board-a1b2c3', pathname: '/' });
  const tabs = okEnv.document.createElement('div');
  tabs.setAttribute('data-testid', 'swarm-tabs');
  const overviewText = okEnv.document.createTextNode('Overview');
  tabs.appendChild(overviewText);
  okEnv.body.appendChild(tabs);

  vm.runInNewContext(SWARM_OVERLAY, okEnv.sandbox);
  assert.equal(okEnv.window.__agZhFingerprint, SWARM_FINGERPRINT);
  assert.equal(overviewText.nodeValue, '总览');

  okEnv.window.__agZhSetLang('en');
  assert.equal(overviewText.nodeValue, 'Overview');
});

test('深浅色主题守卫：透明背景 rgba(0, 0, 0, 0) 的浅色窗口绝不可误判为深色模式', () => {
  const runWithTheme = ({ bodyClass = '', bg = 'rgba(0, 0, 0, 0)', color = 'rgb(0, 0, 0)', colorScheme = '' }) => {
    const env = createMiniDom();
    env.body.className = bodyClass;
    env.sandbox.getComputedStyle = () => ({ backgroundColor: bg, color, colorScheme });
    vm.runInNewContext(MAIN_OVERLAY, env.sandbox);
    const toggleBtn = env.body.childNodes.find((el) => el.tagName === 'BUTTON' && el.getAttribute('data-ag-zh-ui') === '1');
    assert.ok(toggleBtn, '应挂载中英切换胶囊');
    return toggleBtn.style.borderColor;
  };

  // 浅色 Antigravity 窗口：body 透明 + theme-light → 必须判为浅色 (#3C3A34)
  assert.equal(
    runWithTheme({ bodyClass: 'theme-standalone theme-light', bg: 'rgba(0, 0, 0, 0)', color: 'rgb(0, 0, 0)', colorScheme: 'light' }),
    '#3C3A34',
    '透明背景 + theme-light 窗口必须判为浅色模式'
  );

  // 即使没有显式类名与 color-scheme，只要背景透明且正文文字为黑色 → 仍判为浅色
  assert.equal(
    runWithTheme({ bodyClass: '', bg: 'rgba(0, 0, 0, 0)', color: 'rgb(20, 24, 30)', colorScheme: 'normal' }),
    '#3C3A34',
    '透明背景 + 深色前景色必须判为浅色模式'
  );

  // 深色窗口：theme-dark 或深色实底 → 必须判为深色 (rgba(108, 232, 164, 0.44))
  assert.equal(
    runWithTheme({ bodyClass: 'theme-standalone theme-dark', bg: 'rgba(0, 0, 0, 0)', color: 'rgb(240, 244, 248)', colorScheme: 'dark' }),
    'rgba(108, 232, 164, 0.44)',
    'theme-dark 窗口必须判为深色模式'
  );
  assert.equal(
    runWithTheme({ bodyClass: '', bg: 'rgb(24, 24, 27)', color: 'rgb(240, 244, 248)', colorScheme: '' }),
    'rgba(108, 232, 164, 0.44)',
    '深色实底背景必须判为深色模式'
  );

  // 浅色窗口切换 5 套内置主题时，切换胶囊描边应随主题切换
  const themeEnv = createMiniDom();
  themeEnv.body.className = 'theme-standalone theme-light';
  themeEnv.sandbox.getComputedStyle = () => ({ backgroundColor: 'rgba(0, 0, 0, 0)', color: 'rgb(0, 0, 0)', colorScheme: 'light' });
  vm.runInNewContext(MAIN_OVERLAY, themeEnv.sandbox);
  const toggleBtn = themeEnv.body.childNodes.find((el) => el.tagName === 'BUTTON' && el.getAttribute('data-ag-zh-ui') === '1');
  assert.ok(toggleBtn, '应挂载中英切换胶囊');

  const expectedBorders = [
    ['mint', '#234A42'],
    ['sky', '#B8733B'],
    ['glass', 'rgba(128, 136, 148, 0.34)'],
    ['apollo', '#3C3A34'],
    ['mix', '#3C3A34'],
  ];
  for (const [themeId, expectedBorder] of expectedBorders) {
    themeEnv.window.__agZhSetUiTheme(themeId);
    assert.equal(toggleBtn.style.borderColor, expectedBorder, `浅色窗口切换至 ${themeId} 主题后描边应为 ${expectedBorder}`);
  }
});

function createDockTestEnv() {
  const winListeners = new Map();
  const docListeners = new Map();
  const storageData = new Map();

  class DockNode {
    constructor(nodeType) {
      this.nodeType = nodeType;
      this.parentNode = null;
      this.childNodes = [];
      this.isConnected = true;
    }
    get parentElement() {
      return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null;
    }
    get children() {
      return this.childNodes.filter((c) => c.nodeType === 1);
    }
    get firstChild() {
      return this.childNodes[0] || null;
    }
    get firstElementChild() {
      return this.children[0] || null;
    }
    get lastElementChild() {
      const kids = this.children;
      return kids[kids.length - 1] || null;
    }
    get nextElementSibling() {
      if (!this.parentNode) return null;
      const kids = this.parentNode.children;
      const idx = kids.indexOf(this);
      return idx >= 0 && idx + 1 < kids.length ? kids[idx + 1] : null;
    }
    appendChild(child) {
      if (child.parentNode) child.remove();
      child.parentNode = this;
      child.isConnected = true;
      this.childNodes.push(child);
      return child;
    }
    insertBefore(child, refNode) {
      if (child.parentNode) child.remove();
      child.parentNode = this;
      child.isConnected = true;
      if (!refNode) {
        this.childNodes.push(child);
        return child;
      }
      const idx = this.childNodes.indexOf(refNode);
      if (idx >= 0) this.childNodes.splice(idx, 0, child);
      else this.childNodes.push(child);
      return child;
    }
    remove() {
      if (!this.parentNode) return;
      const idx = this.parentNode.childNodes.indexOf(this);
      if (idx !== -1) this.parentNode.childNodes.splice(idx, 1);
      this.parentNode = null;
      this.isConnected = false;
    }
    getRootNode() {
      let cur = this;
      while (cur.parentNode) cur = cur.parentNode;
      return cur;
    }
  }

  class DockText extends DockNode {
    constructor(val) {
      super(3);
      this.nodeValue = val;
    }
  }

  function matchesSingle(el, sel) {
    const s = sel.trim();
    if (!s || el.nodeType !== 1) return false;
    if (s.includes(' ')) {
      const parts = s.split(/\s+/);
      if (!matchesSingle(el, parts[parts.length - 1])) return false;
      let p = el.parentElement;
      const pSel = parts.slice(0, -1).join(' ');
      while (p) {
        if (matchesSingle(p, pSel)) return true;
        p = p.parentElement;
      }
      return false;
    }
    if (s.startsWith('.')) return el.classList.contains(s.slice(1));
    const attrEq = s.match(/^\[([^=\]]+)="([^"]*)"\]$/);
    if (attrEq) return el.getAttribute(attrEq[1]) === attrEq[2];
    const attrHas = s.match(/^\[([^=\]]+)\]$/);
    if (attrHas) return el.attrs.has(attrHas[1]);
    return el.tagName === s.toUpperCase();
  }

  class DockElement extends DockNode {
    constructor(tagName) {
      super(1);
      this.tagName = String(tagName).toUpperCase();
      this.attrs = new Map();
      this.style = {};
      this.listeners = new Map();
      this.classSet = new Set();
      this._rect = null;
      this._innerHTML = '';
      this.classList = {
        add: (...cls) => cls.forEach((c) => c && this.classSet.add(c)),
        remove: (...cls) => cls.forEach((c) => this.classSet.delete(c)),
        toggle: (c, force) => {
          const on = force === undefined ? !this.classSet.has(c) : Boolean(force);
          if (on) this.classSet.add(c);
          else this.classSet.delete(c);
          return on;
        },
        contains: (c) => this.classSet.has(c),
      };
    }
    get className() {
      return [...this.classSet].join(' ');
    }
    set className(val) {
      this.classSet = new Set(String(val || '').split(/\s+/).filter(Boolean));
    }
    setAttribute(k, v) {
      this.attrs.set(k, String(v));
    }
    getAttribute(k) {
      return this.attrs.has(k) ? this.attrs.get(k) : null;
    }
    removeAttribute(k) {
      this.attrs.delete(k);
    }
    hasAttribute(k) {
      return this.attrs.has(k);
    }
    set lang(v) {
      this.setAttribute('lang', v);
    }
    get lang() {
      return this.getAttribute('lang') || '';
    }
    set textContent(v) {
      this.childNodes = [];
      if (v !== '') this.appendChild(new DockText(String(v)));
    }
    get textContent() {
      return this.childNodes.map((c) => (c.nodeType === 3 ? c.nodeValue : c.textContent)).join('');
    }
    set innerHTML(val) {
      const html = String(val ?? '');
      this._innerHTML = html;
      this.childNodes = [];
      if (!html) return;

      const VOID_TAGS = new Set([
        'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
        'link', 'meta', 'param', 'source', 'track', 'wbr',
        'path', 'circle', 'rect', 'line', 'polyline', 'polygon', 'ellipse',
      ]);
      const RAW_TEXT_TAGS = new Set(['style', 'script']);
      const ATTR_RE = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
      const stack = [this];
      let i = 0;

      while (i < html.length) {
        const lt = html.indexOf('<', i);
        if (lt === -1) {
          const text = html.slice(i);
          if (text.trim()) stack[stack.length - 1].appendChild(new DockText(text));
          break;
        }
        if (lt > i) {
          const text = html.slice(i, lt);
          if (text.trim()) stack[stack.length - 1].appendChild(new DockText(text));
        }
        if (html.startsWith('<!--', lt)) {
          const endComment = html.indexOf('-->', lt + 4);
          i = endComment === -1 ? html.length : endComment + 3;
          continue;
        }
        if (html[lt + 1] === '/') {
          const gt = html.indexOf('>', lt + 2);
          if (gt === -1) break;
          const closeTag = html.slice(lt + 2, gt).trim().toUpperCase();
          for (let s = stack.length - 1; s >= 1; s -= 1) {
            if (stack[s].tagName === closeTag) {
              stack.length = s;
              break;
            }
          }
          i = gt + 1;
          continue;
        }
        let gt = -1;
        let quote = '';
        for (let p = lt + 1; p < html.length; p += 1) {
          const ch = html[p];
          if (quote) {
            if (ch === quote) quote = '';
          } else if (ch === '"' || ch === "'") {
            quote = ch;
          } else if (ch === '>') {
            gt = p;
            break;
          }
        }
        if (gt === -1) break;
        let rawTag = html.slice(lt + 1, gt).trim();
        const selfClosing = rawTag.endsWith('/');
        if (selfClosing) rawTag = rawTag.slice(0, -1).trim();
        const tagMatch = rawTag.match(/^([a-zA-Z0-9:-]+)([\s\S]*)$/);
        if (!tagMatch) {
          i = gt + 1;
          continue;
        }
        const tagLower = tagMatch[1].toLowerCase();
        const attrStr = tagMatch[2] || '';
        const el = new DockElement(tagLower);
        ATTR_RE.lastIndex = 0;
        let am;
        while ((am = ATTR_RE.exec(attrStr)) !== null) {
          const name = am[1];
          const v = am[2] ?? am[3] ?? am[4] ?? '';
          if (name === 'class') el.className = v;
          else el.setAttribute(name, v);
        }
        stack[stack.length - 1].appendChild(el);
        i = gt + 1;
        if (!selfClosing && RAW_TEXT_TAGS.has(tagLower)) {
          const closeRe = new RegExp(`</\\s*${tagLower}\\s*>`, 'i');
          const rest = html.slice(i);
          const cm = closeRe.exec(rest);
          if (cm) {
            el.appendChild(new DockText(rest.slice(0, cm.index)));
            i += cm.index + cm[0].length;
          } else {
            el.appendChild(new DockText(rest));
            i = html.length;
          }
          continue;
        }
        if (!selfClosing && !VOID_TAGS.has(tagLower)) {
          stack.push(el);
        }
      }
    }
    get innerHTML() {
      return this._innerHTML;
    }
    matches(sel) {
      return sel.split(',').some((part) => matchesSingle(this, part));
    }
    closest(sel) {
      let cur = this;
      while (cur && cur.nodeType === 1) {
        if (cur.matches(sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    querySelectorAll(sel) {
      const out = [];
      const walk = (node) => {
        for (const c of node.childNodes) {
          if (c.nodeType === 1) {
            if (c.matches(sel)) out.push(c);
            walk(c);
          }
        }
      };
      walk(this);
      return out;
    }
    querySelector(sel) {
      return this.querySelectorAll(sel)[0] || null;
    }
    contains(other) {
      let cur = other;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentNode;
      }
      return false;
    }
    attachShadow() {
      const sr = new DockElement('shadow-root');
      sr.host = this;
      this.shadowRoot = sr;
      return sr;
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    removeEventListener(type, fn) {
      const arr = this.listeners.get(type);
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    }
    dispatchEvent(evt) {
      const arr = this.listeners.get(evt?.type) || [];
      for (const fn of [...arr]) fn(evt);
      return true;
    }
    setPointerCapture() {}
    releasePointerCapture() {}
    getBoundingClientRect() {
      if (typeof this._rect === 'function') return this._rect();
      if (this._rect) return this._rect;
      if (this.style?.left && this.style.left !== 'auto') {
        const l = parseFloat(this.style.left) || 0;
        const t = parseFloat(this.style.top) || 0;
        return { left: l, top: t, right: l + 71, bottom: t + 30, width: 71, height: 30 };
      }
      return { left: 900, top: 700, right: 971, bottom: 727, width: 71, height: 27 };
    }
  }

  const documentElement = new DockElement('html');
  documentElement.setAttribute('lang', 'en');
  const head = new DockElement('head');
  const body = new DockElement('body');
  documentElement.appendChild(head);
  documentElement.appendChild(body);

  const document = {
    nodeType: 9,
    readyState: 'complete',
    documentElement,
    head,
    body,
    activeElement: null,
    createElement: (tag) => new DockElement(tag),
    createTextNode: (t) => new DockText(t),
    querySelectorAll: (sel) => documentElement.querySelectorAll(sel),
    querySelector: (sel) => documentElement.querySelector(sel),
    addEventListener: (type, fn) => {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener: (type, fn) => {
      const arr = docListeners.get(type);
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    },
    createTreeWalker(root) {
      const flat = [];
      const visit = (n) => {
        const children = n === document ? [documentElement] : n.childNodes || [];
        for (const c of children) {
          flat.push(c);
          visit(c);
        }
      };
      visit(root);
      let i = 0;
      return { nextNode: () => (i < flat.length ? flat[i++] : null) };
    },
  };

  const localStorage = {
    getItem: (k) => (storageData.has(k) ? storageData.get(k) : null),
    setItem: (k, v) => storageData.set(k, String(v)),
    removeItem: (k) => storageData.delete(k),
  };

  class FakeMutationObserver {
    observe() {}
    disconnect() {}
  }

  const windowObj = {
    document,
    localStorage,
    innerWidth: 1280,
    innerHeight: 800,
    addEventListener: (type, fn) => {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    removeEventListener: (type, fn) => {
      const arr = winListeners.get(type);
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    },
    dispatchEvent: (evt) => {
      for (const fn of [...(winListeners.get(evt?.type) || [])]) fn(evt);
    },
    location: { protocol: 'http:', hostname: '127.0.0.1', pathname: '/c/conv-dock-test' },
  };
  windowObj.window = windowObj;
  windowObj.self = windowObj;
  windowObj.top = windowObj;

  const activeTimers = new Set();
  const activeIntervals = new Set();
  const trackedSetTimeout = (...args) => {
    const h = setTimeout(...args);
    h?.unref?.();
    activeTimers.add(h);
    return h;
  };
  const trackedClearTimeout = (h) => {
    activeTimers.delete(h);
    return clearTimeout(h);
  };
  const trackedSetInterval = (...args) => {
    const h = setInterval(...args);
    h?.unref?.();
    activeIntervals.add(h);
    return h;
  };
  const trackedClearInterval = (h) => {
    activeIntervals.delete(h);
    return clearInterval(h);
  };

  const sandbox = {
    window: windowObj,
    document,
    location: windowObj.location,
    Node: { ELEMENT_NODE: 1, TEXT_NODE: 3, DOCUMENT_NODE: 9, DOCUMENT_FRAGMENT_NODE: 11 },
    NodeFilter: { SHOW_TEXT: 4, SHOW_ELEMENT: 1 },
    MutationObserver: FakeMutationObserver,
    getComputedStyle: () => ({ backgroundColor: 'rgba(0, 0, 0, 0)', color: 'rgb(20, 24, 30)', colorScheme: 'light' }),
    setTimeout: trackedSetTimeout,
    clearTimeout: trackedClearTimeout,
    setInterval: trackedSetInterval,
    clearInterval: trackedClearInterval,
    console,
  };

  return {
    sandbox,
    window: windowObj,
    document,
    body,
    localStorage,
    clearTimers: () => {
      for (const h of activeIntervals) clearInterval(h);
      activeIntervals.clear();
      for (const h of activeTimers) clearTimeout(h);
      activeTimers.clear();
    },
  };
}

test('底栏三微件排序 dockOrder、悬浮拖入多槽位磁吸、停靠脱扣与批注主题联动', () => {
  const { mainOverlay } = buildArtifacts();
  const env = createDockTestEnv();
  const { document, body, window: win } = env;

  const footer = document.createElement('div');
  footer.className = 'agy-composer-footer';
  footer._rect = { left: 200, top: 700, right: 820, bottom: 740, width: 620, height: 40 };
  const leftGroup = document.createElement('div');
  const rightGroup = document.createElement('div');
  const sendBtn = document.createElement('button');
  sendBtn._rect = { left: 760, top: 705, right: 800, bottom: 732, width: 40, height: 27 };
  rightGroup.appendChild(sendBtn);
  footer.appendChild(leftGroup);
  footer.appendChild(rightGroup);
  body.appendChild(footer);

  // 预设为停靠态，检验默认顺序 ['nav', 'toggle', 'hud']
  env.localStorage.setItem('agZhToggleDocked', '1');

  try {
    vm.runInNewContext(mainOverlay, env.sandbox);
    const toggleBtn = rightGroup.children.find((el) => el.tagName === 'BUTTON' && el.getAttribute('data-ag-zh-ui') === '1' && !el.hasAttribute('data-ag-nav-trigger'));
    const navEl = rightGroup.querySelector('[data-ag-nav-trigger="1"]');
    const hudEl = rightGroup.querySelector('[data-ag-hud-host="1"]');
    assert.ok(toggleBtn && navEl && hudEl, '三枚底栏微件应同时挂载在右侧按钮组');

    // 为各微件赋予真实横向槽位坐标
    navEl._rect = { left: 500, top: 705, right: 550, bottom: 732, width: 50, height: 27 };
    toggleBtn._rect = () =>
      win.__agZhGetState().isCurrentlyDockedInDom
        ? { left: 556, top: 705, right: 627, bottom: 732, width: 71, height: 27 }
        : {
            left: parseFloat(toggleBtn.style.left) || 900,
            top: parseFloat(toggleBtn.style.top) || 600,
            right: (parseFloat(toggleBtn.style.left) || 900) + 71,
            bottom: (parseFloat(toggleBtn.style.top) || 600) + 30,
            width: 71,
            height: 30,
          };
    hudEl._rect = { left: 633, top: 705, right: 713, bottom: 732, width: 80, height: 27 };

    assert.deepEqual(Array.from(win.__agZhGetState().dockOrder), ['nav', 'toggle', 'hud']);
    assert.deepEqual(rightGroup.children, [navEl, toggleBtn, hudEl, sendBtn], '默认 DOM 顺序应为 nav → toggle → hud → sendBtn');

    // 1) 通过 __agZhSetDockOrder 重排并持久化
    win.__agZhSetDockOrder(['hud', 'toggle', 'nav']);
    assert.deepEqual(Array.from(win.__agZhGetState().dockOrder), ['hud', 'toggle', 'nav']);
    assert.equal(env.localStorage.getItem('agZhDockOrder'), '["hud","toggle","nav"]');
    assert.deepEqual(rightGroup.children, [hudEl, toggleBtn, navEl, sendBtn]);

    // 恢复默认顺序以便后续拖拽测试
    win.__agZhSetDockOrder(['nav', 'toggle', 'hud']);
    assert.deepEqual(rightGroup.children, [navEl, toggleBtn, hudEl, sendBtn]);

    // 2) 停靠态纵向拉离超过 26px 可脱扣为自由悬浮
    toggleBtn.dispatchEvent({ type: 'pointerdown', button: 0, pointerId: 1, clientX: 590, clientY: 718 });
    win.dispatchEvent({ type: 'pointermove', pointerId: 1, clientX: 590, clientY: 680 }); // dy = -38 (|dy| > 26)
    win.dispatchEvent({ type: 'pointerup', pointerId: 1, clientX: 590, clientY: 680 });
    assert.equal(win.__agZhGetState().toggleDocked, false, '纵向拉离超过 26px 应脱扣');
    assert.equal(win.__agZhGetState().isCurrentlyDockedInDom, false);
    assert.equal(toggleBtn.parentElement, body, '脱扣后应回到 body 悬浮');

    // 3) 悬浮态将 toggleBtn 拖到 HUD 右侧槽位（716px 附近）并松手，应停靠到 HUD 右侧
    toggleBtn.style.left = '900px';
    toggleBtn.style.top = '500px';
    toggleBtn.dispatchEvent({ type: 'pointerdown', button: 0, pointerId: 2, clientX: 935, clientY: 515 });
    // 目标让 centerX ≈ 725（在 HUD 右侧 713 + 3 = 716 附近，且在 groupRight + 48 = 761 内）
    win.dispatchEvent({ type: 'pointermove', pointerId: 2, clientX: 725, clientY: 718 });
    // 相邻微件应在悬停磁吸时自动让位
    assert.ok(hudEl.style.transform.includes('translate3d(-'), '悬停右侧槽位时相邻微件应向左让开空位');
    win.dispatchEvent({ type: 'pointerup', pointerId: 2, clientX: 725, clientY: 718 });

    const dockedState = win.__agZhGetState();
    assert.equal(dockedState.toggleDocked, true, '拖到 HUD 右侧松手应磁吸停靠');
    assert.equal(hudEl.style.transform, '', '松手后相邻微件让位 transform 应清零');
    assert.ok(
      dockedState.dockOrder.indexOf('toggle') > dockedState.dockOrder.indexOf('hud'),
      `dockOrder 中 toggle 应位于 hud 之后，实际为: ${JSON.stringify(dockedState.dockOrder)}`
    );
    assert.equal(rightGroup.children[rightGroup.children.length - 2], toggleBtn, 'toggleBtn 应排在 sendBtn 之前、HUD 之后');

    // 4) HUD 横向拖拽换位（永不脱扣，且设置防误触标记并关闭弹卡）
    hudEl._rect = { left: 556, top: 705, right: 636, bottom: 732, width: 80, height: 27 };
    toggleBtn._rect = () =>
      win.__agZhGetState().isCurrentlyDockedInDom
        ? { left: 642, top: 705, right: 713, bottom: 732, width: 71, height: 27 }
        : {
            left: parseFloat(toggleBtn.style.left) || 900,
            top: parseFloat(toggleBtn.style.top) || 600,
            right: (parseFloat(toggleBtn.style.left) || 900) + 71,
            bottom: (parseFloat(toggleBtn.style.top) || 600) + 30,
            width: 71,
            height: 30,
          };
    hudEl.dispatchEvent({ type: 'pointerdown', button: 0, pointerId: 3, clientX: 596, clientY: 718 });
    win.dispatchEvent({ type: 'pointermove', pointerId: 3, clientX: 470, clientY: 718 });
    assert.ok(hudEl.__agSuppressClickUntil > Date.now(), 'HUD 横向拖拽时应设置防误触冷却');
    win.dispatchEvent({ type: 'pointerup', pointerId: 3, clientX: 470, clientY: 718 });
    assert.equal(win.__agZhGetState().dockOrder[0], 'hud', 'HUD 拖到最左侧后应成为第一项');

    // 5) 批注主题联动验证
    assert.equal(typeof win.__agAnnotatorSetUiTheme, 'function', '应导出 window.__agAnnotatorSetUiTheme');
    for (const themeId of ['apollo', 'mint', 'sky', 'glass']) {
      win.__agZhSetUiTheme(themeId);
      assert.equal(win.__agZhGetState().uiTheme, themeId);
      assert.doesNotThrow(() => win.__agAnnotatorSetUiTheme(themeId));
      const annotAttr = document.documentElement.getAttribute('data-ag-annot-theme');
      if (annotAttr !== null) {
        assert.equal(annotAttr, themeId, '批注主题属性应与全局主题同步');
      }
    }
  } finally {
    win.__agZhCleanup?.();
    env.clearTimers();
  }
});

test('回归：慢速横向拖拽超过 350ms 后松手仍刷新 __agSuppressClickUntil 并安全捕获/释放指针', () => {
  const { mainOverlay } = buildArtifacts();
  const env = createDockTestEnv();
  const { document, body, window: win } = env;

  const footer = document.createElement('div');
  footer.className = 'agy-composer-footer';
  footer._rect = { left: 200, top: 700, right: 820, bottom: 740, width: 620, height: 40 };
  const leftGroup = document.createElement('div');
  const rightGroup = document.createElement('div');
  const sendBtn = document.createElement('button');
  sendBtn._rect = { left: 760, top: 705, right: 800, bottom: 732, width: 40, height: 27 };
  rightGroup.appendChild(sendBtn);
  footer.appendChild(leftGroup);
  footer.appendChild(rightGroup);
  body.appendChild(footer);
  env.localStorage.setItem('agZhToggleDocked', '1');

  try {
    vm.runInNewContext(mainOverlay, env.sandbox);
    const navEl = rightGroup.querySelector('[data-ag-nav-trigger="1"]');
    const toggleBtn = rightGroup.children.find(
      (el) => el.tagName === 'BUTTON' && el.getAttribute('data-ag-zh-ui') === '1' && !el.hasAttribute('data-ag-nav-trigger')
    );
    const hudEl = rightGroup.querySelector('[data-ag-hud-host="1"]');
    assert.ok(navEl && toggleBtn && hudEl);

    navEl._rect = { left: 500, top: 705, right: 550, bottom: 732, width: 50, height: 27 };
    toggleBtn._rect = { left: 556, top: 705, right: 627, bottom: 732, width: 71, height: 27 };
    hudEl._rect = { left: 633, top: 705, right: 713, bottom: 732, width: 80, height: 27 };

    const capturedIds = new Set();
    let setCaptureCalls = 0;
    let releaseCaptureCalls = 0;
    navEl.setPointerCapture = (pid) => {
      setCaptureCalls += 1;
      capturedIds.add(pid);
    };
    navEl.hasPointerCapture = (pid) => capturedIds.has(pid);
    navEl.releasePointerCapture = (pid) => {
      releaseCaptureCalls += 1;
      capturedIds.delete(pid);
    };

    navEl.dispatchEvent({ type: 'pointerdown', button: 0, pointerId: 11, clientX: 525, clientY: 718 });
    win.dispatchEvent({ type: 'pointermove', pointerId: 11, clientX: 600, clientY: 718 });
    assert.equal(setCaptureCalls, 1, '横向拖拽进入移动态时应安全捕获指针');
    assert.equal(capturedIds.has(11), true);

    // 人为将 __agSuppressClickUntil 设为过期时间，模拟按住拖拽超过 350ms 后才松手
    navEl.__agSuppressClickUntil = Date.now() - 100;
    win.dispatchEvent({ type: 'pointerup', pointerId: 11, clientX: 600, clientY: 718 });

    assert.equal(releaseCaptureCalls, 1, '松手结束拖拽时应释放指针捕获');
    assert.equal(capturedIds.has(11), false);
    assert.ok(navEl.__agSuppressClickUntil > Date.now(), '慢速拖拽松手后应刷新防误触时间戳 __agSuppressClickUntil');
  } finally {
    win.__agZhCleanup?.();
    env.clearTimers();
  }
});
