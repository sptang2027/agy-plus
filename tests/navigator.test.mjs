import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import {
  extractUrlsFromText,
  filterAndRankSearchItems,
  splitHighlightParts,
  formatNavigatorSnippet,
  createNavigatorStarStore,
  countQueryMatches,
  normalizeComparableText,
  mergeCurrentConversationItems,
  DEFAULT_NAV_SHORTCUT,
  normalizeShortcutEvent,
  matchesShortcutEvent,
  formatShortcutLabel,
  createShortcutStore,
} from '../src/runtime/navigator-core.js';
import { createDesktopNavigatorController } from '../src/runtime/navigator.js';
import { createAnnotationStore } from '../src/runtime/annotator-core.js';
import { createDesktopAnnotatorController } from '../src/runtime/annotator.js';

function createNavigatorMiniDom({ convId = 'conv-nav-1', pathname = `/c/${convId}` } = {}) {
  const docListeners = new Map();
  const winListeners = new Map();
  const storageMap = new Map();
  const copiedTexts = [];

  class FakeEl {
    constructor(tag = 'div') {
      this.nodeType = 1;
      this.tagName = String(tag).toUpperCase();
      this.attrs = new Map();
      this.style = {};
      this.children = [];
      this.parentElement = null;
      this.isConnected = true;
      this.listeners = new Map();
      this._textContent = '';
      this._innerHTML = '';
      this.value = '';
      this.type = '';
      this.focused = false;
      this.scrolledIntoView = false;
      this.classSet = new Set();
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

    get textContent() {
      if (this.children.length > 0 && !this._textContent) {
        return this.children.map((c) => c.textContent).join('');
      }
      return this._textContent;
    }
    set textContent(val) {
      this._textContent = String(val ?? '');
      if (val === '') this.children = [];
    }

    get innerHTML() {
      return this._innerHTML;
    }

    set innerHTML(val) {
      const html = String(val ?? '');
      this._innerHTML = html;
      this.children = [];
      this._textContent = '';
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
          if (text.trim()) stack[stack.length - 1]._textContent += text;
          break;
        }
        if (lt > i) {
          const text = html.slice(i, lt);
          if (text.trim()) stack[stack.length - 1]._textContent += text;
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

        // 查找标签结束符（跳过引号内的 >）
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
        const el = new FakeEl(tagLower);

        ATTR_RE.lastIndex = 0;
        let am;
        while ((am = ATTR_RE.exec(attrStr)) !== null) {
          const name = am[1];
          const v = am[2] ?? am[3] ?? am[4] ?? '';
          if (name === 'class') {
            el.className = v;
          } else if (name === 'type') {
            el.type = v;
            el.setAttribute(name, v);
          } else if (name === 'value') {
            el.value = v;
            el.setAttribute(name, v);
          } else {
            el.setAttribute(name, v);
          }
        }

        stack[stack.length - 1].appendChild(el);
        i = gt + 1;

        if (!selfClosing && RAW_TEXT_TAGS.has(tagLower)) {
          const closeRe = new RegExp(`</\\s*${tagLower}\\s*>`, 'i');
          const rest = html.slice(i);
          const cm = closeRe.exec(rest);
          if (cm) {
            el._textContent = rest.slice(0, cm.index);
            i += cm.index + cm[0].length;
          } else {
            el._textContent = rest;
            i = html.length;
          }
          continue;
        }

        if (!selfClosing && !VOID_TAGS.has(tagLower)) {
          stack.push(el);
        }
      }
    }

    get innerText() {
      return this.textContent;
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

    get firstChild() {
      return this.children[0] || null;
    }

    get lastElementChild() {
      return this.children[this.children.length - 1] || null;
    }

    appendChild(child) {
      if (child.parentElement) child.remove();
      child.parentElement = this;
      child.isConnected = true;
      this.children.push(child);
      return child;
    }

    insertBefore(child, refNode) {
      if (child.parentElement) child.remove();
      child.parentElement = this;
      child.isConnected = true;
      if (!refNode) {
        this.children.push(child);
        return child;
      }
      const idx = this.children.indexOf(refNode);
      if (idx >= 0) this.children.splice(idx, 0, child);
      else this.children.push(child);
      return child;
    }

    remove() {
      if (this.parentElement) {
        const idx = this.parentElement.children.indexOf(this);
        if (idx >= 0) this.parentElement.children.splice(idx, 1);
      }
      this.parentElement = null;
      this.isConnected = false;
    }

    contains(other) {
      let cur = other;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentElement;
      }
      return false;
    }

    matches(sel) {
      return sel.split(',').some((part) => {
        const s = part.trim();
        if (!s) return false;
        if (s.includes(' ')) {
          const parts = s.split(/\s+/);
          const leaf = parts[parts.length - 1];
          if (!this.matches(leaf)) return false;
          let anc = this.parentElement;
          const parentSel = parts.slice(0, -1).join(' ');
          while (anc) {
            if (anc.matches(parentSel)) return true;
            anc = anc.parentElement;
          }
          return false;
        }
        const tagAttr = s.match(/^([a-z0-9]+)\[([^=\]]+)(?:=["']?([^"'\]]*)["']?)?\]$/i);
        if (tagAttr) {
          if (this.tagName !== tagAttr[1].toUpperCase()) return false;
          if (tagAttr[3] === undefined) return this.attrs.has(tagAttr[2]);
          return this.getAttribute(tagAttr[2]) === tagAttr[3];
        }
        if (/^(?:\[[^\]]+\]){2,}$/.test(s)) {
          const chunks = s.match(/\[[^\]]+\]/g) || [];
          return chunks.every((chunk) => this.matches(chunk));
        }
        if (s.startsWith('[') && s.endsWith(']')) {
          const inner = s.slice(1, -1);
          if (inner.includes('*=')) {
            const [k, v] = inner.split('*=');
            const cleanV = v.trim().replace(/^["']|["']$/g, '');
            return String(this.getAttribute(k.trim()) || '').includes(cleanV);
          }
          const eq = inner.indexOf('=');
          if (eq === -1) return this.attrs.has(inner);
          const k = inner.slice(0, eq).trim();
          const v = inner.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
          return this.getAttribute(k) === v;
        }
        if (s.startsWith('.')) return this.classList.contains(s.slice(1));
        return this.tagName === s.toUpperCase();
      });
    }

    closest(sel) {
      let cur = this;
      while (cur) {
        if (cur.matches(sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }

    querySelectorAll(sel) {
      const out = [];
      const walk = (node) => {
        for (const c of node.children) {
          if (c.matches(sel)) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    }

    querySelector(sel) {
      return this.querySelectorAll(sel)[0] || null;
    }

    getBoundingClientRect() {
      return { left: 100, right: 600, top: 200, bottom: 260, width: 500, height: 60 };
    }

    scrollIntoView() {
      this.scrolledIntoView = true;
    }

    focus() {
      this.focused = true;
    }

    select() {}

    click() {
      this.dispatchEvent({ type: 'click', target: this, preventDefault() {}, stopPropagation() {} });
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

    attachShadow() {
      const sr = new FakeEl('shadow-root');
      sr.host = this;
      this.shadowRoot = sr;
      return sr;
    }
  }

  const head = new FakeEl('head');
  const body = new FakeEl('body');
  const htmlEl = new FakeEl('html');
  htmlEl.appendChild(head);
  htmlEl.appendChild(body);

  const convView = new FakeEl('div');
  convView.setAttribute('data-testid', 'conversation-view');
  convView.setAttribute('data-cascade-id', convId);
  body.appendChild(convView);

  const u1 = new FakeEl('div');
  u1.setAttribute('data-testid', 'user-message-content');
  u1.textContent = '请帮我看看 https://github.com/sptang2026/agy-plus 这个仓库的架构';
  const a1 = new FakeEl('div');
  a1.setAttribute('data-testid', 'planner-response-text');
  a1.textContent = '好的，我已经整理好了发布方案，附件截图如下';
  const img1 = new FakeEl('img');
  img1.setAttribute('alt', 'architecture.png');
  a1.appendChild(img1);

  const u2 = new FakeEl('div');
  u2.setAttribute('data-testid', 'user-message-content');
  u2.textContent = '第二步把 liquid glass 配色也同步检查一下';

  convView.appendChild(u1);
  convView.appendChild(a1);
  convView.appendChild(u2);

  const doc = {
    head,
    body,
    documentElement: htmlEl,
    createElement: (tag) => new FakeEl(tag),
    querySelectorAll: (sel) => htmlEl.querySelectorAll(sel),
    querySelector: (sel) => htmlEl.querySelector(sel),
    execCommand: () => true,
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
    dispatchEvent: (evt) => {
      for (const fn of [...(docListeners.get(evt.type) || [])]) fn(evt);
    },
  };

  const win = {
    location: { protocol: 'http:', hostname: '127.0.0.1', pathname },
    innerWidth: 1280,
    innerHeight: 800,
    localStorage: {
      getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
      setItem: (k, v) => storageMap.set(k, String(v)),
      removeItem: (k) => storageMap.delete(k),
    },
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
      for (const fn of [...(winListeners.get(evt.type) || [])]) fn(evt);
    },
  };
  win.window = win;
  win.self = win;
  win.top = win;

  const nav = {
    clipboard: {
      writeText: async (text) => {
        copiedTexts.push(String(text));
      },
    },
  };

  return {
    doc,
    win,
    nav,
    body,
    head,
    u1,
    a1,
    u2,
    copiedTexts,
    getListenerCounts: () => ({
      doc: [...docListeners.values()].reduce((acc, arr) => acc + arr.length, 0),
      win: [...winListeners.values()].reduce((acc, arr) => acc + arr.length, 0),
    }),
  };
}

function createTimerTracker() {
  const origSetTimeout = globalThis.setTimeout;
  const origClearTimeout = globalThis.clearTimeout;
  const origSetInterval = globalThis.setInterval;
  const origClearInterval = globalThis.clearInterval;
  const timeouts = new Set();
  const intervals = new Set();
  return {
    setTimeout: (...args) => {
      const handle = origSetTimeout(...args);
      handle?.unref?.();
      timeouts.add(handle);
      return handle;
    },
    clearTimeout: (handle) => {
      timeouts.delete(handle);
      return origClearTimeout(handle);
    },
    setInterval: (...args) => {
      const handle = origSetInterval(...args);
      handle?.unref?.();
      intervals.add(handle);
      return handle;
    },
    clearInterval: (handle) => {
      intervals.delete(handle);
      return origClearInterval(handle);
    },
    clearAll: () => {
      for (const handle of intervals) origClearInterval(handle);
      intervals.clear();
      for (const handle of timeouts) origClearTimeout(handle);
      timeouts.clear();
    },
  };
}

function withNavigatorGlobals(env, fn) {
  const keys = [
    'window',
    'document',
    'location',
    'navigator',
    'setTimeout',
    'clearTimeout',
    'setInterval',
    'clearInterval',
    'extractUrlsFromText',
    'filterAndRankSearchItems',
    'splitHighlightParts',
    'formatNavigatorSnippet',
    'createNavigatorStarStore',
    'countQueryMatches',
    'normalizeComparableText',
    'mergeCurrentConversationItems',
    'DEFAULT_NAV_SHORTCUT',
    'normalizeShortcutEvent',
    'matchesShortcutEvent',
    'formatShortcutLabel',
    'createShortcutStore',
  ];
  const prevDescriptors = new Map();
  for (const k of keys) {
    prevDescriptors.set(k, Object.getOwnPropertyDescriptor(globalThis, k));
  }
  const timers = createTimerTracker();

  globalThis.window = env.win;
  globalThis.document = env.doc;
  globalThis.location = env.win.location;
  Object.defineProperty(globalThis, 'navigator', {
    value: env.nav,
    configurable: true,
    writable: true,
  });
  globalThis.setTimeout = timers.setTimeout;
  globalThis.clearTimeout = timers.clearTimeout;
  globalThis.setInterval = timers.setInterval;
  globalThis.clearInterval = timers.clearInterval;
  globalThis.extractUrlsFromText = extractUrlsFromText;
  globalThis.filterAndRankSearchItems = filterAndRankSearchItems;
  globalThis.splitHighlightParts = splitHighlightParts;
  globalThis.formatNavigatorSnippet = formatNavigatorSnippet;
  globalThis.createNavigatorStarStore = createNavigatorStarStore;
  globalThis.countQueryMatches = countQueryMatches;
  globalThis.normalizeComparableText = normalizeComparableText;
  globalThis.mergeCurrentConversationItems = mergeCurrentConversationItems;
  globalThis.DEFAULT_NAV_SHORTCUT = DEFAULT_NAV_SHORTCUT;
  globalThis.normalizeShortcutEvent = normalizeShortcutEvent;
  globalThis.matchesShortcutEvent = matchesShortcutEvent;
  globalThis.formatShortcutLabel = formatShortcutLabel;
  globalThis.createShortcutStore = createShortcutStore;

  const restore = () => {
    try {
      timers.clearAll();
    } finally {
      for (const k of keys) {
        const desc = prevDescriptors.get(k);
        if (desc) Object.defineProperty(globalThis, k, desc);
        else delete globalThis[k];
      }
    }
  };
  try {
    const out = fn();
    if (out && typeof out.then === 'function') {
      return out.finally(restore);
    }
    restore();
    return out;
  } catch (err) {
    restore();
    throw err;
  }
}

test('extractUrlsFromText：去重并剥离中英文尾标点', () => {
  const text = [
    '参考链接：https://github.com/sptang2026/agy-plus）。',
    '文档见 (https://example.com/docs?a=1&b=2, https://example.com/docs?a=1&b=2!)；',
    '还有这个 http://127.0.0.1:8080/api」】！',
    '忽略空协议 https://。',
  ].join(' ');
  const urls = extractUrlsFromText(text);
  assert.deepEqual(urls, [
    'https://github.com/sptang2026/agy-plus',
    'https://example.com/docs?a=1&b=2',
    'http://127.0.0.1:8080/api',
  ]);
  assert.deepEqual(extractUrlsFromText(text, 2), [
    'https://github.com/sptang2026/agy-plus',
    'https://example.com/docs?a=1&b=2',
  ]);
  assert.deepEqual(extractUrlsFromText('no links here'), []);
});

test('filterAndRankSearchItems：四类筛选、多词 AND 匹配、仅看标星与排序', () => {
  const items = [
    {
      id: 'm1',
      role: 'assistant',
      convTitle: '架构讨论',
      text: '这里是较长的背景描述，最后提到液态玻璃搜索浮层方案。',
      urls: [],
      attachments: [],
      timestampMs: 1000,
      order: 0,
    },
    {
      id: 'm2',
      role: 'user',
      convTitle: '液态玻璃 UI',
      text: '请检查搜索浮层并附上 https://example.com/glass',
      urls: ['https://example.com/glass'],
      attachments: [],
      timestampMs: 2000,
      order: 1,
    },
    {
      id: 'm3',
      role: 'assistant',
      convTitle: '截图验收',
      text: '已生成效果图',
      urls: [],
      attachments: [{ name: 'glass-preview.png', kind: 'image' }],
      timestampMs: 3000,
      order: 2,
    },
  ];

  // 四类筛选
  assert.equal(filterAndRankSearchItems(items, { filter: 'all' }).length, 3);
  assert.deepEqual(
    filterAndRankSearchItems(items, { filter: 'user' }).map((i) => i.id),
    ['m2']
  );
  assert.deepEqual(
    filterAndRankSearchItems(items, { filter: 'url' }).map((i) => i.id),
    ['m2']
  );
  assert.deepEqual(
    filterAndRankSearchItems(items, { filter: 'media' }).map((i) => i.id),
    ['m3']
  );

  // 空查询按 timestampMs 倒序
  assert.deepEqual(
    filterAndRankSearchItems(items, {}).map((i) => i.id),
    ['m3', 'm2', 'm1']
  );

  // 多关键词 AND 匹配 + 标题/用户命中前置
  const multi = filterAndRankSearchItems(items, { query: '液态玻璃 搜索浮层' });
  assert.deepEqual(
    multi.map((i) => i.id),
    ['m2', 'm1']
  );

  // 检索附件名
  assert.deepEqual(
    filterAndRankSearchItems(items, { query: 'glass-preview.png' }).map((i) => i.id),
    ['m3']
  );

  // 仅看标星
  const stars = new Set(['m1']);
  assert.deepEqual(
    filterAndRankSearchItems(items, { starredIds: stars, onlyStarred: true }).map((i) => i.id),
    ['m1']
  );
});

test('splitHighlightParts 与 formatNavigatorSnippet：无 HTML 拼接与边界截断', () => {
  const xss = '<script>alert("x")</script> Liquid Glass search';
  const parts = splitHighlightParts(xss, 'glass <script>');
  assert.equal(parts.map((p) => p.text).join(''), xss);
  assert.ok(parts.some((p) => p.match && p.text.toLowerCase() === 'glass'));
  assert.ok(parts.some((p) => p.match && p.text.toLowerCase() === '<script>'));

  // 空关键词与空文本
  assert.deepEqual(splitHighlightParts('hello', '   '), [{ text: 'hello', match: false }]);
  assert.deepEqual(splitHighlightParts('', 'abc'), []);

  // 超长文本围绕匹配截取
  const longText = `${'甲'.repeat(80)}目标关键词在这里${'乙'.repeat(80)}`;
  const snippet = formatNavigatorSnippet(longText, '目标关键词', 40);
  assert.ok(snippet.includes('目标关键词'));
  assert.ok(snippet.startsWith('…') && snippet.endsWith('…'));
  assert.ok(snippet.length <= 44);

  // 无匹配取开头
  const headSnippet = formatNavigatorSnippet(longText, '不存在的词', 30);
  assert.ok(headSnippet.startsWith('甲'));
  assert.ok(headSnippet.endsWith('…'));
});

test('createNavigatorStarStore：按会话隔离持久化与上限淘汰', () => {
  const map = new Map();
  let tick = 1;
  const store = createNavigatorStarStore({
    storageKey: 'testStars',
    readStorage: (k) => (map.has(k) ? map.get(k) : null),
    writeStorage: (k, v) => map.set(k, v),
    maxStarsPerConv: 2,
    maxConversations: 2,
    now: () => ++tick,
  });

  assert.equal(store.toggleStar('conv-a', 'u1'), true);
  assert.equal(store.toggleStar('conv-a', 'u2'), true);
  assert.equal(store.toggleStar('conv-a', 'u3'), true);
  assert.equal(store.isStarred('conv-a', 'u1'), false, '超出单会话上限应淘汰最早标星');
  assert.equal(store.isStarred('conv-a', 'u3'), true);

  assert.equal(store.toggleStar('conv-b', 'x1'), true);
  assert.equal(store.isStarred('conv-a', 'u3'), true);
  assert.equal(store.toggleStar('conv-c', 'y1'), true);

  // 新建实例从持久化存储读取，应保留最近 2 个会话
  const reloaded = createNavigatorStarStore({
    storageKey: 'testStars',
    readStorage: (k) => (map.has(k) ? map.get(k) : null),
    writeStorage: (k, v) => map.set(k, v),
  });
  assert.equal(reloaded.getStars('conv-a').size, 0, '超出总会话上限应淘汰最旧会话');
  assert.equal(reloaded.isStarred('conv-b', 'x1'), true);
  assert.equal(reloaded.isStarred('conv-c', 'y1'), true);
  assert.equal(reloaded.toggleStar('conv-b', 'x1'), false);
  assert.equal(reloaded.isStarred('conv-b', 'x1'), false);
});

test('createDesktopNavigatorController：历史增量缓存、避让批注面板、降级复制与彻底清理', async () => {
  const env = createNavigatorMiniDom();
  let annotOpen = false;
  let annotReturnOk = true;
  const annotCalls = [];

  await withNavigatorGlobals(env, async () => {
    const ctrl = createDesktopNavigatorController({
      detectDarkTheme: () => false,
      getLang: () => 'zh',
      isEnabled: true,
      isAnnotatorPanelOpen: () => annotOpen,
      addToAnnotator: (payload) => {
        annotCalls.push(payload);
        return annotReturnOk;
      },
      getConversationId: () => 'conv-nav-1',
    });

    try {
      ctrl.start();

      const railHost = env.body.querySelector('[data-ag-nav-rail="1"]');
      const modalHost = env.body.querySelector('[data-ag-nav-modal="1"]');
      assert.ok(railHost && modalHost, '应挂载时间轴与搜索浮层 host');
      assert.equal(railHost.getAttribute('data-ag-zh-ui'), '1');
      assert.equal(railHost.getAttribute('translate'), 'no');
      assert.equal(modalHost.getAttribute('data-ag-zh-ui'), '1');
      assert.equal(modalHost.getAttribute('translate'), 'no');

      // 1) 避让右侧批注面板
      const railRoot = railHost.shadowRoot.querySelector('.nav-rail');
      assert.equal(railRoot.classList.contains('is-hidden'), false);
      annotOpen = true;
      ctrl.syncLayout();
      assert.equal(railRoot.classList.contains('is-hidden'), true, '批注面板打开时时间轴应隐藏避让');
      annotOpen = false;
      ctrl.syncLayout();
      assert.equal(railRoot.classList.contains('is-hidden'), false, '批注面板关闭后时间轴应恢复');

      // 2) updateProjectHistory 增量 unchanged: true 保留缓存
      ctrl.updateProjectHistory({
        revision: 'rev-1',
        projectLabel: 'AGY Plus',
        totalCount: 1,
        items: [
          {
            id: 'h1',
            role: 'user',
            text: '之前讨论过liquid glass时间轴方案',
            convId: 'old-1',
            convTitle: '设计评审',
            branch: 'main',
            timestampMs: Date.now() - 60_000,
            urls: ['https://example.com/ref'],
            attachments: [],
          },
        ],
      });
      assert.equal(ctrl.getHistoryRevision(), 'rev-1');

      ctrl.updateProjectHistory({
        unchanged: true,
        revision: 'rev-2',
        projectLabel: 'AGY Plus v2',
      });
      assert.equal(ctrl.getHistoryRevision(), 'rev-2');

      ctrl.openSearch('history');
      const metaEl = modalHost.shadowRoot.querySelector('.nav-history-meta');
      assert.ok(metaEl.textContent.includes('AGY Plus v2'));
      assert.ok(metaEl.textContent.includes('1'));
      const historyCards = modalHost.shadowRoot.querySelectorAll('.nav-item');
      assert.equal(historyCards.length, 1, 'unchanged: true 必须保留既有历史条目缓存');

      // 3) 就地加批注：成功与返回 false 降级复制
      const annotBtn = historyCards[0].querySelectorAll('.nav-act-btn')[1];
      annotBtn.click();
      const inlineInput = modalHost.shadowRoot.querySelector('.nav-inline-input');
      const inlineSubmit = modalHost.shadowRoot.querySelector('.nav-inline-submit');
      assert.ok(inlineInput && inlineSubmit, '点击加批注应展开就地迷你输入框');
      inlineInput.value = '这个再看一眼';
      annotReturnOk = true;
      inlineSubmit.click();
      assert.equal(annotCalls.length, 1);
      assert.equal(annotCalls[0].comment, '这个再看一眼');
      assert.equal(annotCalls[0].quoteMode, 'anchor');

      // 再次展开并模拟批注功能关闭（返回 false）→ 降级复制剪贴板
      modalHost.shadowRoot.querySelectorAll('.nav-item')[0].querySelectorAll('.nav-act-btn')[1].click();
      const inlineInput2 = modalHost.shadowRoot.querySelector('.nav-inline-input');
      inlineInput2.value = '降级备注';
      annotReturnOk = false;
      modalHost.shadowRoot.querySelector('.nav-inline-submit').click();
      await new Promise((r) => setImmediate(r));
      assert.equal(env.copiedTexts.length, 1);
      assert.ok(env.copiedTexts[0].includes('降级备注'));

      // 4) IME 组合输入保护
      modalHost.shadowRoot.querySelector('.nav-search-input').dispatchEvent({
        type: 'keydown',
        key: 'Escape',
        isComposing: true,
        preventDefault() {},
      });
      assert.equal(
        modalHost.shadowRoot.querySelector('.nav-modal-wrap').classList.contains('is-open'),
        true,
        'IME 组合态下 Escape 不应关闭浮层'
      );

      // 5) 真实后端字段对齐（itemCount / conversationId）与 unchanged: true 保留缓存
      ctrl.updateProjectHistory({
        status: 'ok',
        revision: 'rev-real',
        projectLabel: 'agy-plus',
        itemCount: 1,
        items: [
          {
            id: 'c1:0',
            conversationId: 'conv-old',
            convTitle: '旧对话',
            branch: 'main',
            role: 'user',
            text: '测试后端字段对齐',
            urls: [],
            attachments: [],
            timestampMs: Date.now(),
          },
        ],
      });
      assert.equal(ctrl.getHistoryRevision(), 'rev-real');
      assert.ok(metaEl.textContent.includes('agy-plus'));
      assert.ok(metaEl.textContent.includes('1'));
      const realCards = modalHost.shadowRoot.querySelectorAll('.nav-item');
      assert.equal(realCards.length, 1);

      annotReturnOk = true;
      realCards[0].querySelectorAll('.nav-act-btn')[1].click();
      const realInput = modalHost.shadowRoot.querySelector('.nav-inline-input');
      realInput.value = '核对字段对齐';
      modalHost.shadowRoot.querySelector('.nav-inline-submit').click();
      assert.equal(annotCalls[annotCalls.length - 1].blockKey, 'hist:conv-old:c1:0');

      ctrl.updateProjectHistory({
        status: 'ok',
        unchanged: true,
        revision: 'rev-real-2',
        projectLabel: 'agy-plus',
        itemCount: 1,
      });
      assert.equal(ctrl.getHistoryRevision(), 'rev-real-2');
      assert.equal(modalHost.shadowRoot.querySelectorAll('.nav-item').length, 1, '真实字段 unchanged: true 应保留缓存');
      assert.ok(metaEl.textContent.includes('agy-plus'));
      assert.ok(metaEl.textContent.includes('1'));

      // 6) cleanup 彻底移除节点与监听器
      const beforeClean = env.getListenerCounts();
      assert.ok(beforeClean.doc > 0 && beforeClean.win > 0);
      ctrl.cleanup();
      assert.equal(env.body.querySelector('[data-ag-nav-rail="1"]'), null);
      assert.equal(env.body.querySelector('[data-ag-nav-modal="1"]'), null);
      assert.equal(env.head.querySelector('style[data-ag-nav-style="1"]'), null);
      assert.deepEqual(env.getListenerCounts(), { doc: 0, win: 0 });
    } finally {
      ctrl.cleanup();
    }
  });
});

test('annotator.js：isPanelOpen 与 addExternalNote 正常写入便签并触发面板展开', () => {
  const env = createNavigatorMiniDom({ convId: 'conv-ext-1' });
  const storageMap = new Map();
  const timers = createTimerTracker();
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  const prevTimers = {
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    setInterval: globalThis.setInterval,
    clearInterval: globalThis.clearInterval,
  };
  globalThis.window = env.win;
  globalThis.document = env.doc;
  globalThis.setTimeout = timers.setTimeout;
  globalThis.clearTimeout = timers.clearTimeout;
  globalThis.setInterval = timers.setInterval;
  globalThis.clearInterval = timers.clearInterval;
  let annotator = null;
  try {
    const store = createAnnotationStore({
      readStorage: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
      writeStorage: (k, v) => storageMap.set(k, v),
      removeStorage: (k) => storageMap.delete(k),
    });
    annotator = createDesktopAnnotatorController({
      detectDarkTheme: () => false,
      getLang: () => 'zh',
      isEnabled: true,
      storeFactory: () => store,
    });
    annotator.start();
    assert.equal(annotator.isPanelOpen(), false);
    const added = annotator.addExternalNote({
      quote: '之前讨论的接口契约',
      comment: '这里请再确认一遍',
      blockKey: 'hist:old:1',
      quoteMode: 'anchor',
    });
    assert.equal(added, true);
    assert.equal(annotator.isPanelOpen(), true);
    const ready = store.getReadyAnnotations();
    assert.equal(ready.length, 1);
    assert.equal(ready[0].quote, '之前讨论的接口契约');
    assert.equal(ready[0].comment, '这里请再确认一遍');
    assert.equal(ready[0].quoteMode, 'anchor');

    annotator.setEnabled(false);
    assert.equal(
      annotator.addExternalNote({ quote: '禁用时不应写入', comment: 'test' }),
      false
    );
  } finally {
    try {
      annotator?.cleanup();
    } finally {
      timers.clearAll();
      if (prevWin === undefined) delete globalThis.window;
      else globalThis.window = prevWin;
      if (prevDoc === undefined) delete globalThis.document;
      else globalThis.document = prevDoc;
      globalThis.setTimeout = prevTimers.setTimeout;
      globalThis.clearTimeout = prevTimers.clearTimeout;
      globalThis.setInterval = prevTimers.setInterval;
      globalThis.clearInterval = prevTimers.clearInterval;
    }
  }
});

test('构建产物集成：MAIN_OVERLAY 正常挂载并透传 navigatorEnabled 与 historyRevision', async () => {
  const { MAIN_OVERLAY } = await import('../mac/bin/overlays.generated.mjs');
  const env = createNavigatorMiniDom({ convId: 'conv-overlay-1' });
  const timers = createTimerTracker();
  const sandbox = {
    window: env.win,
    document: env.doc,
    location: env.win.location,
    navigator: env.nav,
    Node: { ELEMENT_NODE: 1, TEXT_NODE: 3, DOCUMENT_NODE: 9, DOCUMENT_FRAGMENT_NODE: 11 },
    NodeFilter: { SHOW_TEXT: 4, SHOW_ELEMENT: 1 },
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
    setInterval: timers.setInterval,
    clearInterval: timers.clearInterval,
    console,
  };
  try {
    vm.runInNewContext(MAIN_OVERLAY, sandbox);

    const state = env.win.__agZhGetState();
    assert.equal(state.navigatorEnabled, true);
    assert.equal(typeof env.win.__agNavigatorSetEnabled, 'function');

    const ctx = env.win.__agHudReadPageContext();
    assert.equal(ctx.navigatorEnabled, true);
    assert.equal(ctx.historyRevision, '');

    const ok = env.win.__agHudUpdate(
      {
        conversationId: 'conv-overlay-1',
        projectHistory: {
          status: 'ok',
          revision: 'rev-hud-9',
          projectLabel: 'Demo',
          itemCount: 1,
          items: [{ id: 'h9', conversationId: 'conv-old-9', role: 'user', text: '历史条目测试', convTitle: '旧对话' }],
        },
      },
      ctx.docToken
    );
    assert.equal(ok, true);
    assert.equal(env.win.__agHudReadPageContext().historyRevision, 'rev-hud-9');

    env.win.__agZhCleanup();
    assert.equal(env.win.__agNavigatorSetEnabled, undefined);
  } finally {
    try {
      env.win.__agZhCleanup?.();
    } finally {
      timers.clearAll();
    }
  }
});

test('回归 1：切换会话后迟到的旧会话快照被拒收，且不串入新会话历史', async () => {
  const { MAIN_OVERLAY } = await import('../mac/bin/overlays.generated.mjs');
  const env = createNavigatorMiniDom({ convId: 'chat-A' });
  const timers = createTimerTracker();
  const sandbox = {
    window: env.win,
    document: env.doc,
    location: env.win.location,
    navigator: env.nav,
    Node: { ELEMENT_NODE: 1, TEXT_NODE: 3, DOCUMENT_NODE: 9, DOCUMENT_FRAGMENT_NODE: 11 },
    NodeFilter: { SHOW_TEXT: 4, SHOW_ELEMENT: 1 },
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
    setInterval: timers.setInterval,
    clearInterval: timers.clearInterval,
    console,
  };
  try {
    vm.runInNewContext(MAIN_OVERLAY, sandbox);
    const ctxA = env.win.__agHudReadPageContext();
    assert.equal(ctxA.conversationId, 'chat-A');

    // 先写入 chat-A 的历史
    env.win.__agHudUpdate(
      {
        conversationId: 'chat-A',
        projectHistory: {
          status: 'ok',
          revision: 'rev-A',
          projectLabel: 'ProjectA',
          itemCount: 1,
          items: [{ id: 'a1', conversationId: 'conv-a-old', role: 'user', text: 'A项目历史', convTitle: 'A对话' }],
        },
      },
      ctxA.docToken
    );
    assert.equal(env.win.__agHudReadPageContext().historyRevision, 'rev-A');

    // 切换到 chat-B
    const convView = env.doc.querySelector('[data-testid="conversation-view"]');
    convView.setAttribute('data-cascade-id', 'chat-B');
    env.win.location.pathname = '/c/chat-B';

    // 迟到的 chat-A 快照必须被拒收，不得写入 chat-B 的历史
    env.win.__agHudUpdate(
      {
        conversationId: 'chat-A',
        projectHistory: {
          status: 'ok',
          revision: 'rev-A-late',
          projectLabel: 'ProjectA',
          itemCount: 1,
          items: [{ id: 'a2', conversationId: 'conv-a-late', role: 'user', text: '迟到的A历史', convTitle: 'A对话' }],
        },
      },
      ctxA.docToken
    );
    assert.notEqual(env.win.__agHudReadPageContext().historyRevision, 'rev-A-late');

    // 打开搜索浮层时应清空旧会话残留历史
    const modalHost = env.body.querySelector('[data-ag-nav-modal="1"]');
    const searchBtn = env.body.querySelector('[data-ag-nav-rail="1"]').shadowRoot.querySelector('.nav-search-btn');
    searchBtn.click();
    assert.equal(env.win.__agHudReadPageContext().historyRevision, '');
    const histTab = modalHost.shadowRoot.querySelectorAll('.nav-tab-btn')[1];
    histTab.click();
    assert.equal(modalHost.shadowRoot.querySelectorAll('.nav-item').length, 0);
  } finally {
    try {
      env.win.__agZhCleanup?.();
    } finally {
      timers.clearAll();
    }
  }
});

test('回归 2：切会话后不等 1200ms 定时器，addExternalNote 立即写入新会话存储', () => {
  const env = createNavigatorMiniDom({ convId: 'conv-ext-A' });
  const storageMap = new Map();
  const timers = createTimerTracker();
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  const prevLoc = Object.getOwnPropertyDescriptor(globalThis, 'location');
  const prevTimers = {
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    setInterval: globalThis.setInterval,
    clearInterval: globalThis.clearInterval,
  };
  globalThis.window = env.win;
  globalThis.document = env.doc;
  globalThis.location = env.win.location;
  globalThis.setTimeout = timers.setTimeout;
  globalThis.clearTimeout = timers.clearTimeout;
  globalThis.setInterval = timers.setInterval;
  globalThis.clearInterval = timers.clearInterval;
  let annotator = null;
  try {
    const store = createAnnotationStore({
      readStorage: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
      writeStorage: (k, v) => storageMap.set(k, v),
      removeStorage: (k) => storageMap.delete(k),
    });
    annotator = createDesktopAnnotatorController({
      detectDarkTheme: () => false,
      getLang: () => 'zh',
      isEnabled: true,
      storeFactory: () => store,
    });
    annotator.start();

    // 切换会话 DOM（不等待 1200ms 定时器）
    const convView = env.doc.querySelector('[data-testid="conversation-view"]');
    convView.setAttribute('data-cascade-id', 'conv-ext-B');
    env.win.location.pathname = '/c/conv-ext-B';

    const ok = annotator.addExternalNote({
      quote: '新会话引用的历史',
      comment: '应该落在新会话',
      blockKey: 'hist:old:b1',
      quoteMode: 'anchor',
    });
    assert.equal(ok, true);

    store.switchConversation('conv-ext-A');
    assert.equal(store.getReadyAnnotations().length, 0, '旧会话不得被写入新会话批注');
    store.switchConversation('conv-ext-B');
    const bNotes = store.getReadyAnnotations();
    assert.equal(bNotes.length, 1);
    assert.equal(bNotes[0].comment, '应该落在新会话');
  } finally {
    try {
      annotator?.cleanup();
    } finally {
      timers.clearAll();
      if (prevWin === undefined) delete globalThis.window;
      else globalThis.window = prevWin;
      if (prevDoc === undefined) delete globalThis.document;
      else globalThis.document = prevDoc;
      if (prevLoc) Object.defineProperty(globalThis, 'location', prevLoc);
      else delete globalThis.location;
      globalThis.setTimeout = prevTimers.setTimeout;
      globalThis.clearTimeout = prevTimers.clearTimeout;
      globalThis.setInterval = prevTimers.setInterval;
      globalThis.clearInterval = prevTimers.clearInterval;
    }
  }
});

test('回归 3：多窗口共用存储交替标星不互相覆盖', () => {
  const shared = new Map();
  const s1 = createNavigatorStarStore({
    storageKey: 'sharedStars',
    readStorage: (k) => (shared.has(k) ? shared.get(k) : null),
    writeStorage: (k, v) => shared.set(k, v),
  });
  const s2 = createNavigatorStarStore({
    storageKey: 'sharedStars',
    readStorage: (k) => (shared.has(k) ? shared.get(k) : null),
    writeStorage: (k, v) => shared.set(k, v),
  });

  assert.equal(s1.toggleStar('conv-shared', 'u1'), true);
  assert.equal(s2.toggleStar('conv-shared', 'u2'), true);

  assert.equal(s1.isStarred('conv-shared', 'u1'), true);
  assert.equal(s1.isStarred('conv-shared', 'u2'), true);
  assert.equal(s2.isStarred('conv-shared', 'u1'), true);
  assert.equal(s2.isStarred('conv-shared', 'u2'), true);
  assert.deepEqual([...s1.getStars('conv-shared')], ['u1', 'u2']);
});

test('回归 4：剪贴板拒绝且 execCommand 返回 false 时提示失败并保留草稿', async () => {
  const env = createNavigatorMiniDom({ convId: 'conv-copy-fail' });
  env.nav.clipboard.writeText = async () => {
    throw new Error('clipboard denied');
  };
  env.doc.execCommand = () => false;

  await withNavigatorGlobals(env, async () => {
    const ctrl = createDesktopNavigatorController({
      detectDarkTheme: () => false,
      getLang: () => 'zh',
      isEnabled: true,
      addToAnnotator: () => false,
      getConversationId: () => 'conv-copy-fail',
    });
    try {
      ctrl.start();
      ctrl.openSearch('current');
      const modalHost = env.body.querySelector('[data-ag-nav-modal="1"]');
      modalHost.shadowRoot.querySelectorAll('.nav-item')[0].querySelectorAll('.nav-act-btn')[1].click();
      const inlineInput = modalHost.shadowRoot.querySelector('.nav-inline-input');
      inlineInput.value = '保留我写的草稿';
      inlineInput.dispatchEvent({ type: 'input', target: inlineInput });
      modalHost.shadowRoot.querySelector('.nav-inline-submit').click();
      await new Promise((r) => setImmediate(r));

      const toast = modalHost.shadowRoot.querySelector('.nav-modal-toast');
      assert.equal(toast.textContent, '复制失败，请手动复制');
      const retainedInput = modalHost.shadowRoot.querySelector('.nav-inline-input');
      assert.ok(retainedInput, '复制失败时必须保持迷你输入框打开');
      assert.equal(retainedInput.value, '保留我写的草稿', '复制失败时必须保留用户输入草稿');
    } finally {
      ctrl.cleanup();
    }
  });
});

test('回归 5：点击搜索浮层覆盖禁用发送键的坐标不会误触发发送批注', async () => {
  const env = createNavigatorMiniDom({ convId: 'conv-shield-1' });
  const storageMap = new Map();

  // 构造带固定坐标的 disabled 发送按钮与主输入框容器
  const convView = env.doc.querySelector('[data-testid="conversation-view"]');
  const composerWrap = env.doc.createElement('div');
  const textarea = env.doc.createElement('textarea');
  const footer = env.doc.createElement('div');
  footer.className = 'agy-composer-footer';
  const sendBtn = env.doc.createElement('button');
  sendBtn.setAttribute('data-testid', 'send-button');
  sendBtn.setAttribute('aria-label', 'Send message');
  sendBtn.disabled = true;
  sendBtn.getBoundingClientRect = () => ({
    left: 500,
    right: 560,
    top: 700,
    bottom: 740,
    width: 60,
    height: 40,
  });
  let sendBtnClicks = 0;
  sendBtn.addEventListener('click', () => {
    sendBtnClicks += 1;
  });
  footer.appendChild(sendBtn);
  composerWrap.appendChild(textarea);
  composerWrap.appendChild(footer);
  convView.appendChild(composerWrap);

  await withNavigatorGlobals(env, async () => {
    const store = createAnnotationStore({
      readStorage: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
      writeStorage: (k, v) => storageMap.set(k, v),
      removeStorage: (k) => storageMap.delete(k),
    });
    const annotator = createDesktopAnnotatorController({
      detectDarkTheme: () => false,
      getLang: () => 'zh',
      isEnabled: true,
      storeFactory: () => store,
    });
    const navCtrl = createDesktopNavigatorController({
      detectDarkTheme: () => false,
      getLang: () => 'zh',
      isEnabled: true,
      addToAnnotator: (payload) => annotator.addExternalNote(payload),
      getConversationId: () => 'conv-shield-1',
    });

    try {
      annotator.start();
      navCtrl.start();
      navCtrl.openSearch('current');

      assert.equal(
        annotator.addExternalNote({
          quote: '需要保留的待发批注',
          comment: '点搜索浮层不能误发送',
          blockKey: 'hist:old:s1',
          quoteMode: 'anchor',
        }),
        true
      );
      assert.equal(store.getReadyAnnotations().length, 1);

      const modalHost = env.body.querySelector('[data-ag-nav-modal="1"]');
      const modalInput = modalHost.shadowRoot.querySelector('.nav-search-input');

      // 1) Shadow DOM 内部元素（composedPath 经过带 data-ag-zh-ui="1" 的 modalHost），坐标落在禁用发送键矩形内
      let shadowPrevented = false;
      let shadowStopped = false;
      env.doc.dispatchEvent({
        type: 'pointerdown',
        button: 0,
        clientX: 530,
        clientY: 720,
        target: modalInput,
        composedPath: () => [modalInput, modalHost.shadowRoot, modalHost, env.body, env.doc.documentElement],
        preventDefault() {
          shadowPrevented = true;
        },
        stopPropagation() {
          shadowStopped = true;
        },
      });
      assert.equal(shadowPrevented, false, '搜索浮层 Shadow DOM 内点击不得命中禁用发送键并拦截');
      assert.equal(shadowStopped, false);
      assert.equal(sendBtnClicks, 0);
      assert.equal(store.getReadyAnnotations().length, 1, '待发批注必须保持为 1 条');

      // 2) Light DOM 侧落在 [data-ag-zh-ui="1"] 宿主元素上，同样不得误触发
      let lightPrevented = false;
      env.doc.dispatchEvent({
        type: 'pointerdown',
        button: 0,
        clientX: 530,
        clientY: 720,
        target: modalHost,
        preventDefault() {
          lightPrevented = true;
        },
        stopPropagation() {},
      });
      assert.equal(lightPrevented, false, '带 data-ag-zh-ui="1" 的宿主元素点击不得误触发发送');
      assert.equal(store.getReadyAnnotations().length, 1);

      // 3) 对照验证：非自有 UI 区域在同一坐标按下确实会命中禁用发送键（证明夹具坐标有效）
      let outsidePrevented = false;
      env.doc.dispatchEvent({
        type: 'pointerdown',
        button: 0,
        clientX: 530,
        clientY: 720,
        target: footer,
        composedPath: () => [footer, composerWrap, convView, env.body, env.doc.documentElement],
        preventDefault() {
          outsidePrevented = true;
        },
        stopPropagation() {},
      });
      assert.equal(outsidePrevented, true, '对照：直接点禁用发送键区域应命中直发守卫');
    } finally {
      navCtrl.cleanup();
      annotator.cleanup();
    }
  });
});

test('countQueryMatches 与 filterAndRankSearchItems.matchCount：多关键词精准计数与零长度防护', () => {
  assert.equal(countQueryMatches('Alpha beta alpha BETA Alpha', 'alpha beta'), 5);
  assert.equal(countQueryMatches('no matches here', 'zzz'), 0);
  assert.equal(countQueryMatches('hello world', ''), 0);
  assert.equal(countQueryMatches('hello world', '   '), 0);
  assert.equal(countQueryMatches('', 'hello'), 0);
  assert.equal(countQueryMatches('aaaa', 'aa'), 2);

  const items = [
    {
      id: 'c1',
      role: 'assistant',
      convTitle: 'Glass UI',
      text: 'Liquid glass design with glass borders',
      urls: ['https://example.com/glass'],
      attachments: [{ name: 'glass-mock.png', kind: 'image' }],
    },
    {
      id: 'c2',
      role: 'user',
      convTitle: 'Plain',
      text: 'No match',
      urls: [],
      attachments: [],
    },
  ];
  const emptyRes = filterAndRankSearchItems(items, { query: '' });
  assert.ok(emptyRes.every((it) => it.matchCount === 0), '空查询时 matchCount 应为 0');

  const hitRes = filterAndRankSearchItems(items, { query: 'glass' });
  assert.equal(hitRes.length, 1);
  assert.equal(hitRes[0].id, 'c1');
  assert.equal(hitRes[0].matchCount, 5);
});

test('mergeCurrentConversationItems：压缩前历史保留、重复短文本从近到远配对与未落盘消息追加', () => {
  const domEl1 = { tagName: 'DIV', isConnected: true, id: 'dom-el-1' };
  const domEl2 = { tagName: 'DIV', isConnected: true, id: 'dom-el-2' };
  const domEl3 = { tagName: 'DIV', isConnected: true, id: 'dom-el-3' };

  const archiveItems = [
    {
      id: 'arc-0',
      idx: 0,
      role: 'user',
      text: '压缩前的关键需求：保留全部历史',
      urls: ['https://example.com/old'],
      attachments: [{ name: 'old-spec.png', kind: 'image' }],
      beforeCompact: true,
    },
    {
      id: 'arc-1',
      idx: 1,
      role: 'user',
      text: '继续',
      urls: [],
      attachments: [],
      beforeCompact: true,
    },
    {
      id: 'arc-2',
      idx: 2,
      role: 'assistant',
      text: '已完成第一阶段架构设计',
      urls: ['https://example.com/arch'],
      attachments: [{ name: 'arch-from-db.png', kind: 'image' }],
      beforeCompact: false,
    },
    {
      id: 'arc-3',
      idx: 3,
      role: 'user',
      text: '继续',
      urls: [],
      attachments: [],
      beforeCompact: false,
    },
  ];

  const domItems = [
    {
      id: 'dom-arch',
      role: 'assistant',
      text: '已完成第一阶段架构设计',
      urls: ['https://example.com/dom-extra'],
      attachments: [{ name: 'arch-from-dom.png', kind: 'image' }],
      el: domEl1,
    },
    {
      id: 'dom-cont',
      role: 'user',
      text: '继续',
      urls: [],
      attachments: [],
      el: domEl2,
    },
    {
      id: 'dom-new',
      role: 'assistant',
      text: '尚未落盘的最新回复',
      urls: [],
      attachments: [],
      el: domEl3,
    },
  ];

  const merged = mergeCurrentConversationItems(domItems, archiveItems);
  assert.equal(merged.length, 5);

  // 1) 压缩前早期条目完整保留且 inDom: false
  assert.equal(merged[0].id, 'arc-0');
  assert.equal(merged[0].inDom, false);
  assert.equal(merged[0].el, null);
  assert.equal(merged[0].beforeCompact, true);

  // 2) 较早的重复短文本「继续」未误配 DOM 节点
  assert.equal(merged[1].id, 'arc-1');
  assert.equal(merged[1].inDom, false);
  assert.equal(merged[1].beforeCompact, true);

  // 3) 命中的消息优先保留稳定归档 ID，并保留真实 el、合并 urls 与 attachments
  assert.equal(merged[2].id, 'arc-2');
  assert.equal(merged[2].inDom, true);
  assert.equal(merged[2].el, domEl1);
  assert.deepEqual(merged[2].urls, ['https://example.com/dom-extra', 'https://example.com/arch']);
  assert.deepEqual(
    merged[2].attachments.map((a) => a.name),
    ['arch-from-dom.png', 'arch-from-db.png']
  );

  // 4) 较近的重复短文本「继续」准确配对 DOM 节点，并保持稳定归档 ID
  assert.equal(merged[3].id, 'arc-3');
  assert.equal(merged[3].inDom, true);
  assert.equal(merged[3].el, domEl2);

  // 5) 最新尚未落盘 DOM 消息保留在末尾
  assert.equal(merged[4].id, 'dom-new');
  assert.equal(merged[4].inDom, true);
  assert.equal(merged[4].el, domEl3);

  // userIndex 连续编号：arc-0 (#1), arc-1 (#2), dom-cont (#3)
  assert.deepEqual(
    merged.filter((m) => m.role === 'user').map((m) => m.userIndex),
    [1, 2, 3]
  );
});

test('快捷键工具：formatShortcutLabel、normalizeShortcutEvent、matchesShortcutEvent 与跨实例 createShortcutStore', () => {
  assert.equal(formatShortcutLabel(DEFAULT_NAV_SHORTCUT), '⌘⇧K');
  assert.equal(
    formatShortcutLabel({ code: 'KeyF', key: 'f', meta: false, shift: false, alt: true, ctrl: true }),
    '⌃⌥F'
  );

  // 非法事件被拒绝（无修饰键、仅修饰键、IME 组合态）
  assert.equal(normalizeShortcutEvent({ code: 'KeyK', key: 'k' }), null);
  assert.equal(normalizeShortcutEvent({ code: 'MetaLeft', key: 'Meta', metaKey: true }), null);
  assert.equal(
    normalizeShortcutEvent({ code: 'KeyJ', key: 'j', metaKey: true, isComposing: true }),
    null
  );

  const validEvt = { code: 'KeyJ', key: 'j', metaKey: true, shiftKey: false, altKey: true, ctrlKey: false };
  const normalized = normalizeShortcutEvent(validEvt);
  assert.deepEqual(normalized, { code: 'KeyJ', key: 'j', meta: true, shift: false, alt: true, ctrl: false });
  assert.equal(matchesShortcutEvent(validEvt, normalized), true);
  assert.equal(matchesShortcutEvent({ ...validEvt, shiftKey: true }, normalized), false);
  assert.equal(formatShortcutLabel(normalized), '⌘⌥J');

  const shared = new Map();
  const s1 = createShortcutStore({
    storageKey: 'navScTest',
    readStorage: (k) => (shared.has(k) ? shared.get(k) : null),
    writeStorage: (k, v) => shared.set(k, v),
  });
  const s2 = createShortcutStore({
    storageKey: 'navScTest',
    readStorage: (k) => (shared.has(k) ? shared.get(k) : null),
    writeStorage: (k, v) => shared.set(k, v),
  });

  // 默认值
  assert.deepEqual(s1.get(), DEFAULT_NAV_SHORTCUT);
  // s1 修改后 s2 实时读到最新值
  s1.set(normalized);
  assert.deepEqual(s2.get(), normalized);
  // 非法存储内容自动回退默认
  shared.set('navScTest', '{invalid json');
  assert.deepEqual(s2.get(), DEFAULT_NAV_SHORTCUT);
  shared.set('navScTest', JSON.stringify({ code: 'KeyK', key: 'k', meta: false, ctrl: false, alt: false }));
  assert.deepEqual(s2.get(), DEFAULT_NAV_SHORTCUT);
  // reset 恢复默认
  s1.set(normalized);
  assert.deepEqual(s2.reset(), DEFAULT_NAV_SHORTCUT);
  assert.deepEqual(s1.get(), DEFAULT_NAV_SHORTCUT);
});

test('navigator.js：浮岛样式、current 增量缓存与切会话清空、折叠展开高亮、CSS.highlights 与自定义快捷键', async () => {
  const env = createNavigatorMiniDom({ convId: 'conv-ux-1' });
  const prevCss = Object.getOwnPropertyDescriptor(globalThis, 'CSS');
  const prevHighlight = Object.getOwnPropertyDescriptor(globalThis, 'Highlight');
  const prevNodeFilter = Object.getOwnPropertyDescriptor(globalThis, 'NodeFilter');

  // Mock CSS Custom Highlight API + TreeWalker + Range
  const highlightMap = new Map();
  class FakeHighlight {
    constructor(...ranges) {
      this.ranges = ranges;
    }
  }
  const fakeTextNode = {
    nodeType: 3,
    nodeValue: '请检查这个 liquid glass 浮岛效果和 glass 折射边',
    parentElement: env.u2,
  };
  env.doc.createTreeWalker = () => {
    let yielded = false;
    return {
      nextNode: () => {
        if (yielded) return null;
        yielded = true;
        return fakeTextNode;
      },
    };
  };
  env.doc.createRange = () => ({
    startContainer: fakeTextNode,
    startOffset: 0,
    endOffset: 0,
    setStart(node, off) {
      this.startContainer = node;
      this.startOffset = off;
    },
    setEnd(node, off) {
      this.endContainer = node;
      this.endOffset = off;
    },
    getBoundingClientRect() {
      return { top: 220, bottom: 240, left: 100, right: 200, width: 100, height: 20 };
    },
  });

  Object.defineProperty(globalThis, 'CSS', {
    value: { highlights: highlightMap },
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'Highlight', {
    value: FakeHighlight,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'NodeFilter', {
    value: { SHOW_TEXT: 4, SHOW_ELEMENT: 1 },
    configurable: true,
    writable: true,
  });

  try {
    await withNavigatorGlobals(env, async () => {
      let currentConv = 'conv-ux-1';
      const ctrl = createDesktopNavigatorController({
        detectDarkTheme: () => true,
        getLang: () => 'zh',
        isEnabled: true,
        addToAnnotator: () => true,
        getConversationId: () => currentConv,
      });

      try {
        ctrl.start();

        // 1) 右侧时间轴：无底座透明裸刻度 + 默认隐藏 + 滑入右侧 26px 显现
        const railHost = env.body.querySelector('[data-ag-nav-rail="1"]');
        const railRoot = railHost.shadowRoot.querySelector('.nav-rail');
        const railStyleText = railHost.shadowRoot.querySelector('style').textContent;
        assert.ok(railStyleText.includes('right: 10px;'), '无底座时间轴应贴近右侧 right: 10px');
        assert.ok(railStyleText.includes('width: 24px;'), '无底座时间轴宽度应为 24px');
        assert.ok(railStyleText.includes('background: transparent;'), '时间轴应彻底移除白底贴膏背景');
        assert.ok(railStyleText.includes('border: none;'), '时间轴应移除边框');
        assert.ok(railStyleText.includes('box-shadow: none;'), '时间轴应移除外阴影');
        assert.equal(railRoot.classList.contains('is-revealed'), false, '时间轴默认应完全隐藏');
        assert.equal(railRoot.classList.contains('needs-fallback-search'), true, '找不到底栏时应启用兜底搜索入口');
        assert.equal(env.doc.documentElement.getAttribute('data-ag-nav-dark'), '1');

        // 鼠标滑入右侧 26px 热区 → 浮现；移出 220ms 后淡出
        env.doc.dispatchEvent({ type: 'mousemove', clientX: 1260, clientY: 300 });
        assert.equal(railRoot.classList.contains('is-revealed'), true, '滑入右侧 26px 热区应显现时间轴');
        env.doc.dispatchEvent({ type: 'mousemove', clientX: 800, clientY: 300 });
        await new Promise((r) => setTimeout(r, 280));
        assert.equal(railRoot.classList.contains('is-revealed'), false, '移出热区约 220ms 后应自动隐藏');

        // 2) current 历史同步与 unchanged: true 保留缓存
        ctrl.updateProjectHistory({
          status: 'ok',
          revision: 'proj-1',
          projectLabel: 'AGY',
          itemCount: 0,
          items: [],
          current: {
            status: 'ok',
            unchanged: false,
            revision: 'cur-1',
            itemCount: 2,
            compactedCount: 1,
            items: [
              {
                id: 'pre-1',
                idx: 0,
                role: 'user',
                text: '这是压缩前的早期长指令，讨论了折角高光和关键词高亮',
                urls: [],
                attachments: [],
                beforeCompact: true,
              },
              {
                id: 'live-u2',
                idx: 1,
                role: 'user',
                text: '第二步把 liquid glass 配色也同步检查一下',
                urls: [],
                attachments: [],
                beforeCompact: false,
              },
            ],
          },
        });
        assert.equal(ctrl.getCurrentHistoryRevision(), 'cur-1');

        ctrl.updateProjectHistory({
          status: 'ok',
          unchanged: true,
          revision: 'proj-1',
          current: {
            status: 'ok',
            unchanged: true,
            revision: 'cur-2',
            itemCount: 2,
            compactedCount: 1,
          },
        });
        assert.equal(ctrl.getCurrentHistoryRevision(), 'cur-2');

        // 3) 打开搜索，验证含压缩前历史徽章、命中次数徽章与折叠条目就地展开高亮
        ctrl.openSearch('current');
        const modalHost = env.body.querySelector('[data-ag-nav-modal="1"]');
        const compactBadge = modalHost.shadowRoot.querySelector('.nav-compact-badge');
        assert.ok(compactBadge.classList.contains('is-visible'), '存在压缩前内容时应显示徽章');

        const input = modalHost.shadowRoot.querySelector('.nav-search-input');
        input.value = '关键词高亮';
        input.dispatchEvent({ type: 'input', target: input });
        const metaText = modalHost.shadowRoot.querySelector('.nav-history-meta').textContent;
        assert.ok(metaText.includes('共 1 条') && metaText.includes('1 处匹配'));
        const earlyCards = modalHost.shadowRoot.querySelectorAll('.nav-item');
        assert.equal(earlyCards.length, 1);
        assert.ok(earlyCards[0].querySelector('.nav-early-badge'));
        assert.ok(earlyCards[0].querySelector('.nav-match-badge'));

        // 点击「定位」未在 DOM 渲染的压缩前条目 → 在浮层内就地展开完整原文（含高亮）
        earlyCards[0].querySelectorAll('.nav-act-btn')[0].click();
        await new Promise((r) => setImmediate(r));
        assert.equal(
          modalHost.shadowRoot.querySelector('.nav-modal-wrap').classList.contains('is-open'),
          true,
          '折叠条目无法滚出 DOM 时应保持浮层打开并就地展开原文'
        );
        const expView = modalHost.shadowRoot.querySelector('.nav-expanded-view');
        assert.ok(expView, '应渲染 .nav-expanded-view 展开面板');
        assert.ok(expView.querySelector('.nav-hl'), '展开原文内应高亮搜索关键词');

        // 4) 搜索 DOM 中存在的节点并点击定位 → 立刻关闭浮层 + 注册 CSS.highlights + 渲染圆角亮黄浮层
        input.value = 'glass';
        input.dispatchEvent({ type: 'input', target: input });
        const liveCards = modalHost.shadowRoot.querySelectorAll('.nav-item');
        assert.ok(liveCards.length >= 1);
        liveCards[0].querySelectorAll('.nav-act-btn')[0].click();
        assert.equal(
          modalHost.shadowRoot.querySelector('.nav-modal-wrap').classList.contains('is-open'),
          false,
          '命中 DOM 节点时点击定位应立刻关闭搜索浮层'
        );
        await new Promise((r) => setImmediate(r));
        assert.ok(highlightMap.has('ag-nav-keyword'), '跳转 DOM 节点时应注册 ag-nav-keyword 原生高亮');
        assert.equal(highlightMap.get('ag-nav-keyword').ranges.length, 2, '应高亮文本中的两处 glass');
        const hlLayer = env.body.querySelector('[data-ag-nav-hl-layer="1"]');
        assert.ok(hlLayer, '应渲染 Range.getClientRects 双保险高亮浮层容器');
        assert.equal(hlLayer.querySelectorAll('.ag-nav-hl-rect').length, 2, '双保险浮层应渲染 2 个高亮块');

        // 5) 自定义快捷键录制：Esc 取消不关浮层、组合键保存生效、退格恢复默认
        ctrl.openSearch('current');
        const scBtn = modalHost.shadowRoot.querySelector('.nav-shortcut-btn');
        assert.ok(scBtn.textContent.includes('⌘⇧K'));
        scBtn.click();
        assert.equal(scBtn.classList.contains('is-recording'), true);

        // Esc 仅退出录制态，不关闭浮层
        env.doc.dispatchEvent({ type: 'keydown', key: 'Escape', preventDefault() {}, stopPropagation() {} });
        assert.equal(scBtn.classList.contains('is-recording'), false);
        assert.equal(modalHost.shadowRoot.querySelector('.nav-modal-wrap').classList.contains('is-open'), true);

        // 录制新快捷键 ⌃⌥F
        scBtn.click();
        env.doc.dispatchEvent({
          type: 'keydown',
          code: 'KeyF',
          key: 'f',
          ctrlKey: true,
          altKey: true,
          metaKey: false,
          shiftKey: false,
          preventDefault() {},
          stopPropagation() {},
        });
        assert.ok(scBtn.textContent.includes('⌃⌥F'));
        assert.ok(railHost.shadowRoot.querySelector('.nav-search-btn').getAttribute('title').includes('⌃⌥F'));

        // 退格恢复默认 ⌘⇧K
        scBtn.click();
        env.doc.dispatchEvent({ type: 'keydown', key: 'Backspace', preventDefault() {}, stopPropagation() {} });
        assert.ok(scBtn.textContent.includes('⌘⇧K'));

        // 6) 切换会话清空 currentHistoryState 与 historyState
        currentConv = 'conv-ux-2';
        ctrl.syncLayout();
        assert.equal(ctrl.getCurrentHistoryRevision(), '');
        assert.equal(ctrl.getHistoryRevision(), '');

        // 7) cleanup 清除 CSS.highlights、高亮浮层与 data-ag-nav-dark
        ctrl.cleanup();
        assert.equal(highlightMap.has('ag-nav-keyword'), false, 'cleanup 必须清除 ag-nav-keyword 高亮');
        assert.equal(env.body.querySelector('[data-ag-nav-hl-layer="1"]'), null, 'cleanup 必须移除高亮浮层容器');
        assert.equal(env.doc.documentElement.getAttribute('data-ag-nav-dark'), null);
      } finally {
        ctrl.cleanup();
      }
    });
  } finally {
    if (prevCss) Object.defineProperty(globalThis, 'CSS', prevCss);
    else delete globalThis.CSS;
    if (prevHighlight) Object.defineProperty(globalThis, 'Highlight', prevHighlight);
    else delete globalThis.Highlight;
    if (prevNodeFilter) Object.defineProperty(globalThis, 'NodeFilter', prevNodeFilter);
    else delete globalThis.NodeFilter;
  }
});

test('navigator.js：无 alt 图片/父级上传缩略图采集与超过 80 条渐进加载', async () => {
  const env = createNavigatorMiniDom({ convId: 'conv-media-page' });
  const convView = env.doc.querySelector('[data-testid="conversation-view"]');

  // 构造带父级上传缩略图（无 alt）与自身无 alt data URI 图片的用户消息回合容器
  const turnWrap = env.doc.createElement('div');
  turnWrap.className = 'user-turn-wrapper';
  const parentThumb = env.doc.createElement('img');
  parentThumb.setAttribute('src', 'https://example.com/uploads/wireframe.png?v=1');
  const userWithImg = env.doc.createElement('div');
  userWithImg.setAttribute('data-testid', 'user-message-content');
  userWithImg.textContent = '看下这两张截图';
  const inlineImg = env.doc.createElement('img');
  inlineImg.setAttribute('src', 'data:image/png;base64,iVBORw0KGgo=');
  userWithImg.appendChild(inlineImg);
  turnWrap.appendChild(parentThumb);
  turnWrap.appendChild(userWithImg);
  convView.appendChild(turnWrap);

  await withNavigatorGlobals(env, async () => {
    const ctrl = createDesktopNavigatorController({
      detectDarkTheme: () => false,
      getLang: () => 'zh',
      isEnabled: true,
      getConversationId: () => 'conv-media-page',
    });

    try {
      ctrl.start();

      // 注入 95 条压缩前历史，验证渐进加载超过 80 条且不丢早期词条
      const bigItems = Array.from({ length: 95 }, (_, idx) => ({
        id: `big-${idx}`,
        idx,
        role: idx % 2 === 0 ? 'user' : 'assistant',
        text: `历史记录编号 #${idx}`,
        urls: [],
        attachments: [],
        beforeCompact: idx < 50,
      }));
      ctrl.updateProjectHistory({
        status: 'ok',
        revision: 'proj-big',
        projectLabel: 'BigProj',
        itemCount: 0,
        items: [],
        current: {
          status: 'ok',
          revision: 'cur-big',
          itemCount: bigItems.length,
          compactedCount: 50,
          items: bigItems,
        },
      });

      ctrl.openSearch('current');
      const modalHost = env.body.querySelector('[data-ag-nav-modal="1"]');
      const initialCards = modalHost.shadowRoot.querySelectorAll('.nav-item');
      const moreBtn = modalHost.shadowRoot.querySelector('.nav-load-more');
      assert.equal(initialCards.length, 80, '初始渲染应限制在 80 条保证零卡顿');
      assert.ok(moreBtn, '超过 80 条时应显示加载更多按钮');
      assert.ok(moreBtn.textContent.includes('剩余'), '加载更多按钮应显示剩余条数');

      moreBtn.click();
      const afterLoadCards = modalHost.shadowRoot.querySelectorAll('.nav-item');
      assert.equal(afterLoadCards.length, 99, '点击加载更多后应完整显示全部条目（95 归档 + 4 DOM）');
      assert.equal(modalHost.shadowRoot.querySelector('.nav-load-more'), null);

      // 切换到「图片与文件」筛选，应命中无 alt 的父级上传缩略图 wireframe.png 与内联图片 #1
      const chips = modalHost.shadowRoot.querySelectorAll('.nav-chip');
      const mediaChip = chips.find((c) => c.textContent === '图片与文件');
      assert.ok(mediaChip);
      mediaChip.click();
      const mediaCards = modalHost.shadowRoot.querySelectorAll('.nav-item');
      assert.ok(mediaCards.length >= 2, 'media 筛选应命中含无 alt 图片的新消息与已有图片消息');
      const allChipTexts = mediaCards
        .flatMap((c) => c.querySelectorAll('.nav-att-chip'))
        .map((c) => c.textContent);
      assert.ok(allChipTexts.includes('wireframe.png'), '应采集到用户消息父级一层内的上传缩略图');
      assert.ok(allChipTexts.includes('图片 #1'), '应为无 alt 的 data URI 图片生成兜底名称 图片 #1');
    } finally {
      ctrl.cleanup();
    }
  });
});

test('构建产物集成：MAIN_OVERLAY 透传 currentHistoryRevision', async () => {
  const { MAIN_OVERLAY } = await import('../mac/bin/overlays.generated.mjs');
  const env = createNavigatorMiniDom({ convId: 'conv-cur-overlay' });
  const timers = createTimerTracker();
  const sandbox = {
    window: env.win,
    document: env.doc,
    location: env.win.location,
    navigator: env.nav,
    Node: { ELEMENT_NODE: 1, TEXT_NODE: 3, DOCUMENT_NODE: 9, DOCUMENT_FRAGMENT_NODE: 11 },
    NodeFilter: { SHOW_TEXT: 4, SHOW_ELEMENT: 1 },
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
    setInterval: timers.setInterval,
    clearInterval: timers.clearInterval,
    console,
  };
  try {
    vm.runInNewContext(MAIN_OVERLAY, sandbox);
    const ctx = env.win.__agHudReadPageContext();
    assert.equal(ctx.currentHistoryRevision, '');

    const ok = env.win.__agHudUpdate(
      {
        conversationId: 'conv-cur-overlay',
        projectHistory: {
          status: 'ok',
          revision: 'proj-rev-1',
          projectLabel: 'Demo',
          itemCount: 0,
          items: [],
          current: {
            status: 'ok',
            unchanged: false,
            revision: 'cur-rev-7',
            itemCount: 1,
            compactedCount: 1,
            items: [{ id: 'pre-7', idx: 0, role: 'user', text: '压缩前测试消息', beforeCompact: true }],
          },
        },
      },
      ctx.docToken
    );
    assert.equal(ok, true);
    const updatedCtx = env.win.__agHudReadPageContext();
    assert.equal(updatedCtx.historyRevision, 'proj-rev-1');
    assert.equal(updatedCtx.currentHistoryRevision, 'cur-rev-7');
  } finally {
    try {
      env.win.__agZhCleanup?.();
    } finally {
      timers.clearAll();
    }
  }
});

test('Codex 审查回归 1：消息被压缩离开 DOM 后，标星仍通过稳定归档 ID 完整保留', () => {
  const domEl = { tagName: 'DIV', isConnected: true };
  const archiveItems = [
    {
      id: 'stable-arc-42',
      idx: 42,
      role: 'user',
      text: '这条重要指令以后可能会被压缩出 DOM',
      urls: [],
      attachments: [],
      beforeCompact: false,
    },
  ];
  const domItems = [
    {
      id: 'temp-dom-hash-42',
      role: 'user',
      text: '这条重要指令以后可能会被压缩出 DOM',
      urls: [],
      attachments: [],
      el: domEl,
    },
  ];

  // 1) 在 DOM 中时进行融合与标星
  const mergedLive = mergeCurrentConversationItems(domItems, archiveItems);
  assert.equal(mergedLive[0].id, 'stable-arc-42', '融合命中时必须优先保留稳定的归档 ID');
  const starMap = new Map();
  const starStore = createNavigatorStarStore({
    storageKey: 'codexStarRegress',
    readStorage: (k) => (starMap.has(k) ? starMap.get(k) : null),
    writeStorage: (k, v) => starMap.set(k, v),
  });
  assert.equal(starStore.toggleStar('conv-star', mergedLive[0].id), true);

  // 2) 消息被压缩离开 DOM，仅剩归档记录
  const compactedArchive = archiveItems.map((it) => ({ ...it, beforeCompact: true }));
  const mergedAfterCompact = mergeCurrentConversationItems([], compactedArchive);
  assert.equal(mergedAfterCompact[0].inDom, false);
  assert.equal(mergedAfterCompact[0].id, 'stable-arc-42');

  const starredOnly = filterAndRankSearchItems(mergedAfterCompact, {
    starredIds: starStore.getStars('conv-star'),
    onlyStarred: true,
  });
  assert.equal(starredOnly.length, 1, '压缩离开 DOM 后 onlyStarred 仍须命中原标星消息');
  assert.equal(starredOnly[0].id, 'stable-arc-42');
});

test('Codex 审查回归 2：切换会话调用 syncLayout 立即清空旧会话 currentMessages/批注态，绝不串写便签', async () => {
  const env = createNavigatorMiniDom({ convId: 'conv-switch-A' });
  const annotCalls = [];

  await withNavigatorGlobals(env, async () => {
    let activeConv = 'conv-switch-A';
    const ctrl = createDesktopNavigatorController({
      detectDarkTheme: () => false,
      getLang: () => 'zh',
      isEnabled: true,
      addToAnnotator: (payload) => {
        annotCalls.push({ conv: activeConv, ...payload });
        return true;
      },
      getConversationId: () => activeConv,
    });

    try {
      ctrl.start();
      ctrl.updateProjectHistory({
        status: 'ok',
        revision: 'proj-A',
        projectLabel: 'ProjA',
        itemCount: 0,
        items: [],
        current: {
          status: 'ok',
          revision: 'cur-A',
          itemCount: 1,
          compactedCount: 1,
          items: [
            {
              id: 'archived-only-A-unique',
              idx: 0,
              role: 'user',
              text: 'archived-only-A-unique 这是会话 A 独有的归档原文',
              urls: [],
              attachments: [],
              beforeCompact: true,
            },
          ],
        },
      });

      // 在会话 A 打开搜索并查出仅归档条目，展开就地批注框
      ctrl.openSearch('current');
      const modalHost = env.body.querySelector('[data-ag-nav-modal="1"]');
      const input = modalHost.shadowRoot.querySelector('.nav-search-input');
      input.value = 'archived-only-A-unique';
      input.dispatchEvent({ type: 'input', target: input });
      const cardsA = modalHost.shadowRoot.querySelectorAll('.nav-item');
      assert.equal(cardsA.length, 1);
      cardsA[0].querySelectorAll('.nav-act-btn')[1].click();
      assert.ok(modalHost.shadowRoot.querySelector('.nav-inline-input'), '会话 A 应已展开批注输入框');

      // 切换到会话 B 并调用 syncLayout()
      activeConv = 'conv-switch-B';
      ctrl.syncLayout();

      // 搜索结果不再包含会话 A 的归档条目，且批注输入态已被清空
      assert.equal(
        modalHost.shadowRoot.querySelectorAll('.nav-item').length,
        0,
        '切到会话 B 后搜索结果绝不可残留会话 A 的 archived-only-A-unique'
      );
      assert.equal(
        modalHost.shadowRoot.querySelector('.nav-inline-input'),
        null,
        '切到会话 B 后旧会话批注输入框必须被清空'
      );
      assert.equal(annotCalls.length, 0, '绝不得将 A 原文写入 B 的便签');
    } finally {
      ctrl.cleanup();
    }
  });
});

test('修复回归 1：normalizeComparableText 与 mergeCurrentConversationItems 精准配对 Markdown 与 DOM 文本', () => {
  const mdText = '### 标题\n这是**加粗**内容，详见 [官方文档](https://example.com/docs)！';
  const domPlain = '标题 这是加粗内容，详见 官方文档！';
  assert.equal(normalizeComparableText(mdText), normalizeComparableText(domPlain));
  assert.equal(normalizeComparableText('![预览图](https://img/a.png) `code` ~~old~~'), '预览图 code old');

  const domEl1 = { tagName: 'DIV', isConnected: true, id: 'dom-md-1' };
  const domEl2 = { tagName: 'DIV', isConnected: true, id: 'dom-md-2' };
  const archiveItems = [
    {
      id: 'stable-md-1',
      idx: 0,
      role: 'assistant',
      text: mdText,
      urls: ['https://example.com/docs'],
      attachments: [],
      beforeCompact: false,
    },
    {
      id: 'stable-md-2',
      idx: 1,
      role: 'user',
      text: '> 请检查**液体玻璃**配色方案与 `right: 10px` 边距，确保深浅色都自然',
      urls: [],
      attachments: [],
      beforeCompact: false,
    },
  ];
  const domItems = [
    {
      id: 'tmp-dom-1',
      role: 'assistant',
      text: '标题这是加粗内容，详见 官方文档！', // 模拟块级标签间无空格拼接
      urls: [],
      attachments: [],
      el: domEl1,
    },
    {
      id: 'tmp-dom-2',
      role: 'user',
      text: '请检查液体玻璃配色方案与 right: 10px 边距',
      urls: [],
      attachments: [],
      el: domEl2,
    },
  ];

  const merged = mergeCurrentConversationItems(domItems, archiveItems);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].id, 'stable-md-1', 'Markdown 配对后应保留稳定归档 ID');
  assert.equal(merged[0].inDom, true, 'Markdown AI 回复应成功绑定真实 DOM');
  assert.equal(merged[0].el, domEl1);
  assert.equal(merged[1].id, 'stable-md-2', '较短方 >= 16 字包含匹配应保留稳定归档 ID');
  assert.equal(merged[1].inDom, true, '包含匹配的用户消息应绑定真实 DOM');
  assert.equal(merged[1].el, domEl2);
});

test('修复回归 2：底栏放大镜挂载、跨子节点高亮、双保险浮层与清理', async () => {
  const env = createNavigatorMiniDom({ convId: 'conv-footer-hl' });
  const convView = env.doc.querySelector('[data-testid="conversation-view"]');

  // 构造带左右分组与 HUD 占位的底栏
  const footer = env.doc.createElement('div');
  footer.className = 'agy-composer-footer';
  const leftGroup = env.doc.createElement('div');
  const rightGroup = env.doc.createElement('div');
  const hudHost = env.doc.createElement('div');
  hudHost.setAttribute('data-ag-hud-host', '1');
  const voiceBtn = env.doc.createElement('button');
  rightGroup.appendChild(hudHost);
  rightGroup.appendChild(voiceBtn);
  footer.appendChild(leftGroup);
  footer.appendChild(rightGroup);
  convView.appendChild(footer);

  // 构造跨 <strong> / <span> 的 DOM 节点文本
  const strongEl = env.doc.createElement('strong');
  const spanEl = env.doc.createElement('span');
  env.a1.appendChild(strongEl);
  env.a1.appendChild(spanEl);
  const tn1 = { nodeType: 3, nodeValue: '前面文字 ', parentElement: env.a1 };
  const tn2 = { nodeType: 3, nodeValue: '跨节点', parentElement: strongEl };
  const tn3 = { nodeType: 3, nodeValue: '高亮关键词', parentElement: spanEl };
  const tn4 = { nodeType: 3, nodeValue: ' 结尾文字', parentElement: env.a1 };
  env.a1.textContent = '前面文字 跨节点高亮关键词 结尾文字';

  const prevCss = Object.getOwnPropertyDescriptor(globalThis, 'CSS');
  const prevHighlight = Object.getOwnPropertyDescriptor(globalThis, 'Highlight');
  const prevNodeFilter = Object.getOwnPropertyDescriptor(globalThis, 'NodeFilter');
  const highlightMap = new Map();
  class FakeHighlight {
    constructor(...ranges) {
      this.ranges = ranges;
    }
  }
  env.doc.createTreeWalker = (root) => {
    const nodes = root === env.a1 ? [tn1, tn2, tn3, tn4] : [];
    let i = 0;
    return {
      nextNode: () => (i < nodes.length ? nodes[i++] : null),
    };
  };
  env.doc.createRange = () => ({
    startContainer: null,
    startOffset: 0,
    endContainer: null,
    endOffset: 0,
    setStart(node, off) {
      this.startContainer = node;
      this.startOffset = off;
    },
    setEnd(node, off) {
      this.endContainer = node;
      this.endOffset = off;
    },
    getBoundingClientRect() {
      return { left: 120, top: 240, right: 240, bottom: 262, width: 120, height: 22 };
    },
    getClientRects() {
      return [
        { left: 120, top: 240, right: 170, bottom: 262, width: 50, height: 22 },
        { left: 170, top: 240, right: 240, bottom: 262, width: 70, height: 22 },
      ];
    },
  });

  Object.defineProperty(globalThis, 'CSS', { value: { highlights: highlightMap }, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'Highlight', { value: FakeHighlight, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'NodeFilter', { value: { SHOW_TEXT: 4, SHOW_ELEMENT: 1 }, configurable: true, writable: true });

  try {
    await withNavigatorGlobals(env, async () => {
      const ctrl = createDesktopNavigatorController({
        detectDarkTheme: () => false,
        getLang: () => 'zh',
        isEnabled: true,
        getConversationId: () => 'conv-footer-hl',
      });
      try {
        ctrl.start();

        // 1) 底栏触发按钮挂载在右侧按钮组且紧邻 HUD 前，右侧时间轴不再显示兜底放大镜
        const triggerBtn = env.body.querySelector('[data-ag-nav-trigger="1"]');
        assert.ok(triggerBtn, '应挂载底栏透明放大镜触发按钮');
        assert.equal(triggerBtn.getAttribute('data-ag-zh-ui'), '1');
        assert.equal(triggerBtn.getAttribute('translate'), 'no');
        assert.ok(triggerBtn.getAttribute('title').includes('⌘⇧K'));
        assert.equal(triggerBtn.parentElement, rightGroup, '触发按钮应挂载在底栏右侧按钮组');
        assert.equal(rightGroup.children[0], triggerBtn, '触发按钮应紧挨 HUD 胶囊之前');

        const railRoot = env.body.querySelector('[data-ag-nav-rail="1"]').shadowRoot.querySelector('.nav-rail');
        assert.equal(railRoot.classList.contains('needs-fallback-search'), false, '有底栏时时间轴不应显示兜底搜索按钮');

        // 2) 合规 ::highlight 规则不包含 border-radius 或 color: inherit
        const globalStyle = env.head.querySelector('style[data-ag-nav-style="1"]').textContent;
        const hlRuleMatch = globalStyle.match(/::highlight\(ag-nav-keyword\)\s*\{([^}]*)\}/);
        assert.ok(hlRuleMatch, '应注入合规 ::highlight(ag-nav-keyword) 规则');
        assert.ok(!hlRuleMatch[1].includes('border-radius'), '::highlight 规则禁止包含 border-radius');
        assert.ok(!hlRuleMatch[1].includes('color: inherit'), '::highlight 规则禁止使用 color: inherit');
        assert.ok(hlRuleMatch[1].includes('#ffe066') && hlRuleMatch[1].includes('#111827'));

        // 3) 点击底栏放大镜打开浮层，检索 Markdown 归档条目（对应跨节点 DOM）并点击定位
        ctrl.updateProjectHistory({
          status: 'ok',
          revision: 'proj-hl',
          projectLabel: 'HL',
          itemCount: 0,
          items: [],
          current: {
            status: 'ok',
            revision: 'cur-hl',
            itemCount: 1,
            compactedCount: 0,
            items: [
              {
                id: 'arc-md-cross',
                idx: 0,
                role: 'assistant',
                text: '前面文字 **跨节点**高亮关键词 结尾文字',
                beforeCompact: false,
              },
            ],
          },
        });
        triggerBtn.click();
        const modalHost = env.body.querySelector('[data-ag-nav-modal="1"]');
        assert.equal(modalHost.shadowRoot.querySelector('.nav-modal-wrap').classList.contains('is-open'), true);

        const input = modalHost.shadowRoot.querySelector('.nav-search-input');
        input.value = '跨节点高亮关键词';
        input.dispatchEvent({ type: 'input', target: input });
        const cards = modalHost.shadowRoot.querySelectorAll('.nav-item');
        assert.equal(cards.length, 1);

        cards[0].querySelectorAll('.nav-act-btn')[0].click();
        assert.equal(
          modalHost.shadowRoot.querySelector('.nav-modal-wrap').classList.contains('is-open'),
          false,
          '点击定位应立刻关闭搜索浮层'
        );
        await new Promise((r) => setImmediate(r));

        assert.ok(highlightMap.has('ag-nav-keyword'), '跨节点匹配应注册 CSS.highlights');
        const range = highlightMap.get('ag-nav-keyword').ranges[0];
        assert.equal(range.startContainer, tn2, '高亮起点应精准落在 <strong> 内文本节点');
        assert.equal(range.startOffset, 0);
        assert.equal(range.endContainer, tn3, '高亮终点应精准落在 <span> 内文本节点');
        assert.equal(range.endOffset, 5);

        const hlLayer = env.body.querySelector('[data-ag-nav-hl-layer="1"]');
        assert.ok(hlLayer, '应渲染 [data-ag-nav-hl-layer="1"] 双保险浮层');
        assert.equal(hlLayer.querySelectorAll('.ag-nav-hl-rect').length, 2, '应按 getClientRects() 渲染 2 个圆角高亮块');

        // 4) cleanup 彻底移除底栏按钮、高亮浮层与监听
        ctrl.cleanup();
        assert.equal(env.body.querySelector('[data-ag-nav-trigger="1"]'), null, 'cleanup 应移除底栏放大镜按钮');
        assert.equal(env.body.querySelector('[data-ag-nav-hl-layer="1"]'), null, 'cleanup 应移除高亮浮层');
        assert.equal(highlightMap.has('ag-nav-keyword'), false, 'cleanup 应清空 CSS.highlights');
        assert.deepEqual(env.getListenerCounts(), { doc: 0, win: 0 });
      } finally {
        ctrl.cleanup();
      }
    });
  } finally {
    if (prevCss) Object.defineProperty(globalThis, 'CSS', prevCss);
    else delete globalThis.CSS;
    if (prevHighlight) Object.defineProperty(globalThis, 'Highlight', prevHighlight);
    else delete globalThis.Highlight;
    if (prevNodeFilter) Object.defineProperty(globalThis, 'NodeFilter', prevNodeFilter);
    else delete globalThis.NodeFilter;
  }
});
