/**
 * AntiGravity 2.0 前端主翻译引擎模板
 * 特性：
 *   - 内容哈希指纹幂等 + cleanup() 热更新卸载（兼容清理旧版 v23 残留）
 *   - WeakMap 原文追踪：一键切回英文无损还原，不覆写 App 动态更新的新文本
 *   - 右下角可拖拽半透明中英切换悬浮球 + 右键/双击菜单（「选项名保留英文」开关）
 *   - 支持外部 custom-translations.txt（window.__agZhCustom）覆盖或保留原文
 *   - 严格物理隔离：不碰输入框、代码块、终端、编辑器、用户消息与 AI 正文、skill 名
 *
 * 说明：由 tools/build.mjs 注入指纹、词典与动态规则模块后生成最终浏览器脚本。
 */
(() => {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  const FINGERPRINT = window.__agZhRequestedFingerprint || '__BUILD_FINGERPRINT__';
  if (
    window.__agZhInstalled === true &&
    window.__agZhDocument === document &&
    window.__agZhFingerprint === FINGERPRINT
  ) {
    return;
  }

  // 清理旧版（含 v23 遗留与本引擎上一指纹实例）
  if (typeof window.__agZhCleanup === 'function') {
    try {
      window.__agZhCleanup();
    } catch {}
  }
  if (window.__antigravityZhPatchObserver) {
    try {
      window.__antigravityZhPatchObserver.disconnect();
    } catch {}
    window.__antigravityZhPatchObserver = null;
  }
  if (window.__antigravityTitleInterval) {
    try {
      clearInterval(window.__antigravityTitleInterval);
    } catch {}
    window.__antigravityTitleInterval = null;
  }

  window.__agZhInstalled = true;
  window.__agZhDocument = document;
  window.__agZhFingerprint = FINGERPRINT;
  // 兼容旧版检测标记
  window.__antigravityZhPatchInstalled = 200;

  // ========== 1. 静态词典与规则 ==========
  const RAW_ENTRIES = [
    /* __DICT_ENTRIES__ */
  ];

  const exactMap = new Map(RAW_ENTRIES);
  const lowerMap = new Map();
  for (const [k, v] of RAW_ENTRIES) {
    const lk = k.toLowerCase();
    if (!lowerMap.has(lk)) lowerMap.set(lk, v);
  }

  // 反向词典（中文 -> 英文）：用于热接管旧版已翻译节点时的兜底无损还原
  const PREFERRED_REVERSE = new Map([
    ['新建对话', 'New conversation'],
    ['自动化', 'Automations'],
    ['自定义', 'Customizations'],
    ['个性化定制', 'Customizations'],
    ['项目', 'Projects'],
    ['对话', 'Conversations'],
    ['设置', 'Settings'],
    ['打开 IDE', 'Open IDE'],
    ['侧边栏', 'Sidebar'],
    ['历史记录', 'History'],
    ['终端', 'Terminal'],
    ['搜索', 'Search'],
    ['新建', 'New'],
    ['反馈', 'Feedback'],
    ['帮助', 'Help'],
    ['文件', 'Files'],
    ['编辑', 'Edit'],
    ['取消', 'Cancel'],
    ['保存', 'Save'],
    ['关闭', 'Close'],
    ['删除', 'Delete'],
    ['归档', 'Archive'],
    ['归档对话', 'Archive conversation'],
    ['固定对话', 'Pin conversation'],
    ['更多选项', 'More options'],
    ['消息输入框', 'Message input'],
    ['使用量', 'Usage'],
    ['模型', 'Models'],
    ['驱动模型', 'Models'],
    ['通知', 'Notifications'],
    ['通知设置', 'Notifications'],
    ['常规', 'General'],
    ['通用', 'General'],
    ['外观', 'Appearance'],
    ['账户', 'Account'],
    ['快捷键', 'Keyboard Shortcuts'],
    ['键盘快捷键', 'Keyboard Shortcuts'],
    ['权限', 'Permissions'],
    ['浏览器', 'Browser'],
    ['高级', 'Advanced'],
    ['规划', 'Planning'],
    ['快速', 'Fast'],
    ['即将下线', 'Leaving Soon'],
    ['提醒', 'Notice'],
    ['新', 'New'],
    ['本机', 'This Computer'],
    ['远程', 'Remote'],
  ]);

  const reverseMap = new Map(PREFERRED_REVERSE);
  for (const [en, zh] of RAW_ENTRIES) {
    const zhNorm = String(zh || '').replace(/\s+/g, ' ').trim();
    if (!zhNorm || !/[\u4e00-\u9fff]/.test(zhNorm)) continue;
    if (!reverseMap.has(zhNorm)) {
      reverseMap.set(zhNorm, en);
    } else if (!PREFERRED_REVERSE.has(zhNorm)) {
      // 同译文多英文时优先保留首字母大写且更简短的常规英文标签
      const cur = reverseMap.get(zhNorm);
      const enTitle = /^[A-Z]/.test(en) && !/^[A-Z]+$/.test(en);
      const curTitle = /^[A-Z]/.test(cur) && !/^[A-Z]+$/.test(cur);
      if ((enTitle && !curTitle) || (enTitle === curTitle && en.length < cur.length)) {
        reverseMap.set(zhNorm, en);
      }
    }
  }

  function reverseDynamic(zhNorm) {
    let m;
    if ((m = zhNorm.match(/^已思考\s+(\d+)\s*秒$/))) return `Thought for ${m[1]}s`;
    if ((m = zhNorm.match(/^正在思考\s+(\d+)\s*秒$/))) return `Thinking for ${m[1]}s`;
    if ((m = zhNorm.match(/^已工作\s+(\d+)\s*秒$/))) return `Worked for ${m[1]}s`;
    if ((m = zhNorm.match(/^选择模型，当前：(.+)$/))) return `Select model, current: ${m[1]}`;
    if ((m = zhNorm.match(/^选择项目，当前：(.+)$/))) return `Select project, current: ${m[1]}`;
    if ((m = zhNorm.match(/^分支，当前：(.+)$/))) return `Branch, current: ${m[1]}`;
    if ((m = zhNorm.match(/^智能体权限预设选择器，当前：(.+)$/))) return `Agent permissions preset selector, current: ${m[1]}`;
    if ((m = zhNorm.match(/^剩余\s+(\d+(?:\.\d+)?)%$/))) return `${m[1]}% left`;
    if ((m = zhNorm.match(/^已用\s+(\d+(?:\.\d+)?)%$/))) return `${m[1]}% used`;
    if ((m = zhNorm.match(/^([<\d][\ddhms\s]*?)\s+后重置$/i))) return `Resets in ${m[1].trim()}`;
    if ((m = zhNorm.match(/^版本\s+([\d.a-zA-Z-]+)$/))) return `Version ${m[1]}`;
    if ((m = zhNorm.match(/^(\d+)\s+个工具已启用$/))) return `${m[1]} tools enabled`;
    if ((m = zhNorm.match(/^(\d+)\s+个工具$/))) return `${m[1]} tools`;
    if ((m = zhNorm.match(/^查看全部\s*\((\d+)\)$/))) return `See all (${m[1]})`;
    return null;
  }

  function reverseLookup(rawValue) {
    if (!rawValue || !/[\u4e00-\u9fff]/.test(rawValue)) return null;
    const zhNorm = rawValue.replace(/\s+/g, ' ').trim();
    if (!zhNorm) return null;
    // 先查快捷键后缀，如 "取消 (⌃C)" -> "Cancel (⌃C)"
    const sc = zhNorm.match(/^(.+?)\s*\((Ctrl|Cmd|Alt|Shift|⌘|⌥|⇧|⌃)([^)]*)\)$/i);
    if (sc) {
      const baseEn = reverseMap.get(sc[1].trim());
      if (baseEn) {
        const lead = rawValue.match(/^\s*/)?.[0] || '';
        const trail = rawValue.match(/\s*$/)?.[0] || '';
        return `${lead}${baseEn} (${sc[2]}${sc[3]})${trail}`;
      }
    }
    const en = reverseMap.get(zhNorm) ?? reverseDynamic(zhNorm);
    if (!en) return null;
    const lead = rawValue.match(/^\s*/)?.[0] || '';
    const trail = rawValue.match(/\s*$/)?.[0] || '';
    return lead + en + trail;
  }

  /* __RULES_BODY__ */

  /* __HUD_BODY__ */

  /* __ANNOTATOR_CORE_BODY__ */

  /* __ANNOTATOR_BODY__ */

  // 外部自定义词表（优先级最高）：[[enLower, target], ...]，target === '' 表示保留英文
  const customMap = new Map();
  if (Array.isArray(window.__agZhCustom)) {
    for (const pair of window.__agZhCustom) {
      if (!Array.isArray(pair) || pair.length < 2) continue;
      const k = String(pair[0] ?? '').trim().toLowerCase();
      const v = String(pair[1] ?? '').trim();
      if (k) customMap.set(k, v);
    }
  }

  // 「选项名保留英文」预设：开启后保留权限预设与模型推理档位英文名
  const ENGLISH_OPTION_LABELS = new Set([
    'this conversation',
    'request review',
    'default',
    'auto',
    'turbo',
    'extra high',
    'xhigh',
    'high',
    'medium',
    'low',
  ]);

  // ========== 2. 偏好存储与 WeakMap 原文追踪 ==========
  const STORAGE_KEYS = {
    lang: 'agZhLang',
    pos: 'agZhTogglePos',
    keepEnLabels: 'agZhKeepEnLabels',
    hudVisible: 'agZhHudVisible',
    annotatorEnabled: 'agZhAnnotatorEnabled',
    docked: 'agZhToggleDocked',
    dockOrder: 'agZhDockOrder',
    uiTheme: 'agZhUiThemeV1',
    toggleTheme: 'agZhToggleThemeV1',
  };

  const DEFAULT_DOCK_ORDER = ['nav', 'toggle', 'hud'];
  const DOCK_WIDGET_IDS = new Set(DEFAULT_DOCK_ORDER);

  function normalizeDockOrder(raw) {
    let arr = raw;
    if (typeof raw === 'string') {
      try {
        arr = JSON.parse(raw);
      } catch {
        arr = null;
      }
    }
    const out = [];
    if (Array.isArray(arr)) {
      for (const item of arr) {
        if (DOCK_WIDGET_IDS.has(item) && !out.includes(item)) {
          out.push(item);
        }
      }
    }
    for (const def of DEFAULT_DOCK_ORDER) {
      if (!out.includes(def)) out.push(def);
    }
    return out;
  }

  const OWN_UI_ATTR = 'data-ag-plus-own';
  const EXTERNAL_PLUGIN_ATTRS = [
    'data-agent-finder-ui',
    'data-ag-nav-trigger',
    'data-ag-nav-rail',
    'data-ag-nav-modal',
    'data-ag-nav-menu',
    'data-ag-nav-preview',
  ];
  const EXTERNAL_PLUGIN_CLOSEST_SELECTOR = EXTERNAL_PLUGIN_ATTRS.map((a) => `[${a}]`).join(', ');
  const OWN_LEGACY_MODULE_ATTRS = [
    'data-ag-hud-host',
    'data-ag-hud-overlay',
    'data-ag-annot-style',
    'data-ag-annot-overlay',
    'data-ag-annot-editor',
    'data-ag-annot-slot',
    'data-ag-annot-bubble-view',
    'data-ag-annot-inline-send',
  ];

  function hasAnyAttr(node, attrList) {
    for (const attr of attrList) {
      if (node.hasAttribute?.(attr)) return true;
      const val = node.getAttribute?.(attr);
      if (val !== null && val !== undefined) return true;
    }
    return false;
  }

  function isForeignPluginNode(node) {
    if (!node || node.nodeType !== 1) return false;
    if (node.getAttribute?.(OWN_UI_ATTR) === '1') return false;
    if (hasAnyAttr(node, OWN_LEGACY_MODULE_ATTRS)) return false;
    if (hasAnyAttr(node, EXTERNAL_PLUGIN_ATTRS)) return true;
    if (node.closest?.(EXTERNAL_PLUGIN_CLOSEST_SELECTOR)) return true;
    try {
      const attrs = node.attributes;
      if (attrs && typeof attrs[Symbol.iterator] === 'function') {
        for (const a of attrs) {
          const name = String(a?.name || '');
          if (
            name.startsWith('data-ag-nav-') ||
            (name !== 'data-ag-zh-ui' && /^data-[a-z0-9-]+-ui$/.test(name))
          ) {
            return true;
          }
        }
      }
    } catch {}
    return false;
  }

  function removeOwnResidualToggleUi() {
    if (typeof document === 'undefined' || !document.querySelectorAll) return;
    document.querySelectorAll(`[data-ag-zh-ui="1"], [${OWN_UI_ATTR}="1"]`).forEach((n) => {
      if (n.getAttribute?.(OWN_UI_ATTR) === '1') {
        n.remove?.();
        return;
      }
      if (isForeignPluginNode(n)) return;
      n.remove?.();
    });
  }

  const UI_THEMES = ['mix', 'apollo', 'mint', 'sky', 'glass'];
  const COMPONENT_THEMES = ['apollo', 'mint', 'sky', 'glass'];
  const UI_THEME_LABELS = {
    mix: '复古混搭',
    apollo: '阿波罗',
    mint: '薄荷画报',
    sky: '晴空机柜',
    glass: '液态玻璃',
  };
  const UI_THEME_SHORT_LABELS = {
    mix: '混搭',
    apollo: '阿波罗',
    mint: '薄荷',
    sky: '晴空',
    glass: '玻璃',
  };
  function getThemeDotBackground(themeId, isDark) {
    if (themeId === 'mix') return 'linear-gradient(135deg, #2D6E96 50%, #DD4F22 50%)';
    if (themeId === 'apollo') return isDark ? '#6CE8A4' : '#2D6E96';
    if (themeId === 'mint') return isDark ? '#7EC5A9' : '#4F8C7C';
    if (themeId === 'sky') return isDark ? '#F06449' : '#DD4F22';
    return isDark ? '#64D2FF' : '#0A7AFF';
  }

  function normalizeUiTheme(raw) {
    return UI_THEMES.includes(raw) ? raw : 'mix';
  }

  function normalizeComponentTheme(raw, fallback = 'apollo') {
    return COMPONENT_THEMES.includes(raw) ? raw : fallback;
  }

  function loadPref(key) {
    try {
      return window.localStorage?.getItem(key) ?? null;
    } catch {
      return null;
    }
  }

  function savePref(key, value) {
    try {
      window.localStorage?.setItem(key, value);
    } catch {}
  }

  const originals =
    window.__agZhOriginals ||
    (window.__agZhOriginals = {
      texts: new WeakMap(),
      attrs: new WeakMap(),
    });

  let currentLang = loadPref(STORAGE_KEYS.lang) === 'en' ? 'en' : 'zh';
  let keepEnglishLabels = loadPref(STORAGE_KEYS.keepEnLabels) === '1';
  let hudVisible = loadPref(STORAGE_KEYS.hudVisible) !== '0';
  let annotatorEnabled = loadPref(STORAGE_KEYS.annotatorEnabled) !== '0';
  let toggleDocked = loadPref(STORAGE_KEYS.docked) === '1';
  let dockOrder = normalizeDockOrder(loadPref(STORAGE_KEYS.dockOrder));
  let uiTheme = normalizeUiTheme(loadPref(STORAGE_KEYS.uiTheme));
  let toggleTheme = (() => {
    const saved = loadPref(STORAGE_KEYS.toggleTheme);
    if (saved) return normalizeComponentTheme(saved, 'apollo');
    const migrated = uiTheme === 'mix' ? 'apollo' : normalizeComponentTheme(uiTheme, 'apollo');
    savePref(STORAGE_KEYS.toggleTheme, migrated);
    return migrated;
  })();
  let panelTheme = (() => {
    const saved = loadPref(STORAGE_KEYS.uiTheme);
    if (saved && saved !== 'mix') return normalizeComponentTheme(saved, 'sky');
    return 'sky';
  })();
  let isCurrentlyDockedInDom = false;
  let dockAnimTimer = null;
  const activeFlipTimers = new Set();
  const flipTimerByEl = new WeakMap();
  let originalDocLang = document.documentElement?.getAttribute('lang') ?? '';

  function writeTextNode(node, nextVal, isFragment = false) {
    const prev = node.nodeValue;
    const rec = originals.texts.get(node);
    if (rec && rec.zh === prev) {
      rec.zh = nextVal;
      if (isFragment) rec.fragment = true;
    } else {
      originals.texts.set(node, { orig: prev, zh: nextVal, fragment: isFragment });
    }
    node.nodeValue = nextVal;
  }

  function writeAttrValue(el, attr, nextVal) {
    const prev = el.getAttribute(attr);
    let attrMap = originals.attrs.get(el);
    if (!attrMap) {
      attrMap = new Map();
      originals.attrs.set(el, attrMap);
    }
    const rec = attrMap.get(attr);
    if (rec && rec.zh === prev) {
      rec.zh = nextVal;
    } else {
      attrMap.set(attr, { orig: prev, zh: nextVal });
    }
    el.setAttribute(attr, nextVal);
  }

  function restoreNode(node) {
    if (node.nodeType === Node.TEXT_NODE) {
      const rec = originals.texts.get(node);
      if (rec) {
        if (node.nodeValue === rec.zh) {
          node.nodeValue = rec.orig;
        }
        originals.texts.delete(node);
        return;
      }
      // 兜底：若该 UI 节点在热接管前已由旧版翻译（WeakMap 无记录），安全反向还原为英文
      if (!shouldSkipText(node)) {
        const cur = node.nodeValue || '';
        const rev = reverseLookup(cur);
        if (rev && rev !== cur) {
          node.nodeValue = rev;
        }
      }
      return;
    }
    if (node.nodeType === Node.ELEMENT_NODE) {
      if (node.closest?.('[data-ag-zh-ui="1"]')) return;
      const attrMap = originals.attrs.get(node);
      const handledAttrs = new Set();
      if (attrMap) {
        for (const [attr, rec] of attrMap.entries()) {
          handledAttrs.add(attr);
          if (node.getAttribute(attr) === rec.zh) {
            if (rec.orig === null) node.removeAttribute(attr);
            else node.setAttribute(attr, rec.orig);
          }
        }
        originals.attrs.delete(node);
      }
      if (!shouldSkipAttrs(node) || hasSafeForceAttr(node)) {
        for (const attr of ATTRS) {
          if (handledAttrs.has(attr)) continue;
          const cur = node.getAttribute?.(attr);
          const rev = reverseLookup(cur);
          if (rev && rev !== cur) {
            node.setAttribute(attr, rev);
          }
        }
      }
    }
  }

  function restoreTree(root) {
    if (!root) return;
    if (root.nodeType === Node.ELEMENT_NODE) {
      if (root.closest?.('[data-ag-zh-ui="1"]')) return;
      restoreNode(root);
      if (root.shadowRoot) restoreTree(root.shadowRoot);
    }
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      restoreNode(node);
      if (node.nodeType === Node.ELEMENT_NODE && node.shadowRoot && !node.closest?.('[data-ag-zh-ui="1"]')) {
        restoreTree(node.shadowRoot);
      }
    }
  }

  // ========== 3. 物理隔离与安全跳过规则 ==========
  const SKIP_TEXT_SELECTOR = [
    '[data-ag-zh-ui="1"]',
    'input',
    'textarea',
    'select',
    'option',
    '[contenteditable="true"]',
    '[contenteditable="plaintext-only"]',
    '[contenteditable=""]',
    '[data-lexical-editor]',
    '[role="textbox"]',
    '[role="combobox"]',
    '[role="searchbox"]',
    '[data-testid="user-input-step"] [data-quotable="true"]',
    '[data-testid="planner-response-text"]',
    '.cursor-edit',
    'script',
    'style',
    'code',
    'pre',
    'kbd',
    'samp',
    'var',
    '.xterm',
    '.terminal',
    '.monaco-editor',
    '.cm-editor',
    '.cm-line',
    '.code-line',
    '.code-block',
    '.line-content',
    '[aria-label="File Viewer"]',
    '[data-file-uri]',
    '[data-uri]',
    '[class*="diffEditor"]',
    '.token',
    '.hljs',
    '[class*="mtk"]',
    '.font-mono',
    '[data-quotable-inline="true"]',
    '.context-scope-mention',
    '[data-testid="file-title-name"]',
    '[data-testid="entity-pill"]',
    '[data-project-card="true"]',
    '[data-testid="conversation-row-sidebar"] span.truncate',
    '[translate="no"]',
    '.notranslate',
  ].join(', ');

  const SKIP_ATTR_SELECTOR = [
    '[data-ag-zh-ui="1"]',
    '[contenteditable="true"]',
    '[contenteditable="plaintext-only"]',
    '[contenteditable=""]',
    '[data-lexical-editor]',
    '[data-testid="user-input-step"] [data-quotable="true"]',
    '[data-testid="planner-response-text"]',
    '.cursor-edit',
    'script',
    'style',
    'code',
    'pre',
    '.xterm',
    '.terminal',
    '.monaco-editor',
    '.cm-editor',
    '.cm-line',
    '[aria-label="File Viewer"]',
    '[data-file-uri]',
    '[data-uri]',
    '[class*="diffEditor"]',
    '.token',
    '.hljs',
    '[class*="mtk"]',
    '.font-mono',
    '[data-quotable-inline="true"]',
    '.context-scope-mention',
    '[data-testid="file-title-name"]',
    '[data-testid="entity-pill"]',
    '[data-project-card="true"]',
    '[data-testid="conversation-row-sidebar"]',
    '[translate="no"]',
    '.notranslate',
  ].join(', ');

  const SAFE_FORCE_ATTRS = new Set([
    'Archive conversation',
    'Pin conversation',
    'More options',
    'Message input',
    'Search settings',
    'Enter API key',
  ]);

  function isEditableElement(el) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
    if (el.isContentEditable) return true;
    const tag = el.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    const ce = el.getAttribute?.('contenteditable');
    if (ce === 'true' || ce === 'plaintext-only' || ce === '') return true;
    if (el.getAttribute?.('data-lexical-editor') === 'true') return true;
    const role = el.getAttribute?.('role');
    if (role === 'textbox' || role === 'combobox' || role === 'searchbox') return true;
    return false;
  }

  function shouldSkipText(node) {
    try {
      if (!node) return true;
      let el = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
      if (!el) return true;
      if (isEditableElement(el)) return true;
      const active = document.activeElement;
      if (active && isEditableElement(active) && (active === el || active.contains(el))) {
        return true;
      }
      while (el) {
        if (isEditableElement(el)) return true;
        if (typeof el.closest === 'function' && el.closest(SKIP_TEXT_SELECTOR)) return true;
        const root = typeof el.getRootNode === 'function' ? el.getRootNode() : null;
        el = root && root.host ? root.host : null;
      }
      return false;
    } catch {
      return true;
    }
  }

  function shouldSkipAttrs(element) {
    try {
      if (!element || element.nodeType !== Node.ELEMENT_NODE) return true;
      if (element.isContentEditable) return true;
      const active = document.activeElement;
      if (active && (active === element || element.contains(active)) && isEditableElement(active)) {
        return true;
      }
      let el = element;
      while (el) {
        if (el.isContentEditable) return true;
        if (typeof el.closest === 'function' && el.closest(SKIP_ATTR_SELECTOR)) return true;
        const root = typeof el.getRootNode === 'function' ? el.getRootNode() : null;
        el = root && root.host ? root.host : null;
      }
      return false;
    } catch {
      return true;
    }
  }

  function hasSafeForceAttr(element) {
    try {
      for (const a of ['aria-label', 'title', 'placeholder']) {
        const v = element.getAttribute?.(a);
        if (v && SAFE_FORCE_ATTRS.has(v)) return true;
      }
    } catch {}
    return false;
  }

  // ========== 4. 核心翻译函数 ==========
  function lookupStatic(normText) {
    const lower = normText.toLowerCase();
    if (customMap.has(lower)) {
      const target = customMap.get(lower);
      return target === '' ? null : target;
    }
    if (keepEnglishLabels && ENGLISH_OPTION_LABELS.has(lower)) {
      return null;
    }
    return exactMap.get(normText) ?? lowerMap.get(lower) ?? null;
  }

  function translateString(rawValue, contextEl) {
    if (!rawValue || !/[A-Za-z]/.test(rawValue)) return rawValue;
    const valNorm = normalizeText(rawValue);
    if (!valNorm) return rawValue;

    const lower = valNorm.toLowerCase();
    if (customMap.has(lower)) {
      const customTarget = customMap.get(lower);
      if (customTarget === '') return rawValue; // 显式保留英文
      const lead = rawValue.match(/^\s*/)?.[0] || '';
      const trail = rawValue.match(/\s*$/)?.[0] || '';
      return lead + customTarget + trail;
    }

    if (keepEnglishLabels && ENGLISH_OPTION_LABELS.has(lower)) {
      return rawValue;
    }

    const lead = rawValue.match(/^\s*/)?.[0] || '';
    const trail = rawValue.match(/\s*$/)?.[0] || '';

    // 模型列表与菜单徽章内的 "New" 统一译为「新」，不影响普通「新建」按钮
    if (
      valNorm === 'New' &&
      contextEl &&
      (contextEl.closest?.('[data-tooltip-id], [role="menuitem"], [role="option"], [role="listbox"]') ||
        /\brounded-full\b/.test(String(contextEl.className || '')))
    ) {
      return lead + '新' + trail;
    }

    let translated = exactMap.get(valNorm) ?? lowerMap.get(lower);
    // 末尾单句号容错：词库未带句号而页面带句号时自动命中并补全中文句号（避开 "..." 省略号）
    if (!translated && valNorm.endsWith('.') && !valNorm.endsWith('...')) {
      const noDot = valNorm.slice(0, -1).trim();
      const baseHit = lookupStatic(noDot);
      if (baseHit) {
        translated = /[。！？.!?]$/.test(baseHit) ? baseHit : `${baseHit}。`;
      }
    }
    if (!translated) {
      translated = translateWithShortcut(valNorm, lookupStatic);
    }
    if (!translated) {
      translated = translateDynamic(valNorm, contextEl, { keepEnglishLabels });
    }
    if (translated && translated !== valNorm) {
      return lead + translated + trail;
    }
    return rawValue;
  }

  const ATTRS = ['aria-label', 'title', 'placeholder', 'alt'];

  function translateElement(element) {
    if (!element || element.nodeType !== Node.ELEMENT_NODE) return;
    if (element.closest?.('[data-ag-zh-ui="1"]')) return;
    const skipAll = shouldSkipAttrs(element);

    for (const attr of ATTRS) {
      const cur = element.getAttribute?.(attr);
      if (!cur) continue;
      const attrMap = originals.attrs.get(element);
      const rec = attrMap?.get(attr);
      // 若之前翻过，基于 orig 重新计算（支持开关切换后重算）
      const sourceText = rec && rec.zh === cur ? rec.orig : cur;
      if (skipAll && !SAFE_FORCE_ATTRS.has(sourceText)) continue;
      if (!sourceText || !/[A-Za-z]/.test(sourceText)) continue;
      const translated = translateString(sourceText, element);
      if (translated !== sourceText) {
        if (cur !== translated) writeAttrValue(element, attr, translated);
      } else if (rec && rec.zh === cur) {
        // 规则变更后不再需要翻译，还原原文
        element.setAttribute(attr, rec.orig);
        attrMap.delete(attr);
      }
    }
  }

  function getOriginalText(node) {
    const cur = node.nodeValue || '';
    const rec = originals.texts.get(node);
    return rec && rec.zh === cur ? rec.orig : cur;
  }

  /**
   * 协调 React 拆分为多个相邻 TextNode 的句式（避免出现 "No 自动化 yet" 类中英混排）
   * 仅修改各 TextNode 的 nodeValue 并记入 WeakMap，不增删节点，100% 兼容 React 渲染与无损切回英文。
   */
  function translateFragmentChildren(element) {
    if (!element || element.nodeType !== Node.ELEMENT_NODE) return;
    if (element.closest?.('[data-ag-zh-ui="1"]')) return;
    if (shouldSkipText(element)) return;

    const children = element.childNodes;
    if (!children || children.length < 3) return;

    // 收集同一连续文本片段（允许跳过 React 插入的 COMMENT_NODE，遇到元素节点则分段）
    let run = [];
    const flushRun = () => {
      if (run.length >= 3) {
        // 模式 1: "No " + <noun> + " yet" -> "暂无" + <译文> + ""
        for (let i = 0; i <= run.length - 3; i++) {
          const t0 = run[i];
          const t1 = run[i + 1];
          const t2 = run[i + 2];
          const o0 = getOriginalText(t0);
          const o2 = getOriginalText(t2);
          if (/^\s*No\s+$/i.test(o0) && /^\s+yet\.?\s*$/i.test(o2)) {
            if (t0.nodeValue !== '暂无') writeTextNode(t0, '暂无', true);
            translateTextNode(t1);
            if (t2.nodeValue !== '') writeTextNode(t2, '', true);
          }
        }
      }
      if (run.length >= 5) {
        // 模式 2: "No " + <noun> + " match “" + <query> + "”." -> "未找到匹配的" + <译文> + "：“" + <query> + "”。"
        for (let i = 0; i <= run.length - 5; i++) {
          const t0 = run[i];
          const t1 = run[i + 1];
          const t2 = run[i + 2];
          const t4 = run[i + 4];
          const o0 = getOriginalText(t0);
          const o2 = getOriginalText(t2);
          const o4 = getOriginalText(t4);
          if (/^\s*No\s+$/i.test(o0) && /^\s+match\s+[“"]$/i.test(o2) && /^[”"]\.?\s*$/.test(o4)) {
            if (t0.nodeValue !== '未找到匹配的') writeTextNode(t0, '未找到匹配的', true);
            translateTextNode(t1);
            if (t2.nodeValue !== '：“') writeTextNode(t2, '：“', true);
            // 锁定用户输入的搜索词节点，防止被后续单节点遍历误翻译
            const t3 = run[i + 3];
            writeTextNode(t3, getOriginalText(t3), true);
            if (t4.nodeValue !== '”。') writeTextNode(t4, '”。', true);
          }
        }
      }
      run = [];
    };

    for (const child of children) {
      if (child.nodeType === Node.TEXT_NODE) {
        run.push(child);
      } else if (child.nodeType === 8) {
        // COMMENT_NODE（React 片段占位注释）忽略
        continue;
      } else {
        flushRun();
      }
    }
    flushRun();
  }

  function translateTextNode(node) {
    if (shouldSkipText(node)) return;
    const cur = node.nodeValue || '';
    if (!cur.trim()) return;

    const rec = originals.texts.get(node);
    if (rec && rec.fragment && rec.zh === cur) return;
    const sourceText = rec && rec.zh === cur ? rec.orig : cur;

    // 思考计时器中紧跟数字后的独立 "s" 节点
    if (sourceText === 's' && node.parentElement?.closest?.('[data-testid="thinking-collapsible-trigger"]')) {
      if (cur !== ' 秒') writeTextNode(node, ' 秒');
      return;
    }

    if (!/[A-Za-z]/.test(sourceText)) return;
    const translated = translateString(sourceText, node.parentElement);
    if (translated !== sourceText) {
      if (cur !== translated) writeTextNode(node, translated);
    } else if (rec && rec.zh === cur) {
      node.nodeValue = rec.orig;
      originals.texts.delete(node);
    }
  }

  function translateTree(root) {
    if (!root || currentLang !== 'zh') return;
    if (root.nodeType === Node.TEXT_NODE) {
      translateTextNode(root);
      if (root.parentElement) translateFragmentChildren(root.parentElement);
      return;
    }
    if (
      root.nodeType !== Node.ELEMENT_NODE &&
      root.nodeType !== Node.DOCUMENT_NODE &&
      root.nodeType !== Node.DOCUMENT_FRAGMENT_NODE
    ) {
      return;
    }
    if (root.nodeType === Node.ELEMENT_NODE) {
      if (root.closest?.('[data-ag-zh-ui="1"]')) return;
      if (isEditableElement(root)) {
        translateElement(root);
        return;
      }
      translateElement(root);
      translateFragmentChildren(root);
      if (root.shadowRoot) translateTree(root.shadowRoot);
    }
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.nodeType === Node.TEXT_NODE) {
        translateTextNode(node);
      } else if (node.nodeType === Node.ELEMENT_NODE) {
        if (node.closest?.('[data-ag-zh-ui="1"]')) continue;
        translateElement(node);
        translateFragmentChildren(node);
        if (node.shadowRoot) translateTree(node.shadowRoot);
      }
    }
  }

  // ========== 5. 语言切换与跨帧同步 ==========
  function broadcastLangState() {
    try {
      const payload = { type: 'ag-zh-state', lang: currentLang, keepEnglishLabels };
      const iframes = document.querySelectorAll('iframe');
      for (const frame of iframes) {
        try {
          frame.contentWindow?.postMessage(payload, '*');
        } catch {}
      }
    } catch {}
  }

  function applyLanguageState() {
    if (currentLang === 'zh') {
      document.documentElement.lang = 'zh-CN';
      translateTree(document);
    } else {
      restoreTree(document);
      if (originalDocLang) document.documentElement.lang = originalDocLang;
      else document.documentElement.removeAttribute('lang');
    }
    updateToggleVisual();
    broadcastLangState();
  }

  function setLang(nextLang, persist = true) {
    const normalized = nextLang === 'en' ? 'en' : 'zh';
    currentLang = normalized;
    if (persist) savePref(STORAGE_KEYS.lang, normalized);
    desktopHud?.setLang(currentLang);
    desktopAnnotator?.setLang(currentLang);
    applyLanguageState();
  }

  function setKeepEnglishLabels(enabled, persist = true) {
    keepEnglishLabels = Boolean(enabled);
    if (persist) savePref(STORAGE_KEYS.keepEnLabels, keepEnglishLabels ? '1' : '0');
    if (currentLang === 'zh') {
      translateTree(document);
    }
    updateToggleVisual();
    broadcastLangState();
  }

  function restoreFloatingPosition(btn) {
    if (!btn) return;
    try {
      const savedPos = JSON.parse(loadPref(STORAGE_KEYS.pos) || 'null');
      if (savedPos && Number.isFinite(savedPos.left) && Number.isFinite(savedPos.top)) {
        const clamped = clampPosition(savedPos.left, savedPos.top);
        btn.style.left = `${clamped.left}px`;
        btn.style.top = `${clamped.top}px`;
        btn.style.right = 'auto';
        btn.style.bottom = 'auto';
        return;
      }
    } catch {}
    btn.style.left = 'auto';
    btn.style.top = 'auto';
    btn.style.right = '18px';
    btn.style.bottom = '16px';
  }

  function getElementChildren(el) {
    if (!el) return [];
    const list = el.children || el.childNodes || [];
    const out = [];
    for (let i = 0; i < list.length; i += 1) {
      if (list[i] && list[i].nodeType === 1) out.push(list[i]);
    }
    return out;
  }

  function findExternalNavTrigger(container = null) {
    try {
      const root = container && typeof container.querySelector === 'function' ? container : document;
      const el = root?.querySelector?.('[data-ag-nav-trigger="1"]') || null;
      if (!el || el.isConnected === false) return null;
      if (el.style?.display === 'none') return null;
      return el;
    } catch {
      return null;
    }
  }

  function resolveDockContainer() {
    const hudHost = hudVisible ? desktopHud?.getHostElement?.() || null : null;
    if (hudHost?.parentElement) return hudHost.parentElement;
    const extNav = findExternalNavTrigger();
    if (extNav?.parentElement) return extNav.parentElement;
    if (typeof document.querySelectorAll !== 'function') return null;
    const NON_MAIN_COMPOSER_SELECTOR =
      '[data-side-panel-composer], [data-testid="side-question-tab-content"], [data-testid="subagent-tab-composer"], [data-testid="voice-dock-composer"]';
    const footers = document.querySelectorAll('.agy-composer-footer');
    let fallback = null;
    for (const footer of footers) {
      if (footer.closest?.(NON_MAIN_COMPOSER_SELECTOR)) continue;
      let visible = true;
      try {
        if (
          typeof footer.checkVisibility === 'function' &&
          !footer.checkVisibility({ opacityProperty: true, visibilityProperty: true })
        ) {
          visible = false;
        } else if (typeof footer.getBoundingClientRect === 'function') {
          const r = footer.getBoundingClientRect();
          if (r && r.width <= 40 && r.height <= 12) visible = false;
        }
      } catch {}
      if (visible) {
        const kids = getElementChildren(footer);
        return kids.length >= 2 ? kids[kids.length - 1] : footer;
      }
      if (!fallback) fallback = footer;
    }
    if (fallback) {
      const kids = getElementChildren(fallback);
      return kids.length >= 2 ? kids[kids.length - 1] : fallback;
    }
    return null;
  }

  function ensureDockSlotIndicator() {
    if (dockSlotIndicator && dockSlotIndicator.isConnected !== false) return dockSlotIndicator;
    if (!document.body || typeof document.createElement !== 'function') return null;
    const el = document.createElement('div');
    el.setAttribute('data-ag-zh-ui', '1');
    el.setAttribute(OWN_UI_ATTR, '1');
    el.setAttribute('translate', 'no');
    Object.assign(el.style, {
      position: 'fixed',
      width: '3px',
      height: '22px',
      borderRadius: '9999px',
      pointerEvents: 'none',
      zIndex: '2147483642',
      display: 'none',
      transition: 'left 0.08s ease-out, top 0.08s ease-out',
    });
    document.body.appendChild(el);
    dockSlotIndicator = el;
    return el;
  }

  function getDockIndicatorColor() {
    const isDark = detectDarkTheme();
    const resolved = toggleTheme;
    if (resolved === 'mint') return isDark ? '#7EC5A9' : '#4F8C7C';
    if (resolved === 'sky') return isDark ? '#7FB5D8' : '#2B78A9';
    if (resolved === 'glass') return isDark ? '#64D2FF' : '#0A7AFF';
    return isDark ? '#6CE8A4' : '#2D6E96';
  }

  function showDockIndicator(x, centerY) {
    const el = ensureDockSlotIndicator();
    if (!el || !Number.isFinite(x) || !Number.isFinite(centerY)) return;
    const color = getDockIndicatorColor();
    el.style.background = color;
    el.style.boxShadow = `0 0 8px ${color}`;
    el.style.left = `${Math.round(x - 1.5)}px`;
    el.style.top = `${Math.round(centerY - 11)}px`;
    el.style.display = 'block';
  }

  function hideDockIndicator() {
    if (dockSlotIndicator) {
      dockSlotIndicator.style.display = 'none';
    }
  }

  function findNativeAnchor(container, agyEls) {
    const kids = getElementChildren(container);
    for (const child of kids) {
      if (child.hasAttribute?.('data-ag-zh-ui')) continue;
      if (child.hasAttribute?.('data-agent-finder-ui')) continue;
      if (child.hasAttribute?.('data-ag-nav-trigger')) continue;
      if (agyEls.includes(child)) continue;
      return child;
    }
    return null;
  }

  function buildDockSlots(container, excludeId) {
    if (!container) return null;
    const navEl = findExternalNavTrigger(container);
    const hudEl = hudVisible ? desktopHud?.getHostElement?.() || null : null;
    const widgetMap = {
      nav: navEl && navEl.parentElement === container ? navEl : null,
      toggle: toggleDocked && toggleBtn && toggleBtn.parentElement === container ? toggleBtn : null,
      hud: hudEl && hudEl.parentElement === container ? hudEl : null,
    };

    const visibleOthers = [];
    for (const id of dockOrder) {
      if (id === excludeId) continue;
      const el = widgetMap[id];
      if (!el) continue;
      const rect = el.getBoundingClientRect?.();
      if (!rect || !(rect.width > 0 && rect.height > 0)) continue;
      visibleOthers.push({
        id,
        el,
        rect: {
          left: rect.left,
          top: rect.top,
          right: rect.right,
          bottom: rect.bottom,
          width: rect.width,
          height: rect.height,
        },
      });
    }

    const anchorIds = visibleOthers.map((v) => v.id);
    const slots = [];
    const n = visibleOthers.length;

    if (n > 0) {
      const groupLeft = Math.min(...visibleOthers.map((v) => v.rect.left));
      const groupRight = Math.max(...visibleOthers.map((v) => v.rect.right));
      const groupTop = Math.min(...visibleOthers.map((v) => v.rect.top));
      const groupBottom = Math.max(...visibleOthers.map((v) => v.rect.bottom));
      const centerY =
        visibleOthers.reduce((acc, v) => acc + v.rect.top + v.rect.height / 2, 0) / visibleOthers.length;

      for (let k = 0; k <= n; k += 1) {
        let gapX = 0;
        let slotLeft = 0;
        let slotTop = visibleOthers[Math.min(k, n - 1)].rect.top;
        if (k === 0) {
          gapX = visibleOthers[0].rect.left - 3;
          slotLeft = visibleOthers[0].rect.left - 77;
          slotTop = visibleOthers[0].rect.top;
        } else if (k === n) {
          gapX = visibleOthers[n - 1].rect.right + 3;
          slotLeft = visibleOthers[n - 1].rect.right + 6;
          slotTop = visibleOthers[n - 1].rect.top;
        } else {
          const prevR = visibleOthers[k - 1].rect;
          const nextR = visibleOthers[k].rect;
          gapX = (prevR.right + nextR.left) / 2;
          slotLeft = nextR.left - 77;
          slotTop = (prevR.top + nextR.top) / 2;
        }
        slots.push({
          insertIdxInVisible: k,
          gapX,
          slotLeft,
          slotTop,
          centerY,
          anchorIds,
        });
      }
      return { slots, visibleOthers, groupLeft, groupRight, groupTop, groupBottom, centerY };
    }

    const nativeAnchor = findNativeAnchor(container, [navEl, toggleBtn, hudEl].filter(Boolean));
    const anchorRect = nativeAnchor?.getBoundingClientRect?.();
    const containerRect = container.getBoundingClientRect?.();
    const refRect = anchorRect && anchorRect.width > 0 ? anchorRect : containerRect;
    if (!refRect || !(refRect.width > 0 || refRect.height > 0)) return null;

    const hasAnchor = Boolean(anchorRect && anchorRect.width > 0);
    const gapX = hasAnchor ? refRect.left - 3 : refRect.left + 3;
    const slotLeft = hasAnchor ? refRect.left - 77 : refRect.left;
    const slotTop = refRect.top;
    const centerY = refRect.top + (refRect.height || 27) / 2;
    slots.push({
      insertIdxInVisible: 0,
      gapX,
      slotLeft,
      slotTop,
      centerY,
      anchorIds: [],
    });
    return {
      slots,
      visibleOthers: [],
      groupLeft: gapX,
      groupRight: gapX,
      groupTop: slotTop,
      groupBottom: slotTop + (refRect.height || 27),
      centerY,
    };
  }

  function applyOrderWithMovedId(currentOrder, movedId, visibleOtherIds, insertIdx) {
    const base = normalizeDockOrder(currentOrder);
    const hiddenIds = base.filter((id) => id !== movedId && !visibleOtherIds.includes(id));
    const result = [...visibleOtherIds];
    const clampedIdx = Math.max(0, Math.min(insertIdx, result.length));
    result.splice(clampedIdx, 0, movedId);

    for (const hid of hiddenIds) {
      const origIdx = base.indexOf(hid);
      let placed = false;
      for (let i = origIdx + 1; i < base.length; i += 1) {
        const afterId = base[i];
        if (visibleOtherIds.includes(afterId)) {
          const pos = result.indexOf(afterId);
          if (pos !== -1) {
            result.splice(pos, 0, hid);
            placed = true;
            break;
          }
        }
      }
      if (!placed) {
        for (let i = origIdx - 1; i >= 0; i -= 1) {
          const beforeId = base[i];
          if (visibleOtherIds.includes(beforeId)) {
            const pos = result.indexOf(beforeId);
            if (pos !== -1) {
              result.splice(pos + 1, 0, hid);
              placed = true;
              break;
            }
          }
        }
      }
      if (!placed) result.push(hid);
    }
    return normalizeDockOrder(result);
  }

  const SPRING_SHIFT_TRANSITION = 'transform 0.22s cubic-bezier(0.22, 1, 0.36, 1)';
  const FLIP_SETTLE_TRANSITION = 'transform 0.24s cubic-bezier(0.22, 1, 0.36, 1)';

  function applyReorderPreviewShifts(visibleOtherItems, dragW, insertIdx, startIdx) {
    if (!Array.isArray(visibleOtherItems) || !visibleOtherItems.length) return;
    const step = (Number(dragW) > 0 ? Number(dragW) : 40) + 6;
    for (let i = 0; i < visibleOtherItems.length; i += 1) {
      const el = visibleOtherItems[i]?.el;
      if (!el) continue;
      let shiftX = 0;
      if (startIdx < 0) {
        if (i < insertIdx) shiftX = -step;
      } else if (insertIdx < startIdx) {
        if (i >= insertIdx && i < startIdx) shiftX = step;
      } else if (insertIdx > startIdx) {
        if (i >= startIdx && i < insertIdx) shiftX = -step;
      }
      el.style.transition = SPRING_SHIFT_TRANSITION;
      el.style.transform = shiftX !== 0 ? `translate3d(${shiftX.toFixed(1)}px, 0, 0)` : '';
    }
  }

  function clearReorderPreviewShifts(visibleOtherItems) {
    if (!Array.isArray(visibleOtherItems)) return;
    for (const item of visibleOtherItems) {
      const el = item?.el;
      if (!el) continue;
      el.style.transform = '';
      el.style.transition = '';
    }
  }

  function cancelFlipSettle(el) {
    if (!el) return;
    const prevTid = flipTimerByEl.get(el);
    if (prevTid !== undefined) {
      try {
        clearTimeout(prevTid);
      } catch {}
      activeFlipTimers.delete(prevTid);
      flipTimerByEl.delete(el);
    }
  }

  function runFlipSettle(el, prevLeft, isToggleEl = false) {
    if (!el || !Number.isFinite(prevLeft)) return;
    cancelFlipSettle(el);
    const newRect = el.getBoundingClientRect?.();
    if (!newRect || !Number.isFinite(newRect.left)) return;
    const deltaX = prevLeft - newRect.left;
    if (Math.abs(deltaX) <= 0.5) return;
    el.style.transition = 'none';
    el.style.transform = `translate3d(${deltaX.toFixed(1)}px, 0, 0) scale(1.04)`;
    try {
      void el.offsetWidth;
    } catch {}
    el.style.transition = FLIP_SETTLE_TRANSITION;
    el.style.transform = 'translate3d(0, 0, 0) scale(1)';
    if (typeof setTimeout === 'function') {
      const tid = setTimeout(() => {
        activeFlipTimers.delete(tid);
        if (flipTimerByEl.get(el) === tid) flipTimerByEl.delete(el);
        if (!el) return;
        if (isToggleEl) {
          el.style.transition =
            'transform 0.24s cubic-bezier(0.32, 0.72, 0, 1), box-shadow 0.22s ease, border-color 0.22s ease, opacity 0.2s ease, background 0.25s ease';
          el.style.transform = 'scale(1)';
        } else {
          el.style.transition = '';
          el.style.transform = '';
        }
      }, 260);
      activeFlipTimers.add(tid);
      flipTimerByEl.set(el, tid);
    }
  }

  function bindDockedHorizontalDrag(id, el) {
    if (!el || el.__agDockDragBound) return;
    el.__agDockDragBound = true;

    let dragging = false;
    let moved = false;
    let activePointerId = null;
    let startX = 0;
    let originRect = null;
    let dragW = 0;
    let slotsInfo = null;
    let startIdx = 0;
    let currentInsertIdx = 0;
    let minDx = -24;
    let maxDx = 24;
    let prevBoxShadow = '';

    const detach = () => {
      try {
        if (activePointerId !== null && el.hasPointerCapture?.(activePointerId)) {
          el.releasePointerCapture?.(activePointerId);
        }
      } catch {}
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
    };

    const onDown = (e) => {
      if (e.button !== 0) return;
      const container = el.parentElement;
      if (!container) return;
      const rect = el.getBoundingClientRect?.();
      if (!rect) return;
      slotsInfo = buildDockSlots(container, id);
      if (!slotsInfo) return;

      cancelFlipSettle(el);
      dragging = true;
      moved = false;
      activePointerId = e.pointerId ?? null;
      startX = e.clientX;
      originRect = { left: rect.left, right: rect.right, top: rect.top, width: rect.width, height: rect.height };
      dragW = rect.width || 40;
      prevBoxShadow = el.style.boxShadow || '';

      const idIdxInOrder = dockOrder.indexOf(id);
      startIdx = slotsInfo.visibleOthers.filter((v) => dockOrder.indexOf(v.id) < idIdxInOrder).length;
      currentInsertIdx = startIdx;

      if (slotsInfo.visibleOthers.length > 0) {
        const pad = Math.max(16, dragW * 0.55);
        const boundLeft = Math.min(originRect.left, slotsInfo.groupLeft - pad);
        const boundRight = Math.max(originRect.right, slotsInfo.groupRight + pad);
        minDx = boundLeft - originRect.left;
        maxDx = boundRight - originRect.right;
      } else {
        minDx = -24;
        maxDx = 24;
      }

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
    };

    const onMove = (e) => {
      if (!dragging) return;
      if (activePointerId !== null && e.pointerId !== undefined && e.pointerId !== activePointerId) return;
      const dx = e.clientX - startX;
      if (!moved) {
        if (Math.abs(dx) <= 6) return;
        moved = true;
        el.__agSuppressClickUntil = Date.now() + 350;
        try {
          if (activePointerId !== null) el.setPointerCapture?.(activePointerId);
        } catch {}
        if (id === 'hud') desktopHud?.closePopover?.();
        el.style.transition = 'none';
        el.style.willChange = 'transform';
        el.style.zIndex = '20';
        el.style.boxShadow = detectDarkTheme()
          ? '0 10px 24px -4px rgba(0, 0, 0, 0.45)'
          : '0 10px 22px -4px rgba(15, 23, 42, 0.20)';
      }

      const clampedDx = Math.max(minDx, Math.min(maxDx, dx));
      el.style.transform = `translate3d(${clampedDx.toFixed(1)}px, 0, 0) scale(1.05)`;

      const dragCenterX = originRect.left + dragW / 2 + clampedDx;
      let bestSlot = slotsInfo.slots[0];
      let bestDist = Infinity;
      for (const s of slotsInfo.slots) {
        const dist = Math.abs(dragCenterX - s.gapX);
        if (dist < bestDist) {
          bestDist = dist;
          bestSlot = s;
        }
      }
      if (bestSlot) {
        currentInsertIdx = bestSlot.insertIdxInVisible;
        showDockIndicator(bestSlot.gapX, bestSlot.centerY);
        applyReorderPreviewShifts(slotsInfo.visibleOthers, dragW, currentInsertIdx, startIdx);
      }
    };

    const finish = (e, cancelled) => {
      if (!dragging) return;
      if (activePointerId !== null && e?.pointerId !== undefined && e.pointerId !== activePointerId) return;
      dragging = false;
      detach();
      activePointerId = null;
      hideDockIndicator();

      const wasMoved = moved;
      if (wasMoved) {
        el.__agSuppressClickUntil = Date.now() + 350;
      }
      const visualRect = wasMoved ? el.getBoundingClientRect?.() : null;
      const prevLeft = visualRect && Number.isFinite(visualRect.left) ? visualRect.left : null;

      clearReorderPreviewShifts(slotsInfo?.visibleOthers);
      el.style.transform = '';
      el.style.transition = '';
      el.style.zIndex = '';
      el.style.willChange = '';
      el.style.boxShadow = prevBoxShadow;

      if (!cancelled && wasMoved && slotsInfo) {
        const visibleOtherIds = slotsInfo.visibleOthers.map((v) => v.id);
        const nextOrder = applyOrderWithMovedId(dockOrder, id, visibleOtherIds, currentInsertIdx);
        if (nextOrder.join(',') !== dockOrder.join(',')) {
          setDockOrder(nextOrder, true);
          runFlipSettle(el, prevLeft, false);
        }
      }
      moved = false;
      slotsInfo = null;
    };

    const onUp = (e) => finish(e, false);
    const onCancel = (e) => finish(e, true);

    el.addEventListener('pointerdown', onDown);
    removeDockDragListeners.push(() => {
      detach();
      el.removeEventListener('pointerdown', onDown);
      el.__agDockDragBound = false;
    });
  }

  function applyToggleDockLayout(dockInDom, containerEl, animate = false, restoreFloatingPos = true) {
    if (!toggleBtn) return;
    if (dockAnimTimer) {
      clearTimeout(dockAnimTimer);
      dockAnimTimer = null;
    }
    if (dockInDom && containerEl) {
      toggleBtn.style.position = 'relative';
      toggleBtn.style.left = 'auto';
      toggleBtn.style.top = 'auto';
      toggleBtn.style.right = 'auto';
      toggleBtn.style.bottom = 'auto';
      toggleBtn.style.height = '27px';
      toggleBtn.style.marginRight = '6px';
      toggleBtn.style.flexShrink = '0';
      toggleBtn.style.zIndex = '2';
      if (toggleThumb) toggleThumb.style.height = '20px';
      if (zhSegEl) zhSegEl.style.height = '20px';
      if (enSegEl) enSegEl.style.height = '20px';
      isCurrentlyDockedInDom = true;
      if (animate && typeof setTimeout === 'function') {
        toggleBtn.style.transform = 'scale(0.90)';
        dockAnimTimer = setTimeout(() => {
          if (toggleBtn) toggleBtn.style.transform = 'scale(1.045)';
          dockAnimTimer = setTimeout(() => {
            if (toggleBtn) toggleBtn.style.transform = 'scale(1)';
            dockAnimTimer = null;
          }, 130);
        }, 20);
      } else {
        toggleBtn.style.transform = 'scale(1)';
      }
      return;
    }

    if (document.body && toggleBtn.parentElement !== document.body) {
      document.body.appendChild(toggleBtn);
    }
    toggleBtn.style.position = 'fixed';
    toggleBtn.style.height = '30px';
    toggleBtn.style.marginRight = '0';
    toggleBtn.style.flexShrink = '';
    toggleBtn.style.zIndex = '2147483640';
    if (toggleThumb) toggleThumb.style.height = '23px';
    if (zhSegEl) zhSegEl.style.height = '23px';
    if (enSegEl) enSegEl.style.height = '23px';
    if (isCurrentlyDockedInDom && restoreFloatingPos) {
      restoreFloatingPosition(toggleBtn);
    }
    isCurrentlyDockedInDom = false;
  }

  let boundHudMenuEl = null;
  let removeHudMenuListener = null;

  function bindHudContextMenu(hudEl) {
    if (!hudEl || typeof hudEl.addEventListener !== 'function') return;
    if (boundHudMenuEl === hudEl && hudEl.__agHudMenuBound) return;
    if (removeHudMenuListener) {
      try {
        removeHudMenuListener();
      } catch {}
      removeHudMenuListener = null;
      boundHudMenuEl = null;
    }
    hudEl.__agHudMenuBound = true;
    const onHudContextMenu = (e) => {
      e?.preventDefault?.();
      e?.stopPropagation?.();
      if (hudThemeMenuEl && hudThemeMenuEl.style.display === 'block') closeHudThemeMenu();
      else openHudThemeMenu(hudEl);
    };
    hudEl.addEventListener('contextmenu', onHudContextMenu);
    boundHudMenuEl = hudEl;
    removeHudMenuListener = () => {
      hudEl.removeEventListener('contextmenu', onHudContextMenu);
      hudEl.__agHudMenuBound = false;
    };
  }

  function syncDockOrder(animateToggle = false, restoreFloatingPos = true) {
    const container = resolveDockContainer();
    if (toggleBtn) {
      if (toggleDocked && container) {
        applyToggleDockLayout(true, container, animateToggle, restoreFloatingPos);
      } else if (isCurrentlyDockedInDom || !toggleBtn.isConnected) {
        applyToggleDockLayout(false, null, false, restoreFloatingPos);
      }
    }
    if (!container) return;

    const navEl = findExternalNavTrigger(container);
    const hudEl = hudVisible ? desktopHud?.getHostElement?.() || null : null;
    const dockedMap = {
      nav: navEl && navEl.parentElement === container ? navEl : null,
      toggle: toggleDocked && toggleBtn ? toggleBtn : null,
      hud: hudEl && hudEl.parentElement === container ? hudEl : null,
    };

    const orderedEls = dockOrder.map((id) => dockedMap[id]).filter(Boolean);
    const nativeAnchor = findNativeAnchor(container, [navEl, toggleBtn, hudEl].filter(Boolean));

    const childEls = getElementChildren(container);
    const anchorIdx = nativeAnchor ? childEls.indexOf(nativeAnchor) : childEls.length;
    const agySlice = childEls.slice(0, anchorIdx).filter((el) => orderedEls.includes(el));
    const sameParent = orderedEls.every((el) => el.parentElement === container);
    const orderMatches =
      sameParent &&
      agySlice.length === orderedEls.length &&
      orderedEls.every((el, idx) => agySlice[idx] === el) &&
      (orderedEls.length === 0 || childEls[anchorIdx - 1] === orderedEls[orderedEls.length - 1]);

    if (!orderMatches && typeof container.insertBefore === 'function') {
      for (const el of orderedEls) {
        container.insertBefore(el, nativeAnchor);
      }
    }

    if (dockedMap.nav) bindDockedHorizontalDrag('nav', dockedMap.nav);
    if (dockedMap.hud) {
      bindDockedHorizontalDrag('hud', dockedMap.hud);
      bindHudContextMenu(dockedMap.hud);
    }
  }

  function syncToggleDockState(animate = false) {
    syncDockOrder(animate);
  }

  function setHudVisible(enabled, persist = true) {
    hudVisible = Boolean(enabled);
    if (persist) savePref(STORAGE_KEYS.hudVisible, hudVisible ? '1' : '0');
    desktopHud?.setEnabled(hudVisible);
    syncToggleDockState(false);
    updateToggleVisual();
  }

  function setAnnotatorEnabled(enabled, persist = true) {
    annotatorEnabled = Boolean(enabled);
    if (persist) savePref(STORAGE_KEYS.annotatorEnabled, annotatorEnabled ? '1' : '0');
    desktopAnnotator?.setEnabled(annotatorEnabled);
    updateToggleVisual();
  }

  function setToggleDocked(next, persist = true, animate = true) {
    toggleDocked = Boolean(next);
    if (persist) savePref(STORAGE_KEYS.docked, toggleDocked ? '1' : '0');
    syncDockOrder(animate);
    updateToggleVisual();
  }

  function setDockOrder(next, persist = true) {
    dockOrder = normalizeDockOrder(next);
    if (persist) savePref(STORAGE_KEYS.dockOrder, JSON.stringify(dockOrder));
    syncDockOrder(false);
  }

  function setToggleTheme(next, persist = true) {
    toggleTheme = normalizeComponentTheme(next, 'apollo');
    if (persist) savePref(STORAGE_KEYS.toggleTheme, toggleTheme);
    updateToggleVisual();
  }

  function setPanelTheme(next, persist = true) {
    panelTheme = normalizeComponentTheme(next, 'sky');
    uiTheme = panelTheme;
    if (persist) {
      if (!loadPref(STORAGE_KEYS.toggleTheme)) {
        savePref(STORAGE_KEYS.toggleTheme, toggleTheme);
      }
      savePref(STORAGE_KEYS.uiTheme, panelTheme);
    }
    desktopHud?.setUiTheme?.(panelTheme);
    desktopAnnotator?.setUiTheme?.(panelTheme);
    updateHudThemeMenuVisual();
  }

  function setUiTheme(next, persist = true) {
    uiTheme = normalizeUiTheme(next);
    toggleTheme = uiTheme === 'mix' ? 'apollo' : normalizeComponentTheme(uiTheme, 'apollo');
    panelTheme = uiTheme === 'mix' ? 'sky' : normalizeComponentTheme(uiTheme, 'sky');
    if (persist) {
      savePref(STORAGE_KEYS.uiTheme, uiTheme);
      savePref(STORAGE_KEYS.toggleTheme, toggleTheme);
    }
    desktopHud?.setUiTheme?.(panelTheme);
    desktopAnnotator?.setUiTheme?.(panelTheme);
    updateToggleVisual();
    updateHudThemeMenuVisual();
  }

  window.__agZhSetLang = setLang;
  window.__agZhSetDocked = (next) => setToggleDocked(next, true, true);
  window.__agZhSetDockOrder = (next) => setDockOrder(next, true);
  window.__agZhSetToggleTheme = (next) => setToggleTheme(next, true);
  window.__agZhSetPanelTheme = (next) => setPanelTheme(next, true);
  window.__agZhSetUiTheme = (next) => setUiTheme(next, true);
  window.__agZhGetState = () => ({
    lang: currentLang,
    keepEnglishLabels,
    hudVisible,
    annotatorEnabled,
    toggleDocked,
    dockOrder: [...dockOrder],
    uiTheme,
    toggleTheme,
    panelTheme,
    isCurrentlyDockedInDom,
    fingerprint: FINGERPRINT,
  });

  // ========== 6. 右下角可拖拽中英切换控件（真·水滴高透 Liquid Glass 扁胶囊 + SVG 边缘折射滤镜） ==========
  let toggleBtn = null;
  let toggleThumb = null;
  let zhSegEl = null;
  let enSegEl = null;
  let menuEl = null;
  let hudThemeMenuEl = null;
  let switchTrackEl = null;
  let switchKnobEl = null;
  let hudSwitchTrackEl = null;
  let hudSwitchKnobEl = null;
  let annotSwitchTrackEl = null;
  let annotSwitchKnobEl = null;
  let glassFilterSvg = null;
  let dockSlotIndicator = null;
  let desktopHud = null;
  let desktopAnnotator = null;
  let removeUiListeners = [];
  let removeDockDragListeners = [];

  function shouldMountToggleUI() {
    // 排除 data: 首屏加载页与嵌入子 iframe，仅在真实顶层窗口挂载
    try {
      if (window.top !== window.self) return false;
      if (location.protocol === 'data:') return false;
    } catch {
      return false;
    }
    return true;
  }

  function isDesktopChatTopWindow() {
    try {
      if (window.top !== window.self) return false;
      const proto = String(location.protocol || '').toLowerCase();
      if (proto !== 'http:' && proto !== 'https:') return false;
      const host = String(location.hostname || '').toLowerCase();
      return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]';
    } catch {
      return false;
    }
  }

  function parseOpaqueCssRgb(colorStr) {
    if (!colorStr || typeof colorStr !== 'string') return null;
    const m = colorStr.match(/rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)(?:\s*,\s*(\d+(?:\.\d+)?))?\s*\)/i);
    if (!m) return null;
    const alpha = m[4] === undefined ? 1 : Number(m[4]);
    if (!Number.isFinite(alpha) || alpha < 0.1) return null;
    return [Number(m[1]), Number(m[2]), Number(m[3])];
  }

  function detectDarkTheme() {
    try {
      // 1. 优先识别 Antigravity Desktop / IDE / 常见 Web 框架显式声明的主题类与属性
      const body = document.body;
      const root = document.documentElement;
      const tokens = new Set();
      for (const el of [body, root]) {
        if (!el) continue;
        const cls = typeof el.className === 'string' ? el.className : '';
        for (const t of cls.toLowerCase().split(/\s+/)) {
          if (t) tokens.add(t);
        }
        const attrTheme = String(el.getAttribute?.('data-theme') || el.getAttribute?.('data-color-mode') || '').trim().toLowerCase();
        if (attrTheme) tokens.add(attrTheme);
      }
      if (tokens.has('theme-dark') || tokens.has('dark') || tokens.has('vs-dark') || tokens.has('hc-black')) {
        return true;
      }
      if (tokens.has('theme-light') || tokens.has('light') || tokens.has('vs') || tokens.has('hc-light')) {
        return false;
      }

      // 2. 次优读取显式 color-scheme（仅接受单一明确值，忽略 "light dark" 或 "normal"）
      for (const el of [body, root]) {
        if (!el) continue;
        const cs = String(getComputedStyle(el)?.colorScheme || '').trim().toLowerCase();
        if (cs === 'dark') return true;
        if (cs === 'light') return false;
      }

      // 3. 检测非透明背景亮度（严禁把 rgba(0, 0, 0, 0) 透明背景误判成纯黑深色！）
      for (const el of [body, root]) {
        if (!el) continue;
        const rgb = parseOpaqueCssRgb(getComputedStyle(el)?.backgroundColor);
        if (rgb) {
          const lum = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
          return lum < 128;
        }
      }

      // 4. 背景全透明时反查正文前景色亮度（深色字必为浅色底，浅色字必为深色底）
      const fgRgb = parseOpaqueCssRgb(getComputedStyle(body || root)?.color);
      if (fgRgb) {
        const fgLum = 0.2126 * fgRgb[0] + 0.7152 * fgRgb[1] + 0.0722 * fgRgb[2];
        if (fgLum > 140) return true;
        if (fgLum < 110) return false;
      }

      return Boolean(window.matchMedia?.('(prefers-color-scheme: dark)')?.matches);
    } catch {
      return false;
    }
  }

  // 生成用于 Chromium backdrop-filter 的液态水滴透镜折射 SVG 滤镜（中心清澈透亮，边缘真实折射微弯）
  function createLiquidRefractionSvg() {
    if (typeof document.createElementNS !== 'function') return null;
    try {
      const svgNS = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(svgNS, 'svg');
      svg.setAttribute('data-ag-zh-ui', '1');
      svg.setAttribute('aria-hidden', 'true');
      svg.setAttribute('width', '0');
      svg.setAttribute('height', '0');
      Object.assign(svg.style, {
        position: 'fixed',
        width: '0',
        height: '0',
        pointerEvents: 'none',
        opacity: '0',
      });

      // 胶囊透镜法线置换贴图：R=水平折射，G=垂直折射，中心保持中性灰 (128,128) 不扭曲文字，边缘呈水滴弧面折射
      const mapSvg =
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 140 60">` +
        `<defs>` +
        `<linearGradient id="rx" x1="0" y1="0" x2="1" y2="0">` +
        `<stop offset="0%" stop-color="rgb(255,128,128)"/>` +
        `<stop offset="22%" stop-color="rgb(128,128,128)"/>` +
        `<stop offset="78%" stop-color="rgb(128,128,128)"/>` +
        `<stop offset="100%" stop-color="rgb(0,128,128)"/>` +
        `</linearGradient>` +
        `<linearGradient id="gy" x1="0" y1="0" x2="0" y2="1">` +
        `<stop offset="0%" stop-color="rgb(128,255,128)"/>` +
        `<stop offset="26%" stop-color="rgb(128,128,128)"/>` +
        `<stop offset="74%" stop-color="rgb(128,128,128)"/>` +
        `<stop offset="100%" stop-color="rgb(128,0,128)"/>` +
        `</linearGradient>` +
        `</defs>` +
        `<rect width="140" height="60" rx="30" fill="rgb(128,128,128)"/>` +
        `<rect width="140" height="60" rx="30" fill="url(#rx)" style="mix-blend-mode:normal"/>` +
        `<rect width="140" height="60" rx="30" fill="url(#gy)" opacity="0.55"/>` +
        `</svg>`;
      const mapUri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(mapSvg)}`;

      svg.innerHTML =
        `<defs>` +
        `<filter id="ag-zh-liquid-refract" x="-10%" y="-10%" width="120%" height="120%" color-interpolation-filters="sRGB">` +
        `<feImage href="${mapUri}" result="lensMap" preserveAspectRatio="none"/>` +
        `<feDisplacementMap in="SourceGraphic" in2="lensMap" scale="7" xChannelSelector="R" yChannelSelector="G"/>` +
        `</filter>` +
        `</defs>`;
      return svg;
    } catch {
      return null;
    }
  }

  // 5 套内置外观主题色板（mix 模式下拨片采用原版浓郁阿波罗 apollo）
  function getAppleGlassTheme(isZh, isDark, themeName = uiTheme) {
    const resolved = normalizeUiTheme(themeName) === 'mix' ? 'apollo' : normalizeUiTheme(themeName);

    if (resolved === 'glass') {
      const activeColor = isZh
        ? isDark
          ? '#64D2FF'
          : '#0A7AFF'
        : isDark
          ? '#92C7AC'
          : '#467A62';
      if (isDark) {
        return {
          trackBg: 'linear-gradient(160deg, rgba(255, 255, 255, 0.07) 0%, rgba(255, 255, 255, 0.015) 55%, rgba(255, 255, 255, 0.05) 100%)',
          trackBorder: 'rgba(186, 194, 206, 0.34)',
          trackHoverBorder: 'rgba(216, 224, 236, 0.50)',
          trackShadow:
            '0 10px 28px -8px rgba(0, 0, 0, 0.48), 0 1px 3px rgba(0, 0, 0, 0.24), inset 0 1px 1.2px rgba(255, 255, 255, 0.34), inset 1px 0 1.2px rgba(255, 255, 255, 0.16), inset -1px -1px 2px rgba(140, 150, 166, 0.24), inset 0 0 8px rgba(255, 255, 255, 0.05)',
          trackHoverShadow:
            '0 14px 34px -8px rgba(0, 0, 0, 0.56), 0 2px 6px rgba(0, 0, 0, 0.28), inset 0 1px 1.5px rgba(255, 255, 255, 0.46), inset 1px 0 1.4px rgba(255, 255, 255, 0.22), inset -1px -1px 2px rgba(160, 170, 188, 0.30), inset 0 0 10px rgba(255, 255, 255, 0.08)',
          thumbBg:
            'linear-gradient(155deg, rgba(255, 255, 255, 0.20) 0%, rgba(255, 255, 255, 0.05) 55%, rgba(255, 255, 255, 0.14) 100%)',
          thumbShadow:
            '0 2px 6px rgba(0, 0, 0, 0.24), 0 0 0 0.5px rgba(210, 218, 230, 0.34), inset 0 1px 1px rgba(255, 255, 255, 0.48), inset 0 -1px 2px rgba(0, 0, 0, 0.18)',
          activeText: activeColor,
          inactiveText: 'rgba(235, 240, 248, 0.50)',
          menuBg: 'linear-gradient(160deg, rgba(36, 40, 48, 0.38) 0%, rgba(24, 28, 36, 0.28) 100%)',
          menuBorder: 'rgba(186, 194, 206, 0.32)',
          menuShadow:
            '0 18px 42px -8px rgba(0, 0, 0, 0.52), inset 0 1px 1.2px rgba(255, 255, 255, 0.26), inset 0 -1px 2px rgba(0, 0, 0, 0.22)',
          menuText: 'rgba(255, 255, 255, 0.94)',
          menuSubText: 'rgba(226, 232, 242, 0.56)',
          menuHover: 'rgba(255, 255, 255, 0.11)',
          divider: 'rgba(200, 208, 220, 0.16)',
          switchOn: activeColor,
          switchOff: 'rgba(130, 136, 148, 0.34)',
          borderRadius: '9999px',
          thumbRadius: '9999px',
          borderWidth: '1px',
        };
      }
      return {
        trackBg: 'linear-gradient(160deg, rgba(255, 255, 255, 0.22) 0%, rgba(255, 255, 255, 0.04) 52%, rgba(240, 244, 250, 0.14) 100%)',
        trackBorder: 'rgba(128, 136, 148, 0.34)',
        trackHoverBorder: 'rgba(104, 114, 128, 0.48)',
        trackShadow:
          '0 8px 24px -6px rgba(30, 41, 59, 0.12), 0 2px 5px rgba(30, 41, 59, 0.05), inset 0 1.2px 1.6px rgba(255, 255, 255, 0.96), inset 1.2px 0 1.4px rgba(255, 255, 255, 0.72), inset -1.2px -1.2px 2.4px rgba(132, 140, 154, 0.28), inset 0 0 8px rgba(148, 158, 172, 0.10)',
        trackHoverShadow:
          '0 12px 30px -6px rgba(30, 41, 59, 0.16), 0 3px 8px rgba(30, 41, 59, 0.07), inset 0 1.2px 2px rgba(255, 255, 255, 1), inset 1.2px 0 1.6px rgba(255, 255, 255, 0.85), inset -1.2px -1.2px 2.6px rgba(120, 130, 146, 0.34), inset 0 0 10px rgba(148, 158, 172, 0.14)',
        thumbBg:
          'linear-gradient(155deg, rgba(255, 255, 255, 0.56) 0%, rgba(255, 255, 255, 0.16) 55%, rgba(255, 255, 255, 0.42) 100%)',
        thumbShadow:
          '0 2px 6px rgba(30, 41, 59, 0.09), 0 0 0 0.5px rgba(148, 156, 168, 0.30), inset 0 1px 1.2px rgba(255, 255, 255, 0.98), inset 0 -1px 2px rgba(132, 140, 154, 0.20)',
        activeText: activeColor,
        inactiveText: 'rgba(54, 60, 70, 0.48)',
        menuBg: 'linear-gradient(160deg, rgba(255, 255, 255, 0.44) 0%, rgba(248, 250, 253, 0.24) 100%)',
        menuBorder: 'rgba(134, 142, 154, 0.32)',
        menuShadow:
          '0 18px 42px -8px rgba(30, 41, 59, 0.15), 0 2px 8px rgba(30, 41, 59, 0.05), inset 0 1px 1.5px rgba(255, 255, 255, 0.95), inset 0 -1px 2px rgba(132, 140, 154, 0.18)',
        menuText: 'rgba(24, 28, 34, 0.92)',
        menuSubText: 'rgba(64, 70, 80, 0.54)',
        menuHover: 'rgba(30, 41, 59, 0.06)',
        divider: 'rgba(120, 128, 140, 0.18)',
        switchOn: activeColor,
        switchOff: 'rgba(130, 138, 150, 0.26)',
        borderRadius: '9999px',
        thumbRadius: '9999px',
        borderWidth: '1px',
      };
    }

    if (resolved === 'mint') {
      if (isDark) {
        return {
          trackBg: 'linear-gradient(160deg, #19322C 0%, #132622 100%)',
          trackBorder: '#7EC5A9',
          trackHoverBorder: '#F27B5E',
          trackShadow: '0 2px 0 rgba(8, 20, 17, 0.62), 0 8px 20px -6px rgba(0, 0, 0, 0.48)',
          trackHoverShadow: '0 3px 0 rgba(242, 123, 94, 0.34), 0 12px 26px -6px rgba(0, 0, 0, 0.56)',
          thumbBg: isZh
            ? 'linear-gradient(160deg, #5AA08E 0%, #4F8C7C 100%)'
            : 'linear-gradient(160deg, #F27B5E 0%, #D8573A 100%)',
          thumbShadow: '0 1px 0 rgba(255, 255, 255, 0.22) inset, 0 2px 6px rgba(0, 0, 0, 0.36)',
          activeText: '#F6F2DF',
          inactiveText: 'rgba(246, 242, 223, 0.72)',
          menuBg: 'linear-gradient(165deg, #19322C 0%, #132622 100%)',
          menuBorder: '#7EC5A9',
          menuShadow: '0 18px 42px -8px rgba(0, 0, 0, 0.58), inset 0 1px 0 rgba(126, 197, 169, 0.16)',
          menuText: '#F6F2DF',
          menuSubText: 'rgba(126, 197, 169, 0.85)',
          menuHover: 'rgba(126, 197, 169, 0.14)',
          divider: 'rgba(126, 197, 169, 0.24)',
          switchOn: '#7EC5A9',
          switchOff: 'rgba(246, 242, 223, 0.22)',
          borderRadius: '9999px',
          thumbRadius: '9999px',
          borderWidth: '1.5px',
        };
      }
      return {
        trackBg: 'linear-gradient(160deg, #FAF6E6 0%, #F6F2DF 100%)',
        trackBorder: '#234A42',
        trackHoverBorder: '#D8573A',
        trackShadow: '0 2px 0 rgba(35, 74, 66, 0.34), 0 6px 16px -4px rgba(29, 59, 53, 0.14)',
        trackHoverShadow: '0 3px 0 rgba(216, 87, 58, 0.30), 0 10px 22px -4px rgba(29, 59, 53, 0.18)',
        thumbBg: isZh
          ? 'linear-gradient(160deg, #5BA08E 0%, #4F8C7C 100%)'
          : 'linear-gradient(160deg, #E2694C 0%, #D8573A 100%)',
        thumbShadow: '0 1px 0 rgba(255, 255, 255, 0.28) inset, 0 2px 5px rgba(29, 59, 53, 0.26)',
        activeText: '#FAF6E6',
        inactiveText: '#1D3B35',
        menuBg: 'linear-gradient(165deg, #FAF6E6 0%, #F6F2DF 100%)',
        menuBorder: '#234A42',
        menuShadow: '0 10px 0 -4px rgba(126, 197, 169, 0.45), 0 18px 38px -8px rgba(29, 59, 53, 0.22)',
        menuText: '#1D3B35',
        menuSubText: 'rgba(29, 59, 53, 0.64)',
        menuHover: 'rgba(79, 140, 124, 0.12)',
        divider: 'rgba(35, 74, 66, 0.22)',
        switchOn: '#4F8C7C',
        switchOff: 'rgba(29, 59, 53, 0.22)',
        borderRadius: '9999px',
        thumbRadius: '9999px',
        borderWidth: '1.5px',
      };
    }

    if (resolved === 'sky') {
      if (isDark) {
        return {
          trackBg: 'linear-gradient(160deg, #18303D 0%, #13242E 100%)',
          trackBorder: '#C98449',
          trackHoverBorder: '#F06449',
          trackShadow: '0 2px 0 rgba(10, 22, 30, 0.58), 0 8px 20px -6px rgba(0, 0, 0, 0.48)',
          trackHoverShadow: '0 3px 0 rgba(240, 100, 73, 0.34), 0 12px 26px -6px rgba(0, 0, 0, 0.56)',
          thumbBg: isZh
            ? 'linear-gradient(160deg, #4A92C2 0%, #2B78A9 100%)'
            : 'linear-gradient(160deg, #F06449 0%, #DD4F22 100%)',
          thumbShadow: '0 1px 0 rgba(255, 255, 255, 0.24) inset, 0 2px 6px rgba(0, 0, 0, 0.36)',
          activeText: '#FAF5E8',
          inactiveText: 'rgba(250, 245, 232, 0.72)',
          menuBg: 'linear-gradient(165deg, #18303D 0%, #13242E 100%)',
          menuBorder: '#C98449',
          menuShadow: '0 18px 42px -8px rgba(0, 0, 0, 0.58), inset 0 1px 0 rgba(127, 181, 216, 0.16)',
          menuText: '#FAF5E8',
          menuSubText: 'rgba(127, 181, 216, 0.85)',
          menuHover: 'rgba(127, 181, 216, 0.14)',
          divider: 'rgba(201, 132, 73, 0.26)',
          switchOn: '#7FB5D8',
          switchOff: 'rgba(250, 245, 232, 0.22)',
          borderRadius: '9999px',
          thumbRadius: '9999px',
          borderWidth: '1.5px',
        };
      }
      return {
        trackBg: 'linear-gradient(160deg, #FBF7EC 0%, #FAF5E8 100%)',
        trackBorder: '#B8733B',
        trackHoverBorder: '#DD4F22',
        trackShadow: '0 2px 0 rgba(184, 115, 59, 0.34), 0 6px 16px -4px rgba(28, 58, 78, 0.14)',
        trackHoverShadow: '0 3px 0 rgba(221, 79, 34, 0.30), 0 10px 22px -4px rgba(28, 58, 78, 0.18)',
        thumbBg: isZh
          ? 'linear-gradient(160deg, #3A88BA 0%, #2B78A9 100%)'
          : 'linear-gradient(160deg, #E86238 0%, #DD4F22 100%)',
        thumbShadow: '0 1px 0 rgba(255, 255, 255, 0.28) inset, 0 2px 5px rgba(28, 58, 78, 0.26)',
        activeText: '#FBF7EC',
        inactiveText: '#1C3A4E',
        menuBg: 'linear-gradient(165deg, #FBF7EC 0%, #FAF5E8 100%)',
        menuBorder: '#B8733B',
        menuShadow: '0 10px 0 -4px rgba(127, 181, 216, 0.44), 0 18px 38px -8px rgba(28, 58, 78, 0.22)',
        menuText: '#1C3A4E',
        menuSubText: 'rgba(28, 58, 78, 0.62)',
        menuHover: 'rgba(43, 120, 169, 0.10)',
        divider: 'rgba(184, 115, 59, 0.24)',
        switchOn: '#2B78A9',
        switchOff: 'rgba(28, 58, 78, 0.22)',
        borderRadius: '9999px',
        thumbRadius: '9999px',
        borderWidth: '1.5px',
      };
    }

    // 默认 & 'apollo'：原版浓郁阿波罗控制台
    if (isDark) {
      return {
        trackBg: 'linear-gradient(160deg, #232D30 0%, #192124 100%)',
        trackBorder: 'rgba(108, 232, 164, 0.44)',
        trackHoverBorder: 'rgba(108, 232, 164, 0.72)',
        trackShadow: '0 2px 0 rgba(12, 18, 20, 0.68), 0 8px 20px -6px rgba(0, 0, 0, 0.50)',
        trackHoverShadow: '0 3px 0 rgba(12, 18, 20, 0.76), 0 12px 26px -6px rgba(0, 0, 0, 0.58)',
        thumbBg: isZh
          ? 'linear-gradient(160deg, #357EA8 0%, #2D6E96 100%)'
          : 'linear-gradient(160deg, #E07B53 0%, #D46B43 100%)',
        thumbShadow: '0 1px 0 rgba(255, 255, 255, 0.22) inset, 0 2px 6px rgba(0, 0, 0, 0.40)',
        activeText: '#F6F2E4',
        inactiveText: 'rgba(108, 232, 164, 0.76)',
        menuBg: 'linear-gradient(165deg, #232D30 0%, #192124 100%)',
        menuBorder: 'rgba(108, 232, 164, 0.44)',
        menuShadow: '0 18px 42px -8px rgba(0, 0, 0, 0.58), inset 0 1px 0 rgba(108, 232, 164, 0.12)',
        menuText: '#F6F2E4',
        menuSubText: 'rgba(108, 232, 164, 0.78)',
        menuHover: 'rgba(108, 232, 164, 0.14)',
        divider: 'rgba(108, 232, 164, 0.22)',
        switchOn: '#6CE8A4',
        switchOff: 'rgba(255, 255, 255, 0.20)',
        borderRadius: '9px',
        thumbRadius: '7px',
        borderWidth: '1.5px',
      };
    }

    return {
      trackBg: 'linear-gradient(180deg, #E2A946 0%, #D79C3B 100%)',
      trackBorder: '#3C3A34',
      trackHoverBorder: '#232D30',
      trackShadow: '0 2px 0 #3C3A34, 0 6px 16px -4px rgba(35, 45, 48, 0.20)',
      trackHoverShadow: '0 3px 0 #232D30, 0 10px 22px -4px rgba(35, 45, 48, 0.26)',
      thumbBg: isZh
        ? 'linear-gradient(160deg, #357EA8 0%, #2D6E96 100%)'
        : 'linear-gradient(160deg, #E07B53 0%, #D46B43 100%)',
      thumbShadow: '0 1px 0 rgba(255, 255, 255, 0.26) inset, 0 2px 5px rgba(35, 45, 48, 0.32)',
      activeText: '#F6F2E4',
      inactiveText: '#232D30',
      menuBg: 'linear-gradient(165deg, #EBE6D8 0%, #D7D2C4 100%)',
      menuBorder: '#3C3A34',
      menuShadow: '0 8px 0 -3px rgba(60, 58, 52, 0.34), 0 18px 38px -8px rgba(35, 45, 48, 0.28)',
      menuText: '#232D30',
      menuSubText: 'rgba(35, 45, 48, 0.64)',
      menuHover: 'rgba(45, 110, 150, 0.12)',
      divider: 'rgba(60, 58, 52, 0.24)',
      switchOn: '#2D6E96',
      switchOff: 'rgba(60, 58, 52, 0.26)',
      borderRadius: '9px',
      thumbRadius: '7px',
      borderWidth: '1.5px',
    };
  }

  function updateToggleVisual() {
    if (!toggleBtn) return;
    const isZh = currentLang === 'zh';
    const isDark = detectDarkTheme();
    const theme = getAppleGlassTheme(isZh, isDark, toggleTheme);

    toggleBtn.title = isZh
      ? '中文模式（单击平滑切换原版英文｜右键或双击打开设置｜按住拖动）'
      : 'English（单击平滑切换中文｜右键或双击打开设置｜按住拖动）';
    toggleBtn.style.background = theme.trackBg;
    toggleBtn.style.borderColor = theme.trackBorder;
    toggleBtn.style.borderWidth = theme.borderWidth || '1.5px';
    toggleBtn.style.borderRadius = theme.borderRadius || '9px';
    toggleBtn.style.boxShadow = theme.trackShadow;
    toggleBtn.__agRestShadow = theme.trackShadow;
    toggleBtn.__agHoverShadow = theme.trackHoverShadow;
    toggleBtn.__agRestBorder = theme.trackBorder;
    toggleBtn.__agHoverBorder = theme.trackHoverBorder;

    if (toggleThumb) {
      toggleThumb.style.background = theme.thumbBg;
      toggleThumb.style.boxShadow = theme.thumbShadow;
      toggleThumb.style.borderRadius = theme.thumbRadius || '7px';
      toggleThumb.style.transform = isZh ? 'translateX(0px)' : 'translateX(32px)';
    }

    if (zhSegEl && enSegEl) {
      zhSegEl.style.color = isZh ? theme.activeText : theme.inactiveText;
      zhSegEl.style.fontWeight = isZh ? '600' : '500';
      enSegEl.style.color = isZh ? theme.inactiveText : theme.activeText;
      enSegEl.style.fontWeight = isZh ? '500' : '600';
    }

    if (menuEl) {
      menuEl.style.background = theme.menuBg;
      menuEl.style.borderColor = theme.menuBorder;
      menuEl.style.boxShadow = theme.menuShadow;
      menuEl.style.color = theme.menuText;
      menuEl.__agHoverBg = theme.menuHover;

      const rows = menuEl.querySelectorAll('[data-ag-menu-row="1"]');
      for (const r of rows) r.style.color = theme.menuText;

      const divider = menuEl.querySelector('[data-ag-divider="1"]');
      if (divider) divider.style.background = theme.divider;

      const statusSpan = menuEl.querySelector('[data-ag-opt="lang-label"]');
      if (statusSpan) statusSpan.textContent = isZh ? '切换为 English' : '切换为 中文';

      const subSpan = menuEl.querySelector('[data-ag-opt="lang-sub"]');
      if (subSpan) {
        subSpan.textContent = isZh ? 'EN' : '中文';
        subSpan.style.color = theme.menuSubText;
      }

      if (switchTrackEl && switchKnobEl) {
        switchTrackEl.style.background = keepEnglishLabels ? theme.switchOn : theme.switchOff;
        switchKnobEl.style.transform = keepEnglishLabels ? 'translateX(12px)' : 'translateX(0px)';
      }

      if (hudSwitchTrackEl && hudSwitchKnobEl) {
        hudSwitchTrackEl.style.background = hudVisible ? theme.switchOn : theme.switchOff;
        hudSwitchKnobEl.style.transform = hudVisible ? 'translateX(12px)' : 'translateX(0px)';
      }

      if (annotSwitchTrackEl && annotSwitchKnobEl) {
        annotSwitchTrackEl.style.background = annotatorEnabled ? theme.switchOn : theme.switchOff;
        annotSwitchKnobEl.style.transform = annotatorEnabled ? 'translateX(12px)' : 'translateX(0px)';
      }

      const themeBadge = menuEl.querySelector('[data-ag-opt="ui-theme-label"]');
      if (themeBadge) {
        themeBadge.textContent = `${UI_THEME_LABELS[toggleTheme] || UI_THEME_LABELS.apollo} ↻`;
        themeBadge.style.color = theme.menuSubText;
      }

      const choiceBtns = menuEl.querySelectorAll('[data-ag-theme-choice]');
      for (const cBtn of choiceBtns) {
        const tid = cBtn.getAttribute('data-ag-theme-choice');
        const active = tid === toggleTheme;
        cBtn.style.borderColor = active ? theme.switchOn : isDark ? 'rgba(255,255,255,0.12)' : 'rgba(15,23,42,0.12)';
        cBtn.style.background = active
          ? isDark ? 'rgba(255,255,255,0.12)' : 'rgba(15,23,42,0.08)'
          : 'transparent';
        cBtn.style.color = theme.menuText;
        cBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
        const dot = cBtn.querySelector?.('[data-ag-theme-dot="1"]');
        if (dot) dot.style.background = getThemeDotBackground(tid, isDark);
      }
    }
  }

  function updateHudThemeMenuVisual() {
    if (!hudThemeMenuEl) return;
    const isZh = currentLang === 'zh';
    const isDark = detectDarkTheme();
    const theme = getAppleGlassTheme(isZh, isDark, panelTheme);
    hudThemeMenuEl.style.background = theme.menuBg;
    hudThemeMenuEl.style.borderColor = theme.menuBorder;
    hudThemeMenuEl.style.boxShadow = theme.menuShadow;
    hudThemeMenuEl.style.color = theme.menuText;
    hudThemeMenuEl.__agHoverBg = theme.menuHover;

    const rows = hudThemeMenuEl.querySelectorAll('[data-ag-menu-row="1"]');
    for (const r of rows) r.style.color = theme.menuText;

    const badge = hudThemeMenuEl.querySelector('[data-ag-opt="panel-theme-label"]');
    if (badge) {
      badge.textContent = `${UI_THEME_LABELS[panelTheme] || UI_THEME_LABELS.sky} ↻`;
      badge.style.color = theme.menuSubText;
    }

    const choiceBtns = hudThemeMenuEl.querySelectorAll('[data-ag-panel-theme-choice]');
    for (const cBtn of choiceBtns) {
      const tid = cBtn.getAttribute('data-ag-panel-theme-choice');
      const active = tid === panelTheme;
      cBtn.style.borderColor = active ? theme.switchOn : isDark ? 'rgba(255,255,255,0.12)' : 'rgba(15,23,42,0.12)';
      cBtn.style.background = active
        ? isDark ? 'rgba(255,255,255,0.12)' : 'rgba(15,23,42,0.08)'
        : 'transparent';
      cBtn.style.color = theme.menuText;
      cBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
      const dot = cBtn.querySelector?.('[data-ag-theme-dot="1"]');
      if (dot) dot.style.background = getThemeDotBackground(tid, isDark);
    }
  }

  function closeHudThemeMenu() {
    if (hudThemeMenuEl) {
      hudThemeMenuEl.style.opacity = '0';
      hudThemeMenuEl.style.transform = 'translateY(4px) scale(0.97)';
      hudThemeMenuEl.style.pointerEvents = 'none';
      hudThemeMenuEl.style.display = 'none';
    }
  }

  function ensureHudThemeMenu() {
    if (hudThemeMenuEl && hudThemeMenuEl.isConnected !== false) return hudThemeMenuEl;
    if (!document.body || typeof document.createElement !== 'function') return null;
    const menu = document.createElement('div');
    menu.setAttribute('data-ag-zh-ui', '1');
    menu.setAttribute(OWN_UI_ATTR, '1');
    menu.setAttribute('data-ag-hud-theme-menu', '1');
    menu.setAttribute('translate', 'no');
    Object.assign(menu.style, {
      position: 'fixed',
      display: 'none',
      width: '220px',
      padding: '5px',
      borderRadius: '14px',
      border: '1px solid rgba(134, 142, 154, 0.32)',
      backdropFilter: 'blur(12px) saturate(190%) brightness(1.02)',
      WebkitBackdropFilter: 'blur(12px) saturate(190%) brightness(1.02)',
      zIndex: '2147483641',
      fontSize: '12.5px',
      opacity: '0',
      transform: 'translateY(4px) scale(0.97)',
      transition: 'opacity 0.16s ease, transform 0.2s cubic-bezier(0.32, 0.72, 0, 1)',
      fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif',
      boxSizing: 'border-box',
    });

    const titleRow = document.createElement('button');
    titleRow.type = 'button';
    titleRow.setAttribute('data-ag-zh-ui', '1');
    titleRow.setAttribute('data-ag-menu-row', '1');
    titleRow.setAttribute('data-ag-opt', 'panel-theme');
    Object.assign(titleRow.style, {
      width: '100%',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: '8px',
      padding: '7px 10px',
      border: 'none',
      borderRadius: '9px',
      background: 'transparent',
      cursor: 'pointer',
      fontSize: '12.5px',
      fontWeight: '450',
      userSelect: 'none',
      transition: 'background 0.14s ease',
    });
    const titleLbl = document.createElement('span');
    titleLbl.textContent = '额度与批注外观';
    const titleBadge = document.createElement('span');
    titleBadge.setAttribute('data-ag-zh-ui', '1');
    titleBadge.setAttribute('data-ag-opt', 'panel-theme-label');
    Object.assign(titleBadge.style, {
      fontSize: '11.5px',
      fontWeight: '500',
      whiteSpace: 'nowrap',
    });
    titleRow.appendChild(titleLbl);
    titleRow.appendChild(titleBadge);
    titleRow.addEventListener('mouseenter', () => {
      titleRow.style.background = menu.__agHoverBg || 'rgba(15, 23, 42, 0.055)';
    });
    titleRow.addEventListener('mouseleave', () => {
      titleRow.style.background = 'transparent';
    });
    titleRow.addEventListener('click', (e) => {
      e?.stopPropagation?.();
      const idx = COMPONENT_THEMES.indexOf(panelTheme);
      const next = COMPONENT_THEMES[(idx + 1) % COMPONENT_THEMES.length];
      setPanelTheme(next, true);
    });

    const paletteRow = document.createElement('div');
    paletteRow.setAttribute('data-ag-zh-ui', '1');
    paletteRow.setAttribute('data-ag-opt', 'panel-theme-palette');
    Object.assign(paletteRow.style, {
      display: 'grid',
      gridTemplateColumns: 'repeat(4, 1fr)',
      gap: '4px',
      padding: '2px 6px 6px',
      boxSizing: 'border-box',
    });
    for (const themeId of COMPONENT_THEMES) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.setAttribute('data-ag-zh-ui', '1');
      chip.setAttribute('data-ag-panel-theme-choice', themeId);
      chip.setAttribute('title', UI_THEME_LABELS[themeId] || themeId);
      chip.setAttribute('aria-pressed', themeId === panelTheme ? 'true' : 'false');
      Object.assign(chip.style, {
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '3px',
        padding: '5px 2px',
        border: '1px solid rgba(15,23,42,0.12)',
        borderRadius: '8px',
        background: 'transparent',
        cursor: 'pointer',
        fontSize: '10px',
        fontWeight: '500',
        lineHeight: '1.1',
        userSelect: 'none',
        transition: 'border-color 0.14s ease, background 0.14s ease',
      });
      const dot = document.createElement('span');
      dot.setAttribute('data-ag-zh-ui', '1');
      dot.setAttribute('data-ag-theme-dot', '1');
      Object.assign(dot.style, {
        width: '10px',
        height: '10px',
        borderRadius: '9999px',
        background: getThemeDotBackground(themeId, false),
        boxShadow: 'inset 0 0 0 1px rgba(0,0,0,0.14)',
        flexShrink: '0',
      });
      const txt = document.createElement('span');
      txt.setAttribute('data-ag-zh-ui', '1');
      txt.textContent = UI_THEME_SHORT_LABELS[themeId] || themeId;
      chip.appendChild(dot);
      chip.appendChild(txt);
      chip.addEventListener('click', (e) => {
        e?.stopPropagation?.();
        setPanelTheme(themeId, true);
      });
      paletteRow.appendChild(chip);
    }

    menu.appendChild(titleRow);
    menu.appendChild(paletteRow);
    document.body.appendChild(menu);
    hudThemeMenuEl = menu;
    updateHudThemeMenuVisual();
    return menu;
  }

  function openHudThemeMenu(anchorEl) {
    closeMenu();
    const menu = ensureHudThemeMenu();
    const anchor = anchorEl && anchorEl.isConnected !== false ? anchorEl : desktopHud?.getHostElement?.();
    if (!menu || !anchor) return;
    updateHudThemeMenuVisual();
    const rect = anchor.getBoundingClientRect();
    menu.style.display = 'block';
    const menuW = 220;
    const menuH = 96;
    let left = rect.right - menuW;
    let top = rect.top - menuH - 10;
    if (left < 8) left = 8;
    if (left + menuW > window.innerWidth - 8) left = window.innerWidth - menuW - 8;
    if (top < 8) top = rect.bottom + 10;
    menu.style.left = `${Math.round(left)}px`;
    menu.style.top = `${Math.round(top)}px`;
    menu.style.pointerEvents = 'auto';
    menu.style.opacity = '1';
    menu.style.transform = 'translateY(0) scale(1)';
  }

  function closeMenu() {
    if (menuEl) {
      menuEl.style.opacity = '0';
      menuEl.style.transform = 'translateY(4px) scale(0.97)';
      menuEl.style.pointerEvents = 'none';
      menuEl.style.display = 'none';
    }
  }

  function openMenu(anchorEl = toggleBtn) {
    closeHudThemeMenu();
    const anchor = anchorEl && anchorEl.isConnected !== false ? anchorEl : toggleBtn;
    if (!menuEl || !anchor) return;
    updateToggleVisual();
    const rect = anchor.getBoundingClientRect();
    menuEl.style.display = 'block';
    const menuW = 240;
    const menuH = isDesktopChatTopWindow() ? 276 : 208;
    let left = rect.right - menuW;
    let top = rect.top - menuH - 10;
    if (left < 8) left = 8;
    if (left + menuW > window.innerWidth - 8) left = window.innerWidth - menuW - 8;
    if (top < 8) top = rect.bottom + 10;
    menuEl.style.left = `${Math.round(left)}px`;
    menuEl.style.top = `${Math.round(top)}px`;
    menuEl.style.pointerEvents = 'auto';
    menuEl.style.opacity = '1';
    menuEl.style.transform = 'translateY(0) scale(1)';
  }

  function clampPosition(left, top, width = 70, height = 28) {
    const maxX = Math.max(8, window.innerWidth - width - 8);
    const maxY = Math.max(8, window.innerHeight - height - 8);
    return {
      left: Math.min(Math.max(8, left), maxX),
      top: Math.min(Math.max(8, top), maxY),
    };
  }

  function mountToggleUI() {
    if (!shouldMountToggleUI() || !document.body) return;
    removeOwnResidualToggleUi();

    // 挂载水滴透镜折射 SVG 滤镜
    const filterSvg = createLiquidRefractionSvg();
    if (filterSvg) {
      filterSvg.setAttribute?.(OWN_UI_ATTR, '1');
      document.body.appendChild(filterSvg);
      glassFilterSvg = filterSvg;
    }

    const liquidBackdrop = filterSvg
      ? 'url(#ag-zh-liquid-refract) blur(2.2px) saturate(175%) contrast(1.03)'
      : 'blur(4px) saturate(180%) brightness(1.03)';

    // Apple 原生双段液态水滴滑动槽：71px × 30px（1px 银灰折射边 + 真水滴高透光学滤镜）
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('data-ag-zh-ui', '1');
    btn.setAttribute(OWN_UI_ATTR, '1');
    btn.setAttribute('translate', 'no');
    Object.assign(btn.style, {
      position: 'fixed',
      right: '18px',
      bottom: '16px',
      width: '71px',
      height: '30px',
      padding: '2.5px',
      border: '1.5px solid #3C3A34',
      borderWidth: '1.5px',
      borderRadius: '9px',
      backdropFilter: liquidBackdrop,
      WebkitBackdropFilter: liquidBackdrop,
      display: 'inline-flex',
      alignItems: 'center',
      boxSizing: 'border-box',
      cursor: 'pointer',
      zIndex: '2147483640',
      userSelect: 'none',
      opacity: '0.98',
      transform: 'scale(1)',
      transition:
        'transform 0.24s cubic-bezier(0.32, 0.72, 0, 1), box-shadow 0.22s ease, border-color 0.22s ease, opacity 0.2s ease, background 0.25s ease',
      fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif',
    });

    // 滑动液态水珠游标（Apple 弹簧曲线）
    const thumb = document.createElement('span');
    thumb.setAttribute('data-ag-zh-ui', '1');
    Object.assign(thumb.style, {
      position: 'absolute',
      top: '2.5px',
      left: '2.5px',
      width: '32px',
      height: '23px',
      borderRadius: '7px',
      pointerEvents: 'none',
      transition: 'transform 0.34s cubic-bezier(0.32, 0.72, 0, 1), background 0.25s ease, box-shadow 0.25s ease',
    });

    const zhSeg = document.createElement('span');
    zhSeg.setAttribute('data-ag-zh-ui', '1');
    zhSeg.textContent = '中';
    Object.assign(zhSeg.style, {
      position: 'relative',
      zIndex: '1',
      width: '32px',
      height: '23px',
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      fontSize: '11.5px',
      lineHeight: '1',
      pointerEvents: 'none',
      transition: 'color 0.24s ease',
    });

    const enSeg = document.createElement('span');
    enSeg.setAttribute('data-ag-zh-ui', '1');
    enSeg.textContent = 'EN';
    Object.assign(enSeg.style, {
      position: 'relative',
      zIndex: '1',
      width: '32px',
      height: '23px',
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      fontSize: '10.5px',
      letterSpacing: '0.02em',
      lineHeight: '1',
      pointerEvents: 'none',
      transition: 'color 0.24s ease',
    });

    btn.appendChild(thumb);
    btn.appendChild(zhSeg);
    btn.appendChild(enSeg);

    // 恢复已保存位置
    try {
      const savedPos = JSON.parse(loadPref(STORAGE_KEYS.pos) || 'null');
      if (savedPos && Number.isFinite(savedPos.left) && Number.isFinite(savedPos.top)) {
        const clamped = clampPosition(savedPos.left, savedPos.top);
        btn.style.left = `${clamped.left}px`;
        btn.style.top = `${clamped.top}px`;
        btn.style.right = 'auto';
        btn.style.bottom = 'auto';
      }
    } catch {}

    // macOS 原生 Liquid Glass Popover 菜单
    const menu = document.createElement('div');
    menu.setAttribute('data-ag-zh-ui', '1');
    menu.setAttribute(OWN_UI_ATTR, '1');
    menu.setAttribute('translate', 'no');
    Object.assign(menu.style, {
      position: 'fixed',
      display: 'none',
      width: '240px',
      padding: '5px',
      borderRadius: '14px',
      border: '1px solid rgba(134, 142, 154, 0.32)',
      backdropFilter: 'blur(12px) saturate(190%) brightness(1.02)',
      WebkitBackdropFilter: 'blur(12px) saturate(190%) brightness(1.02)',
      zIndex: '2147483641',
      fontSize: '12.5px',
      opacity: '0',
      transform: 'translateY(4px) scale(0.97)',
      transition: 'opacity 0.16s ease, transform 0.2s cubic-bezier(0.32, 0.72, 0, 1)',
      fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif',
      boxSizing: 'border-box',
    });

    const toggleRow = document.createElement('button');
    toggleRow.type = 'button';
    toggleRow.setAttribute('data-ag-zh-ui', '1');
    toggleRow.setAttribute('data-ag-menu-row', '1');
    Object.assign(toggleRow.style, {
      width: '100%',
      textAlign: 'left',
      padding: '7px 10px',
      border: 'none',
      borderRadius: '9px',
      background: 'transparent',
      cursor: 'pointer',
      fontSize: '12.5px',
      fontWeight: '450',
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
      transition: 'background 0.14s ease',
    });
    const langSpan = document.createElement('span');
    langSpan.setAttribute('data-ag-opt', 'lang-label');
    const langSub = document.createElement('span');
    langSub.setAttribute('data-ag-opt', 'lang-sub');
    Object.assign(langSub.style, {
      fontSize: '11px',
      fontWeight: '500',
    });
    toggleRow.appendChild(langSpan);
    toggleRow.appendChild(langSub);
    toggleRow.addEventListener('mouseenter', () => {
      toggleRow.style.background = menu.__agHoverBg || 'rgba(15, 23, 42, 0.055)';
    });
    toggleRow.addEventListener('mouseleave', () => {
      toggleRow.style.background = 'transparent';
    });
    toggleRow.addEventListener('click', () => {
      setLang(currentLang === 'zh' ? 'en' : 'zh');
      closeMenu();
    });

    const divider = document.createElement('div');
    divider.setAttribute('data-ag-zh-ui', '1');
    divider.setAttribute('data-ag-divider', '1');
    Object.assign(divider.style, {
      height: '0.5px',
      margin: '4px 8px',
      pointerEvents: 'none',
    });

    // 原生 iOS Switch 开关行（「选项名保留英文」）
    const optRow = document.createElement('button');
    optRow.type = 'button';
    optRow.setAttribute('data-ag-zh-ui', '1');
    optRow.setAttribute('data-ag-menu-row', '1');
    Object.assign(optRow.style, {
      width: '100%',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: '8px',
      padding: '7px 10px',
      border: 'none',
      borderRadius: '9px',
      background: 'transparent',
      cursor: 'pointer',
      fontSize: '12.5px',
      fontWeight: '450',
      userSelect: 'none',
      transition: 'background 0.14s ease',
    });
    const optText = document.createElement('span');
    optText.textContent = '选项名保留英文';

    const switchTrack = document.createElement('span');
    switchTrack.setAttribute('data-ag-zh-ui', '1');
    Object.assign(switchTrack.style, {
      width: '28px',
      height: '16px',
      borderRadius: '9999px',
      padding: '2px',
      boxSizing: 'border-box',
      display: 'inline-flex',
      alignItems: 'center',
      flexShrink: '0',
      transition: 'background 0.24s cubic-bezier(0.32, 0.72, 0, 1)',
    });
    const switchKnob = document.createElement('span');
    switchKnob.setAttribute('data-ag-zh-ui', '1');
    Object.assign(switchKnob.style, {
      width: '12px',
      height: '12px',
      borderRadius: '9999px',
      background: '#FFFFFF',
      boxShadow: '0 1px 2.5px rgba(0, 0, 0, 0.22)',
      transition: 'transform 0.28s cubic-bezier(0.32, 0.72, 0, 1)',
    });
    switchTrack.appendChild(switchKnob);

    optRow.appendChild(optText);
    optRow.appendChild(switchTrack);
    optRow.addEventListener('mouseenter', () => {
      optRow.style.background = menu.__agHoverBg || 'rgba(15, 23, 42, 0.055)';
    });
    optRow.addEventListener('mouseleave', () => {
      optRow.style.background = 'transparent';
    });
    optRow.addEventListener('click', () => {
      setKeepEnglishLabels(!keepEnglishLabels);
    });

    // 原生 iOS Switch 开关行（「显示额度与上下文胶囊」）
    const hudRow = document.createElement('button');
    hudRow.type = 'button';
    hudRow.setAttribute('data-ag-zh-ui', '1');
    hudRow.setAttribute('data-ag-menu-row', '1');
    Object.assign(hudRow.style, {
      width: '100%',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: '8px',
      padding: '7px 10px',
      border: 'none',
      borderRadius: '9px',
      background: 'transparent',
      cursor: 'pointer',
      fontSize: '12.5px',
      fontWeight: '450',
      userSelect: 'none',
      transition: 'background 0.14s ease',
    });
    const hudText = document.createElement('span');
    hudText.textContent = '显示额度与上下文胶囊';

    const hudSwitchTrack = document.createElement('span');
    hudSwitchTrack.setAttribute('data-ag-zh-ui', '1');
    Object.assign(hudSwitchTrack.style, {
      width: '28px',
      height: '16px',
      borderRadius: '9999px',
      padding: '2px',
      boxSizing: 'border-box',
      display: 'inline-flex',
      alignItems: 'center',
      flexShrink: '0',
      transition: 'background 0.24s cubic-bezier(0.32, 0.72, 0, 1)',
    });
    const hudSwitchKnob = document.createElement('span');
    hudSwitchKnob.setAttribute('data-ag-zh-ui', '1');
    Object.assign(hudSwitchKnob.style, {
      width: '12px',
      height: '12px',
      borderRadius: '9999px',
      background: '#FFFFFF',
      boxShadow: '0 1px 2.5px rgba(0, 0, 0, 0.22)',
      transition: 'transform 0.28s cubic-bezier(0.32, 0.72, 0, 1)',
    });
    hudSwitchTrack.appendChild(hudSwitchKnob);
    hudRow.appendChild(hudText);
    hudRow.appendChild(hudSwitchTrack);
    hudRow.addEventListener('mouseenter', () => {
      hudRow.style.background = menu.__agHoverBg || 'rgba(15, 23, 42, 0.055)';
    });
    hudRow.addEventListener('mouseleave', () => {
      hudRow.style.background = 'transparent';
    });
    hudRow.addEventListener('click', () => {
      setHudVisible(!hudVisible);
    });

    // 原生 iOS Switch 开关行（「启用长文批注」）
    const annotRow = document.createElement('button');
    annotRow.type = 'button';
    annotRow.setAttribute('data-ag-zh-ui', '1');
    annotRow.setAttribute('data-ag-menu-row', '1');
    Object.assign(annotRow.style, {
      width: '100%',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: '8px',
      padding: '7px 10px',
      border: 'none',
      borderRadius: '9px',
      background: 'transparent',
      cursor: 'pointer',
      fontSize: '12.5px',
      fontWeight: '450',
      userSelect: 'none',
      transition: 'background 0.14s ease',
    });
    const annotText = document.createElement('span');
    annotText.textContent = '启用长文批注';

    const annotSwitchTrack = document.createElement('span');
    annotSwitchTrack.setAttribute('data-ag-zh-ui', '1');
    Object.assign(annotSwitchTrack.style, {
      width: '28px',
      height: '16px',
      borderRadius: '9999px',
      padding: '2px',
      boxSizing: 'border-box',
      display: 'inline-flex',
      alignItems: 'center',
      flexShrink: '0',
      transition: 'background 0.24s cubic-bezier(0.32, 0.72, 0, 1)',
    });
    const annotSwitchKnob = document.createElement('span');
    annotSwitchKnob.setAttribute('data-ag-zh-ui', '1');
    Object.assign(annotSwitchKnob.style, {
      width: '12px',
      height: '12px',
      borderRadius: '9999px',
      background: '#FFFFFF',
      boxShadow: '0 1px 2.5px rgba(0, 0, 0, 0.22)',
      transition: 'transform 0.28s cubic-bezier(0.32, 0.72, 0, 1)',
    });
    annotSwitchTrack.appendChild(annotSwitchKnob);
    annotRow.appendChild(annotText);
    annotRow.appendChild(annotSwitchTrack);
    annotRow.addEventListener('mouseenter', () => {
      annotRow.style.background = menu.__agHoverBg || 'rgba(15, 23, 42, 0.055)';
    });
    annotRow.addEventListener('mouseleave', () => {
      annotRow.style.background = 'transparent';
    });
    annotRow.addEventListener('click', () => {
      setAnnotatorEnabled(!annotatorEnabled);
    });

    const themeRow = document.createElement('button');
    themeRow.type = 'button';
    themeRow.setAttribute('data-ag-zh-ui', '1');
    themeRow.setAttribute('data-ag-menu-row', '1');
    themeRow.setAttribute('data-ag-opt', 'ui-theme');
    Object.assign(themeRow.style, {
      width: '100%',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: '8px',
      padding: '7px 10px',
      border: 'none',
      borderRadius: '9px',
      background: 'transparent',
      cursor: 'pointer',
      fontSize: '12.5px',
      fontWeight: '450',
      userSelect: 'none',
      transition: 'background 0.14s ease',
    });
    const themeLabel = document.createElement('span');
    themeLabel.textContent = '中英球外观';
    const themeBadge = document.createElement('span');
    themeBadge.setAttribute('data-ag-zh-ui', '1');
    themeBadge.setAttribute('data-ag-opt', 'ui-theme-label');
    Object.assign(themeBadge.style, {
      fontSize: '11.5px',
      fontWeight: '500',
      whiteSpace: 'nowrap',
    });
    themeRow.appendChild(themeLabel);
    themeRow.appendChild(themeBadge);
    themeRow.addEventListener('mouseenter', () => {
      themeRow.style.background = menu.__agHoverBg || 'rgba(15, 23, 42, 0.055)';
    });
    themeRow.addEventListener('mouseleave', () => {
      themeRow.style.background = 'transparent';
    });
    themeRow.addEventListener('click', () => {
      const idx = COMPONENT_THEMES.indexOf(toggleTheme);
      const next = COMPONENT_THEMES[(idx + 1) % COMPONENT_THEMES.length];
      setToggleTheme(next, true);
    });

    const themePaletteRow = document.createElement('div');
    themePaletteRow.setAttribute('data-ag-zh-ui', '1');
    themePaletteRow.setAttribute('data-ag-opt', 'ui-theme-palette');
    Object.assign(themePaletteRow.style, {
      display: 'grid',
      gridTemplateColumns: 'repeat(4, 1fr)',
      gap: '4px',
      padding: '2px 6px 6px',
      boxSizing: 'border-box',
    });
    for (const themeId of COMPONENT_THEMES) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.setAttribute('data-ag-zh-ui', '1');
      chip.setAttribute('data-ag-theme-choice', themeId);
      chip.setAttribute('data-ag-toggle-theme-choice', themeId);
      chip.setAttribute('title', UI_THEME_LABELS[themeId] || themeId);
      chip.setAttribute('aria-pressed', themeId === toggleTheme ? 'true' : 'false');
      Object.assign(chip.style, {
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '3px',
        padding: '5px 2px',
        border: '1px solid rgba(15,23,42,0.12)',
        borderRadius: '8px',
        background: 'transparent',
        cursor: 'pointer',
        fontSize: '10px',
        fontWeight: '500',
        lineHeight: '1.1',
        userSelect: 'none',
        transition: 'border-color 0.14s ease, background 0.14s ease',
      });
      const dot = document.createElement('span');
      dot.setAttribute('data-ag-zh-ui', '1');
      dot.setAttribute('data-ag-theme-dot', '1');
      Object.assign(dot.style, {
        width: '10px',
        height: '10px',
        borderRadius: '9999px',
        background: getThemeDotBackground(themeId, false),
        boxShadow: 'inset 0 0 0 1px rgba(0,0,0,0.14)',
        flexShrink: '0',
      });
      const txt = document.createElement('span');
      txt.setAttribute('data-ag-zh-ui', '1');
      txt.textContent = UI_THEME_SHORT_LABELS[themeId] || themeId;
      chip.appendChild(dot);
      chip.appendChild(txt);
      chip.addEventListener('click', (e) => {
        e?.stopPropagation?.();
        setToggleTheme(themeId, true);
      });
      themePaletteRow.appendChild(chip);
    }

    menu.appendChild(toggleRow);
    menu.appendChild(divider);
    menu.appendChild(optRow);
    menu.appendChild(hudRow);
    if (isDesktopChatTopWindow()) {
      menu.appendChild(annotRow);
    }
    menu.appendChild(themeRow);
    menu.appendChild(themePaletteRow);

    // 拖拽、磁吸停靠与单击逻辑（window 级指针追踪 + 纯 GPU translate3d 零回流拖曳 + 底栏多槽位换位与脱扣）
    const BTN_REST_TRANSITION =
      'transform 0.24s cubic-bezier(0.32, 0.72, 0, 1), box-shadow 0.22s ease, border-color 0.22s ease, opacity 0.2s ease, background 0.25s ease';
    const BREAKAWAY_DIST = 12;
    let dragging = false;
    let moved = false;
    let startedDocked = false;
    let dockReorderMode = false;
    let startedDockedSlotIdx = 0;
    let dockInsertIdx = 0;
    let dockMinDx = -48;
    let dockMaxDx = 48;
    let snapCandidate = false;
    let snapSlotChoice = null;
    let suppressSnapUntilExit = false;
    let activePointerId = null;
    let cachedDockSlots = null;
    let cachedDarkTheme = false;
    let startX = 0;
    let startY = 0;
    let originLeft = 0;
    let originTop = 0;
    let originWidth = 71;
    let dragLeft = 0;
    let dragTop = 0;
    let clickTimer = null;
    let restoreTransitionTimer = null;

    function pickBestDockSlot(dragCenterX, slotsInfo) {
      if (!slotsInfo?.slots?.length) return null;
      let best = slotsInfo.slots[0];
      let bestDist = Infinity;
      for (const s of slotsInfo.slots) {
        const d = Math.abs(dragCenterX - s.gapX);
        if (d < bestDist) {
          bestDist = d;
          best = s;
        }
      }
      return best;
    }

    function computeSnapSlotForFloating(rawLeft, rawTop, slotsInfo) {
      if (!slotsInfo?.slots?.length) return null;
      const dragCenterX = rawLeft + 35.5;
      const dragCenterY = rawTop + 15;
      if (slotsInfo.visibleOthers.length > 0) {
        const nearVert = Math.abs(dragCenterY - slotsInfo.centerY) <= 34;
        const nearHoriz =
          dragCenterX >= slotsInfo.groupLeft - 48 && dragCenterX <= slotsInfo.groupRight + 48;
        if (!nearVert || !nearHoriz) return null;
        return pickBestDockSlot(dragCenterX, slotsInfo);
      }
      const s0 = slotsInfo.slots[0];
      if (
        Math.abs(dragCenterY - s0.centerY) <= 34 &&
        Math.abs(dragCenterX - (s0.slotLeft + 35.5)) <= 48
      ) {
        return s0;
      }
      return null;
    }

    function detachWindowDragListeners() {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
    }

    function scheduleRestoreTransition() {
      if (restoreTransitionTimer) clearTimeout(restoreTransitionTimer);
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => {
          if (!dragging && toggleBtn) toggleBtn.style.transition = BTN_REST_TRANSITION;
        });
      } else if (typeof setTimeout === 'function') {
        restoreTransitionTimer = setTimeout(() => {
          restoreTransitionTimer = null;
          if (!dragging && toggleBtn) toggleBtn.style.transition = BTN_REST_TRANSITION;
        }, 0);
      } else if (toggleBtn) {
        toggleBtn.style.transition = BTN_REST_TRANSITION;
      }
    }

    const onMouseEnter = () => {
      if (dragging) return;
      btn.style.opacity = '1';
      btn.style.transform = 'scale(1.02)';
      if (btn.__agHoverShadow) btn.style.boxShadow = btn.__agHoverShadow;
      if (btn.__agHoverBorder) btn.style.borderColor = btn.__agHoverBorder;
    };
    const onMouseLeave = () => {
      if (!dragging) {
        btn.style.opacity = '0.98';
        btn.style.transform = 'scale(1)';
        if (btn.__agRestShadow) btn.style.boxShadow = btn.__agRestShadow;
        if (btn.__agRestBorder) btn.style.borderColor = btn.__agRestBorder;
      }
    };
    const onPointerDown = (e) => {
      if (e.button !== 0) return;
      if (dockAnimTimer) {
        clearTimeout(dockAnimTimer);
        dockAnimTimer = null;
      }
      if (restoreTransitionTimer) {
        clearTimeout(restoreTransitionTimer);
        restoreTransitionTimer = null;
      }
      dragging = true;
      moved = false;
      startedDocked = isCurrentlyDockedInDom;
      dockReorderMode = false;
      snapCandidate = false;
      snapSlotChoice = null;
      suppressSnapUntilExit = startedDocked;
      activePointerId = e.pointerId;
      const container = resolveDockContainer();
      cachedDockSlots = container ? buildDockSlots(container, 'toggle') : null;
      cachedDarkTheme = detectDarkTheme();
      btn.style.willChange = 'transform';
      btn.style.transform = 'scale(0.97)';
      const rect = btn.getBoundingClientRect();
      startX = e.clientX;
      startY = e.clientY;
      originLeft = rect.left;
      originTop = rect.top;
      originWidth = rect.width || 71;
      dragLeft = originLeft;
      dragTop = originTop;

      if (startedDocked && cachedDockSlots) {
        const idxInOrder = dockOrder.indexOf('toggle');
        startedDockedSlotIdx = cachedDockSlots.visibleOthers.filter((v) => dockOrder.indexOf(v.id) < idxInOrder).length;
        dockInsertIdx = startedDockedSlotIdx;
        if (cachedDockSlots.visibleOthers.length > 0) {
          const pad = Math.max(16, originWidth * 0.55);
          const boundLeft = Math.min(originLeft, cachedDockSlots.groupLeft - pad);
          const boundRight = Math.max(originLeft + originWidth, cachedDockSlots.groupRight + pad);
          dockMinDx = boundLeft - originLeft;
          dockMaxDx = boundRight - (originLeft + originWidth);
        } else {
          dockMinDx = -48;
          dockMaxDx = 48;
        }
      }

      try {
        btn.setPointerCapture?.(e.pointerId);
      } catch {}
      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('pointercancel', onPointerCancel);
    };
    const onPointerMove = (e) => {
      if (!dragging) return;
      if (activePointerId !== null && e.pointerId !== undefined && e.pointerId !== activePointerId) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      const dist = Math.hypot(dx, dy);

      if (startedDocked && isCurrentlyDockedInDom) {
        if (dist > 4) {
          closeMenu();
          btn.style.transition = 'none';
        }
        const dragCenterX = originLeft + originWidth / 2 + dx;
        const inHorizRange =
          cachedDockSlots && cachedDockSlots.visibleOthers.length > 0
            ? dragCenterX >= cachedDockSlots.groupLeft - 48 && dragCenterX <= cachedDockSlots.groupRight + 48
            : Math.abs(dx) <= 48;
        const inVertRange = Math.abs(dy) <= 26;

        if (inVertRange && inHorizRange) {
          if (!dockReorderMode && Math.abs(dx) > 6) {
            dockReorderMode = true;
            moved = true;
            btn.style.zIndex = '20';
            btn.style.boxShadow = cachedDarkTheme
              ? '0 10px 24px -4px rgba(0, 0, 0, 0.48)'
              : '0 10px 22px -4px rgba(15, 23, 42, 0.22)';
          }
          if (dockReorderMode) {
            const clampedDx = Math.max(dockMinDx, Math.min(dockMaxDx, dx));
            btn.style.transform = `translate3d(${clampedDx.toFixed(1)}px, 0, 0) scale(1.05)`;
            const slot = pickBestDockSlot(originLeft + originWidth / 2 + clampedDx, cachedDockSlots);
            if (slot) {
              dockInsertIdx = slot.insertIdxInVisible;
              showDockIndicator(slot.gapX, slot.centerY);
              applyReorderPreviewShifts(cachedDockSlots.visibleOthers, originWidth, dockInsertIdx, startedDockedSlotIdx);
            }
            return;
          }
          // 磁吸未脱扣前的零延迟轻柔弹性反馈
          btn.style.transform = `translate3d(${(dx * 0.28).toFixed(1)}px, ${(dy * 0.28).toFixed(1)}px, 0) scale(0.98)`;
          if (dist > 6) moved = true;
          return;
        }

        if (dist <= BREAKAWAY_DIST) {
          btn.style.transform = `translate3d(${(dx * 0.28).toFixed(1)}px, ${(dy * 0.28).toFixed(1)}px, 0) scale(0.98)`;
          if (dist > 6) moved = true;
          return;
        }

        // 超过纵向/横向范围阈值：清理底栏预览位移与光条，瞬时丝滑脱扣为自由悬浮
        dockReorderMode = false;
        clearReorderPreviewShifts(cachedDockSlots?.visibleOthers);
        hideDockIndicator();
        if (btn.__agRestShadow) btn.style.boxShadow = btn.__agRestShadow;
        moved = true;
        toggleDocked = false;
        savePref(STORAGE_KEYS.docked, '0');
        syncDockOrder(false, false);
        try {
          if (e.pointerId !== undefined) btn.setPointerCapture?.(e.pointerId);
        } catch {}
        btn.style.transition = 'none';
        btn.style.willChange = 'transform';
        btn.style.left = `${originLeft}px`;
        btn.style.top = `${originTop}px`;
        btn.style.right = 'auto';
        btn.style.bottom = 'auto';
        const detached = clampPosition(originLeft + dx, originTop + dy, 71, 30);
        dragLeft = detached.left;
        dragTop = detached.top;
        btn.style.transform = `translate3d(${(dragLeft - originLeft).toFixed(1)}px, ${(dragTop - originTop).toFixed(1)}px, 0) scale(1.02)`;
        const freshContainer = resolveDockContainer();
        cachedDockSlots = freshContainer ? buildDockSlots(freshContainer, 'toggle') : null;
        return;
      }

      if (!moved && dist > 4) {
        moved = true;
        closeMenu();
        btn.style.transition = 'none';
        btn.style.left = `${originLeft}px`;
        btn.style.top = `${originTop}px`;
        btn.style.right = 'auto';
        btn.style.bottom = 'auto';
      }
      if (moved) {
        const clamped = clampPosition(originLeft + dx, originTop + dy, 71, 30);
        const snap = computeSnapSlotForFloating(clamped.left, clamped.top, cachedDockSlots);
        if (suppressSnapUntilExit) {
          if (!snap) suppressSnapUntilExit = false;
          snapCandidate = false;
          snapSlotChoice = null;
          hideDockIndicator();
          clearReorderPreviewShifts(cachedDockSlots?.visibleOthers);
          desktopHud?.setSnapPreview?.(false);
          dragLeft = clamped.left;
          dragTop = clamped.top;
          if (btn.__agHoverBorder) btn.style.borderColor = btn.__agHoverBorder;
          btn.style.transform = `translate3d(${(dragLeft - originLeft).toFixed(1)}px, ${(dragTop - originTop).toFixed(1)}px, 0) scale(1.02)`;
        } else if (snap) {
          snapCandidate = true;
          snapSlotChoice = snap;
          showDockIndicator(snap.gapX, snap.centerY);
          applyReorderPreviewShifts(cachedDockSlots?.visibleOthers, 71, snap.insertIdxInVisible, -1);
          if (hudVisible && desktopHud?.getHostElement?.()) {
            desktopHud?.setSnapPreview?.(true);
          }
          // 柔和磁吸牵引（向目标停靠槽位偏移 32%）
          const pulled = clampPosition(
            clamped.left + (snap.slotLeft - clamped.left) * 0.32,
            clamped.top + (snap.slotTop - clamped.top) * 0.32,
            71,
            30
          );
          dragLeft = pulled.left;
          dragTop = pulled.top;
          btn.style.borderColor = cachedDarkTheme ? '#64D2FF' : '#0A7AFF';
          btn.style.transform = `translate3d(${(dragLeft - originLeft).toFixed(1)}px, ${(dragTop - originTop).toFixed(1)}px, 0) scale(0.98)`;
        } else {
          snapCandidate = false;
          snapSlotChoice = null;
          hideDockIndicator();
          clearReorderPreviewShifts(cachedDockSlots?.visibleOthers);
          desktopHud?.setSnapPreview?.(false);
          dragLeft = clamped.left;
          dragTop = clamped.top;
          if (btn.__agHoverBorder) btn.style.borderColor = btn.__agHoverBorder;
          btn.style.transform = `translate3d(${(dragLeft - originLeft).toFixed(1)}px, ${(dragTop - originTop).toFixed(1)}px, 0) scale(1)`;
        }
      }
    };
    const finishDrag = (e, cancelled = false) => {
      if (!dragging) return;
      if (activePointerId !== null && e?.pointerId !== undefined && e.pointerId !== activePointerId) return;
      dragging = false;
      activePointerId = null;
      suppressSnapUntilExit = false;
      detachWindowDragListeners();
      hideDockIndicator();
      desktopHud?.setSnapPreview?.(false);
      btn.style.willChange = '';
      if (btn.__agRestBorder) btn.style.borderColor = btn.__agRestBorder;
      if (btn.__agRestShadow) btn.style.boxShadow = btn.__agRestShadow;
      try {
        if (e?.pointerId !== undefined) btn.releasePointerCapture?.(e.pointerId);
      } catch {}

      const slotsSnapshot = cachedDockSlots;
      cachedDockSlots = null;
      const visualRect = moved ? btn.getBoundingClientRect?.() : null;
      const prevLeft = visualRect && Number.isFinite(visualRect.left) ? visualRect.left : null;
      clearReorderPreviewShifts(slotsSnapshot?.visibleOthers);

      if (startedDocked && isCurrentlyDockedInDom) {
        const wasReorder = dockReorderMode;
        dockReorderMode = false;
        btn.style.zIndex = '2';
        if (!cancelled && wasReorder && slotsSnapshot) {
          const visibleOtherIds = slotsSnapshot.visibleOthers.map((v) => v.id);
          const nextOrder = applyOrderWithMovedId(dockOrder, 'toggle', visibleOtherIds, dockInsertIdx);
          if (nextOrder.join(',') !== dockOrder.join(',')) {
            btn.style.transition = '';
            btn.style.transform = 'scale(1)';
            setDockOrder(nextOrder, true);
            runFlipSettle(btn, prevLeft, true);
            return;
          }
        }
        // 未换位或取消，优雅弹回停靠原位
        btn.style.transition = BTN_REST_TRANSITION;
        btn.style.transform = 'scale(1)';
        return;
      }

      dockReorderMode = false;
      if (!cancelled && moved && snapCandidate && snapSlotChoice) {
        const chosen = snapSlotChoice;
        snapCandidate = false;
        snapSlotChoice = null;
        const visibleOtherIds = chosen.anchorIds || [];
        const nextOrder = applyOrderWithMovedId(dockOrder, 'toggle', visibleOtherIds, chosen.insertIdxInVisible);
        dockOrder = nextOrder;
        savePref(STORAGE_KEYS.dockOrder, JSON.stringify(dockOrder));
        toggleDocked = true;
        savePref(STORAGE_KEYS.docked, '1');
        syncDockOrder(false);
        updateToggleVisual();
        runFlipSettle(btn, prevLeft, true);
        return;
      }
      snapCandidate = false;
      snapSlotChoice = null;
      if (moved) {
        const finalLeft = Math.round(dragLeft);
        const finalTop = Math.round(dragTop);
        btn.style.transition = 'none';
        btn.style.left = `${finalLeft}px`;
        btn.style.top = `${finalTop}px`;
        btn.style.right = 'auto';
        btn.style.bottom = 'auto';
        btn.style.transform = 'scale(1)';
        savePref(STORAGE_KEYS.pos, JSON.stringify({ left: finalLeft, top: finalTop }));
        scheduleRestoreTransition();
      } else {
        btn.style.transition = BTN_REST_TRANSITION;
        btn.style.transform = 'scale(1)';
      }
    };
    const onPointerUp = (e) => finishDrag(e, false);
    const onPointerCancel = (e) => finishDrag(e, true);
    const onClick = () => {
      if (moved) {
        moved = false;
        return;
      }
      if (clickTimer) {
        clearTimeout(clickTimer);
        clickTimer = null;
        openMenu();
        return;
      }
      clickTimer = setTimeout(() => {
        clickTimer = null;
        closeMenu();
        setLang(currentLang === 'zh' ? 'en' : 'zh');
      }, 200);
    };
    const onContextMenu = (e) => {
      e.preventDefault();
      if (menu.style.display === 'block') closeMenu();
      else openMenu();
    };
    const onDocPointerDown = (e) => {
      const hudHost = desktopHud?.getHostElement?.();
      if (menu.style.display === 'block' && !menu.contains(e.target) && !btn.contains(e.target)) {
        closeMenu();
      }
      if (
        hudThemeMenuEl &&
        hudThemeMenuEl.style.display === 'block' &&
        !hudThemeMenuEl.contains(e.target) &&
        !(hudHost && hudHost.contains?.(e.target))
      ) {
        closeHudThemeMenu();
      }
    };
    const onMenuKeyDown = (e) => {
      if (e?.key !== 'Escape') return;
      if (menu.style.display === 'block') closeMenu();
      if (hudThemeMenuEl && hudThemeMenuEl.style.display === 'block') closeHudThemeMenu();
    };
    const onResize = () => {
      if (!isCurrentlyDockedInDom && btn.style.left && btn.style.left !== 'auto') {
        const rect = btn.getBoundingClientRect();
        const clamped = clampPosition(rect.left, rect.top, rect.width || 71, rect.height || 30);
        btn.style.left = `${clamped.left}px`;
        btn.style.top = `${clamped.top}px`;
      }
    };

    btn.addEventListener('mouseenter', onMouseEnter);
    btn.addEventListener('mouseleave', onMouseLeave);
    btn.addEventListener('pointerdown', onPointerDown);
    btn.addEventListener('click', onClick);
    btn.addEventListener('contextmenu', onContextMenu);
    document.addEventListener('pointerdown', onDocPointerDown, true);
    document.addEventListener('keydown', onMenuKeyDown, true);
    window.addEventListener('resize', onResize);

    removeUiListeners = [
      () => {
        if (clickTimer) clearTimeout(clickTimer);
        if (dockAnimTimer) clearTimeout(dockAnimTimer);
        if (restoreTransitionTimer) clearTimeout(restoreTransitionTimer);
        detachWindowDragListeners();
        btn.removeEventListener('mouseenter', onMouseEnter);
        btn.removeEventListener('mouseleave', onMouseLeave);
        btn.removeEventListener('pointerdown', onPointerDown);
        btn.removeEventListener('click', onClick);
        btn.removeEventListener('contextmenu', onContextMenu);
        document.removeEventListener('pointerdown', onDocPointerDown, true);
        document.removeEventListener('keydown', onMenuKeyDown, true);
        window.removeEventListener('resize', onResize);
      },
    ];

    document.body.appendChild(btn);
    document.body.appendChild(menu);
    toggleBtn = btn;
    toggleThumb = thumb;
    zhSegEl = zhSeg;
    enSegEl = enSeg;
    menuEl = menu;
    switchTrackEl = switchTrack;
    switchKnobEl = switchKnob;
    hudSwitchTrackEl = hudSwitchTrack;
    hudSwitchKnobEl = hudSwitchKnob;
    annotSwitchTrackEl = annotSwitchTrack;
    annotSwitchKnobEl = annotSwitchKnob;
    updateToggleVisual();
  }

  // ========== 7. Observer 批处理调度与生命周期 ==========
  let observer = null;
  let scheduled = false;
  const pendingNodes = new Set();

  function flushPending() {
    scheduled = false;
    if (currentLang !== 'zh') {
      pendingNodes.clear();
      return;
    }
    const batch = Array.from(pendingNodes);
    pendingNodes.clear();
    for (const node of batch) {
      if (!node || !node.isConnected) continue;
      if (node.nodeType === Node.TEXT_NODE) translateTextNode(node);
      else translateTree(node);
    }
  }

  function enqueueNode(node) {
    if (!node || currentLang !== 'zh') return;
    pendingNodes.add(node);
    if (!scheduled) {
      scheduled = true;
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(flushPending);
      } else {
        setTimeout(flushPending, 16);
      }
    }
  }

  function onStorageSync(e) {
    if (!e) return;
    if (e.key === STORAGE_KEYS.lang && (e.newValue === 'zh' || e.newValue === 'en')) {
      if (e.newValue !== currentLang) setLang(e.newValue, false);
    } else if (e.key === STORAGE_KEYS.keepEnLabels) {
      const next = e.newValue === '1';
      if (next !== keepEnglishLabels) setKeepEnglishLabels(next, false);
    } else if (e.key === STORAGE_KEYS.hudVisible) {
      const next = e.newValue !== '0';
      if (next !== hudVisible) setHudVisible(next, false);
    } else if (e.key === STORAGE_KEYS.annotatorEnabled) {
      const next = e.newValue !== '0';
      if (next !== annotatorEnabled) setAnnotatorEnabled(next, false);
    } else if (e.key === STORAGE_KEYS.docked) {
      const next = e.newValue === '1';
      if (next !== toggleDocked) setToggleDocked(next, false, false);
    } else if (e.key === STORAGE_KEYS.dockOrder) {
      setDockOrder(e.newValue, false);
    } else if (e.key === STORAGE_KEYS.toggleTheme) {
      const next = normalizeComponentTheme(e.newValue, 'apollo');
      if (next !== toggleTheme) setToggleTheme(next, false);
    } else if (e.key === STORAGE_KEYS.uiTheme) {
      const next = e.newValue === 'mix' ? 'sky' : normalizeComponentTheme(e.newValue, 'sky');
      if (next !== panelTheme) setPanelTheme(next, false);
    }
  }

  function onMessageSync(e) {
    const data = e?.data;
    if (!data || data.type !== 'ag-zh-state') return;
    if ((data.lang === 'zh' || data.lang === 'en') && data.lang !== currentLang) {
      setLang(data.lang, false);
    }
    if (typeof data.keepEnglishLabels === 'boolean' && data.keepEnglishLabels !== keepEnglishLabels) {
      setKeepEnglishLabels(data.keepEnglishLabels, false);
    }
  }

  function start() {
    mountToggleUI();
    if (typeof createDesktopHudController === 'function') {
      desktopHud = createDesktopHudController({
        detectDarkTheme,
        getLang: () => currentLang,
        getUiTheme: () => panelTheme,
        isEnabled: hudVisible,
        onAnchorChange: () => syncToggleDockState(false),
        onThemeChange: () => {
          updateToggleVisual();
          updateHudThemeMenuVisual();
          desktopAnnotator?.syncTheme?.();
        },
        onMaintenanceTick: () => {
          if (toggleBtn && !toggleBtn.isConnected) {
            syncToggleDockState(false);
            return;
          }
          const extNav = findExternalNavTrigger(resolveDockContainer());
          if (extNav && !extNav.__agDockDragBound) syncDockOrder(false);
        },
      });
      window.__agHudUpdate = (snap, token) => (desktopHud ? desktopHud.update(snap, token) : false);
      window.__agHudReadPageContext = () =>
        desktopHud?.readPageContext?.() || {
          conversationId: null,
          activeModelName: '',
          hasComposer: false,
          hudEnabled: hudVisible,
        };
      window.__agHudSetEnabled = (next) => setHudVisible(next);
      window.__agHudSetUiTheme = (next) => desktopHud?.setUiTheme?.(next);
      desktopHud.start();
      syncToggleDockState(false);
    }
    if (typeof createDesktopAnnotatorController === 'function') {
      desktopAnnotator = createDesktopAnnotatorController({
        detectDarkTheme,
        getLang: () => currentLang,
        getUiTheme: () => panelTheme,
        isEnabled: annotatorEnabled,
      });
      window.__agAnnotatorSetEnabled = (next) => setAnnotatorEnabled(next);
      window.__agAnnotatorSetUiTheme = (next) => desktopAnnotator?.setUiTheme?.(next);
      desktopAnnotator.start();
    }
    window.__agAnnotatorBridge = {
      isPanelOpen: () => Boolean(desktopAnnotator?.isPanelOpen?.()),
      addExternalNote: (payload) => Boolean(desktopAnnotator?.addExternalNote?.(payload)),
      getLang: () => currentLang,
      getUiTheme: () => panelTheme,
      notifyDockChange: () => syncDockOrder(false),
    };
    syncDockOrder(false);
    applyLanguageState();

    observer = new MutationObserver((mutations) => {
      desktopAnnotator?.onDomMutations?.(mutations);
      if (currentLang !== 'zh') return;
      for (const m of mutations) {
        if (m.type === 'characterData') {
          enqueueNode(m.target);
        } else if (m.type === 'attributes') {
          if (m.target) translateElement(m.target);
        } else if (m.type === 'childList') {
          for (const added of m.addedNodes) {
            enqueueNode(added);
          }
        }
      }
    });

    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ATTRS,
    });

    window.addEventListener('storage', onStorageSync);
    window.addEventListener('message', onMessageSync);
  }

  window.__agZhCleanup = () => {
    try {
      observer?.disconnect();
    } catch {}
    observer = null;
    pendingNodes.clear();
    window.removeEventListener('DOMContentLoaded', start);
    window.removeEventListener('storage', onStorageSync);
    window.removeEventListener('message', onMessageSync);
    for (const off of removeUiListeners) {
      try {
        off();
      } catch {}
    }
    removeUiListeners = [];
    for (const off of removeDockDragListeners) {
      try {
        off();
      } catch {}
    }
    removeDockDragListeners = [];
    if (removeHudMenuListener) {
      try {
        removeHudMenuListener();
      } catch {}
      removeHudMenuListener = null;
      boundHudMenuEl = null;
    }
    for (const tid of activeFlipTimers) {
      try {
        clearTimeout(tid);
      } catch {}
    }
    activeFlipTimers.clear();
    if (dockAnimTimer) {
      try {
        clearTimeout(dockAnimTimer);
      } catch {}
      dockAnimTimer = null;
    }
    try {
      desktopHud?.cleanup();
      desktopAnnotator?.cleanup();
      toggleBtn?.remove();
      menuEl?.remove();
      hudThemeMenuEl?.remove();
      glassFilterSvg?.remove();
      dockSlotIndicator?.remove();
    } catch {}
    desktopHud = null;
    desktopAnnotator = null;
    dockSlotIndicator = null;
    isCurrentlyDockedInDom = false;
    delete window.__agHudUpdate;
    delete window.__agHudReadPageContext;
    delete window.__agHudSetEnabled;
    delete window.__agHudSetUiTheme;
    delete window.__agAnnotatorSetEnabled;
    delete window.__agAnnotatorSetUiTheme;
    delete window.__agAnnotatorBridge;
    delete window.__agZhSetDocked;
    delete window.__agZhSetDockOrder;
    delete window.__agZhSetToggleTheme;
    delete window.__agZhSetPanelTheme;
    delete window.__agZhSetUiTheme;
    toggleBtn = null;
    toggleThumb = null;
    zhSegEl = null;
    enSegEl = null;
    menuEl = null;
    hudThemeMenuEl = null;
    switchTrackEl = null;
    switchKnobEl = null;
    hudSwitchTrackEl = null;
    hudSwitchKnobEl = null;
    annotSwitchTrackEl = null;
    annotSwitchKnobEl = null;
    glassFilterSvg = null;
  };

  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
})();
