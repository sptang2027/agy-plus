import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { OVERLAY_FINGERPRINT, OVERLAY_SOURCE } from '../mac/bin/overlay.generated.mjs';
import { buildArtifacts } from '../tools/build.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function createEntryTestEnv({
  initialStorage = {},
  docLang = '',
  navLanguage = 'en-US',
} = {}) {
  const storageMap = new Map(Object.entries(initialStorage));
  const winListeners = new Map();
  const docListeners = new Map();
  const dispatchedEvents = [];

  class FakeEl {
    constructor(tag = 'div') {
      this.nodeType = 1;
      this.tagName = tag.toUpperCase();
      this.attrs = new Map();
      this.style = {};
      this.children = [];
      this.parentElement = null;
      this.isConnected = true;
      this.classListSet = new Set();
      this._innerHTML = '';
      this.textContent = '';
      this.listeners = new Map();
      this._rect = { left: 400, right: 520, top: 680, bottom: 707, width: 120, height: 27 };
      this.classList = {
        add: (...cls) => cls.forEach((c) => this.classListSet.add(c)),
        remove: (...cls) => cls.forEach((c) => this.classListSet.delete(c)),
        toggle: (c, force) => {
          const on = force === undefined ? !this.classListSet.has(c) : Boolean(force);
          if (on) this.classListSet.add(c);
          else this.classListSet.delete(c);
          return on;
        },
        contains: (c) => this.classListSet.has(c),
      };
    }
    setAttribute(k, v) {
      this.attrs.set(k, String(v));
    }
    getAttribute(k) {
      return this.attrs.has(k) ? this.attrs.get(k) : null;
    }
    hasAttribute(k) {
      return this.attrs.has(k);
    }
    get attributes() {
      return [...this.attrs.entries()].map(([name, value]) => ({ name, value }));
    }
    appendChild(child) {
      if (child.parentElement) {
        const prevIdx = child.parentElement.children.indexOf(child);
        if (prevIdx >= 0) child.parentElement.children.splice(prevIdx, 1);
      }
      child.parentElement = this;
      child.isConnected = true;
      this.children.push(child);
      return child;
    }
    insertBefore(child, ref) {
      if (child.parentElement) {
        const prevIdx = child.parentElement.children.indexOf(child);
        if (prevIdx >= 0) child.parentElement.children.splice(prevIdx, 1);
      }
      child.parentElement = this;
      child.isConnected = true;
      const idx = ref ? this.children.indexOf(ref) : -1;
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
    get firstChild() {
      return this.children[0] || null;
    }
    get lastElementChild() {
      return this.children[this.children.length - 1] || null;
    }
    getBoundingClientRect() {
      return { ...this._rect };
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    removeEventListener(type, fn) {
      const list = this.listeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    }
    dispatchEvent(evt) {
      const list = [...(this.listeners.get(evt?.type) || [])];
      for (const fn of list) fn(evt);
      return true;
    }
    closest(sel) {
      let cur = this;
      while (cur) {
        if (sel.includes('conversation-view') && cur.getAttribute('data-testid') === 'conversation-view') return cur;
        if (sel.includes('side-panel-composer') && cur.hasAttribute('data-side-panel-composer')) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    attachShadow() {
      const shadow = new FakeEl('shadow-root');
      shadow.host = this;
      Object.defineProperty(shadow, 'innerHTML', {
        get: () => shadow._innerHTML,
        set: (val) => {
          shadow._innerHTML = String(val);
          shadow._nodes = {};
          if (val.includes('class="pill"')) {
            shadow._nodes['.root'] = new FakeEl('div');
            shadow._nodes['.pill'] = new FakeEl('button');
          }
          if (val.includes('class="overlay-box popover"')) {
            shadow._nodes['.root'] = new FakeEl('div');
            const pop = new FakeEl('div');
            pop.classList.add('popover');
            const toast = new FakeEl('div');
            shadow._nodes['.popover'] = pop;
            shadow._nodes['.toast'] = toast;
          }
        },
      });
      shadow.querySelector = (sel) => shadow._nodes?.[sel] || null;
      this.shadowRoot = shadow;
      return shadow;
    }
    matchesAttrSelector(sel) {
      if (!/^(?:\[[a-z0-9_-]+(?:="[^"]*")?\])+$/i.test(sel)) return false;
      for (const m of sel.matchAll(/\[([a-z0-9_-]+)(?:="([^"]*)")?\]/gi)) {
        const [, attr, val] = m;
        if (val === undefined) {
          if (!this.hasAttribute(attr)) return false;
        } else if (this.getAttribute(attr) !== val) {
          return false;
        }
      }
      return true;
    }
    querySelectorAll(sel) {
      const out = [];
      const walk = (n) => {
        for (const c of n.children) {
          if (sel === '.agy-composer-footer' && c.classList.contains('agy-composer-footer')) out.push(c);
          else if (sel === 'button' && c.tagName === 'BUTTON') out.push(c);
          else if (c.matchesAttrSelector(sel)) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    }
    querySelector(sel) {
      return this.querySelectorAll(sel)[0] || null;
    }
  }

  const docEl = new FakeEl('html');
  if (docLang) {
    docEl.setAttribute('lang', docLang);
    docEl.lang = docLang;
  }
  const body = new FakeEl('body');
  const footer = new FakeEl('div');
  footer.classList.add('agy-composer-footer');
  const leftGroup = new FakeEl('div');
  const rightGroup = new FakeEl('div');

  // Sibling plugin buttons (nav from agent-finder, toggle from agy-zh, mark from agent-mark) + native send button
  const navBtn = new FakeEl('button');
  navBtn.setAttribute('data-agent-dock-id', 'nav');
  navBtn.setAttribute('data-agent-finder-ui', '1');
  navBtn.setAttribute('data-ag-zh-ui', '1');
  navBtn._rect = { left: 260, right: 310, top: 680, bottom: 707, width: 50, height: 27 };

  const toggleBtn = new FakeEl('button');
  toggleBtn.setAttribute('data-agent-dock-id', 'toggle');
  toggleBtn.setAttribute('data-ag-zh-ui', '1');
  toggleBtn._rect = { left: 320, right: 390, top: 680, bottom: 707, width: 70, height: 27 };

  const sendBtn = new FakeEl('button');
  sendBtn.setAttribute('aria-label', 'Send');
  sendBtn._rect = { left: 530, right: 560, top: 680, bottom: 707, width: 30, height: 27 };

  rightGroup.appendChild(navBtn);
  rightGroup.appendChild(toggleBtn);
  rightGroup.appendChild(sendBtn);
  footer.appendChild(leftGroup);
  footer.appendChild(rightGroup);
  body.appendChild(footer);

  const localStorage = {
    getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
    setItem: (k, v) => storageMap.set(k, String(v)),
    removeItem: (k) => storageMap.delete(k),
  };

  const win = {
    innerWidth: 1280,
    innerHeight: 800,
    localStorage,
    navigator: { language: navLanguage },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = winListeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    dispatchEvent(evt) {
      dispatchedEvents.push(evt);
      const list = [...(winListeners.get(evt?.type) || [])];
      for (const fn of list) fn(evt);
      return true;
    },
  };
  win.top = win;
  win.self = win;

  const doc = {
    readyState: 'complete',
    documentElement: docEl,
    body,
    createElement: (tag) => new FakeEl(tag),
    querySelectorAll: (sel) => body.querySelectorAll(sel),
    querySelector: (sel) => body.querySelector(sel),
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = docListeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    dispatchEvent(evt) {
      const list = [...(docListeners.get(evt?.type) || [])];
      for (const fn of list) fn(evt);
      return true;
    },
  };

  return {
    win,
    doc,
    location: { protocol: 'http:', hostname: '127.0.0.1', pathname: '/c/conv-1' },
    storageMap,
    dispatchedEvents,
    rightGroup,
    navBtn,
    toggleBtn,
    sendBtn,
    FakeEl,
  };
}

function runOverlayInEnv(env, requestedFingerprint = OVERLAY_FINGERPRINT) {
  const prev = {
    window: globalThis.window,
    document: globalThis.document,
    location: globalThis.location,
  };
  globalThis.window = env.win;
  globalThis.document = env.doc;
  globalThis.location = env.location;
  env.win.__agyPlusRequestedFingerprint = requestedFingerprint;
  new Function(OVERLAY_SOURCE)();
  return () => {
    try {
      env.win.__agyPlusCleanup?.();
    } catch {}
    globalThis.window = prev.window;
    globalThis.document = prev.document;
    globalThis.location = prev.location;
  };
}

test('mac/bin/overlay.generated.mjs stays strictly in sync with src/runtime/*', () => {
  const built = buildArtifacts();
  const disk = fs.readFileSync(path.join(ROOT, 'mac', 'bin', 'overlay.generated.mjs'), 'utf8').replace(/\r\n/g, '\n');
  assert.equal(disk, built.generatedModule);
  assert.equal(OVERLAY_FINGERPRINT, built.fingerprint);
  assert.match(OVERLAY_FINGERPRINT, /^agy-plus-[a-f0-9]{12}$/);
});

test('standalone 4 themes (with agZhUiThemeV1 fallback), right-click menu, Auto/中文/EN lang, and storage sync', () => {
  const env = createEntryTestEnv({
    initialStorage: { agZhUiThemeV1: 'apollo' },
    docLang: 'en',
    navLanguage: 'en-US',
  });
  const teardown = runOverlayInEnv(env);
  try {
    // 1. Falls back to legacy agZhUiThemeV1 when agyPlusUiThemeV1 is unset; auto-detects EN from document lang
    assert.equal(env.win.__agyPlusGetState().uiTheme, 'apollo');
    assert.equal(env.win.__agyPlusGetState().langMode, 'auto');
    assert.equal(env.win.__agyPlusGetState().lang, 'en');

    const hudEl = env.doc.querySelector('[data-ag-hud-host="1"]');
    assert.ok(hudEl);
    assert.equal(hudEl.getAttribute('data-agy-plus-own'), '1');
    assert.equal(hudEl.getAttribute('data-agent-dock-id'), 'hud');
    assert.equal(hudEl.getAttribute('data-agent-self-drag'), '1');
    assert.equal(hudEl.getAttribute('data-ag-zh-ui'), '1');
    assert.equal(hudEl.shadowRoot.querySelector('.root').getAttribute('data-theme'), 'apollo');

    // 2. Right-click HUD pill opens standalone theme & language menu
    hudEl.dispatchEvent({ type: 'contextmenu', preventDefault() {}, stopPropagation() {} });
    const menu = env.doc.querySelector('[data-agy-plus-menu="1"]');
    assert.ok(menu);
    assert.equal(menu.getAttribute('data-agy-plus-own'), '1');
    assert.equal(menu.style.display, 'block');

    // 3. Switch theme to mint via menu button -> persists to agyPlusUiThemeV1 & updates HUD shadow root
    const mintBtn = menu.querySelector('[data-agy-plus-theme-choice="mint"]');
    assert.ok(mintBtn);
    mintBtn.dispatchEvent({ type: 'click', stopPropagation() {} });
    assert.equal(env.storageMap.get('agyPlusUiThemeV1'), 'mint');
    assert.equal(env.win.__agyPlusGetState().uiTheme, 'mint');
    assert.equal(hudEl.shadowRoot.querySelector('.root').getAttribute('data-theme'), 'mint');

    // 4. Switch language to zh via menu button -> persists to agyPlusLang
    const zhBtn = menu.querySelector('[data-agy-plus-lang-choice="zh"]');
    assert.ok(zhBtn);
    zhBtn.dispatchEvent({ type: 'click', stopPropagation() {} });
    assert.equal(env.storageMap.get('agyPlusLang'), 'zh');
    assert.equal(env.win.__agyPlusGetState().langMode, 'zh');
    assert.equal(env.win.__agyPlusGetState().lang, 'zh');

    // 5. Cross-tab storage sync updates theme to glass (displayed as 系统 / System) and lang back to en
    env.win.dispatchEvent({ type: 'storage', key: 'agyPlusUiThemeV1', newValue: 'glass' });
    assert.equal(env.win.__agyPlusGetState().uiTheme, 'glass');
    assert.equal(hudEl.shadowRoot.querySelector('.root').getAttribute('data-theme'), 'glass');
    const glassChoiceBtn = menu.querySelector('[data-agy-plus-theme-choice="glass"]');
    assert.ok(glassChoiceBtn);
    assert.equal(glassChoiceBtn.querySelector('[data-agy-plus-chip-text="1"]').textContent, '系统');
    assert.equal(menu.querySelector('[data-agy-plus-label="theme-badge"]').textContent, '系统 ↻');

    env.win.dispatchEvent({ type: 'storage', key: 'agyPlusLang', newValue: 'en' });
    assert.equal(env.win.__agyPlusGetState().lang, 'en');
    assert.equal(glassChoiceBtn.querySelector('[data-agy-plus-chip-text="1"]').textContent, 'System');
    assert.equal(menu.querySelector('[data-agy-plus-label="theme-badge"]').textContent, 'System ↻');
  } finally {
    teardown();
  }
});

test('shared dock order (agentDockOrderV1 / agZhDockOrder fallback), agent-dock:sync, horizontal drag, and hot-reload isolation', () => {
  const env = createEntryTestEnv({
    initialStorage: { agZhDockOrder: JSON.stringify(['toggle', 'hud', 'nav']) },
    navLanguage: 'zh-CN',
  });
  const teardown = runOverlayInEnv(env);
  try {
    const hudEl = env.doc.querySelector('[data-ag-hud-host="1"]');
    assert.ok(hudEl);

    // 1. Initial sibling order matches legacy agZhDockOrder fallback before native send button
    assert.deepEqual(
      env.rightGroup.children.map((c) => c.getAttribute('data-agent-dock-id') || c.getAttribute('aria-label')),
      ['toggle', 'hud', 'nav', 'Send']
    );

    // 2. External agent-dock:sync event reorders siblings including unknown plugin id ('mark')
    const markBtn = new env.FakeEl('button');
    markBtn.setAttribute('data-agent-dock-id', 'mark');
    markBtn.setAttribute('data-agent-mark-ui', '1');
    markBtn.setAttribute('data-ag-zh-ui', '1');
    markBtn._rect = { left: 200, right: 250, top: 680, bottom: 707, width: 50, height: 27 };
    env.rightGroup.insertBefore(markBtn, env.sendBtn);

    env.win.dispatchEvent({
      type: 'agent-dock:sync',
      detail: { order: ['hud', 'mark', 'nav', 'toggle'] },
    });
    assert.deepEqual(
      env.rightGroup.children.map((c) => c.getAttribute('data-agent-dock-id') || c.getAttribute('aria-label')),
      ['hud', 'mark', 'nav', 'toggle', 'Send']
    );

    // 3. Horizontal drag of HUD to far right persists agentDockOrderV1 & dispatches agent-dock:sync
    const evtCountBeforeDrag = env.dispatchedEvents.length;
    hudEl._rect = { left: 100, right: 190, top: 680, bottom: 707, width: 90, height: 27 };
    hudEl.dispatchEvent({ type: 'pointerdown', button: 0, pointerId: 1, clientX: 145, clientY: 693 });
    env.win.dispatchEvent({ type: 'pointermove', pointerId: 1, clientX: 430, clientY: 693 });
    env.win.dispatchEvent({ type: 'pointerup', pointerId: 1, clientX: 430, clientY: 693 });

    const savedOrder = JSON.parse(env.storageMap.get('agentDockOrderV1'));
    assert.deepEqual(savedOrder, ['mark', 'nav', 'toggle', 'hud']);
    const dragSyncEvents = env.dispatchedEvents
      .slice(evtCountBeforeDrag)
      .filter((e) => e?.type === 'agent-dock:sync' && Array.isArray(e?.detail?.order));
    assert.equal(dragSyncEvents.length, 1, 'Expected exactly one agent-dock:sync event after drag reorder');
    assert.deepEqual(dragSyncEvents[0].detail.order, savedOrder);
    // HUD stays fixed inside rightGroup (never detached to body)
    assert.equal(hudEl.parentElement, env.rightGroup);

    // 3b. Cross-tab storage event on agentDockOrderV1 syncs DOM order without re-broadcasting
    const evtCountBeforeStorage = env.dispatchedEvents.length;
    env.win.dispatchEvent({
      type: 'storage',
      key: 'agentDockOrderV1',
      newValue: JSON.stringify(['nav', 'hud', 'toggle', 'mark']),
    });
    assert.deepEqual(
      env.rightGroup.children.map((c) => c.getAttribute('data-agent-dock-id') || c.getAttribute('aria-label')),
      ['nav', 'hud', 'toggle', 'mark', 'Send']
    );
    assert.equal(
      env.dispatchedEvents.slice(evtCountBeforeStorage).filter((e) => e?.type === 'agent-dock:sync').length,
      0
    );

    // 4. Hot-reload mid-drag restores sibling preview transforms AND cleans ONLY data-agy-plus-own="1"
    const foreignNode = new env.FakeEl('div');
    foreignNode.setAttribute('data-ag-hud-host', '1');
    env.doc.body.appendChild(foreignNode);

    hudEl._rect = { left: 400, right: 490, top: 680, bottom: 707, width: 90, height: 27 };
    hudEl.dispatchEvent({ type: 'pointerdown', button: 0, pointerId: 2, clientX: 445, clientY: 693 });
    env.win.dispatchEvent({ type: 'pointermove', pointerId: 2, clientX: 250, clientY: 693 });

    env.win.__agyPlusRequestedFingerprint = 'agy-plus-newhash12345';
    new Function(OVERLAY_SOURCE)();
    assert.equal(env.navBtn.isConnected, true);
    assert.equal(env.toggleBtn.isConnected, true);
    assert.equal(markBtn.isConnected, true);
    assert.equal(env.navBtn.style.transform, '');
    assert.equal(env.toggleBtn.style.transform, '');
    assert.equal(markBtn.style.transform, '');
    assert.equal(foreignNode.isConnected, true, 'Regular hot-reload must not remove non-owned nodes');
    assert.equal(env.doc.querySelectorAll('[data-agy-plus-own="1"][data-ag-hud-host="1"]').length, 1);
  } finally {
    teardown();
  }
});

test('hot-upgrade from legacy all-in-one AGY Plus stops legacy 1.2s HUD timer without thrashing, while leaving standalone agy-zh untouched', () => {
  const prevSetInterval = globalThis.setInterval;
  const prevClearInterval = globalThis.clearInterval;
  let nextTimerId = 1;
  const activeTimers = new Map();

  globalThis.setInterval = (fn, ms) => {
    const id = nextTimerId++;
    activeTimers.set(id, { fn, ms });
    return id;
  };
  globalThis.clearInterval = (id) => {
    activeTimers.delete(id);
  };

  let teardown1 = null;
  let teardown2 = null;
  let teardown3 = null;
  try {
    // Case 1: Legacy all-in-one AGY Plus running with 1.2s mount-check timer & legacy HUD DOM (no data-agy-plus-own, no standalone agy-zh)
    const env1 = createEntryTestEnv({ navLanguage: 'zh-CN' });
    let legacyHost = new env1.FakeEl('div');
    legacyHost.setAttribute('data-ag-hud-host', '1');
    legacyHost.setAttribute('data-ag-zh-ui', '1');
    env1.rightGroup.insertBefore(legacyHost, env1.sendBtn);

    let legacyOverlay = new env1.FakeEl('div');
    legacyOverlay.setAttribute('data-ag-hud-overlay', '1');
    legacyOverlay.setAttribute('data-ag-zh-ui', '1');
    env1.doc.body.appendChild(legacyOverlay);

    let legacyTickCount = 0;
    let legacyCleanupCount = 0;
    const legacyTimerId = globalThis.setInterval(() => {
      legacyTickCount += 1;
      if (!legacyHost.isConnected) {
        env1.doc.querySelectorAll('[data-ag-hud-host="1"]').forEach((n) => n.remove());
        legacyHost = new env1.FakeEl('div');
        legacyHost.setAttribute('data-ag-hud-host', '1');
        env1.rightGroup.insertBefore(legacyHost, env1.sendBtn);
      }
    }, 1200);

    env1.win.__agZhInstalled = true;
    env1.win.__agZhCleanup = () => {
      legacyCleanupCount += 1;
      globalThis.clearInterval(legacyTimerId);
      legacyHost.remove();
      legacyOverlay.remove();
    };

    teardown1 = runOverlayInEnv(env1);

    assert.equal(legacyCleanupCount, 1, 'Legacy all-in-one __agZhCleanup must be invoked once on upgrade');
    assert.equal(activeTimers.has(legacyTimerId), false, 'Legacy 1.2s timer must be stopped');

    const newHost = env1.doc.querySelector('[data-agy-plus-own="1"][data-ag-hud-host="1"]');
    assert.ok(newHost, 'New AGY Plus HUD host should be mounted');
    assert.equal(env1.doc.querySelectorAll('[data-ag-hud-host="1"]').length, 1);

    // Verify redundant __agHudSetEnabled / __agHudSetUiTheme are converged into __agyPlus*
    assert.equal(typeof env1.win.__agHudUpdate, 'function');
    assert.equal(typeof env1.win.__agHudReadPageContext, 'function');
    assert.equal(env1.win.__agHudSetEnabled, undefined);
    assert.equal(env1.win.__agHudSetUiTheme, undefined);
    assert.equal(typeof env1.win.__agyPlusSetEnabled, 'function');
    assert.equal(typeof env1.win.__agyPlusSetUiTheme, 'function');

    // Simulate 4 maintenance ticks (4 x 1.2s) -> no mutual delete/recreate thrashing
    for (let round = 0; round < 4; round += 1) {
      for (const timer of [...activeTimers.values()]) {
        timer.fn();
      }
      assert.equal(env1.doc.querySelectorAll('[data-ag-hud-host="1"]').length, 1);
      assert.equal(env1.doc.querySelector('[data-agy-plus-own="1"][data-ag-hud-host="1"]'), newHost);
    }
    assert.equal(legacyTickCount, 0, 'Legacy 1.2s timer must never fire after upgrade');
    teardown1();
    teardown1 = null;
    activeTimers.clear();

    // Case 2: Standalone agy-zh identified via DOM attribute `data-agy-zh-own="1"` must NOT be cleaned up
    const env2 = createEntryTestEnv({ navLanguage: 'zh-CN' });
    env2.toggleBtn.setAttribute('data-agy-zh-own', '1');
    let standaloneCleanupByAttr = 0;
    env2.win.__agZhCleanup = () => {
      standaloneCleanupByAttr += 1;
      env2.toggleBtn.remove();
    };

    teardown2 = runOverlayInEnv(env2);
    assert.equal(standaloneCleanupByAttr, 0, 'Standalone agy-zh (data-agy-zh-own="1") must not be torn down');
    assert.equal(env2.toggleBtn.isConnected, true);
    assert.equal(typeof env2.win.__agZhCleanup, 'function');
    teardown2();
    teardown2 = null;
    activeTimers.clear();

    // Case 3: Standalone agy-zh identified via `window.__agyZhStandalone` must NOT be cleaned up
    const env3 = createEntryTestEnv({ navLanguage: 'zh-CN' });
    let standaloneCleanupByFlag = 0;
    env3.win.__agyZhStandalone = true;
    env3.win.__agZhCleanup = () => {
      standaloneCleanupByFlag += 1;
      env3.toggleBtn.remove();
    };

    teardown3 = runOverlayInEnv(env3);
    assert.equal(standaloneCleanupByFlag, 0, 'Standalone agy-zh (__agyZhStandalone) must not be torn down');
    assert.equal(env3.toggleBtn.isConnected, true);
    assert.equal(typeof env3.win.__agZhCleanup, 'function');
    teardown3();
    teardown3 = null;
  } finally {
    try {
      teardown1?.();
    } catch {}
    try {
      teardown2?.();
    } catch {}
    try {
      teardown3?.();
    } catch {}
    activeTimers.clear();
    globalThis.setInterval = prevSetInterval;
    globalThis.clearInterval = prevClearInterval;
  }
});

test('防误触与左右键彻底互斥：菜单右键关闭不重开、左键只关菜单不弹详情卡、纵向滑 >6px 抑点击、Ctrl+左键过滤与双面板互斥', () => {
  const env = createEntryTestEnv({
    initialStorage: { agyPlusUiThemeV1: 'glass' },
    docLang: 'zh-CN',
    navLanguage: 'zh-CN',
  });
  const teardown = runOverlayInEnv(env);
  try {
    const hudEl = env.doc.querySelector('[data-ag-hud-host="1"]');
    assert.ok(hudEl);
    const pillBtn = hudEl.shadowRoot.querySelector('.pill');
    const overlayHost = env.doc.querySelector('[data-ag-hud-overlay="1"]');
    assert.ok(overlayHost);
    const pop = overlayHost.shadowRoot.querySelector('.popover');
    assert.ok(pop);

    // 底层存储值 glass 向后兼容生效
    assert.equal(env.win.__agyPlusGetState().uiTheme, 'glass');
    assert.equal(hudEl.shadowRoot.querySelector('.root').getAttribute('data-theme'), 'glass');

    const hudPath = () => [pillBtn, hudEl.shadowRoot, hudEl];

    // 1. 右键打开菜单 -> 显示「系统」，且同时写入短时点击抑制，紧随其后的 click 不弹详情卡
    hudEl.dispatchEvent({ type: 'contextmenu', preventDefault() {}, stopPropagation() {} });
    const menu = env.doc.querySelector('[data-agy-plus-menu="1"]');
    assert.ok(menu);
    assert.equal(menu.style.display, 'block');
    assert.equal(
      menu.querySelector('[data-agy-plus-theme-choice="glass"]')?.querySelector('[data-agy-plus-chip-text="1"]')?.textContent,
      '系统'
    );
    pillBtn.dispatchEvent({ type: 'click', button: 0, ctrlKey: false, stopPropagation() {} });
    assert.equal(pop.classList.contains('is-open'), false, 'contextmenu 后的串联 click 不得弹出额度详情卡');

    // 2. 右键菜单开着时，再次在 hudEl 上右键（先 capture pointerdown button=2 再 contextmenu）-> 只关闭不重开
    env.doc.dispatchEvent({ type: 'pointerdown', button: 2, ctrlKey: false, target: hudEl, composedPath: hudPath });
    assert.equal(menu.style.display, 'none');
    hudEl.dispatchEvent({ type: 'contextmenu', preventDefault() {}, stopPropagation() {} });
    assert.equal(menu.style.display, 'none', '菜单开着时再右键必须保持关闭，不得先关后重开');
    assert.equal(pop.classList.contains('is-open'), false);

    // 3. 菜单关闭状态下再次右键，可正常重新打开；再用 macOS Ctrl+左键（capture pointerdown + contextmenu）同样只关闭不重开
    hudEl.dispatchEvent({ type: 'contextmenu', preventDefault() {}, stopPropagation() {} });
    assert.equal(menu.style.display, 'block');
    env.doc.dispatchEvent({ type: 'pointerdown', button: 0, ctrlKey: true, target: hudEl, composedPath: hudPath });
    hudEl.dispatchEvent({ type: 'contextmenu', preventDefault() {}, stopPropagation() {} });
    assert.equal(menu.style.display, 'none', '菜单开着时 Ctrl+左键必须保持关闭不重开');
    assert.equal(pop.classList.contains('is-open'), false);

    // 4. 右键菜单开着时，普通左键点击 hudEl -> 只关闭右键菜单，绝不顺手弹出额度详情卡
    hudEl.dispatchEvent({ type: 'contextmenu', preventDefault() {}, stopPropagation() {} });
    assert.equal(menu.style.display, 'block');
    env.doc.dispatchEvent({ type: 'pointerdown', button: 0, ctrlKey: false, target: hudEl, composedPath: hudPath });
    hudEl.dispatchEvent({ type: 'pointerdown', button: 0, ctrlKey: false, pointerId: 10, clientX: 450, clientY: 693 });
    env.win.dispatchEvent({ type: 'pointerup', pointerId: 10, clientX: 450, clientY: 693 });
    pillBtn.dispatchEvent({ type: 'click', button: 0, ctrlKey: false, stopPropagation() {} });
    assert.equal(menu.style.display, 'none');
    assert.equal(pop.classList.contains('is-open'), false, '右键菜单开着时左键点击只关菜单，绝不顺手弹详情卡');

    // 5. 清除抑制后，单指纵向滑动 >6px（dx=0, dy=10）松手后绝不误开额度详情卡，且不改顺序
    hudEl.__agSuppressClickUntil = 0;
    const orderBeforeVerticalSwipe = [...env.win.__agyPlusGetState().dockOrder];
    hudEl.dispatchEvent({ type: 'pointerdown', button: 0, ctrlKey: false, pointerId: 11, clientX: 450, clientY: 693 });
    env.win.dispatchEvent({ type: 'pointermove', pointerId: 11, clientX: 450, clientY: 703 });
    env.win.dispatchEvent({ type: 'pointerup', pointerId: 11, clientX: 450, clientY: 703 });
    pillBtn.dispatchEvent({ type: 'click', button: 0, ctrlKey: false, stopPropagation() {} });
    assert.equal(pop.classList.contains('is-open'), false, '纵向滑动 >6px 松手不得触发点击打开额度详情卡');
    assert.deepEqual(env.win.__agyPlusGetState().dockOrder, orderBeforeVerticalSwipe);

    // 5b. 斜向滑动（dx=5, dy=5 -> hypot≈7.07 > 6）同样抑制点击
    hudEl.__agSuppressClickUntil = 0;
    hudEl.dispatchEvent({ type: 'pointerdown', button: 0, ctrlKey: false, pointerId: 12, clientX: 450, clientY: 693 });
    env.win.dispatchEvent({ type: 'pointermove', pointerId: 12, clientX: 455, clientY: 698 });
    env.win.dispatchEvent({ type: 'pointerup', pointerId: 12, clientX: 455, clientY: 698 });
    pillBtn.dispatchEvent({ type: 'click', button: 0, ctrlKey: false, stopPropagation() {} });
    assert.equal(pop.classList.contains('is-open'), false, '斜向滑动 >6px 松手不得触发点击打开额度详情卡');

    // 6. Ctrl+左键不触发左键详情卡，也不触发拖拽重排
    hudEl.__agSuppressClickUntil = 0;
    hudEl.dispatchEvent({ type: 'pointerdown', button: 0, ctrlKey: true, pointerId: 13, clientX: 450, clientY: 693 });
    env.win.dispatchEvent({ type: 'pointermove', pointerId: 13, clientX: 200, clientY: 693 });
    env.win.dispatchEvent({ type: 'pointerup', pointerId: 13, clientX: 200, clientY: 693 });
    pillBtn.dispatchEvent({ type: 'click', button: 0, ctrlKey: true, stopPropagation() {} });
    assert.equal(pop.classList.contains('is-open'), false, 'Ctrl+左键不得打开左键面板');
    assert.deepEqual(env.win.__agyPlusGetState().dockOrder, orderBeforeVerticalSwipe);

    // 7. 正常左键打开额度详情卡 -> 右键打开外观菜单时显式关闭额度详情卡（两套面板严格互斥）
    hudEl.__agSuppressClickUntil = 0;
    pillBtn.dispatchEvent({ type: 'click', button: 0, ctrlKey: false, stopPropagation() {} });
    assert.equal(pop.classList.contains('is-open'), true);
    assert.equal(menu.style.display, 'none');

    hudEl.dispatchEvent({ type: 'contextmenu', preventDefault() {}, stopPropagation() {} });
    assert.equal(pop.classList.contains('is-open'), false, '右键打开菜单时必须关闭额度详情卡');
    assert.equal(menu.style.display, 'block');

    // 8. 异常路径强制放行左键打开详情卡时，hud.js 也显式确保右键菜单关闭
    hudEl.__agSuppressClickUntil = 0;
    pillBtn.dispatchEvent({ type: 'click', button: 0, ctrlKey: false, stopPropagation() {} });
    assert.equal(pop.classList.contains('is-open'), true);
    assert.equal(menu.style.display, 'none', '打开额度详情卡时必须确保右键菜单关闭');
  } finally {
    teardown();
  }
});
