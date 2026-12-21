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
  const USER_MSG_SELECTOR = '[data-testid="user-message-content"]';
  const AI_MSG_SELECTOR =
    '[data-testid="planner-response-text"], [data-testid="agent-response"] [data-markdown-root], [data-message-author-role="assistant"]';
  const LONG_PRESS_MS = 450;
  const FLASH_DURATION_MS = 1800;
  const MAX_RENDER_RESULTS = 80;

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
  let annotatingItemId = null;
  let annotatingDraft = '';
  let hoveredNodeId = null;
  let activeUserIndex = 0;
  let lastConvId = '__default__';

  let currentMessages = []; // 完整会话条目（user + assistant）
  let userNodes = []; // 时间轴用户提问节点
  let visibleResults = []; // 当前搜索浮层渲染结果

  let historyState = {
    revision: '',
    projectLabel: '',
    totalCount: 0,
    items: [],
    status: 'idle',
  };

  let styleEl = null;
  let railHost = null;
  let railShadow = null;
  let railRoot = null;
  let railSearchBtn = null;
  let railTicksEl = null;
  let previewEl = null;
  let toastEl = null;

  let modalHost = null;
  let modalShadow = null;
  let modalRoot = null;
  let modalBackdrop = null;
  let modalInput = null;
  let tabCurrentBtn = null;
  let tabHistoryBtn = null;
  let historyMetaEl = null;
  let filterWrap = null;
  let starOnlyBtn = null;
  let resultsEl = null;
  let modalToastEl = null;

  let scrollRaf = null;
  let refreshTimer = null;
  let flashTimer = null;
  let flashTargetEl = null;
  let toastTimer = null;
  let longPressTimer = null;
  let longPressFired = false;
  let railTickElements = [];

  const starStore =
    typeof createNavigatorStarStore === 'function'
      ? createNavigatorStarStore()
      : {
          getStars: () => new Set(),
          isStarred: () => false,
          toggleStar: () => false,
        };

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
    if (lang === 'en') {
      return {
        searchTip: 'Search Chat & Project History (⌘⇧K)',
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
        actionCopy: 'Copy',
        actionAnnotate: 'Annotate',
        actionAddNote: 'Add Note',
        actionCancel: 'Cancel',
        annotPlaceholder: 'Add a note, e.g. we covered this earlier, please check again…',
        defaultAnnotComment: '(Please revisit this)',
        toastAddedNote: 'Added to annotation notes',
        toastCopiedQuote: 'Copied quote to clipboard',
        toastCopiedUrl: 'Copied link to clipboard',
        toastCopiedText: 'Copied to clipboard',
        toastCopyFailed: 'Copy failed, please copy manually',
        toastStarred: 'Starred prompt',
        toastUnstarred: 'Removed star',
        emptyCurrent: 'No matching messages in this chat.',
        emptyHistory: 'No matching project history yet.',
        historyWaiting: 'Waiting for project history sync…',
        starredBadge: 'Starred',
        justNow: 'just now',
        hintNav: '↑↓ Select · Enter Action · ⌘Enter Annotate · Esc Close',
        closeAria: 'Close search',
        untitledConv: 'Untitled chat',
      };
    }
    return {
      searchTip: '搜索对话与同项目历史 (⌘⇧K)',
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
      actionCopy: '复制',
      actionAnnotate: '加批注',
      actionAddNote: '加入便签',
      actionCancel: '取消',
      annotPlaceholder: '补充一句，例如：这个之前说过，你再看一眼…',
      defaultAnnotComment: '（请再看一眼这里）',
      toastAddedNote: '已加入本轮批注便签',
      toastCopiedQuote: '已复制引用到剪贴板',
      toastCopiedText: '已复制到剪贴板',
      toastCopiedUrl: '已复制链接到剪贴板',
      toastCopyFailed: '复制失败，请手动复制',
      toastStarred: '已标星收藏',
      toastUnstarred: '已取消标星',
      emptyCurrent: '当前对话没有匹配的条目',
      emptyHistory: '暂无匹配的同项目历史记录',
      historyWaiting: '同项目历史索引同步中…',
      starredBadge: '已标星',
      justNow: '刚刚',
      hintNav: '↑↓ 选择 · Enter 定位/复制 · ⌘Enter 加批注 · Esc 关闭',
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

  function extractAttachmentsFromElement(el) {
    if (!el || typeof el.querySelectorAll !== 'function') return [];
    const seen = new Set();
    const list = [];
    const pushName = (rawName, kind) => {
      const name = String(rawName ?? '').trim();
      if (!name || seen.has(name)) return;
      seen.add(name);
      list.push({ name, kind: kind || 'file' });
    };

    try {
      const imgs = el.querySelectorAll('img');
      for (const img of imgs) {
        if (img.closest?.('[data-ag-zh-ui="1"]')) continue;
        const alt = img.getAttribute?.('alt')?.trim();
        if (alt) {
          pushName(alt, 'image');
        } else {
          const src = String(img.getAttribute?.('src') || '');
          const cleanPath = src.split('?')[0].split('#')[0];
          const base = cleanPath.split('/').pop() || '';
          pushName(base && !base.startsWith('data:') ? base : lang === 'en' ? 'Image' : '图片', 'image');
        }
      }
    } catch {}

    try {
      const badges = el.querySelectorAll(
        '[data-testid*="attachment"], [data-testid*="file-title"], .file-pill, [data-file-name], [data-file-uri]'
      );
      for (const b of badges) {
        if (b.closest?.('[data-ag-zh-ui="1"]')) continue;
        const name =
          b.getAttribute?.('data-file-name') ||
          b.getAttribute?.('title') ||
          readElementText(b);
        if (name && name.length <= 120) {
          pushName(name, 'file');
        }
      }
    } catch {}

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
    const collected = [];
    const users = [];
    let userIdx = 0;

    for (let i = 0; i < entries.length; i += 1) {
      const { el, role } = entries[i];
      const text = readElementText(el);
      const urls = extractUrlsFromElement(el, text);
      const attachments = extractAttachmentsFromElement(el);
      if (!text && urls.length === 0 && attachments.length === 0) continue;

      const baseHash = `${role === 'user' ? 'u' : 'a'}:${shortHash(text || urls.join(',') || attachments.map((a) => a.name).join(','))}`;
      const occ = (hashCounts.get(baseHash) || 0) + 1;
      hashCounts.set(baseHash, occ);
      const id = occ > 1 ? `${baseHash}:${occ}` : baseHash;

      const item = {
        id,
        role,
        text,
        urls,
        attachments,
        order: i,
        el,
        userIndex: role === 'user' ? ++userIdx : 0,
      };
      collected.push(item);
      if (role === 'user') users.push(item);
    }

    currentMessages = collected;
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

  function locateItem(item) {
    if (!item || !item.el) return false;
    if (item.el.isConnected === false) {
      collectCurrentMessages();
      const matched = currentMessages.find((m) => m.id === item.id);
      if (!matched?.el) return false;
      item = matched;
    }
    try {
      item.el.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    } catch {
      try {
        item.el.scrollIntoView?.();
      } catch {}
    }
    flashElement(item.el);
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
        right: 6px;
        top: 50%;
        transform: translateY(-50%);
        width: 24px;
        max-height: 62vh;
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 6px;
        padding: 6px 0;
        border-radius: 9999px;
        z-index: 2147483635;
        user-select: none;
        transition: opacity 0.22s ease, transform 0.24s cubic-bezier(0.32, 0.72, 0, 1);
        pointer-events: auto;
      }
      .nav-rail.is-hidden {
        opacity: 0;
        pointer-events: none;
        transform: translateY(-50%) translateX(8px);
      }
      .nav-search-btn {
        width: 24px;
        height: 24px;
        border-radius: 9999px;
        border: 1px solid rgba(128, 136, 148, 0.34);
        background: linear-gradient(160deg, rgba(255, 255, 255, 0.56) 0%, rgba(244, 247, 252, 0.30) 100%);
        backdrop-filter: blur(12px) saturate(185%);
        -webkit-backdrop-filter: blur(12px) saturate(185%);
        color: rgba(30, 41, 59, 0.78);
        display: inline-flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        padding: 0;
        box-shadow: 0 4px 14px -4px rgba(15, 23, 42, 0.16), inset 0 1px 1px rgba(255, 255, 255, 0.9);
        transition: transform 0.18s ease, border-color 0.18s ease, color 0.18s ease, background 0.18s ease;
        flex-shrink: 0;
      }
      .nav-search-btn:hover {
        transform: scale(1.08);
        border-color: rgba(10, 122, 255, 0.55);
        color: #0A7AFF;
      }
      .nav-rail.is-dark .nav-search-btn {
        border-color: rgba(186, 194, 206, 0.30);
        background: linear-gradient(160deg, rgba(46, 52, 64, 0.62) 0%, rgba(28, 32, 42, 0.42) 100%);
        color: rgba(235, 240, 248, 0.84);
        box-shadow: 0 6px 18px -6px rgba(0, 0, 0, 0.55), inset 0 1px 1px rgba(255, 255, 255, 0.25);
      }
      .nav-rail.is-dark .nav-search-btn:hover {
        border-color: rgba(100, 210, 255, 0.65);
        color: #64D2FF;
      }
      .nav-ticks {
        width: 22px;
        max-height: calc(62vh - 42px);
        overflow-y: auto;
        overflow-x: visible;
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 6px;
        padding: 4px 0;
        scrollbar-width: none;
      }
      .nav-ticks::-webkit-scrollbar {
        display: none;
      }
      .nav-tick {
        position: relative;
        width: 18px;
        height: 10px;
        border: none;
        background: transparent;
        padding: 0;
        display: flex;
        align-items: center;
        justify-content: flex-end;
        cursor: pointer;
        flex-shrink: 0;
      }
      .nav-tick-bar {
        display: block;
        width: 7px;
        height: 3.5px;
        border-radius: 9999px;
        background: rgba(100, 116, 139, 0.42);
        transition: width 0.2s cubic-bezier(0.32, 0.72, 0, 1), height 0.2s ease, background 0.18s ease, box-shadow 0.2s ease;
      }
      .nav-rail.is-dark .nav-tick-bar {
        background: rgba(203, 213, 225, 0.34);
      }
      .nav-tick:hover .nav-tick-bar {
        width: 12px;
        background: rgba(10, 122, 255, 0.78);
      }
      .nav-rail.is-dark .nav-tick:hover .nav-tick-bar {
        background: rgba(100, 210, 255, 0.85);
      }
      .nav-tick.is-active .nav-tick-bar {
        width: 15px;
        height: 5px;
        background: #0A7AFF;
        box-shadow: 0 0 0 3px rgba(10, 122, 255, 0.18);
      }
      .nav-rail.is-dark .nav-tick.is-active .nav-tick-bar {
        background: #64D2FF;
        box-shadow: 0 0 0 3px rgba(100, 210, 255, 0.22);
      }
      .nav-tick.is-starred .nav-tick-bar {
        background: #F59E0B;
        box-shadow: 0 0 0 2px rgba(245, 158, 11, 0.24);
      }
      .nav-tick.is-starred.is-active .nav-tick-bar {
        background: #F59E0B;
        box-shadow: 0 0 0 3px rgba(245, 158, 11, 0.34);
      }
      .nav-preview {
        position: fixed;
        right: 36px;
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
        right: 38px;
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
      .nav-history-meta {
        font-size: 11.5px;
        opacity: 0.64;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        max-width: 260px;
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
      .nav-foot {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 7px 14px;
        border-top: 1px solid rgba(120, 128, 140, 0.14);
        font-size: 11px;
        opacity: 0.62;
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
    `;
    document.head.appendChild(style);
    styleEl = style;
  }

  function mountDom() {
    if (!document.body || typeof document.createElement !== 'function') return;
    if (railHost && railHost.isConnected && modalHost && modalHost.isConnected) return;

    ensureFlashStyle();

    // 1. 时间轴 Host (Shadow DOM)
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

    railSearchBtn = document.createElement('button');
    railSearchBtn.type = 'button';
    railSearchBtn.className = 'nav-search-btn';
    railSearchBtn.setAttribute('aria-label', getTextLabels().searchTip);
    railSearchBtn.setAttribute('title', getTextLabels().searchTip);
    railSearchBtn.innerHTML =
      '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"></circle><line x1="20" y1="20" x2="16.2" y2="16.2"></line></svg>';
    railSearchBtn.addEventListener('click', (e) => {
      e.stopPropagation?.();
      openSearch('current');
    });

    railTicksEl = document.createElement('div');
    railTicksEl.className = 'nav-ticks';

    previewEl = document.createElement('div');
    previewEl.className = 'nav-preview';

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

    historyMetaEl = document.createElement('span');
    historyMetaEl.className = 'nav-history-meta';

    tabsBar.appendChild(tabsGroup);
    tabsBar.appendChild(historyMetaEl);

    filterWrap = document.createElement('div');
    filterWrap.className = 'nav-filters-bar';

    resultsEl = document.createElement('div');
    resultsEl.className = 'nav-results';

    const foot = document.createElement('div');
    foot.className = 'nav-foot';
    const footHint = document.createElement('span');
    footHint.className = 'nav-foot-hint';
    foot.appendChild(footHint);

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
  }

  function updateLocalizedStaticTexts() {
    const t = getTextLabels();
    if (railSearchBtn) {
      railSearchBtn.setAttribute('aria-label', t.searchTip);
      railSearchBtn.setAttribute('title', t.searchTip);
    }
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
    if (activeTab !== 'history') {
      historyMetaEl.textContent = '';
      return;
    }
    const count = historyState.items.length || historyState.totalCount || 0;
    const label = historyState.projectLabel || '';
    if (label) {
      historyMetaEl.textContent = lang === 'en' ? `${label} · ${count} items` : `${label} · ${count} 条`;
    } else if (count > 0) {
      historyMetaEl.textContent = lang === 'en' ? `${count} items` : `${count} 条历史`;
    } else {
      historyMetaEl.textContent = getTextLabels().historyWaiting;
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
  }

  function clearHistoryIfConversationChanged(nextConvId = resolveConversationId()) {
    if (nextConvId === lastConvId) return false;
    lastConvId = nextConvId;
    activeUserIndex = 0;
    hidePreview();
    historyState = {
      revision: '',
      projectLabel: '',
      totalCount: 0,
      items: [],
      status: 'empty',
    };
    updateHistoryMeta();
    if (modalOpen && activeTab === 'history') {
      renderModalResults();
    }
    return true;
  }

  function syncLayout() {
    clearHistoryIfConversationChanged();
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

    if ((item.urls?.length || 0) > 0 || (item.attachments?.length || 0) > 0) {
      const meta = document.createElement('div');
      meta.className = 'nav-preview-meta';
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
        longPressFired = false;
        cancelLongPress();
        longPressTimer = setTimeout(() => {
          longPressTimer = null;
          longPressFired = true;
          const nowStarred = starStore.toggleStar(resolveConversationId(), item.id);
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
        locateItem(item);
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

    const maxRender = Math.min(visibleResults.length, MAX_RENDER_RESULTS);
    if (selectedIdx >= maxRender) {
      selectedIdx = Math.max(0, maxRender - 1);
    }

    resultsEl.textContent = '';

    if (visibleResults.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'nav-empty';
      empty.textContent = activeTab === 'history' ? t.emptyHistory : t.emptyCurrent;
      resultsEl.appendChild(empty);
      return;
    }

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
      primaryBtn.textContent = activeTab === 'current' ? t.actionLocate : t.actionCopy;
      primaryBtn.addEventListener('click', (e) => {
        e.stopPropagation?.();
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
      if (snippetText) {
        const snippetDiv = document.createElement('div');
        snippetDiv.className = 'nav-snippet';
        appendHighlightedText(snippetDiv, snippetText, searchQuery);
        card.appendChild(snippetDiv);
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
  }

  function updateSelectedCardVisual() {
    if (!resultsEl || !resultsEl.children) return;
    const children = resultsEl.children;
    for (let i = 0; i < children.length; i += 1) {
      const child = children[i];
      const active = i === selectedIdx;
      child.classList?.toggle?.('is-selected', active);
      if (active) {
        child.scrollIntoView?.({ block: 'nearest' });
      }
    }
  }

  async function executePrimaryAction(item) {
    if (!item) return;
    if (activeTab === 'current') {
      closeSearch();
      locateItem(item);
    } else {
      const copyPayload = item.text || (item.urls?.[0] ?? '');
      const copied = await copyText(copyPayload);
      const t = getTextLabels();
      showToast(copied ? t.toastCopiedText : t.toastCopyFailed, true);
    }
  }

  function onModalInputKeyDown(e) {
    if (!modalOpen) return;
    if (e.isComposing || e.keyCode === 229) return;
    const maxRender = Math.min(visibleResults.length, MAX_RENDER_RESULTS);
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
        closeSearch();
      }
    }
  }

  function onGlobalKeyDown(e) {
    if (!enabled || !mounted) return;
    if (e.isComposing || e.keyCode === 229) return;
    const key = String(e.key || '').toLowerCase();
    if ((e.metaKey || e.ctrlKey) && e.shiftKey && key === 'k') {
      e.preventDefault?.();
      e.stopPropagation?.();
      if (modalOpen) closeSearch();
      else openSearch('current');
      return;
    }
    if (modalOpen && e.key === 'Escape') {
      e.preventDefault?.();
      if (annotatingItemId) {
        annotatingItemId = null;
        annotatingDraft = '';
        renderModalResults();
        modalInput?.focus?.();
      } else {
        closeSearch();
      }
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
    });
  }

  function onViewportResize() {
    if (!enabled || !mounted) return;
    syncLayout();
    onViewportScroll();
  }

  function scheduleRefresh() {
    if (refreshTimer) return;
    refreshTimer = setTimeout(() => {
      refreshTimer = null;
      if (!mounted) return;
      clearHistoryIfConversationChanged(resolveConversationId());
      collectCurrentMessages();
      activeUserIndex = computeActiveUserIndex();
      renderRail();
      if (modalOpen && activeTab === 'current') {
        renderModalResults();
      }
    }, 140);
  }

  function openSearch(tab = 'current') {
    if (!enabled) return;
    if (!mounted) start();
    if (!modalRoot) return;
    clearHistoryIfConversationChanged();
    collectCurrentMessages();
    syncTheme();
    updateLocalizedStaticTexts();
    modalOpen = true;
    activeTab = tab === 'history' ? 'history' : 'current';
    annotatingItemId = null;
    annotatingDraft = '';
    selectedIdx = 0;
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
    annotatingItemId = null;
    annotatingDraft = '';
    modalRoot?.classList?.remove?.('is-open');
  }

  function updateProjectHistory(payload) {
    if (!payload || typeof payload !== 'object') return false;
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
    } else if (mounted) {
      collectCurrentMessages();
      renderRail();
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
    clearFlash();

    try {
      window.removeEventListener?.('scroll', onViewportScroll, true);
      window.removeEventListener?.('resize', onViewportResize);
      document.removeEventListener?.('keydown', onGlobalKeyDown, true);
    } catch {}

    try {
      railHost?.remove?.();
      modalHost?.remove?.();
      styleEl?.remove?.();
    } catch {}

    mounted = false;
    modalOpen = false;
    railHost = null;
    railShadow = null;
    railRoot = null;
    railSearchBtn = null;
    railTicksEl = null;
    previewEl = null;
    toastEl = null;
    modalHost = null;
    modalShadow = null;
    modalRoot = null;
    modalBackdrop = null;
    modalInput = null;
    tabCurrentBtn = null;
    tabHistoryBtn = null;
    historyMetaEl = null;
    filterWrap = null;
    starOnlyBtn = null;
    resultsEl = null;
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
    cleanup,
  };
}
