/**
 * AntiGravity 2.0 桌面版「右侧极简时间轴 + 居中液态玻璃搜索浮层 + 批注便签一键联动」控制器
 * 设计规范：
 *   - Apple Liquid Glass 视觉体系（高透玻璃、柔和银灰折射边、浅/深色自动适配）
 *   - 全量 Shadow DOM 隔离，所有根元素强制携带 data-ag-zh-ui="1" 和 translate="no"
 *   - 零外部依赖，纯原生 JS/CSS，由 tools/build.mjs 剥离 export 后内联至主 Overlay
 */

export function createDesktopNavigatorController({
  detectDarkTheme,
  getLang,
  isEnabled,
  isAnnotatorPanelOpen,
  addToAnnotator,
  getConversationId,
} = {}) {
  const RAIL_ATTR = 'data-ag-nav-rail';
  const MODAL_ATTR = 'data-ag-nav-modal';
  const STYLE_ATTR = 'data-ag-nav-style';
  const FLASH_ATTR = 'data-ag-nav-flash';
  const HL_LAYER_ATTR = 'data-ag-nav-hl-layer';
  const TRIGGER_ATTR = 'data-ag-nav-trigger';
  const DARK_ROOT_ATTR = 'data-ag-nav-dark';
  const KEYWORD_HL_NAME = 'ag-nav-keyword';
  const NON_MAIN_COMPOSER_SELECTOR =
    '[data-side-panel-composer], [data-testid="side-question-tab-content"], [data-testid="subagent-tab-composer"], [data-testid="voice-dock-composer"]';
  const USER_MSG_SELECTOR = '[data-testid="user-message-content"]';
  const AI_MSG_SELECTOR =
    '[data-testid="planner-response-text"], [data-testid="agent-response"] [data-markdown-root], [data-message-author-role="assistant"]';
  const LONG_PRESS_MS = 450;
  const FLASH_DURATION_MS = 1800;
  const KEYWORD_HL_DURATION_MS = 5500;
  const CARD_HL_DURATION_MS = 3000;
  const HL_FADE_MS = 450;
  const MAX_HIGHLIGHT_RANGES = 120;
  const MAX_SCROLL_STEPS = 16;
  const SCROLL_STEP_WAIT_MS = 50;
  const LOAD_OLDER_BTN_SELECTOR = '[data-testid="load-older-messages-button"]';
  const MAX_LOAD_OLDER_CLICKS = 20;
  const LOAD_OLDER_POLL_SLICE_MS = 60;
  const EDGE_REVEAL_PX = 26;
  const EDGE_HIDE_DELAY_MS = 220;
  const PAGE_SIZE = 80;

  let enabled = isEnabled !== false;
  let lang = typeof getLang === 'function' ? (getLang() === 'en' ? 'en' : 'zh') : 'zh';
  let mounted = false;
  let isDark = false;
  let modalOpen = false;
  let activeTab = 'current'; // 'current' | 'history'
  let activeFilter = 'all'; // 'all' | 'user' | 'url' | 'media'
  let onlyStarred = false;
  let searchQuery = '';
  let selectedIdx = 0;
  let renderedLimit = PAGE_SIZE;
  let annotatingItemId = null;
  let annotatingDraft = '';
  let expandedItemId = null;
  let locatingItemId = null;
  let recordingShortcut = false;
  let hoveredNodeId = null;
  let activeUserIndex = 0;
  let lastConvId = '__default__';

  let currentMessages = []; // 完整会话条目（user + assistant，融合 DOM 与 SQLite 归档）
  let userNodes = []; // 时间轴用户提问节点
  let visibleResults = []; // 当前搜索浮层渲染结果

  let historyState = {
    revision: '',
    projectLabel: '',
    totalCount: 0,
    items: [],
    status: 'idle',
  };

  let currentHistoryState = {
    revision: '',
    itemCount: 0,
    compactedCount: 0,
    items: [],
    status: 'empty',
  };

  let styleEl = null;
  let railHost = null;
  let railShadow = null;
  let railRoot = null;
  let railSearchBtn = null;
  let railTicksEl = null;
  let previewEl = null;
  let toastEl = null;
  let triggerBtn = null;
  let triggerFooter = null;
  let hlLayerEl = null;

  let modalHost = null;
  let modalShadow = null;
  let modalRoot = null;
  let modalBackdrop = null;
  let modalInput = null;
  let tabCurrentBtn = null;
  let tabHistoryBtn = null;
  let historyMetaEl = null;
  let compactBadgeEl = null;
  let filterWrap = null;
  let starOnlyBtn = null;
  let resultsEl = null;
  let shortcutBtn = null;
  let modalToastEl = null;

  let scrollRaf = null;
  let refreshTimer = null;
  let flashTimer = null;
  let flashTargetEl = null;
  let keywordHighlightTimer = null;
  let hlFadeTimer = null;
  let hlSyncTimers = [];
  let activeHighlightRanges = [];
  let activeHighlightTargetEls = [];
  let activeHighlightCardEl = null;
  let activeHighlightScroller = null;
  let activeHighlightEl = null;
  let activeHighlightQuery = '';
  let scrollStepTimer = null;
  let scrollStepResolve = null;
  let scrollToken = 0;
  let toastTimer = null;
  let longPressTimer = null;
  let longPressFired = false;
  let railTickElements = [];
  let railHideTimer = null;
  let isRailRevealed = false;
  let isPointerInEdge = false;
  let isPointerOverRail = false;

  const starStore =
    typeof createNavigatorStarStore === 'function'
      ? createNavigatorStarStore()
      : {
          getStars: () => new Set(),
          isStarred: () => false,
          toggleStar: () => false,
        };

  const fallbackDefaultShortcut = {
    code: 'KeyK',
    key: 'k',
    meta: true,
    shift: true,
    alt: false,
    ctrl: false,
  };
  const shortcutStore =
    typeof createShortcutStore === 'function'
      ? createShortcutStore()
      : {
          get: () => ({ ...fallbackDefaultShortcut }),
          set: (s) => (s ? { ...s } : null),
          reset: () => ({ ...fallbackDefaultShortcut }),
        };
  let currentShortcut = shortcutStore.get();

  function formatShortcutLabelSafe(sc) {
    if (typeof formatShortcutLabel === 'function') {
      return formatShortcutLabel(sc);
    }
    return '⌘⇧K';
  }

  function isDesktopTopWindow() {
    try {
      if (typeof window === 'undefined' || typeof location === 'undefined') return false;
      if (window.top !== window.self) return false;
      const proto = String(location.protocol || '').toLowerCase();
      if (proto !== 'http:' && proto !== 'https:') return false;
      const host = String(location.hostname || '').toLowerCase();
      return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]';
    } catch {
      return false;
    }
  }

  function resolveConversationId() {
    try {
      if (typeof getConversationId === 'function') {
        const val = String(getConversationId() ?? '').trim();
        if (val) return val;
      }
    } catch {}
    try {
      const view = document.querySelector?.('[data-testid="conversation-view"][data-cascade-id]');
      const cid = view?.getAttribute?.('data-cascade-id')?.trim();
      if (cid) return cid;
    } catch {}
    try {
      const m = String(location.pathname || '').match(/\/c\/([A-Za-z0-9_-]{1,128})(?:\/|$)/);
      if (m) return m[1];
    } catch {}
    return '__default__';
  }

  function shortHash(text) {
    const s = String(text || '').replace(/\s+/g, ' ').trim();
    let h = 2166136261;
    const len = Math.min(s.length, 320);
    for (let i = 0; i < len; i += 1) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return `${(h >>> 0).toString(36)}_${s.length}`;
  }

  function getTextLabels() {
    const scLabel = formatShortcutLabelSafe(currentShortcut);
    if (lang === 'en') {
      return {
        searchTip: `Search Chat & Project History (${scLabel})`,
        searchPlaceholder: 'Search messages, URLs, files… (multi-word AND)',
        tabCurrent: 'Current Chat',
        tabHistory: 'Project History',
        filterAll: 'All',
        filterUser: 'My Prompts',
        filterUrl: 'URLs',
        filterMedia: 'Media & Files',
        onlyStarred: 'Starred',
        roleUser: 'You',
        roleAi: 'AI',
        actionLocate: 'Locate',
        actionLocating: 'Locating…',
        actionCopy: 'Copy',
        actionAnnotate: 'Annotate',
        actionAddNote: 'Add Note',
        actionCancel: 'Cancel',
        actionCollapse: 'Collapse',
        loadMore: (remaining) => `Load more (${remaining} left)`,
        annotPlaceholder: 'Add a note, e.g. we covered this earlier, please check again…',
        defaultAnnotComment: '(Please revisit this)',
        toastAddedNote: 'Added to annotation notes',
        toastCopiedQuote: 'Copied quote to clipboard',
        toastCopiedUrl: 'Copied link to clipboard',
        toastCopiedText: 'Copied to clipboard',
        toastCopyFailed: 'Copy failed, please copy manually',
        toastStarred: 'Starred prompt',
        toastUnstarred: 'Removed star',
        toastExpandedCollapsed: 'This message is in an earlier compacted record; expanded inline',
        toastShortcutSaved: (lbl) => `Shortcut set to ${lbl}`,
        toastShortcutReset: (lbl) => `Reset shortcut to ${lbl}`,
        toastShortcutNeedMod: 'Combine with ⌘ / ⌃ / ⌥',
        emptyCurrent: 'No matching messages in this chat.',
        emptyHistory: 'No matching project history yet.',
        historyWaiting: 'Waiting for project history sync…',
        starredBadge: 'Starred',
        compactBadge: 'Incl. pre-compact',
        earlyBadge: 'Early',
        preCompactBadge: 'Pre-compact',
        collapsedPreCompactLabel: 'Pre-compact / Collapsed',
        collapsedEarlyLabel: 'Early / Collapsed',
        matchCountBadge: (n) => `${n} match${n === 1 ? '' : 'es'}`,
        justNow: 'just now',
        hintNav: '↑↓ Select · Enter Action · ⌘Enter Annotate · Esc Close',
        shortcutBadge: (lbl) => `Shortcut: ${lbl} · Edit`,
        shortcutRecording: 'Press new shortcut… (Esc cancel · Backspace reset)',
        closeAria: 'Close search',
        untitledConv: 'Untitled chat',
      };
    }
    return {
      searchTip: `搜索对话与同项目历史 (${scLabel})`,
      searchPlaceholder: '搜索对话、链接 URL、附件名…（空格多词匹配）',
      tabCurrent: '当前对话',
      tabHistory: '同项目历史',
      filterAll: '全部',
      filterUser: '我的提问',
      filterUrl: '链接 URL',
      filterMedia: '图片与文件',
      onlyStarred: '仅看标星',
      roleUser: '我',
      roleAi: 'AI',
      actionLocate: '定位',
      actionLocating: '定位中…',
      actionCopy: '复制',
      actionAnnotate: '加批注',
      actionAddNote: '加入便签',
      actionCancel: '取消',
      actionCollapse: '收起',
      loadMore: (remaining) => `加载更多（剩余 ${remaining} 条）`,
      annotPlaceholder: '补充一句，例如：这个之前说过，你再看一眼…',
      defaultAnnotComment: '（请再看一眼这里）',
      toastAddedNote: '已加入本轮批注便签',
      toastCopiedQuote: '已复制引用到剪贴板',
      toastCopiedText: '已复制到剪贴板',
      toastCopiedUrl: '已复制链接到剪贴板',
      toastCopyFailed: '复制失败，请手动复制',
      toastStarred: '已标星收藏',
      toastUnstarred: '已取消标星',
      toastExpandedCollapsed: '该消息在早期压缩记录中（当前页面未渲染），已为你展开全文',
      toastShortcutSaved: (lbl) => `快捷键已设为 ${lbl}`,
      toastShortcutReset: (lbl) => `已恢复默认快捷键 ${lbl}`,
      toastShortcutNeedMod: '请搭配 ⌘ / ⌃ / ⌥ 组合键',
      emptyCurrent: '当前对话没有匹配的条目',
      emptyHistory: '暂无匹配的同项目历史记录',
      historyWaiting: '同项目历史索引同步中…',
      starredBadge: '已标星',
      compactBadge: '含压缩前历史',
      earlyBadge: '早期',
      preCompactBadge: '压缩前',
      collapsedPreCompactLabel: '压缩前 / 已折叠',
      collapsedEarlyLabel: '早期 / 已折叠',
      matchCountBadge: (n) => `命中 ${n} 处`,
      justNow: '刚刚',
      hintNav: '↑↓ 选择 · Enter 定位/复制 · ⌘Enter 加批注 · Esc 关闭',
      shortcutBadge: (lbl) => `快捷键: ${lbl} · 点击修改`,
      shortcutRecording: '请按下新快捷键…（Esc 取消 · 退格恢复默认）',
      closeAria: '关闭搜索',
      untitledConv: '未命名对话',
    };
  }

  function formatRelativeTime(timestampMs) {
    const ts = Number(timestampMs);
    if (!Number.isFinite(ts) || ts <= 0) return '';
    const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    const isEn = lang === 'en';
    if (diffSec < 60) return isEn ? 'just now' : '刚刚';
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return isEn ? `${diffMin}m ago` : `${diffMin} 分钟前`;
    const diffHour = Math.floor(diffMin / 60);
    if (diffHour < 24) return isEn ? `${diffHour}h ago` : `${diffHour} 小时前`;
    const diffDay = Math.floor(diffHour / 24);
    if (diffDay < 30) return isEn ? `${diffDay}d ago` : `${diffDay} 天前`;
    const diffMonth = Math.floor(diffDay / 30);
    if (diffMonth < 12) return isEn ? `${diffMonth}mo ago` : `${diffMonth} 个月前`;
    const diffYear = Math.floor(diffMonth / 12);
    return isEn ? `${diffYear}y ago` : `${diffYear} 年前`;
  }

  function readElementText(el) {
    if (!el) return '';
    return String(el.innerText ?? el.textContent ?? '').replace(/\s+/g, ' ').trim();
  }

  function isDecorativeIconImg(img) {
    if (!img) return true;
    const src = String(img.getAttribute?.('src') || '');
    if (src.includes('/symbols-icons/')) return true;
    if (img.closest?.('.context-scope-mention')) return true;
    const alt = String(img.getAttribute?.('alt') || '').trim();
    if (!alt) {
      const parsePositiveNum = (v) => {
        if (v === null || v === undefined || v === '') return null;
        const n = Number.parseFloat(String(v));
        return Number.isFinite(n) && n > 0 ? n : null;
      };
      const attrW = parsePositiveNum(img.getAttribute?.('width'));
      const attrH = parsePositiveNum(img.getAttribute?.('height'));
      if (attrW !== null && attrH !== null) {
        if (attrW <= 20 && attrH <= 20) return true;
      } else if (typeof img.getBoundingClientRect === 'function') {
        try {
          const rect = img.getBoundingClientRect();
          const rw = parsePositiveNum(rect?.width);
          const rh = parsePositiveNum(rect?.height);
          if (rw !== null && rh !== null && rw <= 20 && rh <= 20) return true;
        } catch {}
      }
    }
    return false;
  }

  function isInsideOtherMessage(node, selfEl, rootEl) {
    let cur = node;
    while (cur && cur !== rootEl) {
      if (cur === selfEl) return false;
      if (typeof cur.matches === 'function') {
        if (cur.matches(USER_MSG_SELECTOR) || cur.matches(AI_MSG_SELECTOR)) {
          return true;
        }
      }
      cur = cur.parentElement;
    }
    return false;
  }

  function getSafeUserTurnParent(el) {
    const parent = el?.parentElement;
    const isSafeTurnWrapper =
      parent &&
      parent !== document.body &&
      parent !== document.documentElement &&
      typeof parent.matches === 'function' &&
      !parent.matches('[data-testid="conversation-view"]') &&
      !parent.closest?.('[data-ag-zh-ui="1"]');
    if (!isSafeTurnWrapper) return null;
    let userCount = 0;
    let aiCount = 0;
    try {
      userCount = parent.querySelectorAll?.(USER_MSG_SELECTOR)?.length || 0;
      aiCount = parent.querySelectorAll?.(AI_MSG_SELECTOR)?.length || 0;
    } catch {}
    return userCount <= 1 && aiCount === 0 ? parent : null;
  }

  function extractAttachmentsFromElement(el, role = 'assistant') {
    if (!el || typeof el.querySelectorAll !== 'function') return [];
    const seen = new Set();
    const list = [];
    let genericImgIdx = 0;

    const pushName = (rawName, kind) => {
      const name = String(rawName ?? '').trim();
      if (!name || seen.has(name)) return;
      seen.add(name);
      list.push({ name, kind: kind || 'file' });
    };

    const collectFromRoot = (rootEl, isParentScope) => {
      if (!rootEl || typeof rootEl.querySelectorAll !== 'function') return;
      try {
        const imgs = rootEl.querySelectorAll('img');
        for (const img of imgs) {
          if (img.closest?.('[data-ag-zh-ui="1"]')) continue;
          if (isParentScope && (el.contains?.(img) || isInsideOtherMessage(img, el, rootEl))) continue;
          if (isDecorativeIconImg(img)) continue;
          const alt = img.getAttribute?.('alt')?.trim();
          if (alt) {
            pushName(alt, 'image');
          } else {
            const src = String(img.getAttribute?.('src') || '');
            const cleanPath = src.split('?')[0].split('#')[0];
            const isInline = /^(?:data|blob):/i.test(cleanPath);
            const base = !isInline ? cleanPath.split('/').pop() || '' : '';
            if (base && base.length <= 120) {
              pushName(base, 'image');
            } else {
              genericImgIdx += 1;
              pushName(lang === 'en' ? `Image #${genericImgIdx}` : `图片 #${genericImgIdx}`, 'image');
            }
          }
        }
      } catch {}

      try {
        const badges = rootEl.querySelectorAll(
          '[data-testid*="attachment"], [data-testid*="file-title"], [data-testid*="upload"], .file-pill, [data-file-name], [data-file-uri]'
        );
        for (const b of badges) {
          if (b.closest?.('[data-ag-zh-ui="1"]')) continue;
          if (isParentScope && (el.contains?.(b) || isInsideOtherMessage(b, el, rootEl))) continue;
          const name =
            b.getAttribute?.('data-file-name') ||
            b.getAttribute?.('title') ||
            readElementText(b);
          if (name && name.length <= 120) {
            pushName(name, 'file');
          }
        }
      } catch {}
    };

    collectFromRoot(el, false);

    // 用户消息的上传缩略图/附件标签有时渲染在 user-message-content 父级一层内
    if (role === 'user') {
      const safeParent = getSafeUserTurnParent(el);
      if (safeParent) {
        collectFromRoot(safeParent, true);
      }
    }

    return list;
  }

  function extractUrlsFromElement(el, text) {
    const out = [];
    const seen = new Set();
    const pushUrl = (u) => {
      const s = String(u ?? '').trim();
      if (!s || !/^https?:\/\/\S+/i.test(s) || seen.has(s)) return;
      seen.add(s);
      out.push(s);
    };

    if (typeof extractUrlsFromText === 'function') {
      for (const u of extractUrlsFromText(text, 20)) pushUrl(u);
    }
    try {
      const anchors = el?.querySelectorAll?.('a[href]') || [];
      for (const a of anchors) {
        if (a.closest?.('[data-ag-zh-ui="1"]')) continue;
        const href = a.getAttribute?.('href') || '';
        if (/^https?:\/\//i.test(href)) {
          pushUrl(href);
          if (out.length >= 20) break;
        }
      }
    } catch {}
    return out;
  }

  function collectCurrentMessages() {
    if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') {
      currentMessages = [];
      userNodes = [];
      return;
    }

    const entries = [];
    const seenEls = new Set();

    const addEls = (selector, role) => {
      let els = [];
      try {
        els = Array.from(document.querySelectorAll(selector));
      } catch {
        els = [];
      }
      for (const el of els) {
        if (!el || seenEls.has(el)) continue;
        if (el.closest?.('[data-ag-zh-ui="1"]')) continue;
        // 避免同时收录父级与子级 AI 容器造成重复条目
        let duplicateAncestor = false;
        if (role === 'assistant') {
          for (const prev of seenEls) {
            if (prev.contains?.(el) || el.contains?.(prev)) {
              duplicateAncestor = true;
              break;
            }
          }
        }
        if (duplicateAncestor) continue;
        seenEls.add(el);
        entries.push({ el, role });
      }
    };

    addEls(USER_MSG_SELECTOR, 'user');
    addEls(AI_MSG_SELECTOR, 'assistant');

    // 按 DOM 文档顺序排序
    if (entries.length > 1) {
      entries.sort((a, b) => {
        if (a.el === b.el) return 0;
        if (typeof a.el.compareDocumentPosition === 'function') {
          const pos = a.el.compareDocumentPosition(b.el);
          if (pos & 2) return 1; // DOCUMENT_POSITION_PRECEDING
          if (pos & 4) return -1; // DOCUMENT_POSITION_FOLLOWING
        }
        return 0;
      });
    }

    const hashCounts = new Map();
    const domItems = [];

    for (let i = 0; i < entries.length; i += 1) {
      const { el, role } = entries[i];
      const text = readElementText(el);
      const urls = extractUrlsFromElement(el, text);
      const attachments = extractAttachmentsFromElement(el, role);
      if (!text && urls.length === 0 && attachments.length === 0) continue;

      const baseHash = `${role === 'user' ? 'u' : 'a'}:${shortHash(text || urls.join(',') || attachments.map((a) => a.name).join(','))}`;
      const occ = (hashCounts.get(baseHash) || 0) + 1;
      hashCounts.set(baseHash, occ);
      const id = occ > 1 ? `${baseHash}:${occ}` : baseHash;

      domItems.push({
        id,
        role,
        text,
        urls,
        attachments,
        order: i,
        el,
        inDom: true,
        beforeCompact: false,
      });
    }

    const merged =
      typeof mergeCurrentConversationItems === 'function'
        ? mergeCurrentConversationItems(domItems, currentHistoryState.items)
        : domItems.map((it, idx) => ({ ...it, order: idx, userIndex: 0 }));

    let userIdx = 0;
    const users = [];
    for (let i = 0; i < merged.length; i += 1) {
      const it = merged[i];
      if (it.role === 'user') {
        it.userIndex = ++userIdx;
        users.push(it);
      } else {
        it.userIndex = 0;
      }
    }

    currentMessages = merged;
    userNodes = users;
    if (activeUserIndex >= userNodes.length) {
      activeUserIndex = Math.max(0, userNodes.length - 1);
    }
  }

  async function copyText(text) {
    const val = String(text ?? '');
    if (!val) return false;
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.clipboard?.writeText === 'function') {
        await navigator.clipboard.writeText(val);
        return true;
      }
    } catch {}
    let ta = null;
    try {
      ta = document.createElement('textarea');
      ta.value = val;
      ta.setAttribute('data-ag-zh-ui', '1');
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      ta.style.opacity = '0';
      document.body?.appendChild(ta);
      ta.select?.();
      return Boolean(document.execCommand?.('copy'));
    } catch {
      return false;
    } finally {
      try {
        ta?.remove?.();
      } catch {}
    }
  }

  function showToast(msg, preferModal = false) {
    const target = preferModal && modalOpen && modalToastEl ? modalToastEl : toastEl;
    if (!target) return;
    target.textContent = String(msg || '');
    target.classList?.add?.('is-visible');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastTimer = null;
      toastEl?.classList?.remove?.('is-visible');
      modalToastEl?.classList?.remove?.('is-visible');
    }, 2000);
  }

  function cancelPendingScrollSteps() {
    scrollToken += 1;
    if (scrollStepTimer) {
      clearTimeout(scrollStepTimer);
      scrollStepTimer = null;
    }
    if (scrollStepResolve) {
      const done = scrollStepResolve;
      scrollStepResolve = null;
      done();
    }
  }

  function hasActiveHighlights() {
    return (
      activeHighlightRanges.length > 0 ||
      activeHighlightTargetEls.length > 0 ||
      Boolean(activeHighlightCardEl)
    );
  }

  function clearKeywordHighlights() {
    if (keywordHighlightTimer) {
      clearTimeout(keywordHighlightTimer);
      keywordHighlightTimer = null;
    }
    if (hlFadeTimer) {
      clearTimeout(hlFadeTimer);
      hlFadeTimer = null;
    }
    if (hlSyncTimers.length > 0) {
      for (const timer of hlSyncTimers) {
        clearTimeout(timer);
      }
      hlSyncTimers = [];
    }
    activeHighlightRanges = [];
    activeHighlightTargetEls = [];
    activeHighlightCardEl = null;
    activeHighlightScroller = null;
    activeHighlightEl = null;
    activeHighlightQuery = '';
    try {
      if (typeof CSS !== 'undefined' && CSS?.highlights && typeof CSS.highlights.delete === 'function') {
        CSS.highlights.delete(KEYWORD_HL_NAME);
      }
    } catch {}
    if (hlLayerEl) {
      hlLayerEl.classList?.remove?.('is-fading');
      hlLayerEl.textContent = '';
    }
  }

  function ensureHighlightLayer() {
    if (hlLayerEl && hlLayerEl.isConnected !== false) return hlLayerEl;
    if (!document.body || typeof document.createElement !== 'function') return null;
    const existing = document.querySelector?.(`[${HL_LAYER_ATTR}="1"]`);
    if (existing) {
      hlLayerEl = existing;
      return hlLayerEl;
    }
    const layer = document.createElement('div');
    layer.setAttribute(HL_LAYER_ATTR, '1');
    layer.setAttribute('data-ag-zh-ui', '1');
    layer.setAttribute('translate', 'no');
    layer.style.position = 'fixed';
    layer.style.inset = '0';
    layer.style.pointerEvents = 'none';
    layer.style.zIndex = '2147483630';
    layer.style.overflow = 'hidden';
    document.body.appendChild(layer);
    hlLayerEl = layer;
    return hlLayerEl;
  }

  function renderHighlightOverlayRects() {
    if (!hasActiveHighlights()) {
      if (hlLayerEl) hlLayerEl.textContent = '';
      return;
    }
    const layer = ensureHighlightLayer();
    if (!layer || typeof document.createElement !== 'function') return;
    layer.textContent = '';

    const vw = Number(window.innerWidth) || 1280;
    const vh = Number(window.innerHeight) || 800;

    const intersectClip = (clip, targetEl) => {
      if (
        !targetEl ||
        targetEl.isConnected === false ||
        typeof targetEl.getBoundingClientRect !== 'function'
      ) {
        return clip;
      }
      try {
        const sr = targetEl.getBoundingClientRect();
        if (sr && Number(sr.width) > 0 && Number(sr.height) > 0) {
          return {
            left: Math.max(clip.left, Number(sr.left) || 0),
            top: Math.max(clip.top, Number(sr.top) || 0),
            right: Math.min(clip.right, Number(sr.right) || vw),
            bottom: Math.min(clip.bottom, Number(sr.bottom) || vh),
          };
        }
      } catch {}
      return clip;
    };

    const appendClippedRect = (rect, clip, className) => {
      if (!rect) return;
      const rw = Number(rect.width);
      const rh = Number(rect.height);
      if (!(rw >= 1) || !(rh >= 1)) return;
      const rLeft = Number(rect.left) || 0;
      const rTop = Number(rect.top) || 0;
      const rRight = Number.isFinite(Number(rect.right)) ? Number(rect.right) : rLeft + rw;
      const rBottom = Number.isFinite(Number(rect.bottom)) ? Number(rect.bottom) : rTop + rh;

      const left = Math.max(rLeft, clip.left);
      const top = Math.max(rTop, clip.top);
      const right = Math.min(rRight, clip.right);
      const bottom = Math.min(rBottom, clip.bottom);
      if (right - left < 1 || bottom - top < 1) return;

      const block = document.createElement('div');
      block.className = className;
      block.setAttribute('data-ag-zh-ui', '1');
      block.setAttribute('translate', 'no');
      block.style.left = `${left.toFixed(1)}px`;
      block.style.top = `${top.toFixed(1)}px`;
      block.style.width = `${(right - left).toFixed(1)}px`;
      block.style.height = `${(bottom - top).toFixed(1)}px`;
      layer.appendChild(block);
    };

    const baseClip = intersectClip(
      { left: 0, top: 0, right: vw, bottom: vh },
      activeHighlightScroller
    );

    // 1) 消息整块卡片高亮（仅裁剪在滚动容器与视口内，不受消息自身 overflow-hidden 影响）
    if (
      activeHighlightCardEl &&
      activeHighlightCardEl.isConnected !== false &&
      typeof activeHighlightCardEl.getBoundingClientRect === 'function'
    ) {
      try {
        appendClippedRect(
          activeHighlightCardEl.getBoundingClientRect(),
          baseClip,
          'ag-nav-hl-card-rect'
        );
      } catch {}
    }

    // 2) 目标元素高亮（URL <a>、非装饰 <img>、附件标签）
    for (const targetEl of activeHighlightTargetEls) {
      if (
        !targetEl ||
        targetEl.isConnected === false ||
        typeof targetEl.getBoundingClientRect !== 'function'
      ) {
        continue;
      }
      try {
        appendClippedRect(targetEl.getBoundingClientRect(), baseClip, 'ag-nav-hl-rect');
      } catch {}
    }

    // 3) 纯文本命中范围高亮（额外受 overflow-hidden/clip 的消息容器裁剪）
    if (activeHighlightRanges.length > 0) {
      let rangeClip = baseClip;
      if (activeHighlightEl && activeHighlightEl.isConnected !== false) {
        let isClipped = false;
        try {
          if (
            activeHighlightEl.classList?.contains?.('overflow-hidden') ||
            String(activeHighlightEl.className || '').includes('overflow-hidden')
          ) {
            isClipped = true;
          }
          if (typeof window.getComputedStyle === 'function') {
            const cs = window.getComputedStyle(activeHighlightEl);
            const ox = String(cs?.overflowX || cs?.overflow || '').toLowerCase();
            const oy = String(cs?.overflowY || cs?.overflow || '').toLowerCase();
            if (ox === 'hidden' || ox === 'clip' || oy === 'hidden' || oy === 'clip') {
              isClipped = true;
            }
          }
        } catch {}
        if (isClipped) {
          rangeClip = intersectClip(baseClip, activeHighlightEl);
        }
      }

      for (const range of activeHighlightRanges) {
        let rects = [];
        try {
          if (typeof range?.getClientRects === 'function') {
            rects = Array.from(range.getClientRects() || []);
          } else if (typeof range?.getBoundingClientRect === 'function') {
            const single = range.getBoundingClientRect();
            if (single) rects = [single];
          }
        } catch {
          rects = [];
        }
        for (const rect of rects) {
          appendClippedRect(rect, rangeClip, 'ag-nav-hl-rect');
        }
      }
    }
  }

  function escapeRegExpLocal(str) {
    return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function tokenizeQuerySimple(query) {
    const raw = String(query ?? '').trim();
    if (!raw) return [];
    const seen = new Set();
    const out = [];
    for (const part of raw.split(/\s+/)) {
      const t = part.trim().toLowerCase();
      if (!t || seen.has(t)) continue;
      seen.add(t);
      out.push(t);
    }
    return out;
  }

  function expandCollapsedUserMessageIfNeeded(el, firstRange) {
    if (!el || !firstRange || typeof el.getBoundingClientRect !== 'function') return false;
    const isUserMsg = Boolean(
      el.matches?.(USER_MSG_SELECTOR) ||
      (el.classList?.contains?.('overflow-hidden') && el.classList?.contains?.('cursor-pointer')) ||
      (String(el.className || '').includes('overflow-hidden') && String(el.className || '').includes('cursor-pointer'))
    );
    if (!isUserMsg) return false;
    const sh = Number(el.scrollHeight) || 0;
    const ch = Number(el.clientHeight) || 0;
    if (!(sh > ch + 4)) return false;
    try {
      const elRect = el.getBoundingClientRect();
      const rangeRect = firstRange.getBoundingClientRect?.();
      if (!elRect || !rangeRect) return false;
      const elBottom = Number(elRect.bottom);
      const rangeBottom = Number(rangeRect.bottom);
      if (Number.isFinite(elBottom) && Number.isFinite(rangeBottom) && rangeBottom > elBottom - 2) {
        el.click?.();
        return true;
      }
    } catch {}
    return false;
  }

  function extractKeywordRanges(el, query) {
    const tokens = tokenizeQuerySimple(query);
    const ranges = [];
    let firstRange = null;
    if (!el || tokens.length === 0) return { ranges, firstRange };

    try {
      if (
        typeof document.createTreeWalker === 'function' &&
        typeof document.createRange === 'function' &&
        typeof NodeFilter !== 'undefined'
      ) {
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        const segments = [];
        let fullText = '';
        let node;
        while ((node = walker.nextNode())) {
          if (node.parentElement?.closest?.('[data-ag-zh-ui="1"]')) continue;
          const text = String(node.nodeValue ?? '');
          if (!text) continue;
          const start = fullText.length;
          fullText += text;
          segments.push({ node, start, end: fullText.length });
        }

        const resolvePos = (charPos, isEnd) => {
          for (let i = 0; i < segments.length; i += 1) {
            const seg = segments[i];
            if (isEnd ? charPos > seg.start && charPos <= seg.end : charPos >= seg.start && charPos < seg.end) {
              return { node: seg.node, offset: charPos - seg.start };
            }
          }
          return null;
        };

        if (fullText && segments.length > 0) {
          const sortedTokens = [...tokens].sort((a, b) => b.length - a.length);
          const spans = [];
          for (const tk of sortedTokens) {
            if (!tk || spans.length >= MAX_HIGHLIGHT_RANGES) continue;
            const re = new RegExp(escapeRegExpLocal(tk), 'gi');
            let match;
            while ((match = re.exec(fullText)) !== null && spans.length < MAX_HIGHLIGHT_RANGES) {
              if (!match[0]) {
                re.lastIndex += 1;
                continue;
              }
              const s = match.index;
              const e = s + match[0].length;
              if (!spans.some((prev) => s < prev.end && e > prev.start)) {
                spans.push({ start: s, end: e });
              }
            }
          }

          spans.sort((a, b) => a.start - b.start || a.end - b.end);
          for (const sp of spans) {
            if (ranges.length >= MAX_HIGHLIGHT_RANGES) break;
            const startPos = resolvePos(sp.start, false);
            const endPos = resolvePos(sp.end, true);
            if (!startPos || !endPos) continue;
            const range = document.createRange();
            range.setStart(startPos.node, startPos.offset);
            range.setEnd(endPos.node, endPos.offset);
            ranges.push(range);
            if (!firstRange) firstRange = range;
          }
        }
      }
    } catch {}

    return { ranges, firstRange };
  }

  function applyNativeHighlightRanges(ranges) {
    try {
      if (
        typeof CSS !== 'undefined' &&
        CSS?.highlights &&
        typeof CSS.highlights.set === 'function' &&
        typeof Highlight === 'function'
      ) {
        CSS.highlights.set(KEYWORD_HL_NAME, new Highlight(...ranges));
      }
    } catch {}
  }

  function findHighlightTargetElements(el, query, focusFilter = 'all') {
    if (!el || typeof el.querySelectorAll !== 'function') return [];
    const tokens = tokenizeQuerySimple(query);
    const MAX_TARGETS = 10;
    const isUserMsg = Boolean(el.matches?.(USER_MSG_SELECTOR));
    const roots = [{ root: el, isParentScope: false }];
    if (isUserMsg) {
      const safeParent = getSafeUserTurnParent(el);
      if (safeParent) roots.push({ root: safeParent, isParentScope: true });
    }
    const seen = new Set();
    const targets = [];
    const addTarget = (node) => {
      if (!node || seen.has(node) || targets.length >= MAX_TARGETS) return;
      seen.add(node);
      targets.push(node);
    };
    const shouldSkip = (node, rootObj) => {
      if (!node || node.closest?.('[data-ag-zh-ui="1"]')) return true;
      if (rootObj.isParentScope && (el.contains?.(node) || isInsideOtherMessage(node, el, rootObj.root))) {
        return true;
      }
      return false;
    };
    const badgeSelector =
      '[data-testid*="attachment"], [data-testid*="file-title"], [data-testid*="upload"], .file-pill, [data-file-name], [data-file-uri]';

    if (tokens.length > 0) {
      for (const rootObj of roots) {
        if (targets.length >= MAX_TARGETS) break;
        try {
          const anchors = rootObj.root.querySelectorAll('a[href]') || [];
          for (const a of anchors) {
            if (targets.length >= MAX_TARGETS) break;
            if (shouldSkip(a, rootObj)) continue;
            const hay = `${String(a.getAttribute?.('href') || '')} ${readElementText(a)}`.toLowerCase();
            if (tokens.some((tk) => hay.includes(tk))) addTarget(a);
          }
        } catch {}
        try {
          const imgs = rootObj.root.querySelectorAll('img') || [];
          for (const img of imgs) {
            if (targets.length >= MAX_TARGETS) break;
            if (shouldSkip(img, rootObj) || isDecorativeIconImg(img)) continue;
            const hay = [
              img.getAttribute?.('alt') || '',
              img.getAttribute?.('src') || '',
              img.getAttribute?.('data-file-name') || '',
              img.getAttribute?.('title') || '',
            ]
              .join(' ')
              .toLowerCase();
            if (tokens.some((tk) => hay.includes(tk))) addTarget(img);
          }
        } catch {}
        try {
          const badges = rootObj.root.querySelectorAll(badgeSelector) || [];
          for (const b of badges) {
            if (targets.length >= MAX_TARGETS) break;
            if (shouldSkip(b, rootObj)) continue;
            const hay = [
              b.getAttribute?.('data-file-name') || '',
              b.getAttribute?.('title') || '',
              readElementText(b),
            ]
              .join(' ')
              .toLowerCase();
            if (tokens.some((tk) => hay.includes(tk))) addTarget(b);
          }
        } catch {}
      }
      return targets;
    }

    if (focusFilter === 'url') {
      try {
        const anchors = el.querySelectorAll('a[href]') || [];
        for (const a of anchors) {
          if (targets.length >= MAX_TARGETS) break;
          if (a.closest?.('[data-ag-zh-ui="1"]')) continue;
          addTarget(a);
        }
      } catch {}
      return targets;
    }

    if (focusFilter === 'media') {
      for (const rootObj of roots) {
        if (targets.length >= MAX_TARGETS) break;
        try {
          const imgs = rootObj.root.querySelectorAll('img') || [];
          for (const img of imgs) {
            if (targets.length >= MAX_TARGETS) break;
            if (shouldSkip(img, rootObj) || isDecorativeIconImg(img)) continue;
            addTarget(img);
          }
        } catch {}
        try {
          const badges = rootObj.root.querySelectorAll(badgeSelector) || [];
          for (const b of badges) {
            if (targets.length >= MAX_TARGETS) break;
            if (shouldSkip(b, rootObj)) continue;
            addTarget(b);
          }
        } catch {}
      }
    }
    return targets;
  }

  function scheduleHighlightTimers(durationMs) {
    for (const delay of [50, 160, 350, 650, 1000]) {
      const timer = setTimeout(() => {
        hlSyncTimers = hlSyncTimers.filter((t) => t !== timer);
        if (!mounted || !hasActiveHighlights()) return;
        if (activeHighlightRanges.length > 0) {
          const hasDisconnected = activeHighlightRanges.some(
            (r) => r?.startContainer?.isConnected === false
          );
          if (hasDisconnected && activeHighlightEl?.isConnected) {
            const refreshed = extractKeywordRanges(activeHighlightEl, activeHighlightQuery);
            if (refreshed.ranges.length > 0) {
              activeHighlightRanges = refreshed.ranges;
              applyNativeHighlightRanges(refreshed.ranges);
            }
          }
        }
        renderHighlightOverlayRects();
      }, delay);
      hlSyncTimers.push(timer);
    }
    const fadeDelay = Math.max(0, durationMs - HL_FADE_MS);
    hlFadeTimer = setTimeout(() => {
      hlFadeTimer = null;
      hlLayerEl?.classList?.add?.('is-fading');
    }, fadeDelay);
    keywordHighlightTimer = setTimeout(() => {
      clearKeywordHighlights();
    }, durationMs);
  }

  function scrollTargetToCenter(target, fallbackEl, { instant = false } = {}) {
    try {
      if (target && typeof target.getBoundingClientRect === 'function') {
        const rect = target.getBoundingClientRect();
        if (rect && (rect.height > 0 || rect.width > 0)) {
          const vh = Number(window.innerHeight) || 800;
          const anchor = fallbackEl || (target.nodeType === 1 ? target : null);
          const scroller = findChatScrollContainer(anchor);
          if (scroller && typeof scroller.getBoundingClientRect === 'function') {
            const sr = scroller.getBoundingClientRect();
            const targetCenter = sr.top + sr.height / 2;
            const delta = rect.top + rect.height / 2 - targetCenter;
            const nextTop = Math.max(0, (Number(scroller.scrollTop) || 0) + delta);
            const useInstant = instant === true || Math.abs(delta) > 900;
            if (typeof scroller.scrollTo === 'function') {
              try {
                scroller.scrollTo({ top: nextTop, behavior: useInstant ? 'instant' : 'smooth' });
              } catch {
                scroller.scrollTop = nextTop;
              }
            } else {
              scroller.scrollTop = nextTop;
            }
            return true;
          }
          const deltaWin = rect.top - vh / 2;
          if (typeof window.scrollTo === 'function' && Math.abs(deltaWin) > 10) {
            const nextWinTop = Math.max(0, (Number(window.scrollY) || 0) + deltaWin);
            const useInstant = instant === true || Math.abs(deltaWin) > 900;
            try {
              window.scrollTo({ top: nextWinTop, behavior: useInstant ? 'instant' : 'smooth' });
            } catch {
              window.scrollTo(0, nextWinTop);
            }
            return true;
          }
        }
      }
    } catch {}
    try {
      const scrollNode =
        target?.nodeType === 1 ? target : target?.startContainer?.parentElement || fallbackEl;
      scrollNode?.scrollIntoView?.({ behavior: instant ? 'instant' : 'smooth', block: 'center' });
      return true;
    } catch {
      try {
        fallbackEl?.scrollIntoView?.();
        return true;
      } catch {
        return false;
      }
    }
  }

  function highlightMatchedKeywordsInElement(el, query, { instant = false } = {}) {
    clearKeywordHighlights();
    const tokens = tokenizeQuerySimple(query);
    if (!el || tokens.length === 0) return { count: 0, firstRange: null };

    activeHighlightEl = el;
    activeHighlightQuery = query;

    let { ranges, firstRange } = extractKeywordRanges(el, query);

    if (firstRange) {
      const expanded = expandCollapsedUserMessageIfNeeded(el, firstRange);
      if (expanded && firstRange.startContainer?.isConnected === false) {
        ({ ranges, firstRange } = extractKeywordRanges(el, query));
      }
    }

    if (firstRange) {
      scrollTargetToCenter(firstRange, el, { instant });
    }

    if (ranges.length > 0) {
      activeHighlightRanges = ranges;
      activeHighlightScroller = findChatScrollContainer(el);
      applyNativeHighlightRanges(ranges);
      renderHighlightOverlayRects();
      scheduleHighlightTimers(KEYWORD_HL_DURATION_MS);
    } else {
      activeHighlightEl = null;
      activeHighlightQuery = '';
    }

    return { count: ranges.length, firstRange };
  }

  function clearFlash() {
    if (flashTimer) {
      clearTimeout(flashTimer);
      flashTimer = null;
    }
    if (flashTargetEl) {
      try {
        flashTargetEl.removeAttribute?.(FLASH_ATTR);
      } catch {}
      flashTargetEl = null;
    }
  }

  function flashElement(el) {
    clearFlash();
    if (!el) return;
    flashTargetEl = el;
    try {
      el.setAttribute?.(FLASH_ATTR, '1');
    } catch {}
    flashTimer = setTimeout(() => {
      clearFlash();
    }, FLASH_DURATION_MS);
  }

  function findChatScrollContainer(anchorEl) {
    const isScrollable = (el) => {
      if (!el || el.nodeType !== 1) return false;
      const sh = Number(el.scrollHeight) || 0;
      const ch = Number(el.clientHeight) || 0;
      if (sh <= ch + 16) return false;
      if (typeof window.getComputedStyle === 'function') {
        try {
          const cs = window.getComputedStyle(el);
          const oy = String(cs?.overflowY || cs?.overflow || '').toLowerCase();
          return oy === 'auto' || oy === 'scroll' || oy === 'overlay';
        } catch {}
      }
      return true;
    };

    try {
      let cur = anchorEl?.parentElement || null;
      while (cur) {
        if (isScrollable(cur)) return cur;
        cur = cur.parentElement;
      }
    } catch {}

    try {
      const candidates = [
        document.querySelector?.('[data-testid="conversation-view"]'),
        ...currentMessages.filter((m) => m.el && m.el.isConnected).slice(0, 3).map((m) => m.el),
      ].filter(Boolean);
      for (const node of candidates) {
        let cur = node;
        while (cur) {
          if (isScrollable(cur)) return cur;
          cur = cur.parentElement;
        }
      }
    } catch {}
    return null;
  }

  function locateElementWithHighlight(el, query, { instant = false, focusFilter = 'all' } = {}) {
    if (!el) return false;
    const hl =
      query && String(query).trim()
        ? highlightMatchedKeywordsInElement(el, query, { instant })
        : { count: 0, firstRange: null };
    if (!hl.firstRange) {
      clearKeywordHighlights();
      const targetEls = findHighlightTargetElements(el, query, focusFilter);
      activeHighlightEl = el;
      activeHighlightCardEl = el;
      activeHighlightTargetEls = targetEls;
      activeHighlightScroller = findChatScrollContainer(el);
      scrollTargetToCenter(targetEls[0] || el, el, { instant });
      renderHighlightOverlayRects();
      scheduleHighlightTimers(CARD_HL_DURATION_MS);
    }
    flashElement(el);
    return true;
  }

  function normalizeComparableLocal(text) {
    if (typeof normalizeComparableText === 'function') {
      return normalizeComparableText(text);
    }
    return String(text ?? '')
      .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/```[^\n]*\n?/g, ' ')
      .replace(/`+/g, '')
      .replace(/\*\*|__|~~/g, '')
      .replace(/^\s*(?:#{1,6}\s+|>\s*|[-*+]\s+|\d+[.)]\s+)/gm, '')
      .replace(/[\p{P}\p{S}]+/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  }

  function isNormPrefixOrContained(a, b) {
    if (!a || !b) return false;
    if (a === b) return true;
    if (a.length >= 48 && b.length >= 48 && a.slice(0, 48) === b.slice(0, 48)) return true;
    const shorter = a.length <= b.length ? a : b;
    const longer = a.length <= b.length ? b : a;
    return shorter.length >= 16 && longer.includes(shorter);
  }

  function computeBigramSimilarity(a, b) {
    if (!a || !b) return 0;
    if (a === b) return 1;
    if (a.length < 2 || b.length < 2) {
      return a.includes(b) || b.includes(a) ? 0.5 : 0;
    }
    const setA = new Set();
    for (let i = 0; i <= a.length - 2; i += 1) setA.add(a.slice(i, i + 2));
    const setB = new Set();
    for (let i = 0; i <= b.length - 2; i += 1) setB.add(b.slice(i, i + 2));
    let hits = 0;
    for (const g of setA) {
      if (setB.has(g)) hits += 1;
    }
    const union = setA.size + setB.size - hits;
    return union > 0 ? hits / union : 0;
  }

  function findConnectedItemMatch(targetItem, query = '') {
    if (!targetItem) return null;
    if (targetItem.el && targetItem.el.isConnected !== false) {
      return targetItem;
    }
    collectCurrentMessages();
    const byId = currentMessages.find((m) => m.id === targetItem.id && m.el && m.el.isConnected !== false);
    if (byId) return byId;

    const connectedSameRole = currentMessages.filter(
      (m) => m.el && m.el.isConnected !== false && m.role === targetItem.role
    );
    if (connectedSameRole.length === 0) return null;

    const targetNorm = normalizeComparableLocal(targetItem.text);
    const targetCompact = targetNorm.replace(/\s+/g, '');
    if (targetNorm) {
      const exact = connectedSameRole.find((m) => normalizeComparableLocal(m.text) === targetNorm);
      if (exact) return exact;
      const loose = connectedSameRole.find((m) => {
        const mNorm = normalizeComparableLocal(m.text);
        if (isNormPrefixOrContained(mNorm, targetNorm)) return true;
        return isNormPrefixOrContained(mNorm.replace(/\s+/g, ''), targetCompact);
      });
      if (loose) return loose;
    }

    if (!targetNorm && Array.isArray(targetItem.attachments) && targetItem.attachments.length > 0) {
      const pureAttCandidates = connectedSameRole.filter(
        (m) =>
          !normalizeComparableLocal(m.text) &&
          Array.isArray(m.attachments) &&
          m.attachments.length > 0
      );
      if (pureAttCandidates.length > 0) {
        const toAttNameSet = (atts) => {
          const s = new Set();
          for (const a of atts) {
            const raw = typeof a === 'string' ? a : a?.name;
            const norm = String(raw ?? '').toLowerCase().replace(/\s+/g, '');
            if (norm) s.add(norm);
          }
          return s;
        };
        const targetNames = toAttNameSet(targetItem.attachments);
        if (targetNames.size > 0) {
          let bestCand = null;
          let bestOverlap = 0;
          for (const cand of pureAttCandidates) {
            const candNames = toAttNameSet(cand.attachments);
            let overlap = 0;
            for (const n of targetNames) {
              if (candNames.has(n)) overlap += 1;
            }
            if (overlap > bestOverlap) {
              bestOverlap = overlap;
              bestCand = cand;
            }
          }
          if (bestCand && bestOverlap > 0) return bestCand;
        }
      }
    }

    // 兜底：仅保留高相似度 Markdown/DOM 格式差异匹配（>= 0.55），杜绝误跳无关消息
    if (targetCompact.length >= 16) {
      const tokens = tokenizeQuerySimple(query);
      let bestMatch = null;
      let bestHasAll = false;
      let bestSim = -1;
      for (const m of connectedSameRole) {
        const mNorm = normalizeComparableLocal(m.text);
        const mCompact = mNorm.replace(/\s+/g, '');
        if (!mCompact) continue;
        const sim = computeBigramSimilarity(mCompact, targetCompact);
        if (sim < 0.55) continue;
        let hasAll = false;
        if (tokens.length > 0) {
          const rawLower = String(m.text ?? '').toLowerCase();
          hasAll = tokens.every((tk) => {
            if (rawLower.includes(tk)) return true;
            const tkNorm = normalizeComparableLocal(tk);
            return Boolean(tkNorm) && mNorm.includes(tkNorm);
          });
        }
        const isBetter =
          !bestMatch ||
          (hasAll && !bestHasAll) ||
          (hasAll === bestHasAll && sim > bestSim);
        if (isBetter) {
          bestMatch = m;
          bestHasAll = hasAll;
          bestSim = sim;
        }
      }
      if (bestMatch) return bestMatch;
    }
    return null;
  }

  function locateItem(item, query = '', opts = {}) {
    const matched = findConnectedItemMatch(item, query);
    if (!matched?.el) return false;
    return locateElementWithHighlight(matched.el, query, opts);
  }

  function waitScrollStep(ms) {
    return new Promise((resolve) => {
      if (scrollStepTimer) clearTimeout(scrollStepTimer);
      if (scrollStepResolve) {
        const prev = scrollStepResolve;
        scrollStepResolve = null;
        prev();
      }
      scrollStepResolve = resolve;
      scrollStepTimer = setTimeout(() => {
        scrollStepTimer = null;
        if (scrollStepResolve === resolve) {
          scrollStepResolve = null;
        }
        resolve();
      }, ms);
    });
  }

  function isLoadOlderButtonUsable(btn) {
    if (!btn || btn.isConnected === false) return false;
    if (btn.closest?.('[data-ag-zh-ui="1"]')) return false;
    if (btn.disabled === true) return false;
    if (typeof btn.hasAttribute === 'function' && btn.hasAttribute('disabled')) return false;
    if (typeof btn.getAttribute === 'function') {
      if (btn.getAttribute('disabled') !== null) return false;
      const ariaDisabled = String(btn.getAttribute('aria-disabled') || '').toLowerCase();
      if (ariaDisabled === 'true') return false;
    }
    return true;
  }

  function queryRawLoadOlderButton(scroller) {
    try {
      const roots = [
        scroller,
        document.querySelector?.('[data-testid="conversation-view"]'),
      ].filter(Boolean);
      for (const root of roots) {
        if (typeof root.querySelectorAll === 'function') {
          const btns = root.querySelectorAll(LOAD_OLDER_BTN_SELECTOR) || [];
          for (const btn of btns) {
            if (btn && btn.isConnected !== false && !btn.closest?.('[data-ag-zh-ui="1"]')) return btn;
          }
        } else if (typeof root.querySelector === 'function') {
          const btn = root.querySelector(LOAD_OLDER_BTN_SELECTOR);
          if (btn && btn.isConnected !== false && !btn.closest?.('[data-ag-zh-ui="1"]')) return btn;
        }
      }
      if (typeof document.querySelectorAll === 'function') {
        const allBtns = document.querySelectorAll(LOAD_OLDER_BTN_SELECTOR) || [];
        for (const btn of allBtns) {
          if (btn && btn.isConnected !== false && !btn.closest?.('[data-ag-zh-ui="1"]')) return btn;
        }
      } else if (typeof document.querySelector === 'function') {
        const fallback = document.querySelector(LOAD_OLDER_BTN_SELECTOR);
        if (fallback && fallback.isConnected !== false && !fallback.closest?.('[data-ag-zh-ui="1"]')) return fallback;
      }
    } catch {}
    return null;
  }

  function findLoadOlderMessagesButton(scroller) {
    const btn = queryRawLoadOlderButton(scroller);
    return isLoadOlderButtonUsable(btn) ? btn : null;
  }

  function getLoadOlderDomSignature(btn) {
    let count = 0;
    try {
      const view = document.querySelector?.('[data-testid="conversation-view"]') || document.body;
      if (view && typeof view.querySelectorAll === 'function') {
        count =
          (view.querySelectorAll(USER_MSG_SELECTOR)?.length || 0) +
          (view.querySelectorAll(AI_MSG_SELECTOR)?.length || 0);
      }
    } catch {}
    const label = String(btn?.getAttribute?.('aria-label') || '');
    return { count, label };
  }

  async function locateItemWithScrollAndFallback(item, query = '', { focusFilter = 'all' } = {}) {
    if (!item) return false;
    cancelPendingScrollSteps();
    const myToken = scrollToken;
    const convAtStart = resolveConversationId();

    // 1) 若已在 DOM 中，立刻关闭浮层并滚动到关键词 + 双保险高亮
    const direct = findConnectedItemMatch(item, query);
    if (direct?.el) {
      closeSearch();
      locateElementWithHighlight(direct.el, query, { focusFilter });
      return true;
    }

    // 2) 未在 DOM 中：保持浮层打开不闪屏，标记定位中并尝试自动点击「加载更早的消息」或步进滚动
    locatingItemId = item.id;
    if (modalOpen && activeTab === 'current') {
      renderModalResults();
    }
    const scroller = findChatScrollContainer(null);
    const savedScrollTop = scroller ? Number(scroller.scrollTop) || 0 : null;
    let foundEl = null;
    let cancelled = false;

    try {
      let loadBtn = findLoadOlderMessagesButton(scroller);
      if (loadBtn) {
        let noChangeClicks = 0;
        for (let clickIdx = 0; clickIdx < MAX_LOAD_OLDER_CLICKS; clickIdx += 1) {
          if (!mounted || myToken !== scrollToken || resolveConversationId() !== convAtStart) {
            cancelled = true;
            return false;
          }
          loadBtn = findLoadOlderMessagesButton(scroller);
          if (!loadBtn) {
            const rawBtn = queryRawLoadOlderButton(scroller);
            if (!rawBtn) break;
            for (let slice = 0; slice < 4; slice += 1) {
              await waitScrollStep(LOAD_OLDER_POLL_SLICE_MS);
              if (!mounted || myToken !== scrollToken || resolveConversationId() !== convAtStart) {
                cancelled = true;
                return false;
              }
              const found = findConnectedItemMatch(item, query);
              if (found?.el) {
                foundEl = found.el;
                break;
              }
              loadBtn = findLoadOlderMessagesButton(scroller);
              if (loadBtn) break;
              if (!queryRawLoadOlderButton(scroller)) break;
            }
            if (foundEl) break;
            if (!loadBtn) break;
          }
          const prevSig = getLoadOlderDomSignature(loadBtn);
          try {
            loadBtn.click?.();
          } catch {}
          let changed = false;
          for (let slice = 0; slice < 4; slice += 1) {
            await waitScrollStep(LOAD_OLDER_POLL_SLICE_MS);
            if (!mounted || myToken !== scrollToken || resolveConversationId() !== convAtStart) {
              cancelled = true;
              return false;
            }
            const found = findConnectedItemMatch(item, query);
            if (found?.el) {
              foundEl = found.el;
              break;
            }
            const rawBtn = queryRawLoadOlderButton(scroller);
            const curSig = getLoadOlderDomSignature(rawBtn);
            if (!rawBtn || curSig.count !== prevSig.count || curSig.label !== prevSig.label) {
              changed = true;
              break;
            }
          }
          if (foundEl) break;
          if (!changed) {
            noChangeClicks += 1;
            if (noChangeClicks >= 2) break;
          } else {
            noChangeClicks = 0;
          }
        }
      } else if (scroller && Number(scroller.scrollTop) > 0) {
        for (let step = 0; step < MAX_SCROLL_STEPS; step += 1) {
          if (!mounted || myToken !== scrollToken || resolveConversationId() !== convAtStart) {
            cancelled = true;
            return false;
          }
          const curTop = Number(scroller.scrollTop) || 0;
          if (curTop <= 0) break;
          const stepSize = Math.max((Number(scroller.clientHeight) || 600) * 0.85, 600);
          const nextTop = Math.max(0, curTop - stepSize);
          scroller.scrollTop = nextTop;
          await waitScrollStep(SCROLL_STEP_WAIT_MS);
          if (!mounted || myToken !== scrollToken || resolveConversationId() !== convAtStart) {
            cancelled = true;
            return false;
          }
          const found = findConnectedItemMatch(item, query);
          if (found?.el) {
            foundEl = found.el;
            break;
          }
          if (nextTop === 0) break;
        }
      }

      if (!mounted || myToken !== scrollToken || resolveConversationId() !== convAtStart) {
        cancelled = true;
        return false;
      }
    } finally {
      if (myToken === scrollToken) {
        locatingItemId = null;
      }
    }

    if (cancelled) return false;

    if (foundEl) {
      closeSearch();
      locateElementWithHighlight(foundEl, query, { instant: true, focusFilter });
      return true;
    }

    // 3) 加载完毕仍不在 DOM（已被折叠）：恢复滚动位置，保持弹窗打开原地展开全文并提示
    if (scroller && savedScrollTop !== null) {
      scroller.scrollTop = savedScrollTop;
    }
    if (!modalOpen) {
      searchQuery = '';
      activeFilter = 'all';
      onlyStarred = false;
      openSearch('current');
      if (modalInput) modalInput.value = '';
      renderFilters();
      renderModalResults();
    }
    expandedItemId = item.id;
    const visIdx = visibleResults.findIndex((r) => r.id === item.id);
    if (visIdx >= renderedLimit) {
      renderedLimit = visIdx + PAGE_SIZE;
    }
    if (visIdx >= 0) {
      selectedIdx = visIdx;
    }
    renderModalResults();
    const targetCard = resultsEl?.children?.[selectedIdx];
    targetCard?.scrollIntoView?.({ block: 'nearest' });
    showToast(getTextLabels().toastExpandedCollapsed, true);
    return true;
  }

  function computeActiveUserIndex() {
    if (userNodes.length === 0) return 0;
    const vh = Number(window.innerHeight) || 800;
    const targetY = vh * 0.38;
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < userNodes.length; i += 1) {
      const el = userNodes[i].el;
      if (!el || typeof el.getBoundingClientRect !== 'function') continue;
      const rect = el.getBoundingClientRect();
      const center = rect.top + rect.height / 2;
      const dist = Math.abs(center - targetY);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  function getRailCss() {
    return `
      :host {
        all: initial;
        font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif;
      }
      .nav-rail {
        position: fixed;
        right: 10px;
        top: 50%;
        transform: translateY(-50%) translateX(4px);
        width: 24px;
        max-height: 62vh;
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 6px;
        padding: 6px 0;
        border-radius: 0;
        border: none;
        background: transparent;
        backdrop-filter: none;
        -webkit-backdrop-filter: none;
        box-shadow: none;
        box-sizing: border-box;
        z-index: 2147483635;
        user-select: none;
        opacity: 0;
        pointer-events: none;
        transition: opacity 0.2s ease, transform 0.22s cubic-bezier(0.32, 0.72, 0, 1);
      }
      .nav-rail.is-revealed {
        opacity: 1;
        pointer-events: auto;
        transform: translateY(-50%) translateX(0);
      }
      .nav-rail.is-hidden {
        opacity: 0 !important;
        pointer-events: none !important;
        transform: translateY(-50%) translateX(6px);
      }
      .nav-search-btn {
        display: none;
        width: 22px;
        height: 22px;
        border-radius: 9999px;
        border: none;
        background: transparent;
        color: rgba(100, 116, 139, 0.72);
        align-items: center;
        justify-content: center;
        cursor: pointer;
        padding: 0;
        box-shadow: none;
        transition: background 0.16s ease, color 0.16s ease, transform 0.16s ease;
        flex-shrink: 0;
      }
      .nav-rail.needs-fallback-search .nav-search-btn {
        display: inline-flex;
      }
      .nav-search-btn:hover {
        transform: scale(1.08);
        background: rgba(15, 23, 42, 0.08);
        color: #0A7AFF;
      }
      .nav-rail.is-dark .nav-search-btn {
        color: rgba(203, 213, 225, 0.72);
      }
      .nav-rail.is-dark .nav-search-btn:hover {
        background: rgba(255, 255, 255, 0.14);
        color: #64D2FF;
      }
      .nav-ticks {
        width: 24px;
        max-height: calc(62vh - 32px);
        overflow-y: auto;
        overflow-x: visible;
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 6px;
        padding: 2px 0;
        scrollbar-width: none;
      }
      .nav-ticks::-webkit-scrollbar {
        display: none;
      }
      .nav-tick {
        position: relative;
        width: 24px;
        height: 10px;
        border: none;
        background: transparent;
        padding: 0;
        display: flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        flex-shrink: 0;
      }
      .nav-tick-bar {
        display: block;
        width: 8px;
        height: 2.5px;
        border-radius: 9999px;
        background: rgba(100, 116, 139, 0.42);
        transition: width 0.2s cubic-bezier(0.32, 0.72, 0, 1), height 0.2s ease, background 0.18s ease, opacity 0.18s ease, box-shadow 0.2s ease;
      }
      .nav-rail.is-dark .nav-tick-bar {
        background: rgba(203, 213, 225, 0.36);
      }
      .nav-tick.is-archived .nav-tick-bar {
        opacity: 0.45;
      }
      .nav-tick:hover .nav-tick-bar {
        width: 14px;
        opacity: 1;
        background: rgba(10, 122, 255, 0.80);
      }
      .nav-rail.is-dark .nav-tick:hover .nav-tick-bar {
        opacity: 1;
        background: rgba(100, 210, 255, 0.88);
      }
      .nav-tick.is-active .nav-tick-bar {
        width: 16px;
        height: 3.5px;
        opacity: 1;
        background: #0A7AFF;
        box-shadow: 0 0 0 2.5px rgba(10, 122, 255, 0.18);
      }
      .nav-rail.is-dark .nav-tick.is-active .nav-tick-bar {
        opacity: 1;
        background: #64D2FF;
        box-shadow: 0 0 0 2.5px rgba(100, 210, 255, 0.22);
      }
      .nav-tick.is-starred .nav-tick-bar {
        background: #F59E0B;
        box-shadow: 0 0 0 2px rgba(245, 158, 11, 0.24);
      }
      .nav-tick.is-starred.is-active .nav-tick-bar {
        background: #F59E0B;
        box-shadow: 0 0 0 2.5px rgba(245, 158, 11, 0.34);
      }
      .nav-preview {
        position: fixed;
        right: 40px;
        top: 50%;
        width: 248px;
        padding: 10px 12px;
        border-radius: 14px;
        border: 1px solid rgba(134, 142, 154, 0.32);
        background: linear-gradient(160deg, rgba(255, 255, 255, 0.76) 0%, rgba(248, 250, 253, 0.54) 100%);
        backdrop-filter: blur(18px) saturate(190%);
        -webkit-backdrop-filter: blur(18px) saturate(190%);
        box-shadow: 0 16px 38px -10px rgba(15, 23, 42, 0.20), inset 0 1px 1.2px rgba(255, 255, 255, 0.94);
        color: rgba(24, 28, 34, 0.92);
        pointer-events: none;
        opacity: 0;
        transform: translateY(-50%) translateX(6px) scale(0.97);
        transition: opacity 0.15s ease, transform 0.18s cubic-bezier(0.32, 0.72, 0, 1);
        z-index: 2147483636;
        box-sizing: border-box;
      }
      .nav-preview.is-visible {
        opacity: 1;
        transform: translateY(-50%) translateX(0) scale(1);
      }
      .nav-preview.is-dark {
        border-color: rgba(186, 194, 206, 0.28);
        background: linear-gradient(160deg, rgba(36, 40, 48, 0.74) 0%, rgba(22, 26, 34, 0.62) 100%);
        box-shadow: 0 18px 40px -10px rgba(0, 0, 0, 0.58), inset 0 1px 1px rgba(255, 255, 255, 0.22);
        color: rgba(248, 250, 252, 0.94);
      }
      .nav-preview-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        margin-bottom: 4px;
        font-size: 11px;
        font-weight: 600;
        color: #0A7AFF;
      }
      .nav-preview.is-dark .nav-preview-head {
        color: #64D2FF;
      }
      .nav-preview-star {
        color: #F59E0B;
        font-size: 11px;
        font-weight: 600;
      }
      .nav-preview-text {
        font-size: 12px;
        line-height: 1.45;
        display: -webkit-box;
        -webkit-line-clamp: 2;
        -webkit-box-orient: vertical;
        overflow: hidden;
        word-break: break-word;
      }
      .nav-preview-meta {
        margin-top: 6px;
        display: flex;
        gap: 6px;
        flex-wrap: wrap;
      }
      .nav-mini-badge {
        font-size: 10.5px;
        padding: 1px 6px;
        border-radius: 9999px;
        background: rgba(10, 122, 255, 0.10);
        color: #0A7AFF;
      }
      .nav-preview.is-dark .nav-mini-badge {
        background: rgba(100, 210, 255, 0.16);
        color: #64D2FF;
      }
      .nav-toast {
        position: fixed;
        right: 44px;
        bottom: 58px;
        padding: 6px 12px;
        border-radius: 9999px;
        font-size: 12px;
        font-weight: 500;
        color: #fff;
        background: rgba(15, 23, 42, 0.86);
        backdrop-filter: blur(12px);
        -webkit-backdrop-filter: blur(12px);
        box-shadow: 0 8px 24px -6px rgba(15, 23, 42, 0.35);
        opacity: 0;
        transform: translateY(6px);
        pointer-events: none;
        transition: opacity 0.18s ease, transform 0.2s ease;
        z-index: 2147483645;
      }
      .nav-toast.is-visible {
        opacity: 1;
        transform: translateY(0);
      }
    `;
  }

  function getModalCss() {
    return `
      :host {
        all: initial;
        font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif;
      }
      .nav-modal-wrap {
        position: fixed;
        inset: 0;
        z-index: 2147483644;
        display: none;
        align-items: flex-start;
        justify-content: center;
        padding-top: min(11vh, 96px);
        box-sizing: border-box;
      }
      .nav-modal-wrap.is-open {
        display: flex;
      }
      .nav-backdrop {
        position: fixed;
        inset: 0;
        background: rgba(15, 23, 42, 0.22);
        backdrop-filter: blur(6px);
        -webkit-backdrop-filter: blur(6px);
      }
      .nav-modal-wrap.is-dark .nav-backdrop {
        background: rgba(0, 0, 0, 0.44);
      }
      .nav-panel {
        position: relative;
        width: min(620px, 92vw);
        max-height: 72vh;
        display: flex;
        flex-direction: column;
        border-radius: 20px;
        border: 1px solid rgba(134, 142, 154, 0.36);
        background: linear-gradient(160deg, rgba(255, 255, 255, 0.84) 0%, rgba(246, 248, 252, 0.72) 100%);
        backdrop-filter: blur(26px) saturate(195%);
        -webkit-backdrop-filter: blur(26px) saturate(195%);
        box-shadow: 0 28px 68px -16px rgba(15, 23, 42, 0.28), 0 4px 14px rgba(15, 23, 42, 0.08), inset 0 1.2px 1.6px rgba(255, 255, 255, 0.96);
        color: rgba(20, 24, 30, 0.94);
        overflow: hidden;
        box-sizing: border-box;
      }
      .nav-modal-wrap.is-dark .nav-panel {
        border-color: rgba(186, 194, 206, 0.30);
        background: linear-gradient(160deg, rgba(34, 38, 46, 0.84) 0%, rgba(22, 26, 34, 0.76) 100%);
        box-shadow: 0 30px 76px -14px rgba(0, 0, 0, 0.68), inset 0 1px 1.2px rgba(255, 255, 255, 0.24);
        color: rgba(245, 248, 252, 0.94);
      }
      .nav-search-head {
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 13px 16px 10px;
        border-bottom: 1px solid rgba(120, 128, 140, 0.16);
      }
      .nav-search-icon {
        width: 16px;
        height: 16px;
        color: rgba(71, 85, 105, 0.75);
        flex-shrink: 0;
      }
      .nav-modal-wrap.is-dark .nav-search-icon {
        color: rgba(203, 213, 225, 0.72);
      }
      .nav-search-input {
        flex: 1;
        border: none;
        outline: none;
        background: transparent;
        font-size: 14.5px;
        line-height: 1.4;
        color: inherit;
        font-family: inherit;
      }
      .nav-search-input::placeholder {
        color: rgba(71, 85, 105, 0.56);
      }
      .nav-modal-wrap.is-dark .nav-search-input::placeholder {
        color: rgba(203, 213, 225, 0.48);
      }
      .nav-close-btn {
        border: 1px solid rgba(120, 128, 140, 0.24);
        background: rgba(255, 255, 255, 0.42);
        color: inherit;
        border-radius: 7px;
        padding: 2px 7px;
        font-size: 11px;
        cursor: pointer;
        opacity: 0.76;
      }
      .nav-close-btn:hover {
        opacity: 1;
      }
      .nav-modal-wrap.is-dark .nav-close-btn {
        background: rgba(255, 255, 255, 0.08);
        border-color: rgba(203, 213, 225, 0.20);
      }
      .nav-tabs-bar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 8px 14px 4px;
      }
      .nav-tabs-group {
        display: inline-flex;
        padding: 2.5px;
        border-radius: 10px;
        background: rgba(120, 128, 140, 0.12);
        gap: 2px;
      }
      .nav-modal-wrap.is-dark .nav-tabs-group {
        background: rgba(255, 255, 255, 0.08);
      }
      .nav-tab-btn {
        border: none;
        background: transparent;
        color: inherit;
        opacity: 0.68;
        font-size: 12px;
        font-weight: 500;
        padding: 4px 11px;
        border-radius: 8px;
        cursor: pointer;
        transition: background 0.16s ease, opacity 0.16s ease, color 0.16s ease;
      }
      .nav-tab-btn.is-active {
        background: rgba(255, 255, 255, 0.88);
        color: #0A7AFF;
        opacity: 1;
        box-shadow: 0 1px 4px rgba(15, 23, 42, 0.10);
      }
      .nav-modal-wrap.is-dark .nav-tab-btn.is-active {
        background: rgba(255, 255, 255, 0.16);
        color: #64D2FF;
      }
      .nav-meta-wrap {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        min-width: 0;
        max-width: 320px;
      }
      .nav-history-meta {
        font-size: 11.5px;
        opacity: 0.68;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .nav-compact-badge {
        display: none;
        font-size: 10px;
        font-weight: 600;
        padding: 1.5px 6px;
        border-radius: 9999px;
        background: rgba(245, 158, 11, 0.14);
        color: #B45309;
        white-space: nowrap;
        flex-shrink: 0;
      }
      .nav-compact-badge.is-visible {
        display: inline-flex;
      }
      .nav-modal-wrap.is-dark .nav-compact-badge {
        background: rgba(251, 191, 36, 0.18);
        color: #FCD34D;
      }
      .nav-match-badge {
        font-size: 10px;
        font-weight: 600;
        padding: 1px 6px;
        border-radius: 9999px;
        background: rgba(245, 158, 11, 0.16);
        color: #B45309;
      }
      .nav-modal-wrap.is-dark .nav-match-badge {
        background: rgba(250, 204, 21, 0.20);
        color: #FDE047;
      }
      .nav-early-badge {
        font-size: 10px;
        font-weight: 500;
        padding: 1px 6px;
        border-radius: 9999px;
        background: rgba(100, 116, 139, 0.14);
        color: rgba(71, 85, 105, 0.92);
      }
      .nav-modal-wrap.is-dark .nav-early-badge {
        background: rgba(148, 163, 184, 0.18);
        color: rgba(226, 232, 240, 0.86);
      }
      .nav-expanded-view {
        margin-top: 8px;
        padding: 9px 11px;
        border-radius: 10px;
        border: 1px solid rgba(245, 158, 11, 0.28);
        background: rgba(255, 251, 235, 0.68);
        display: flex;
        flex-direction: column;
        gap: 7px;
      }
      .nav-modal-wrap.is-dark .nav-expanded-view {
        border-color: rgba(250, 204, 21, 0.26);
        background: rgba(30, 35, 45, 0.72);
      }
      .nav-expanded-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        flex-wrap: wrap;
      }
      .nav-expanded-label {
        font-size: 10.5px;
        font-weight: 600;
        color: #B45309;
      }
      .nav-modal-wrap.is-dark .nav-expanded-label {
        color: #FCD34D;
      }
      .nav-expanded-body {
        font-size: 12.5px;
        line-height: 1.56;
        white-space: pre-wrap;
        word-break: break-word;
        max-height: 220px;
        overflow-y: auto;
      }
      .nav-filters-bar {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 6px;
        padding: 6px 14px 9px;
        border-bottom: 1px solid rgba(120, 128, 140, 0.14);
      }
      .nav-chip {
        border: 1px solid rgba(120, 128, 140, 0.22);
        background: transparent;
        color: inherit;
        font-size: 11.5px;
        padding: 3px 9px;
        border-radius: 9999px;
        cursor: pointer;
        opacity: 0.78;
        transition: all 0.15s ease;
      }
      .nav-chip:hover {
        opacity: 1;
      }
      .nav-chip.is-active {
        background: #0A7AFF;
        border-color: #0A7AFF;
        color: #fff;
        opacity: 1;
      }
      .nav-modal-wrap.is-dark .nav-chip.is-active {
        background: rgba(100, 210, 255, 0.22);
        border-color: rgba(100, 210, 255, 0.62);
        color: #64D2FF;
      }
      .nav-chip.is-star.is-active {
        background: #F59E0B;
        border-color: #F59E0B;
        color: #fff;
      }
      .nav-modal-wrap.is-dark .nav-chip.is-star.is-active {
        background: rgba(245, 158, 11, 0.22);
        border-color: rgba(245, 158, 11, 0.65);
        color: #FBBF24;
      }
      .nav-results {
        flex: 1;
        overflow-y: auto;
        padding: 8px 10px;
        display: flex;
        flex-direction: column;
        gap: 6px;
      }
      .nav-empty {
        text-align: center;
        padding: 34px 16px;
        font-size: 13px;
        opacity: 0.56;
      }
      .nav-item {
        padding: 9px 11px;
        border-radius: 12px;
        border: 1px solid transparent;
        background: rgba(255, 255, 255, 0.34);
        transition: background 0.14s ease, border-color 0.14s ease;
      }
      .nav-modal-wrap.is-dark .nav-item {
        background: rgba(255, 255, 255, 0.04);
      }
      .nav-item.is-selected {
        background: rgba(10, 122, 255, 0.08);
        border-color: rgba(10, 122, 255, 0.32);
      }
      .nav-modal-wrap.is-dark .nav-item.is-selected {
        background: rgba(100, 210, 255, 0.11);
        border-color: rgba(100, 210, 255, 0.34);
      }
      .nav-item-top {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        margin-bottom: 4px;
      }
      .nav-item-meta {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 6px;
        min-width: 0;
        font-size: 11px;
        opacity: 0.78;
      }
      .nav-role {
        font-size: 10.5px;
        font-weight: 600;
        padding: 1px 6px;
        border-radius: 6px;
        background: rgba(10, 122, 255, 0.12);
        color: #0A7AFF;
        opacity: 1;
      }
      .nav-role.is-ai {
        background: rgba(100, 116, 139, 0.14);
        color: #475569;
      }
      .nav-modal-wrap.is-dark .nav-role {
        background: rgba(100, 210, 255, 0.18);
        color: #64D2FF;
      }
      .nav-modal-wrap.is-dark .nav-role.is-ai {
        background: rgba(255, 255, 255, 0.12);
        color: rgba(226, 232, 240, 0.85);
      }
      .nav-branch {
        padding: 1px 6px;
        border-radius: 6px;
        background: rgba(120, 128, 140, 0.14);
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        font-size: 10px;
      }
      .nav-conv-title {
        font-weight: 600;
        max-width: 220px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .nav-item-actions {
        display: inline-flex;
        gap: 5px;
        flex-shrink: 0;
      }
      .nav-act-btn {
        border: 1px solid rgba(120, 128, 140, 0.24);
        background: rgba(255, 255, 255, 0.56);
        color: inherit;
        font-size: 11px;
        font-weight: 500;
        padding: 2.5px 8px;
        border-radius: 7px;
        cursor: pointer;
        transition: all 0.14s ease;
      }
      .nav-modal-wrap.is-dark .nav-act-btn {
        background: rgba(255, 255, 255, 0.08);
        border-color: rgba(203, 213, 225, 0.22);
      }
      .nav-act-btn:hover {
        border-color: #0A7AFF;
        color: #0A7AFF;
      }
      .nav-act-btn:disabled {
        opacity: 0.65;
        cursor: wait;
      }
      .nav-modal-wrap.is-dark .nav-act-btn:hover {
        border-color: #64D2FF;
        color: #64D2FF;
      }
      .nav-snippet {
        font-size: 12.5px;
        line-height: 1.48;
        word-break: break-word;
      }
      .nav-hl {
        background: rgba(245, 158, 11, 0.30);
        color: inherit;
        border-radius: 3px;
        padding: 0 2px;
      }
      .nav-modal-wrap.is-dark .nav-hl {
        background: rgba(245, 158, 11, 0.36);
      }
      .nav-chips-row {
        display: flex;
        flex-wrap: wrap;
        gap: 5px;
        margin-top: 6px;
      }
      .nav-link-chip, .nav-att-chip {
        max-width: 240px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        font-size: 11px;
        padding: 2px 7px;
        border-radius: 9999px;
      }
      .nav-link-chip {
        border: 1px solid rgba(10, 122, 255, 0.24);
        background: rgba(10, 122, 255, 0.08);
        color: #0A7AFF;
        cursor: pointer;
      }
      .nav-modal-wrap.is-dark .nav-link-chip {
        border-color: rgba(100, 210, 255, 0.30);
        background: rgba(100, 210, 255, 0.12);
        color: #64D2FF;
      }
      .nav-att-chip {
        border: 1px solid rgba(100, 116, 139, 0.24);
        background: rgba(100, 116, 139, 0.10);
        color: inherit;
      }
      .nav-inline-annot {
        margin-top: 8px;
        padding-top: 8px;
        border-top: 1px dashed rgba(120, 128, 140, 0.26);
        display: flex;
        align-items: center;
        gap: 6px;
      }
      .nav-inline-input {
        flex: 1;
        border: 1px solid rgba(10, 122, 255, 0.36);
        background: rgba(255, 255, 255, 0.80);
        color: inherit;
        border-radius: 8px;
        padding: 5px 9px;
        font-size: 12px;
        outline: none;
        font-family: inherit;
      }
      .nav-modal-wrap.is-dark .nav-inline-input {
        background: rgba(15, 23, 42, 0.56);
        border-color: rgba(100, 210, 255, 0.45);
      }
      .nav-inline-submit {
        border: none;
        background: #0A7AFF;
        color: #fff;
        font-size: 11.5px;
        font-weight: 500;
        padding: 5px 10px;
        border-radius: 8px;
        cursor: pointer;
        flex-shrink: 0;
      }
      .nav-modal-wrap.is-dark .nav-inline-submit {
        background: #0A84FF;
      }
      .nav-load-more {
        align-self: center;
        margin: 4px 0 6px;
        padding: 6px 16px;
        border-radius: 9999px;
        border: 1px solid rgba(10, 122, 255, 0.28);
        background: rgba(10, 122, 255, 0.08);
        color: #0A7AFF;
        font-size: 12px;
        font-weight: 500;
        cursor: pointer;
        transition: background 0.15s ease, border-color 0.15s ease, transform 0.12s ease;
      }
      .nav-load-more:hover {
        background: rgba(10, 122, 255, 0.14);
        border-color: rgba(10, 122, 255, 0.48);
      }
      .nav-modal-wrap.is-dark .nav-load-more {
        border-color: rgba(100, 210, 255, 0.34);
        background: rgba(100, 210, 255, 0.12);
        color: #64D2FF;
      }
      .nav-modal-wrap.is-dark .nav-load-more:hover {
        background: rgba(100, 210, 255, 0.20);
        border-color: rgba(100, 210, 255, 0.56);
      }
      .nav-foot {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding: 7px 14px;
        border-top: 1px solid rgba(120, 128, 140, 0.14);
        font-size: 11px;
        opacity: 0.78;
      }
      .nav-foot-hint {
        opacity: 0.80;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .nav-shortcut-btn {
        border: 1px solid rgba(120, 128, 140, 0.28);
        background: rgba(255, 255, 255, 0.50);
        color: inherit;
        border-radius: 9999px;
        padding: 2px 9px;
        font-size: 10.5px;
        font-weight: 500;
        cursor: pointer;
        white-space: nowrap;
        flex-shrink: 0;
        transition: all 0.15s ease;
      }
      .nav-shortcut-btn:hover {
        border-color: #0A7AFF;
        color: #0A7AFF;
      }
      .nav-modal-wrap.is-dark .nav-shortcut-btn {
        background: rgba(255, 255, 255, 0.08);
        border-color: rgba(203, 213, 225, 0.22);
      }
      .nav-modal-wrap.is-dark .nav-shortcut-btn:hover {
        border-color: #64D2FF;
        color: #64D2FF;
      }
      .nav-shortcut-btn.is-recording {
        border-color: #0A7AFF;
        background: rgba(10, 122, 255, 0.12);
        color: #0A7AFF;
      }
      .nav-modal-wrap.is-dark .nav-shortcut-btn.is-recording {
        border-color: #64D2FF;
        background: rgba(100, 210, 255, 0.18);
        color: #64D2FF;
      }
      .nav-modal-toast {
        position: absolute;
        left: 50%;
        bottom: 38px;
        transform: translateX(-50%) translateY(6px);
        padding: 5px 12px;
        border-radius: 9999px;
        background: rgba(15, 23, 42, 0.88);
        color: #fff;
        font-size: 11.5px;
        opacity: 0;
        pointer-events: none;
        transition: opacity 0.16s ease, transform 0.18s ease;
      }
      .nav-modal-toast.is-visible {
        opacity: 1;
        transform: translateX(-50%) translateY(0);
      }
    `;
  }

  function appendHighlightedText(parent, text, query) {
    if (!parent || typeof document.createElement !== 'function') return;
    const parts =
      typeof splitHighlightParts === 'function'
        ? splitHighlightParts(text, query)
        : [{ text: String(text ?? ''), match: false }];
    for (const part of parts) {
      if (part.match) {
        const mark = document.createElement('mark');
        mark.className = 'nav-hl';
        mark.textContent = part.text;
        parent.appendChild(mark);
      } else {
        const span = document.createElement('span');
        span.textContent = part.text;
        parent.appendChild(span);
      }
    }
  }

  function ensureFlashStyle() {
    if (styleEl || !document.head || typeof document.createElement !== 'function') return;
    const existing = document.querySelector?.(`style[${STYLE_ATTR}="1"]`);
    if (existing) {
      styleEl = existing;
      return;
    }
    const style = document.createElement('style');
    style.setAttribute(STYLE_ATTR, '1');
    style.setAttribute('data-ag-zh-ui', '1');
    style.setAttribute('translate', 'no');
    style.textContent = `
      @keyframes agNavBluePulse {
        0% { box-shadow: 0 0 0 0 rgba(10, 122, 255, 0.45); background-color: rgba(10, 122, 255, 0.12); }
        45% { box-shadow: 0 0 0 8px rgba(10, 122, 255, 0.16); background-color: rgba(10, 122, 255, 0.08); }
        100% { box-shadow: 0 0 0 0 rgba(10, 122, 255, 0); background-color: transparent; }
      }
      [${FLASH_ATTR}="1"] {
        border-radius: 10px !important;
        animation: agNavBluePulse 1.8s cubic-bezier(0.22, 1, 0.36, 1) 1 !important;
      }
      ::highlight(${KEYWORD_HL_NAME}) {
        background-color: #fde047;
        color: #111827;
      }
      html[${DARK_ROOT_ATTR}="1"] ::highlight(${KEYWORD_HL_NAME}) {
        background-color: #facc15;
        color: #0f172a;
      }
      [${HL_LAYER_ATTR}="1"] {
        position: fixed;
        inset: 0;
        pointer-events: none;
        z-index: 2147483630;
        overflow: hidden;
        opacity: 1;
        transition: opacity 0.45s ease;
      }
      [${HL_LAYER_ATTR}="1"].is-fading {
        opacity: 0;
      }
      .ag-nav-hl-card-rect {
        position: fixed;
        pointer-events: none;
        box-sizing: border-box;
        border-radius: 10px;
        background: rgba(250, 204, 21, 0.16);
        border: 1.5px solid rgba(234, 88, 12, 0.58);
        box-shadow: 0 0 0 2px rgba(250, 204, 21, 0.14);
      }
      html[${DARK_ROOT_ATTR}="1"] .ag-nav-hl-card-rect {
        background: rgba(250, 204, 21, 0.14);
        border: 1.5px solid rgba(251, 146, 60, 0.65);
        box-shadow: 0 0 0 2px rgba(250, 204, 21, 0.16);
      }
      .ag-nav-hl-rect {
        position: fixed;
        pointer-events: none;
        box-sizing: border-box;
        border-radius: 4px;
        background: rgba(250, 204, 21, 0.46);
        border: 1.5px solid rgba(234, 88, 12, 0.82);
        box-shadow: 0 0 0 2px rgba(250, 204, 21, 0.24);
      }
      html[${DARK_ROOT_ATTR}="1"] .ag-nav-hl-rect {
        background: rgba(250, 204, 21, 0.42);
        border: 1.5px solid rgba(251, 146, 60, 0.88);
        box-shadow: 0 0 0 2px rgba(250, 204, 21, 0.26);
      }
      [${TRIGGER_ATTR}="1"] {
        width: 26px;
        height: 26px;
        border-radius: 9999px;
        border: none;
        background: transparent;
        color: rgba(51, 65, 85, 0.72);
        display: inline-flex;
        align-items: center;
        justify-content: center;
        padding: 0;
        margin: 0 2px;
        flex-shrink: 0;
        cursor: pointer;
        transition: background-color 0.15s ease, color 0.15s ease;
      }
      [${TRIGGER_ATTR}="1"]:hover {
        background: rgba(15, 23, 42, 0.07);
        color: #0A7AFF;
      }
      html[${DARK_ROOT_ATTR}="1"] [${TRIGGER_ATTR}="1"] {
        color: rgba(226, 232, 240, 0.72);
      }
      html[${DARK_ROOT_ATTR}="1"] [${TRIGGER_ATTR}="1"]:hover {
        background: rgba(255, 255, 255, 0.12);
        color: #64D2FF;
      }
    `;
    document.head.appendChild(style);
    styleEl = style;
  }

  function isElementVisibleForTrigger(el) {
    if (!el || el.isConnected === false) return false;
    try {
      if (typeof el.checkVisibility === 'function') {
        if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
      }
      if (typeof el.getBoundingClientRect === 'function') {
        const rect = el.getBoundingClientRect();
        return rect.width > 40 && rect.height > 12;
      }
      return true;
    } catch {
      return true;
    }
  }

  function findMainComposerFooter() {
    if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return null;
    const candidates = document.querySelectorAll('.agy-composer-footer');
    let fallback = null;
    for (const footer of candidates) {
      if (footer.closest?.(NON_MAIN_COMPOSER_SELECTOR)) continue;
      if (isElementVisibleForTrigger(footer)) return footer;
      if (!fallback) fallback = footer;
    }
    return fallback;
  }

  function cancelRailHide() {
    if (railHideTimer) {
      clearTimeout(railHideTimer);
      railHideTimer = null;
    }
  }

  function setRailRevealed(revealed) {
    const next = Boolean(revealed);
    isRailRevealed = next;
    railRoot?.classList?.toggle?.('is-revealed', next);
  }

  function scheduleRailHide() {
    cancelRailHide();
    railHideTimer = setTimeout(() => {
      railHideTimer = null;
      if (!isPointerOverRail && !isPointerInEdge && !hoveredNodeId) {
        setRailRevealed(false);
      }
    }, EDGE_HIDE_DELAY_MS);
  }

  function mountFooterTrigger() {
    if (!mounted || typeof document === 'undefined' || typeof document.createElement !== 'function') {
      return false;
    }
    const footer = findMainComposerFooter();
    if (!footer) {
      if (triggerBtn) {
        try {
          triggerBtn.remove?.();
        } catch {}
        triggerBtn = null;
      }
      triggerFooter = null;
      railRoot?.classList?.toggle?.('needs-fallback-search', true);
      return false;
    }
    if (triggerBtn && triggerBtn.isConnected !== false && triggerFooter === footer) {
      triggerBtn.style.display = enabled ? 'inline-flex' : 'none';
      railRoot?.classList?.toggle?.('needs-fallback-search', false);
      return true;
    }

    try {
      const stale = document.querySelectorAll?.(`[${TRIGGER_ATTR}="1"]`) || [];
      for (const el of stale) el.remove?.();
    } catch {}

    triggerFooter = footer;
    triggerBtn = document.createElement('button');
    triggerBtn.type = 'button';
    triggerBtn.setAttribute(TRIGGER_ATTR, '1');
    triggerBtn.setAttribute('data-ag-zh-ui', '1');
    triggerBtn.setAttribute('translate', 'no');
    triggerBtn.setAttribute('aria-label', getTextLabels().searchTip);
    triggerBtn.setAttribute('title', getTextLabels().searchTip);
    triggerBtn.style.display = enabled ? 'inline-flex' : 'none';
    triggerBtn.innerHTML =
      '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"></circle><line x1="20" y1="20" x2="16.2" y2="16.2"></line></svg>';
    triggerBtn.addEventListener('click', (e) => {
      e.stopPropagation?.();
      openSearch('current');
    });

    const rightGroup =
      footer.children && footer.children.length >= 2
        ? footer.lastElementChild || footer.children[footer.children.length - 1]
        : null;
    if (rightGroup && rightGroup.nodeType === 1 && typeof rightGroup.insertBefore === 'function') {
      const hudHost = rightGroup.querySelector?.('[data-ag-hud-host="1"]');
      if (hudHost && hudHost.parentElement === rightGroup) {
        rightGroup.insertBefore(triggerBtn, hudHost);
      } else {
        rightGroup.insertBefore(triggerBtn, rightGroup.firstChild || null);
      }
    } else {
      footer.appendChild(triggerBtn);
    }

    railRoot?.classList?.toggle?.('needs-fallback-search', false);
    return true;
  }

  function mountDom() {
    if (!document.body || typeof document.createElement !== 'function') return;
    if (railHost && railHost.isConnected && modalHost && modalHost.isConnected) {
      mountFooterTrigger();
      return;
    }

    ensureFlashStyle();

    // 1. 时间轴 Host (Shadow DOM) —— 无底座裸刻度，边缘悬停隐现
    railHost = document.createElement('div');
    railHost.setAttribute(RAIL_ATTR, '1');
    railHost.setAttribute('data-ag-zh-ui', '1');
    railHost.setAttribute('translate', 'no');
    railHost.style.position = 'fixed';
    railHost.style.top = '0';
    railHost.style.right = '0';
    railHost.style.width = '0';
    railHost.style.height = '0';
    railHost.style.zIndex = '2147483635';
    railHost.style.pointerEvents = 'none';

    railShadow = typeof railHost.attachShadow === 'function' ? railHost.attachShadow({ mode: 'open' }) : railHost;
    const railStyle = document.createElement('style');
    railStyle.textContent = getRailCss();
    railShadow.appendChild(railStyle);

    railRoot = document.createElement('div');
    railRoot.className = 'nav-rail';
    railRoot.addEventListener('mouseenter', () => {
      isPointerOverRail = true;
      cancelRailHide();
      if (enabled && !isAnnotatorPanelOpen?.()) setRailRevealed(true);
    });
    railRoot.addEventListener('mouseleave', () => {
      isPointerOverRail = false;
      scheduleRailHide();
    });

    // 兜底放大镜：仅在找不到 .agy-composer-footer 时随边缘热区显现
    railSearchBtn = document.createElement('button');
    railSearchBtn.type = 'button';
    railSearchBtn.className = 'nav-search-btn';
    railSearchBtn.setAttribute('aria-label', getTextLabels().searchTip);
    railSearchBtn.setAttribute('title', getTextLabels().searchTip);
    railSearchBtn.innerHTML =
      '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"></circle><line x1="20" y1="20" x2="16.2" y2="16.2"></line></svg>';
    railSearchBtn.addEventListener('click', (e) => {
      e.stopPropagation?.();
      openSearch('current');
    });

    railTicksEl = document.createElement('div');
    railTicksEl.className = 'nav-ticks';

    previewEl = document.createElement('div');
    previewEl.className = 'nav-preview';
    previewEl.addEventListener('mouseenter', () => {
      isPointerOverRail = true;
      cancelRailHide();
    });
    previewEl.addEventListener('mouseleave', () => {
      isPointerOverRail = false;
      scheduleRailHide();
    });

    toastEl = document.createElement('div');
    toastEl.className = 'nav-toast';

    railRoot.appendChild(railSearchBtn);
    railRoot.appendChild(railTicksEl);
    railShadow.appendChild(railRoot);
    railShadow.appendChild(previewEl);
    railShadow.appendChild(toastEl);
    document.body.appendChild(railHost);

    // 2. 搜索浮层 Host (Shadow DOM)
    modalHost = document.createElement('div');
    modalHost.setAttribute(MODAL_ATTR, '1');
    modalHost.setAttribute('data-ag-zh-ui', '1');
    modalHost.setAttribute('translate', 'no');
    modalHost.style.position = 'fixed';
    modalHost.style.top = '0';
    modalHost.style.left = '0';
    modalHost.style.width = '0';
    modalHost.style.height = '0';
    modalHost.style.zIndex = '2147483644';

    modalShadow = typeof modalHost.attachShadow === 'function' ? modalHost.attachShadow({ mode: 'open' }) : modalHost;
    const modalStyle = document.createElement('style');
    modalStyle.textContent = getModalCss();
    modalShadow.appendChild(modalStyle);

    modalRoot = document.createElement('div');
    modalRoot.className = 'nav-modal-wrap';

    modalBackdrop = document.createElement('div');
    modalBackdrop.className = 'nav-backdrop';
    modalBackdrop.addEventListener('click', () => closeSearch());

    const panel = document.createElement('div');
    panel.className = 'nav-panel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.addEventListener('click', (e) => e.stopPropagation?.());

    const head = document.createElement('div');
    head.className = 'nav-search-head';

    const iconWrap = document.createElement('span');
    iconWrap.className = 'nav-search-icon';
    iconWrap.innerHTML =
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"></circle><line x1="20" y1="20" x2="16.2" y2="16.2"></line></svg>';

    modalInput = document.createElement('input');
    modalInput.type = 'text';
    modalInput.className = 'nav-search-input';
    modalInput.setAttribute('autocomplete', 'off');
    modalInput.addEventListener('input', () => {
      searchQuery = String(modalInput.value || '');
      selectedIdx = 0;
      renderedLimit = PAGE_SIZE;
      annotatingItemId = null;
      renderModalResults();
    });
    modalInput.addEventListener('keydown', onModalInputKeyDown);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'nav-close-btn';
    closeBtn.textContent = 'ESC';
    closeBtn.addEventListener('click', () => closeSearch());

    head.appendChild(iconWrap);
    head.appendChild(modalInput);
    head.appendChild(closeBtn);

    const tabsBar = document.createElement('div');
    tabsBar.className = 'nav-tabs-bar';

    const tabsGroup = document.createElement('div');
    tabsGroup.className = 'nav-tabs-group';

    tabCurrentBtn = document.createElement('button');
    tabCurrentBtn.type = 'button';
    tabCurrentBtn.className = 'nav-tab-btn is-active';
    tabCurrentBtn.addEventListener('click', () => switchTab('current'));

    tabHistoryBtn = document.createElement('button');
    tabHistoryBtn.type = 'button';
    tabHistoryBtn.className = 'nav-tab-btn';
    tabHistoryBtn.addEventListener('click', () => switchTab('history'));

    tabsGroup.appendChild(tabCurrentBtn);
    tabsGroup.appendChild(tabHistoryBtn);

    const metaWrap = document.createElement('div');
    metaWrap.className = 'nav-meta-wrap';

    historyMetaEl = document.createElement('span');
    historyMetaEl.className = 'nav-history-meta';

    compactBadgeEl = document.createElement('span');
    compactBadgeEl.className = 'nav-compact-badge';

    metaWrap.appendChild(historyMetaEl);
    metaWrap.appendChild(compactBadgeEl);

    tabsBar.appendChild(tabsGroup);
    tabsBar.appendChild(metaWrap);

    filterWrap = document.createElement('div');
    filterWrap.className = 'nav-filters-bar';

    resultsEl = document.createElement('div');
    resultsEl.className = 'nav-results';

    const foot = document.createElement('div');
    foot.className = 'nav-foot';
    const footHint = document.createElement('span');
    footHint.className = 'nav-foot-hint';

    shortcutBtn = document.createElement('button');
    shortcutBtn.type = 'button';
    shortcutBtn.className = 'nav-shortcut-btn';
    shortcutBtn.addEventListener('click', (e) => {
      e.stopPropagation?.();
      recordingShortcut = !recordingShortcut;
      updateShortcutButtonText();
    });

    foot.appendChild(footHint);
    foot.appendChild(shortcutBtn);

    modalToastEl = document.createElement('div');
    modalToastEl.className = 'nav-modal-toast';

    panel.appendChild(head);
    panel.appendChild(tabsBar);
    panel.appendChild(filterWrap);
    panel.appendChild(resultsEl);
    panel.appendChild(foot);
    panel.appendChild(modalToastEl);

    modalRoot.appendChild(modalBackdrop);
    modalRoot.appendChild(panel);
    modalShadow.appendChild(modalRoot);
    document.body.appendChild(modalHost);

    syncTheme();
    updateLocalizedStaticTexts();
    renderFilters();
    mountFooterTrigger();
  }

  function updateShortcutButtonText() {
    const t = getTextLabels();
    if (shortcutBtn) {
      shortcutBtn.classList?.toggle?.('is-recording', recordingShortcut);
      shortcutBtn.textContent = recordingShortcut
        ? t.shortcutRecording
        : t.shortcutBadge(formatShortcutLabelSafe(currentShortcut));
    }
    if (railSearchBtn) {
      railSearchBtn.setAttribute('aria-label', t.searchTip);
      railSearchBtn.setAttribute('title', t.searchTip);
    }
    if (triggerBtn) {
      triggerBtn.setAttribute('aria-label', t.searchTip);
      triggerBtn.setAttribute('title', t.searchTip);
    }
  }

  function updateLocalizedStaticTexts() {
    const t = getTextLabels();
    updateShortcutButtonText();
    if (modalInput) {
      modalInput.setAttribute('placeholder', t.searchPlaceholder);
    }
    if (tabCurrentBtn) {
      tabCurrentBtn.textContent = t.tabCurrent;
    }
    if (tabHistoryBtn) {
      tabHistoryBtn.textContent = t.tabHistory;
    }
    const hint = modalRoot?.querySelector?.('.nav-foot-hint');
    if (hint) {
      hint.textContent = t.hintNav;
    }
    updateHistoryMeta();
  }

  function updateHistoryMeta() {
    if (!historyMetaEl) return;
    const t = getTextLabels();
    const hasQuery = Boolean(String(searchQuery || '').trim());
    const totalMatches = hasQuery
      ? visibleResults.reduce((acc, it) => acc + (Number(it?.matchCount) || 0), 0)
      : 0;

    if (activeTab === 'current') {
      const hasCompact =
        currentHistoryState.compactedCount > 0 || currentMessages.some((m) => m.beforeCompact);
      if (compactBadgeEl) {
        compactBadgeEl.textContent = t.compactBadge;
        compactBadgeEl.classList?.toggle?.('is-visible', hasCompact);
      }
      if (hasQuery) {
        historyMetaEl.textContent =
          lang === 'en'
            ? `${visibleResults.length} results · ${totalMatches} matches`
            : `共 ${visibleResults.length} 条 · ${totalMatches} 处匹配`;
      } else {
        historyMetaEl.textContent =
          lang === 'en' ? `${currentMessages.length} msgs` : `共 ${currentMessages.length} 条`;
      }
      return;
    }

    if (compactBadgeEl) {
      compactBadgeEl.classList?.remove?.('is-visible');
    }
    const count = historyState.items.length || historyState.totalCount || 0;
    const label = historyState.projectLabel || '';
    if (hasQuery && count > 0) {
      const prefix = label ? `${label} · ` : '';
      historyMetaEl.textContent =
        lang === 'en'
          ? `${prefix}${visibleResults.length} results · ${totalMatches} matches`
          : `${prefix}共 ${visibleResults.length} 条 · ${totalMatches} 处匹配`;
    } else if (label) {
      historyMetaEl.textContent = lang === 'en' ? `${label} · ${count} items` : `${label} · ${count} 条`;
    } else if (count > 0) {
      historyMetaEl.textContent = lang === 'en' ? `${count} items` : `${count} 条历史`;
    } else {
      historyMetaEl.textContent = t.historyWaiting;
    }
  }

  function syncTheme() {
    try {
      isDark = typeof detectDarkTheme === 'function' ? Boolean(detectDarkTheme()) : false;
    } catch {
      isDark = false;
    }
    railRoot?.classList?.toggle?.('is-dark', isDark);
    previewEl?.classList?.toggle?.('is-dark', isDark);
    modalRoot?.classList?.toggle?.('is-dark', isDark);
    try {
      document.documentElement?.setAttribute?.(DARK_ROOT_ATTR, isDark ? '1' : '0');
    } catch {}
  }

  function clearHistoryIfConversationChanged(nextConvId = resolveConversationId()) {
    if (nextConvId === lastConvId) return false;
    lastConvId = nextConvId;
    activeUserIndex = 0;
    renderedLimit = PAGE_SIZE;
    expandedItemId = null;
    locatingItemId = null;
    annotatingItemId = null;
    annotatingDraft = '';
    currentMessages = [];
    userNodes = [];
    visibleResults = [];
    cancelPendingScrollSteps();
    clearKeywordHighlights();
    hidePreview();
    historyState = {
      revision: '',
      projectLabel: '',
      totalCount: 0,
      items: [],
      status: 'empty',
    };
    currentHistoryState = {
      revision: '',
      itemCount: 0,
      compactedCount: 0,
      items: [],
      status: 'empty',
    };
    if (mounted) {
      collectCurrentMessages();
      renderRail();
    }
    updateHistoryMeta();
    if (modalOpen) {
      renderModalResults();
    }
    return true;
  }

  function syncLayout() {
    clearHistoryIfConversationChanged();
    mountFooterTrigger();
    if (!railRoot) return;
    let hideByAnnot = false;
    try {
      hideByAnnot = Boolean(isAnnotatorPanelOpen?.());
    } catch {
      hideByAnnot = false;
    }
    const shouldHide = !enabled || hideByAnnot;
    railRoot.classList?.toggle?.('is-hidden', shouldHide);
    if (shouldHide) {
      cancelRailHide();
      isPointerOverRail = false;
      isPointerInEdge = false;
      setRailRevealed(false);
      previewEl?.classList?.remove?.('is-visible');
      hoveredNodeId = null;
    }
  }

  function showPreview(item, tickEl) {
    if (!previewEl || !item) return;
    hoveredNodeId = item.id;
    const convId = resolveConversationId();
    const starred = starStore.isStarred(convId, item.id);
    const t = getTextLabels();

    previewEl.textContent = '';
    const head = document.createElement('div');
    head.className = 'nav-preview-head';
    const numSpan = document.createElement('span');
    numSpan.textContent = `#${item.userIndex || 1}`;
    head.appendChild(numSpan);
    if (starred) {
      const starSpan = document.createElement('span');
      starSpan.className = 'nav-preview-star';
      starSpan.textContent = `★ ${t.starredBadge}`;
      head.appendChild(starSpan);
    }
    previewEl.appendChild(head);

    const textDiv = document.createElement('div');
    textDiv.className = 'nav-preview-text';
    textDiv.textContent = item.text || (item.urls?.[0] ?? '');
    previewEl.appendChild(textDiv);

    if ((item.urls?.length || 0) > 0 || (item.attachments?.length || 0) > 0 || item.inDom === false || item.beforeCompact) {
      const meta = document.createElement('div');
      meta.className = 'nav-preview-meta';
      if (item.inDom === false || item.beforeCompact) {
        const b = document.createElement('span');
        b.className = 'nav-mini-badge';
        b.textContent = item.beforeCompact ? t.preCompactBadge : t.earlyBadge;
        meta.appendChild(b);
      }
      if (item.urls?.length > 0) {
        const b = document.createElement('span');
        b.className = 'nav-mini-badge';
        b.textContent = `URL ×${item.urls.length}`;
        meta.appendChild(b);
      }
      if (item.attachments?.length > 0) {
        const b = document.createElement('span');
        b.className = 'nav-mini-badge';
        b.textContent = lang === 'en' ? `Files ×${item.attachments.length}` : `附件 ×${item.attachments.length}`;
        meta.appendChild(b);
      }
      previewEl.appendChild(meta);
    }

    if (tickEl && typeof tickEl.getBoundingClientRect === 'function') {
      const rect = tickEl.getBoundingClientRect();
      const vh = Number(window.innerHeight) || 800;
      const clampedTop = Math.min(Math.max(58, rect.top + rect.height / 2), vh - 64);
      previewEl.style.top = `${Math.round(clampedTop)}px`;
    }
    previewEl.classList?.add?.('is-visible');
  }

  function hidePreview() {
    hoveredNodeId = null;
    previewEl?.classList?.remove?.('is-visible');
  }

  function updateActiveTickVisual() {
    if (!railTickElements.length) return;
    for (let i = 0; i < railTickElements.length; i += 1) {
      railTickElements[i]?.classList?.toggle?.('is-active', i === activeUserIndex);
    }
  }

  function renderRail() {
    if (!railTicksEl) return;
    if (longPressTimer) {
      clearTimeout(longPressTimer);
      longPressTimer = null;
    }
    longPressFired = false;
    if (hoveredNodeId && !userNodes.some((n) => n.id === hoveredNodeId)) {
      hidePreview();
    }
    const convId = resolveConversationId();
    const stars = starStore.getStars(convId);
    railTicksEl.textContent = '';
    railTickElements = [];

    for (let i = 0; i < userNodes.length; i += 1) {
      const item = userNodes[i];
      const tick = document.createElement('button');
      tick.type = 'button';
      tick.className = 'nav-tick';
      if (i === activeUserIndex) tick.classList?.add?.('is-active');
      if (stars.has(item.id)) tick.classList?.add?.('is-starred');
      if (item.inDom === false || item.beforeCompact) tick.classList?.add?.('is-archived');
      tick.setAttribute('aria-label', `#${item.userIndex}`);

      const bar = document.createElement('span');
      bar.className = 'nav-tick-bar';
      tick.appendChild(bar);

      tick.addEventListener('mouseenter', () => showPreview(item, tick));
      tick.addEventListener('mouseleave', () => {
        if (hoveredNodeId === item.id) hidePreview();
      });

      const cancelLongPress = () => {
        if (longPressTimer) {
          clearTimeout(longPressTimer);
          longPressTimer = null;
        }
      };

      tick.addEventListener('pointerdown', (e) => {
        if (e.button !== undefined && e.button !== 0) return;
        const pressConvId = resolveConversationId();
        longPressFired = false;
        cancelLongPress();
        longPressTimer = setTimeout(() => {
          longPressTimer = null;
          if (!mounted || resolveConversationId() !== pressConvId) return;
          longPressFired = true;
          const nowStarred = starStore.toggleStar(pressConvId, item.id);
          tick.classList?.toggle?.('is-starred', nowStarred);
          showToast(nowStarred ? getTextLabels().toastStarred : getTextLabels().toastUnstarred);
          if (hoveredNodeId === item.id) showPreview(item, tick);
        }, LONG_PRESS_MS);
      });
      tick.addEventListener('pointerup', cancelLongPress);
      tick.addEventListener('pointerleave', cancelLongPress);
      tick.addEventListener('pointercancel', cancelLongPress);

      tick.addEventListener('click', (e) => {
        e.stopPropagation?.();
        if (longPressFired) {
          longPressFired = false;
          return;
        }
        activeUserIndex = i;
        updateActiveTickVisual();
        if (item.inDom === false || !item.el) {
          locateItemWithScrollAndFallback(item, '');
        } else {
          locateItem(item, '');
        }
      });

      tick.addEventListener('contextmenu', (e) => {
        e.preventDefault?.();
        e.stopPropagation?.();
        cancelLongPress();
        const nowStarred = starStore.toggleStar(resolveConversationId(), item.id);
        tick.classList?.toggle?.('is-starred', nowStarred);
        showToast(nowStarred ? getTextLabels().toastStarred : getTextLabels().toastUnstarred);
        if (hoveredNodeId === item.id) showPreview(item, tick);
      });

      railTicksEl.appendChild(tick);
      railTickElements.push(tick);
    }

    syncLayout();
  }

  function renderFilters() {
    if (!filterWrap) return;
    const t = getTextLabels();
    filterWrap.textContent = '';

    const defs = [
      { key: 'all', label: t.filterAll },
      { key: 'user', label: t.filterUser },
      { key: 'url', label: t.filterUrl },
      { key: 'media', label: t.filterMedia },
    ];
    for (const def of defs) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `nav-chip${activeFilter === def.key ? ' is-active' : ''}`;
      btn.textContent = def.label;
      btn.addEventListener('click', () => {
        activeFilter = def.key;
        selectedIdx = 0;
        renderedLimit = PAGE_SIZE;
        annotatingItemId = null;
        renderFilters();
        renderModalResults();
      });
      filterWrap.appendChild(btn);
    }

    if (activeTab === 'current') {
      starOnlyBtn = document.createElement('button');
      starOnlyBtn.type = 'button';
      starOnlyBtn.className = `nav-chip is-star${onlyStarred ? ' is-active' : ''}`;
      starOnlyBtn.textContent = `★ ${t.onlyStarred}`;
      starOnlyBtn.addEventListener('click', () => {
        onlyStarred = !onlyStarred;
        selectedIdx = 0;
        renderedLimit = PAGE_SIZE;
        annotatingItemId = null;
        renderFilters();
        renderModalResults();
      });
      filterWrap.appendChild(starOnlyBtn);
    } else {
      starOnlyBtn = null;
    }
  }

  function switchTab(nextTab) {
    activeTab = nextTab === 'history' ? 'history' : 'current';
    selectedIdx = 0;
    renderedLimit = PAGE_SIZE;
    annotatingItemId = null;
    if (activeTab === 'history') onlyStarred = false;
    tabCurrentBtn?.classList?.toggle?.('is-active', activeTab === 'current');
    tabHistoryBtn?.classList?.toggle?.('is-active', activeTab === 'history');
    updateHistoryMeta();
    renderFilters();
    renderModalResults();
  }

  async function submitInlineAnnotation(item, commentText) {
    const t = getTextLabels();
    const quote = String(item.text || (item.urls?.[0] ?? '') || item.convTitle || '').trim();
    if (!quote) return false;
    const rawComment = String(commentText ?? '').trim();
    const comment = rawComment || t.defaultAnnotComment;
    const blockKey = activeTab === 'history'
      ? `hist:${item.convId || 'proj'}:${item.id}`
      : `nav:${item.id}`;

    let ok = false;
    try {
      ok = Boolean(
        addToAnnotator?.({
          quote,
          comment,
          blockKey,
          quoteMode: 'anchor',
        })
      );
    } catch {
      ok = false;
    }

    if (ok) {
      showToast(t.toastAddedNote, true);
      annotatingItemId = null;
      annotatingDraft = '';
      renderModalResults();
      return true;
    }

    const copied = await copyText(`${quote}\n${comment}`);
    if (copied) {
      showToast(t.toastCopiedQuote, true);
      annotatingItemId = null;
      annotatingDraft = '';
      renderModalResults();
      return true;
    }
    annotatingDraft = String(commentText ?? '');
    showToast(t.toastCopyFailed, true);
    return false;
  }

  function renderModalResults() {
    if (!resultsEl) return;
    const t = getTextLabels();
    const convId = resolveConversationId();
    const stars = starStore.getStars(convId);
    const sourceItems = activeTab === 'history' ? historyState.items : currentMessages;

    visibleResults =
      typeof filterAndRankSearchItems === 'function'
        ? filterAndRankSearchItems(sourceItems, {
            query: searchQuery,
            filter: activeFilter,
            starredIds: activeTab === 'current' ? stars : null,
            onlyStarred: activeTab === 'current' && onlyStarred,
          })
        : sourceItems;

    const maxRender = Math.min(visibleResults.length, renderedLimit);
    if (selectedIdx >= maxRender) {
      selectedIdx = Math.max(0, maxRender - 1);
    }

    updateHistoryMeta();
    resultsEl.textContent = '';

    if (visibleResults.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'nav-empty';
      empty.textContent = activeTab === 'history' ? t.emptyHistory : t.emptyCurrent;
      resultsEl.appendChild(empty);
      return;
    }

    const hasQuery = Boolean(String(searchQuery || '').trim());

    for (let i = 0; i < maxRender; i += 1) {
      const item = visibleResults[i];
      const card = document.createElement('div');
      card.className = `nav-item${i === selectedIdx ? ' is-selected' : ''}`;
      card.setAttribute('data-nav-idx', String(i));
      card.addEventListener('mouseenter', () => {
        if (selectedIdx === i) return;
        selectedIdx = i;
        updateSelectedCardVisual();
      });

      const top = document.createElement('div');
      top.className = 'nav-item-top';

      const meta = document.createElement('div');
      meta.className = 'nav-item-meta';

      const roleBadge = document.createElement('span');
      roleBadge.className = `nav-role${item.role === 'user' ? '' : ' is-ai'}`;
      roleBadge.textContent = item.role === 'user' ? t.roleUser : t.roleAi;
      meta.appendChild(roleBadge);

      if (activeTab === 'current' && stars.has(item.id)) {
        const starBadge = document.createElement('span');
        starBadge.style.color = '#F59E0B';
        starBadge.textContent = '★';
        meta.appendChild(starBadge);
      }

      if (activeTab === 'current' && (item.inDom === false || item.beforeCompact)) {
        const earlyBadge = document.createElement('span');
        earlyBadge.className = 'nav-early-badge';
        earlyBadge.textContent = item.beforeCompact ? t.preCompactBadge : t.earlyBadge;
        meta.appendChild(earlyBadge);
      }

      if (hasQuery && Number(item.matchCount) > 0) {
        const matchBadge = document.createElement('span');
        matchBadge.className = 'nav-match-badge';
        matchBadge.textContent = t.matchCountBadge(Number(item.matchCount));
        meta.appendChild(matchBadge);
      }

      if (activeTab === 'history') {
        const titleSpan = document.createElement('span');
        titleSpan.className = 'nav-conv-title';
        titleSpan.textContent = item.convTitle || t.untitledConv;
        meta.appendChild(titleSpan);

        if (item.branch) {
          const branchSpan = document.createElement('span');
          branchSpan.className = 'nav-branch';
          branchSpan.textContent = item.branch;
          meta.appendChild(branchSpan);
        }

        const rel = formatRelativeTime(item.timestampMs);
        if (rel) {
          const timeSpan = document.createElement('span');
          timeSpan.textContent = rel;
          meta.appendChild(timeSpan);
        }
      }

      const actions = document.createElement('div');
      actions.className = 'nav-item-actions';

      const primaryBtn = document.createElement('button');
      primaryBtn.type = 'button';
      primaryBtn.className = 'nav-act-btn';
      const isLocating = activeTab === 'current' && locatingItemId === item.id;
      primaryBtn.textContent =
        activeTab === 'current' ? (isLocating ? t.actionLocating : t.actionLocate) : t.actionCopy;
      if (isLocating) {
        primaryBtn.disabled = true;
      }
      primaryBtn.addEventListener('click', (e) => {
        e.stopPropagation?.();
        if (isLocating) return;
        executePrimaryAction(item);
      });

      const annotBtn = document.createElement('button');
      annotBtn.type = 'button';
      annotBtn.className = 'nav-act-btn';
      annotBtn.textContent = t.actionAnnotate;
      annotBtn.addEventListener('click', (e) => {
        e.stopPropagation?.();
        selectedIdx = i;
        if (annotatingItemId === item.id) {
          annotatingItemId = null;
          annotatingDraft = '';
        } else {
          annotatingItemId = item.id;
          annotatingDraft = '';
        }
        renderModalResults();
      });

      actions.appendChild(primaryBtn);
      actions.appendChild(annotBtn);

      top.appendChild(meta);
      top.appendChild(actions);
      card.appendChild(top);

      const snippetText =
        typeof formatNavigatorSnippet === 'function'
          ? formatNavigatorSnippet(item.text || '', searchQuery, 140)
          : String(item.text || '').slice(0, 140);
      if (snippetText && expandedItemId !== item.id) {
        const snippetDiv = document.createElement('div');
        snippetDiv.className = 'nav-snippet';
        appendHighlightedText(snippetDiv, snippetText, searchQuery);
        card.appendChild(snippetDiv);
      }

      if (activeTab === 'current' && expandedItemId === item.id) {
        const expBox = document.createElement('div');
        expBox.className = 'nav-expanded-view';

        const expHead = document.createElement('div');
        expHead.className = 'nav-expanded-head';

        const expLabel = document.createElement('span');
        expLabel.className = 'nav-expanded-label';
        expLabel.textContent = item.beforeCompact ? t.collapsedPreCompactLabel : t.collapsedEarlyLabel;

        const expBtns = document.createElement('div');
        expBtns.className = 'nav-item-actions';

        const copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = 'nav-act-btn';
        copyBtn.textContent = t.actionCopy;
        copyBtn.addEventListener('click', async (e) => {
          e.stopPropagation?.();
          const copied = await copyText(item.text || (item.urls?.[0] ?? ''));
          showToast(copied ? t.toastCopiedText : t.toastCopyFailed, true);
        });

        const expAnnotBtn = document.createElement('button');
        expAnnotBtn.type = 'button';
        expAnnotBtn.className = 'nav-act-btn';
        expAnnotBtn.textContent = t.actionAnnotate;
        expAnnotBtn.addEventListener('click', (e) => {
          e.stopPropagation?.();
          selectedIdx = i;
          annotatingItemId = item.id;
          annotatingDraft = '';
          renderModalResults();
        });

        const collapseBtn = document.createElement('button');
        collapseBtn.type = 'button';
        collapseBtn.className = 'nav-act-btn';
        collapseBtn.textContent = t.actionCollapse;
        collapseBtn.addEventListener('click', (e) => {
          e.stopPropagation?.();
          expandedItemId = null;
          renderModalResults();
        });

        expBtns.appendChild(copyBtn);
        expBtns.appendChild(expAnnotBtn);
        expBtns.appendChild(collapseBtn);
        expHead.appendChild(expLabel);
        expHead.appendChild(expBtns);

        const expBody = document.createElement('div');
        expBody.className = 'nav-expanded-body';
        appendHighlightedText(expBody, item.text || (item.urls?.[0] ?? ''), searchQuery);

        expBox.appendChild(expHead);
        expBox.appendChild(expBody);
        card.appendChild(expBox);
      }

      const urlList = Array.isArray(item.urls) ? item.urls.slice(0, 3) : [];
      const attList = Array.isArray(item.attachments) ? item.attachments.slice(0, 4) : [];
      if (urlList.length > 0 || attList.length > 0) {
        const chipsRow = document.createElement('div');
        chipsRow.className = 'nav-chips-row';
        for (const u of urlList) {
          const uBtn = document.createElement('button');
          uBtn.type = 'button';
          uBtn.className = 'nav-link-chip';
          uBtn.textContent = u.replace(/^https?:\/\//i, '');
          uBtn.setAttribute('title', u);
          uBtn.addEventListener('click', async (e) => {
            e.stopPropagation?.();
            const copied = await copyText(u);
            showToast(copied ? t.toastCopiedUrl : t.toastCopyFailed, true);
          });
          chipsRow.appendChild(uBtn);
        }
        for (const att of attList) {
          const attName = typeof att === 'string' ? att : att?.name;
          if (!attName) continue;
          const aSpan = document.createElement('span');
          aSpan.className = 'nav-att-chip';
          aSpan.textContent = attName;
          chipsRow.appendChild(aSpan);
        }
        card.appendChild(chipsRow);
      }

      if (annotatingItemId === item.id) {
        const inlineBox = document.createElement('div');
        inlineBox.className = 'nav-inline-annot';

        const inlineInput = document.createElement('input');
        inlineInput.type = 'text';
        inlineInput.className = 'nav-inline-input';
        inlineInput.setAttribute('placeholder', t.annotPlaceholder);
        inlineInput.value = annotatingDraft;
        inlineInput.addEventListener('input', () => {
          annotatingDraft = String(inlineInput.value || '');
        });
        inlineInput.addEventListener('keydown', (e) => {
          if (e.isComposing || e.keyCode === 229) return;
          if (e.key === 'Enter') {
            e.preventDefault?.();
            e.stopPropagation?.();
            submitInlineAnnotation(item, inlineInput.value);
          } else if (e.key === 'Escape') {
            e.preventDefault?.();
            e.stopPropagation?.();
            annotatingItemId = null;
            annotatingDraft = '';
            renderModalResults();
            modalInput?.focus?.();
          }
        });

        const submitBtn = document.createElement('button');
        submitBtn.type = 'button';
        submitBtn.className = 'nav-inline-submit';
        submitBtn.textContent = t.actionAddNote;
        submitBtn.addEventListener('click', (e) => {
          e.stopPropagation?.();
          submitInlineAnnotation(item, inlineInput.value);
        });

        inlineBox.appendChild(inlineInput);
        inlineBox.appendChild(submitBtn);
        card.appendChild(inlineBox);

        setTimeout(() => {
          if (modalOpen && annotatingItemId === item.id) {
            inlineInput.focus?.();
          }
        }, 0);
      }

      resultsEl.appendChild(card);
    }

    if (visibleResults.length > maxRender) {
      const remaining = visibleResults.length - maxRender;
      const moreBtn = document.createElement('button');
      moreBtn.type = 'button';
      moreBtn.className = 'nav-load-more';
      moreBtn.textContent = t.loadMore(remaining);
      moreBtn.addEventListener('click', (e) => {
        e.stopPropagation?.();
        renderedLimit += PAGE_SIZE;
        renderModalResults();
      });
      resultsEl.appendChild(moreBtn);
    }
  }

  function updateSelectedCardVisual() {
    if (!resultsEl || !resultsEl.children) return;
    const children = resultsEl.children;
    let cardIdx = 0;
    for (let i = 0; i < children.length; i += 1) {
      const child = children[i];
      if (!child.classList?.contains?.('nav-item')) continue;
      const active = cardIdx === selectedIdx;
      cardIdx += 1;
      child.classList?.toggle?.('is-selected', active);
      if (active) {
        child.scrollIntoView?.({ block: 'nearest' });
      }
    }
  }

  async function executePrimaryAction(item) {
    if (!item) return;
    if (activeTab === 'current') {
      await locateItemWithScrollAndFallback(item, searchQuery, { focusFilter: activeFilter });
    } else {
      const copyPayload = item.text || (item.urls?.[0] ?? '');
      const copied = await copyText(copyPayload);
      const t = getTextLabels();
      showToast(copied ? t.toastCopiedText : t.toastCopyFailed, true);
    }
  }

  function onModalInputKeyDown(e) {
    if (!modalOpen) return;
    if (recordingShortcut) return;
    if (e.isComposing || e.keyCode === 229) return;
    const maxRender = Math.min(visibleResults.length, renderedLimit);
    if (e.key === 'ArrowDown') {
      e.preventDefault?.();
      if (maxRender > 0) {
        selectedIdx = Math.min(maxRender - 1, selectedIdx + 1);
        updateSelectedCardVisual();
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault?.();
      if (maxRender > 0) {
        selectedIdx = Math.max(0, Math.min(selectedIdx, maxRender - 1) - 1);
        updateSelectedCardVisual();
      }
    } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault?.();
      const target = visibleResults[selectedIdx];
      if (target) {
        annotatingItemId = annotatingItemId === target.id ? null : target.id;
        annotatingDraft = '';
        renderModalResults();
      }
    } else if (e.key === 'Enter') {
      e.preventDefault?.();
      executePrimaryAction(visibleResults[selectedIdx]);
    } else if (e.key === 'Escape') {
      e.preventDefault?.();
      if (annotatingItemId) {
        annotatingItemId = null;
        annotatingDraft = '';
        renderModalResults();
      } else {
        clearKeywordHighlights();
        closeSearch();
      }
    }
  }

  function onGlobalKeyDown(e) {
    if (!enabled || !mounted) return;
    if (e.isComposing || e.keyCode === 229) return;

    // 快捷键录制模式优先拦截按键
    if (modalOpen && recordingShortcut) {
      e.preventDefault?.();
      e.stopPropagation?.();
      if (e.key === 'Escape') {
        recordingShortcut = false;
        updateShortcutButtonText();
        return;
      }
      if (e.key === 'Backspace' || e.key === 'Delete') {
        currentShortcut = shortcutStore.reset();
        recordingShortcut = false;
        updateShortcutButtonText();
        showToast(getTextLabels().toastShortcutReset(formatShortcutLabelSafe(currentShortcut)), true);
        return;
      }
      const keyLower = String(e.key || '').toLowerCase();
      const isModifierOnly =
        keyLower === 'meta' ||
        keyLower === 'control' ||
        keyLower === 'ctrl' ||
        keyLower === 'alt' ||
        keyLower === 'option' ||
        keyLower === 'shift' ||
        keyLower === 'capslock';
      if (isModifierOnly) return;

      const normalized =
        typeof normalizeShortcutEvent === 'function' ? normalizeShortcutEvent(e) : null;
      if (!normalized) {
        showToast(getTextLabels().toastShortcutNeedMod, true);
        return;
      }
      const saved = shortcutStore.set(normalized);
      if (saved) {
        currentShortcut = saved;
        recordingShortcut = false;
        updateShortcutButtonText();
        showToast(getTextLabels().toastShortcutSaved(formatShortcutLabelSafe(currentShortcut)), true);
      }
      return;
    }

    currentShortcut = shortcutStore.get();
    const matchedShortcut =
      typeof matchesShortcutEvent === 'function'
        ? matchesShortcutEvent(e, currentShortcut)
        : (e.metaKey || e.ctrlKey) && e.shiftKey && String(e.key || '').toLowerCase() === 'k';
    if (matchedShortcut) {
      e.preventDefault?.();
      e.stopPropagation?.();
      if (modalOpen) closeSearch();
      else openSearch('current');
      return;
    }
    if (e.key === 'Escape') {
      if (modalOpen) {
        e.preventDefault?.();
        if (annotatingItemId) {
          annotatingItemId = null;
          annotatingDraft = '';
          renderModalResults();
          modalInput?.focus?.();
        } else {
          clearKeywordHighlights();
          closeSearch();
        }
      } else {
        clearKeywordHighlights();
      }
    }
  }

  function onGlobalMouseMove(e) {
    if (!enabled || !mounted || !railRoot) return;
    let hideByAnnot = false;
    try {
      hideByAnnot = Boolean(isAnnotatorPanelOpen?.());
    } catch {
      hideByAnnot = false;
    }
    if (hideByAnnot) {
      cancelRailHide();
      setRailRevealed(false);
      return;
    }
    const vw = Number(window.innerWidth) || 0;
    const clientX = Number(e?.clientX);
    if (!(vw > 0) || !Number.isFinite(clientX)) return;
    const inEdge = vw - clientX <= EDGE_REVEAL_PX;
    isPointerInEdge = inEdge;
    if (inEdge || isPointerOverRail) {
      cancelRailHide();
      setRailRevealed(true);
    } else if (isRailRevealed) {
      scheduleRailHide();
    }
  }

  function onViewportScroll() {
    if (!enabled || !mounted) return;
    if (scrollRaf) return;
    const schedule =
      typeof requestAnimationFrame === 'function'
        ? requestAnimationFrame
        : (cb) => setTimeout(cb, 32);
    scrollRaf = schedule(() => {
      scrollRaf = null;
      const nextIdx = computeActiveUserIndex();
      if (nextIdx !== activeUserIndex) {
        activeUserIndex = nextIdx;
        updateActiveTickVisual();
      }
      if (hasActiveHighlights()) {
        renderHighlightOverlayRects();
      }
    });
  }

  function onViewportResize() {
    if (!enabled || !mounted) return;
    syncLayout();
    onViewportScroll();
    if (hasActiveHighlights()) {
      renderHighlightOverlayRects();
    }
  }

  function scheduleRefresh() {
    if (refreshTimer) return;
    refreshTimer = setTimeout(() => {
      refreshTimer = null;
      if (!mounted) return;
      clearHistoryIfConversationChanged(resolveConversationId());
      mountFooterTrigger();
      collectCurrentMessages();
      activeUserIndex = computeActiveUserIndex();
      renderRail();
      if (modalOpen && activeTab === 'current' && !locatingItemId && !annotatingItemId) {
        renderModalResults();
      }
    }, 140);
  }

  function openSearch(tab = 'current') {
    if (!enabled) return;
    if (!mounted) start();
    if (!modalRoot) return;
    clearHistoryIfConversationChanged();
    currentShortcut = shortcutStore.get();
    recordingShortcut = false;
    collectCurrentMessages();
    syncTheme();
    updateLocalizedStaticTexts();
    modalOpen = true;
    activeTab = tab === 'history' ? 'history' : 'current';
    annotatingItemId = null;
    annotatingDraft = '';
    expandedItemId = null;
    locatingItemId = null;
    selectedIdx = 0;
    renderedLimit = PAGE_SIZE;
    tabCurrentBtn?.classList?.toggle?.('is-active', activeTab === 'current');
    tabHistoryBtn?.classList?.toggle?.('is-active', activeTab === 'history');
    updateHistoryMeta();
    renderFilters();
    renderModalResults();
    modalRoot.classList?.add?.('is-open');
    setTimeout(() => {
      if (modalOpen) modalInput?.focus?.();
    }, 0);
  }

  function closeSearch() {
    if (!modalOpen) return;
    modalOpen = false;
    locatingItemId = null;
    annotatingItemId = null;
    annotatingDraft = '';
    expandedItemId = null;
    recordingShortcut = false;
    cancelPendingScrollSteps();
    updateShortcutButtonText();
    modalRoot?.classList?.remove?.('is-open');
  }

  function normalizeArchiveItem(it, i, fallbackPrefix) {
    const text = String(it.text ?? '');
    const urls = Array.isArray(it.urls)
      ? it.urls.filter((u) => typeof u === 'string' && u)
      : typeof extractUrlsFromText === 'function'
        ? extractUrlsFromText(text, 10)
        : [];
    const attachments = Array.isArray(it.attachments) ? it.attachments : [];
    const rawIdx = Number(it.idx);
    return {
      id: String(it.id || `${fallbackPrefix}-${i}`),
      idx: Number.isFinite(rawIdx) ? rawIdx : i,
      role: it.role === 'user' ? 'user' : 'assistant',
      text,
      urls,
      attachments,
      timestampMs: Number.isFinite(Number(it.timestampMs)) ? Number(it.timestampMs) : null,
      beforeCompact: Boolean(it.beforeCompact),
    };
  }

  function updateProjectHistory(payload) {
    if (!payload || typeof payload !== 'object') return false;

    // 同步当前会话的 SQLite 完整历史（含压缩前未渲染消息）
    if (payload.current && typeof payload.current === 'object') {
      const cur = payload.current;
      if (cur.unchanged === true) {
        if (typeof cur.revision === 'string') currentHistoryState.revision = cur.revision;
        if (cur.itemCount !== undefined && cur.itemCount !== null && Number.isFinite(Number(cur.itemCount))) {
          currentHistoryState.itemCount = Number(cur.itemCount);
        }
        if (cur.compactedCount !== undefined && cur.compactedCount !== null && Number.isFinite(Number(cur.compactedCount))) {
          currentHistoryState.compactedCount = Number(cur.compactedCount);
        }
        if (typeof cur.status === 'string') currentHistoryState.status = cur.status;
      } else {
        const rawCurItems = Array.isArray(cur.items) ? cur.items : [];
        const normalizedCur = [];
        for (let i = 0; i < rawCurItems.length; i += 1) {
          const it = rawCurItems[i];
          if (!it || typeof it !== 'object') continue;
          normalizedCur.push(normalizeArchiveItem(it, i, 'cur'));
        }
        normalizedCur.sort((a, b) => a.idx - b.idx);
        currentHistoryState = {
          revision: typeof cur.revision === 'string' ? cur.revision : currentHistoryState.revision,
          itemCount:
            cur.itemCount !== undefined && cur.itemCount !== null && Number.isFinite(Number(cur.itemCount))
              ? Number(cur.itemCount)
              : normalizedCur.length,
          compactedCount:
            cur.compactedCount !== undefined && cur.compactedCount !== null && Number.isFinite(Number(cur.compactedCount))
              ? Number(cur.compactedCount)
              : normalizedCur.filter((m) => m.beforeCompact).length,
          items: normalizedCur,
          status: typeof cur.status === 'string' ? cur.status : normalizedCur.length > 0 ? 'ok' : 'empty',
        };
      }
      if (mounted) {
        collectCurrentMessages();
        renderRail();
        if (modalOpen && activeTab === 'current') {
          renderModalResults();
        }
      }
    }

    if (payload.unchanged === true) {
      if (typeof payload.revision === 'string') historyState.revision = payload.revision;
      if (typeof payload.projectLabel === 'string') historyState.projectLabel = payload.projectLabel;
      const rawCount = payload.itemCount ?? payload.totalCount;
      if (rawCount !== undefined && rawCount !== null && rawCount !== '' && Number.isFinite(Number(rawCount))) {
        historyState.totalCount = Number(rawCount);
      }
      if (typeof payload.status === 'string') historyState.status = payload.status;
      updateHistoryMeta();
      return true;
    }

    const rawItems = Array.isArray(payload.items) ? payload.items : [];
    const normalized = [];
    for (let i = 0; i < rawItems.length; i += 1) {
      const it = rawItems[i];
      if (!it || typeof it !== 'object') continue;
      const text = String(it.text ?? '');
      const urls = Array.isArray(it.urls)
        ? it.urls.filter((u) => typeof u === 'string' && u)
        : typeof extractUrlsFromText === 'function'
          ? extractUrlsFromText(text, 10)
          : [];
      const attachments = Array.isArray(it.attachments) ? it.attachments : [];
      normalized.push({
        id: String(it.id || `hist-${i}`),
        role: it.role === 'user' ? 'user' : 'assistant',
        text,
        convId: String(it.conversationId || it.convId || ''),
        convTitle: String(it.convTitle || ''),
        branch: String(it.branch || ''),
        timestampMs: Number.isFinite(Number(it.timestampMs)) ? Number(it.timestampMs) : null,
        urls,
        attachments,
      });
    }

    const rawTotalCount = payload.itemCount ?? payload.totalCount;
    historyState = {
      revision: typeof payload.revision === 'string' ? payload.revision : historyState.revision,
      projectLabel: typeof payload.projectLabel === 'string' ? payload.projectLabel : '',
      totalCount:
        rawTotalCount !== undefined && rawTotalCount !== null && rawTotalCount !== '' && Number.isFinite(Number(rawTotalCount))
          ? Number(rawTotalCount)
          : normalized.length,
      items: normalized,
      status: typeof payload.status === 'string' ? payload.status : 'ready',
    };
    updateHistoryMeta();
    if (modalOpen && activeTab === 'history') {
      renderModalResults();
    }
    return true;
  }

  function getHistoryRevision() {
    return historyState.revision || '';
  }

  function getCurrentHistoryRevision() {
    return currentHistoryState.revision || '';
  }

  function onDomMutations(mutations) {
    if (!mounted || !enabled) return;
    if (!Array.isArray(mutations) || mutations.length === 0) return;
    let relevant = false;
    for (const m of mutations) {
      const target = m.target;
      if (target?.closest?.('[data-ag-zh-ui="1"]')) continue;
      if (m.type === 'childList') {
        relevant = true;
        break;
      }
    }
    if (relevant) {
      scheduleRefresh();
    }
  }

  function setEnabled(next) {
    enabled = Boolean(next);
    if (!enabled) {
      closeSearch();
      hidePreview();
      cancelRailHide();
      isPointerInEdge = false;
      isPointerOverRail = false;
      setRailRevealed(false);
    } else if (mounted) {
      collectCurrentMessages();
      renderRail();
    }
    if (triggerBtn) {
      triggerBtn.style.display = enabled ? 'inline-flex' : 'none';
    }
    syncLayout();
  }

  function setLang(nextLang) {
    const normalized = nextLang === 'en' ? 'en' : 'zh';
    if (normalized === lang) return;
    lang = normalized;
    updateLocalizedStaticTexts();
    renderFilters();
    if (modalOpen) renderModalResults();
    renderRail();
  }

  function start() {
    if (mounted || !isDesktopTopWindow()) return;
    mounted = true;
    lastConvId = resolveConversationId();
    mountDom();
    collectCurrentMessages();
    activeUserIndex = computeActiveUserIndex();
    renderRail();

    window.addEventListener?.('scroll', onViewportScroll, true);
    window.addEventListener?.('resize', onViewportResize);
    document.addEventListener?.('keydown', onGlobalKeyDown, true);
    document.addEventListener?.('mousemove', onGlobalMouseMove, true);
  }

  function cleanup() {
    if (scrollRaf) {
      try {
        if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(scrollRaf);
        else clearTimeout(scrollRaf);
      } catch {}
      scrollRaf = null;
    }
    if (refreshTimer) {
      clearTimeout(refreshTimer);
      refreshTimer = null;
    }
    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
    if (longPressTimer) {
      clearTimeout(longPressTimer);
      longPressTimer = null;
    }
    cancelRailHide();
    cancelPendingScrollSteps();
    clearKeywordHighlights();
    clearFlash();

    try {
      window.removeEventListener?.('scroll', onViewportScroll, true);
      window.removeEventListener?.('resize', onViewportResize);
      document.removeEventListener?.('keydown', onGlobalKeyDown, true);
      document.removeEventListener?.('mousemove', onGlobalMouseMove, true);
    } catch {}

    try {
      document.documentElement?.removeAttribute?.(DARK_ROOT_ATTR);
      railHost?.remove?.();
      modalHost?.remove?.();
      triggerBtn?.remove?.();
      hlLayerEl?.remove?.();
      styleEl?.remove?.();
    } catch {}

    mounted = false;
    modalOpen = false;
    recordingShortcut = false;
    expandedItemId = null;
    locatingItemId = null;
    isRailRevealed = false;
    isPointerInEdge = false;
    isPointerOverRail = false;
    railHost = null;
    railShadow = null;
    railRoot = null;
    railSearchBtn = null;
    railTicksEl = null;
    previewEl = null;
    toastEl = null;
    triggerBtn = null;
    triggerFooter = null;
    hlLayerEl = null;
    modalHost = null;
    modalShadow = null;
    modalRoot = null;
    modalBackdrop = null;
    modalInput = null;
    tabCurrentBtn = null;
    tabHistoryBtn = null;
    historyMetaEl = null;
    compactBadgeEl = null;
    filterWrap = null;
    starOnlyBtn = null;
    resultsEl = null;
    shortcutBtn = null;
    modalToastEl = null;
    styleEl = null;
    railTickElements = [];
    currentMessages = [];
    userNodes = [];
    visibleResults = [];
  }

  return {
    start,
    setEnabled,
    setLang,
    syncTheme,
    syncLayout,
    onDomMutations,
    openSearch,
    closeSearch,
    updateProjectHistory,
    getHistoryRevision,
    getCurrentHistoryRevision,
    cleanup,
  };
}
