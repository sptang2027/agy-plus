/**
 * AGY Plus · Lightweight standalone browser overlay entry for Antigravity Desktop.
 *
 * Focus:
 *   - Quota & context dual-ring HUD + Google AI Studio API spend/budget tracker + 75%/90% /compact reminders
 *   - Standalone 4-theme selector (Apollo / Mint / Sky / System) + language switcher (Auto / 中文 / EN)
 *   - Bottom-bar fixed dock with horizontal drag-to-reorder & shared cross-plugin dock protocol
 *
 * Cross-plugin isolation & shared contract:
 *   - Strictly isolated globals (`window.__agyPlus*`) — never interferes with agy-zh, agent-finder, or agent-mark
 *   - Own DOM nodes carry `data-agy-plus-own="1"` (plus `data-ag-zh-ui="1"` solely as a no-translate marker)
 *   - Hot-reload cleanup removes ONLY `[data-agy-plus-own="1"]`
 *   - Dock order synced via `localStorage['agentDockOrderV1']` (fallback: `agZhDockOrder`) + `agent-dock:sync` event
 *
 * Bundled into `mac/bin/overlay.generated.mjs` by `tools/build.mjs`.
 */
(() => {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  const FINGERPRINT = window.__agyPlusRequestedFingerprint || '__BUILD_FINGERPRINT__';
  if (
    window.__agyPlusInstalled === true &&
    window.__agyPlusDocument === document &&
    window.__agyPlusFingerprint === FINGERPRINT
  ) {
    return;
  }

  if (typeof window.__agyPlusCleanup === 'function') {
    try {
      window.__agyPlusCleanup();
    } catch {}
  }

  const OWN_UI_ATTR = 'data-agy-plus-own';
  const STANDALONE_ZH_ATTR = 'data-agy-zh-own';
  const hasStandaloneAgyZh =
    Boolean(window.__agyZhStandalone) ||
    Boolean(typeof document.querySelector === 'function' && document.querySelector(`[${STANDALONE_ZH_ATTR}="1"]`));

  // Upgrade migration from legacy all-in-one AGY Plus:
  // Only invoke legacy __agZhCleanup when standalone agy-zh markers are absent,
  // stopping legacy 1.2s HUD mount timers without affecting independent agy-zh installs.
  let migratedLegacy = false;
  if (typeof window.__agZhCleanup === 'function' && !hasStandaloneAgyZh) {
    migratedLegacy = true;
    try {
      window.__agZhCleanup();
    } catch {}
    try {
      delete window.__agZhCleanup;
      delete window.__agZhInstalled;
      delete window.__agZhDocument;
      delete window.__agZhFingerprint;
    } catch {}
  }

  if (typeof document.querySelectorAll === 'function') {
    document.querySelectorAll(`[${OWN_UI_ATTR}="1"]`).forEach((n) => n.remove?.());
    // Startup-only cleanup of legacy AGY Plus HUD leftovers (only when migrating from legacy all-in-one)
    if (migratedLegacy) {
      for (const legacySel of ['[data-ag-hud-host="1"]', '[data-ag-hud-overlay="1"]']) {
        document.querySelectorAll(legacySel).forEach((n) => {
          if (n.getAttribute?.(OWN_UI_ATTR) !== '1' && n.getAttribute?.(STANDALONE_ZH_ATTR) !== '1') {
            n.remove?.();
          }
        });
      }
    }
  }

  window.__agyPlusInstalled = true;
  window.__agyPlusDocument = document;
  window.__agyPlusFingerprint = FINGERPRINT;

  /* __HUD_BODY__ */

  // ========== 1. Preferences & Shared Protocol Keys ==========
  const STORAGE_KEYS = {
    uiTheme: 'agyPlusUiThemeV1',
    legacyUiTheme: 'agZhUiThemeV1',
    lang: 'agyPlusLang',
    dockOrder: 'agentDockOrderV1',
    legacyDockOrder: 'agZhDockOrder',
  };

  const VALID_THEMES = ['apollo', 'mint', 'sky', 'glass'];
  const DEFAULT_DOCK_ORDER = ['nav', 'toggle', 'hud'];

  const THEME_LABELS = {
    zh: {
      apollo: { full: '阿波罗', short: '阿波罗' },
      mint: { full: '薄荷画报', short: '薄荷' },
      sky: { full: '晴空机柜', short: '晴空' },
      glass: { full: '系统', short: '系统' },
    },
    en: {
      apollo: { full: 'Apollo', short: 'Apollo' },
      mint: { full: 'Mint', short: 'Mint' },
      sky: { full: 'Sky', short: 'Sky' },
      glass: { full: 'System', short: 'System' },
    },
  };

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

  function normalizeTheme(raw, fallback = 'sky') {
    return VALID_THEMES.includes(raw) ? raw : fallback;
  }

  function resolveInitialTheme() {
    const own = loadPref(STORAGE_KEYS.uiTheme);
    if (own && VALID_THEMES.includes(own)) return own;
    const legacy = loadPref(STORAGE_KEYS.legacyUiTheme);
    if (legacy && VALID_THEMES.includes(legacy)) return legacy;
    return 'sky';
  }

  function normalizeLangMode(raw) {
    return raw === 'zh' || raw === 'en' ? raw : 'auto';
  }

  function resolveEffectiveLang(mode) {
    if (mode === 'zh' || mode === 'en') return mode;
    try {
      const docLang = String(
        document.documentElement?.getAttribute?.('lang') || document.documentElement?.lang || ''
      )
        .trim()
        .toLowerCase();
      if (docLang.startsWith('zh')) return 'zh';
      if (docLang.startsWith('en')) return 'en';
    } catch {}
    try {
      const navLang = String(window.navigator?.language || '').trim().toLowerCase();
      if (navLang.startsWith('zh')) return 'zh';
    } catch {}
    return 'en';
  }

  function normalizeDockOrder(raw, extraIds = []) {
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
        if (typeof item === 'string') {
          const id = item.trim();
          if (id && !out.includes(id)) out.push(id);
        }
      }
    }
    for (const def of DEFAULT_DOCK_ORDER) {
      if (!out.includes(def)) out.push(def);
    }
    for (const extra of extraIds) {
      if (typeof extra === 'string') {
        const id = extra.trim();
        if (id && !out.includes(id)) out.push(id);
      }
    }
    return out;
  }

  function resolveInitialDockOrder() {
    const shared = loadPref(STORAGE_KEYS.dockOrder);
    if (shared !== null) return normalizeDockOrder(shared);
    const legacy = loadPref(STORAGE_KEYS.legacyDockOrder);
    if (legacy !== null) return normalizeDockOrder(legacy);
    return [...DEFAULT_DOCK_ORDER];
  }

  function dispatchDockSync(order) {
    if (typeof window.dispatchEvent !== 'function') return;
    const detail = { order: [...order] };
    try {
      if (typeof CustomEvent === 'function') {
        window.dispatchEvent(new CustomEvent('agent-dock:sync', { detail }));
        return;
      }
    } catch {}
    try {
      window.dispatchEvent({ type: 'agent-dock:sync', detail });
    } catch {}
  }

  // ========== 2. Theme Detection & Menu Palette ==========
  function parseOpaqueCssRgb(colorStr) {
    if (!colorStr || typeof colorStr !== 'string') return null;
    const m = colorStr.match(
      /rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)(?:\s*,\s*(\d+(?:\.\d+)?))?\s*\)/i
    );
    if (!m) return null;
    const alpha = m[4] === undefined ? 1 : Number(m[4]);
    if (!Number.isFinite(alpha) || alpha < 0.1) return null;
    return [Number(m[1]), Number(m[2]), Number(m[3])];
  }

  function detectDarkTheme() {
    try {
      const body = document.body;
      const root = document.documentElement;
      const tokens = new Set();
      for (const el of [body, root]) {
        if (!el) continue;
        const cls = typeof el.className === 'string' ? el.className : '';
        for (const t of cls.toLowerCase().split(/\s+/)) {
          if (t) tokens.add(t);
        }
        const attrTheme = String(el.getAttribute?.('data-theme') || el.getAttribute?.('data-color-mode') || '')
          .trim()
          .toLowerCase();
        if (attrTheme) tokens.add(attrTheme);
      }
      if (tokens.has('theme-dark') || tokens.has('dark') || tokens.has('vs-dark') || tokens.has('hc-black')) {
        return true;
      }
      if (tokens.has('theme-light') || tokens.has('light') || tokens.has('vs') || tokens.has('hc-light')) {
        return false;
      }

      if (typeof getComputedStyle === 'function') {
        for (const el of [body, root]) {
          if (!el) continue;
          const cs = String(getComputedStyle(el)?.colorScheme || '').trim().toLowerCase();
          if (cs === 'dark') return true;
          if (cs === 'light') return false;
        }
        for (const el of [body, root]) {
          if (!el) continue;
          const rgb = parseOpaqueCssRgb(getComputedStyle(el)?.backgroundColor);
          if (rgb) {
            const lum = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
            return lum < 128;
          }
        }
        const fgRgb = parseOpaqueCssRgb(getComputedStyle(body || root)?.color);
        if (fgRgb) {
          const fgLum = 0.2126 * fgRgb[0] + 0.7152 * fgRgb[1] + 0.0722 * fgRgb[2];
          if (fgLum > 140) return true;
          if (fgLum < 110) return false;
        }
      }

      return Boolean(window.matchMedia?.('(prefers-color-scheme: dark)')?.matches);
    } catch {
      return false;
    }
  }

  function getThemeDotBackground(themeId, isDark) {
    if (themeId === 'apollo') return isDark ? '#6CE8A4' : '#2D6E96';
    if (themeId === 'mint') return isDark ? '#7EC5A9' : '#4F8C7C';
    if (themeId === 'sky') return isDark ? '#F06449' : '#DD4F22';
    return isDark ? '#64D2FF' : '#0A7AFF';
  }

  function getMenuStyleTokens(themeId, isDark) {
    if (themeId === 'glass') {
      return isDark
        ? {
            bg: 'linear-gradient(160deg, rgba(32, 37, 46, 0.90) 0%, rgba(22, 26, 34, 0.84) 100%)',
            border: 'rgba(186, 194, 206, 0.32)',
            shadow: '0 18px 42px -8px rgba(0, 0, 0, 0.56), inset 0 1px 1.2px rgba(255, 255, 255, 0.24)',
            text: 'rgba(255, 255, 255, 0.94)',
            subText: 'rgba(226, 232, 242, 0.58)',
            hover: 'rgba(255, 255, 255, 0.10)',
            divider: 'rgba(200, 208, 220, 0.16)',
            accent: '#64D2FF',
            activeBg: 'rgba(100, 210, 255, 0.16)',
          }
        : {
            bg: 'linear-gradient(160deg, rgba(255, 255, 255, 0.92) 0%, rgba(246, 249, 253, 0.84) 100%)',
            border: 'rgba(134, 142, 154, 0.34)',
            shadow: '0 18px 42px -8px rgba(30, 41, 59, 0.18), inset 0 1px 1.5px rgba(255, 255, 255, 0.96)',
            text: '#181c22',
            subText: 'rgba(54, 62, 74, 0.62)',
            hover: 'rgba(30, 41, 59, 0.06)',
            divider: 'rgba(120, 128, 140, 0.18)',
            accent: '#0A7AFF',
            activeBg: 'rgba(10, 122, 255, 0.10)',
          };
    }
    if (themeId === 'apollo') {
      return isDark
        ? {
            bg: 'linear-gradient(165deg, #232D30 0%, #192124 100%)',
            border: 'rgba(108, 232, 164, 0.44)',
            shadow: '0 12px 0 -5px rgba(12, 18, 20, 0.58), 0 22px 44px -10px rgba(0, 0, 0, 0.62)',
            text: '#F6F2E4',
            subText: 'rgba(108, 232, 164, 0.78)',
            hover: 'rgba(108, 232, 164, 0.14)',
            divider: 'rgba(108, 232, 164, 0.22)',
            accent: '#6CE8A4',
            activeBg: 'rgba(108, 232, 164, 0.16)',
          }
        : {
            bg: 'linear-gradient(165deg, #EBE6D8 0%, #D7D2C4 100%)',
            border: '#3C3A34',
            shadow: '0 8px 0 -3px rgba(60, 58, 52, 0.34), 0 18px 38px -8px rgba(35, 45, 48, 0.28)',
            text: '#232D30',
            subText: 'rgba(35, 45, 48, 0.66)',
            hover: 'rgba(45, 110, 150, 0.12)',
            divider: 'rgba(60, 58, 52, 0.24)',
            accent: '#2D6E96',
            activeBg: 'rgba(45, 110, 150, 0.14)',
          };
    }
    if (themeId === 'mint') {
      return isDark
        ? {
            bg: 'linear-gradient(165deg, #19322C 0%, #132622 100%)',
            border: '#7EC5A9',
            shadow: '0 12px 0 -5px rgba(10, 26, 22, 0.60), 0 22px 44px -10px rgba(0, 0, 0, 0.62)',
            text: '#F6F2DF',
            subText: 'rgba(126, 197, 169, 0.85)',
            hover: 'rgba(126, 197, 169, 0.14)',
            divider: 'rgba(126, 197, 169, 0.26)',
            accent: '#7EC5A9',
            activeBg: 'rgba(126, 197, 169, 0.18)',
          }
        : {
            bg: 'linear-gradient(165deg, #FAF6E6 0%, #F6F2DF 100%)',
            border: '#234A42',
            shadow: '0 10px 0 -4px rgba(126, 197, 169, 0.44), 0 18px 38px -8px rgba(29, 59, 53, 0.22)',
            text: '#1D3B35',
            subText: 'rgba(29, 59, 53, 0.66)',
            hover: 'rgba(79, 140, 124, 0.12)',
            divider: 'rgba(35, 74, 66, 0.22)',
            accent: '#4F8C7C',
            activeBg: 'rgba(79, 140, 124, 0.15)',
          };
    }
    // sky (default)
    return isDark
      ? {
          bg: 'linear-gradient(165deg, #18303D 0%, #13242E 100%)',
          border: '#C98449',
          shadow: '0 12px 0 -5px rgba(20, 44, 58, 0.58), 0 22px 44px -10px rgba(0, 0, 0, 0.62)',
          text: '#FAF5E8',
          subText: 'rgba(250, 245, 232, 0.68)',
          hover: 'rgba(127, 181, 216, 0.16)',
          divider: 'rgba(201, 132, 73, 0.28)',
          accent: '#7FB5D8',
          activeBg: 'rgba(127, 181, 216, 0.18)',
        }
      : {
          bg: 'linear-gradient(165deg, #FBF7EC 0%, #FAF5E8 100%)',
          border: '#B8733B',
          shadow: '0 10px 0 -4px rgba(127, 181, 216, 0.44), 0 18px 38px -8px rgba(28, 58, 78, 0.22)',
          text: '#1C3A4E',
          subText: 'rgba(28, 58, 78, 0.66)',
          hover: 'rgba(43, 120, 169, 0.10)',
          divider: 'rgba(184, 115, 59, 0.24)',
          accent: '#2B78A9',
          activeBg: 'rgba(43, 120, 169, 0.13)',
        };
  }

  // ========== 3. Runtime State ==========
  let uiTheme = resolveInitialTheme();
  let langMode = normalizeLangMode(loadPref(STORAGE_KEYS.lang));
  let effectiveLang = resolveEffectiveLang(langMode);
  let dockOrder = resolveInitialDockOrder();
  let hudEnabled = true;

  let desktopHud = null;
  let themeMenuEl = null;
  let dockSlotIndicator = null;
  let boundHudDragEl = null;
  let removeHudDragListener = null;
  let boundHudMenuEl = null;
  let removeHudMenuListener = null;
  let menuClosedByContextPointerDownAt = 0;
  let langAttrObserver = null;
  const activeFlipTimers = new Set();
  const flipTimerByEl = new WeakMap();

  // ========== 4. Shared Bottom-Bar Dock Ordering & Horizontal Drag ==========
  function getElementChildren(el) {
    if (!el) return [];
    const list = el.children || el.childNodes || [];
    const out = [];
    for (let i = 0; i < list.length; i += 1) {
      if (list[i] && list[i].nodeType === 1) out.push(list[i]);
    }
    return out;
  }

  function getDockIdOfElement(el) {
    if (!el || el.nodeType !== 1) return null;
    const explicit = el.getAttribute?.('data-agent-dock-id');
    if (explicit && explicit.trim()) return explicit.trim();
    if (el.getAttribute?.('data-ag-hud-host') === '1') return 'hud';
    if (el.getAttribute?.('data-ag-nav-trigger') === '1') return 'nav';
    return null;
  }

  function isPluginDockElement(el) {
    if (!el || el.nodeType !== 1) return false;
    if (getDockIdOfElement(el)) return true;
    if (
      el.hasAttribute?.(OWN_UI_ATTR) ||
      el.hasAttribute?.('data-ag-zh-ui') ||
      el.hasAttribute?.('data-agent-finder-ui') ||
      el.hasAttribute?.('data-agent-mark-ui') ||
      el.hasAttribute?.('data-ag-nav-trigger')
    ) {
      return true;
    }
    try {
      const attrs = el.attributes;
      if (attrs && typeof attrs[Symbol.iterator] === 'function') {
        for (const a of attrs) {
          if (/^data-[a-z0-9-]+-ui$/.test(String(a?.name || ''))) return true;
        }
      }
    } catch {}
    return false;
  }

  function collectDockedSiblings(container) {
    const map = new Map();
    if (!container) return map;
    for (const child of getElementChildren(container)) {
      if (child.style?.display === 'none') continue;
      const id = getDockIdOfElement(child);
      if (id && !map.has(id)) {
        map.set(id, child);
      }
    }
    return map;
  }

  function findNativeAnchor(container, dockedEls) {
    for (const child of getElementChildren(container)) {
      if (dockedEls.includes(child)) continue;
      if (isPluginDockElement(child)) continue;
      return child;
    }
    return null;
  }

  function ensureDockSlotIndicator() {
    if (dockSlotIndicator && dockSlotIndicator.isConnected !== false) return dockSlotIndicator;
    if (!document.body || typeof document.createElement !== 'function') return null;
    const el = document.createElement('div');
    el.setAttribute(OWN_UI_ATTR, '1');
    el.setAttribute('data-ag-zh-ui', '1');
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
    if (uiTheme === 'mint') return isDark ? '#7EC5A9' : '#4F8C7C';
    if (uiTheme === 'sky') return isDark ? '#7FB5D8' : '#2B78A9';
    if (uiTheme === 'glass') return isDark ? '#64D2FF' : '#0A7AFF';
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

  function buildDockSlots(container, excludeId) {
    if (!container) return null;
    const dockedMap = collectDockedSiblings(container);
    const orderedIds = normalizeDockOrder(dockOrder, [...dockedMap.keys()]);

    const visibleOthers = [];
    for (const id of orderedIds) {
      if (id === excludeId) continue;
      const el = dockedMap.get(id);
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

    const n = visibleOthers.length;
    const slots = [];
    if (n > 0) {
      const groupLeft = Math.min(...visibleOthers.map((v) => v.rect.left));
      const groupRight = Math.max(...visibleOthers.map((v) => v.rect.right));
      const centerY =
        visibleOthers.reduce((acc, v) => acc + v.rect.top + v.rect.height / 2, 0) / visibleOthers.length;

      for (let k = 0; k <= n; k += 1) {
        let gapX = 0;
        if (k === 0) {
          gapX = visibleOthers[0].rect.left - 3;
        } else if (k === n) {
          gapX = visibleOthers[n - 1].rect.right + 3;
        } else {
          gapX = (visibleOthers[k - 1].rect.right + visibleOthers[k].rect.left) / 2;
        }
        slots.push({ insertIdxInVisible: k, gapX, centerY });
      }
      return { slots, visibleOthers, groupLeft, groupRight, centerY };
    }

    const nativeAnchor = findNativeAnchor(container, [...dockedMap.values()]);
    const refRect = nativeAnchor?.getBoundingClientRect?.() || container.getBoundingClientRect?.();
    if (!refRect) return null;
    const gapX = refRect.left - 3;
    const centerY = refRect.top + (refRect.height || 27) / 2;
    return {
      slots: [{ insertIdxInVisible: 0, gapX, centerY }],
      visibleOthers: [],
      groupLeft: gapX,
      groupRight: gapX,
      centerY,
    };
  }

  function applyOrderWithMovedId(currentOrder, movedId, visibleOtherIds, insertIdx) {
    const base = normalizeDockOrder(currentOrder, [movedId, ...visibleOtherIds]);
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

  function runFlipSettle(el, prevLeft) {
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
        el.style.transition = '';
        el.style.transform = '';
      }, 260);
      activeFlipTimers.add(tid);
      flipTimerByEl.set(el, tid);
    }
  }

  function bindHudHorizontalDrag(hudEl) {
    if (!hudEl || typeof hudEl.addEventListener !== 'function') return;
    if (boundHudDragEl === hudEl && hudEl.__agyPlusDragBound) return;
    if (removeHudDragListener) {
      try {
        removeHudDragListener();
      } catch {}
      removeHudDragListener = null;
      boundHudDragEl = null;
    }
    hudEl.__agyPlusDragBound = true;

    let dragging = false;
    let moved = false;
    let menuWasClosedOnDown = false;
    let activePointerId = null;
    let startX = 0;
    let startY = 0;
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
        if (activePointerId !== null && hudEl.hasPointerCapture?.(activePointerId)) {
          hudEl.releasePointerCapture?.(activePointerId);
        }
      } catch {}
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
    };

    const onDown = (e) => {
      if (e.button !== 0 || e.ctrlKey) return;
      const container = hudEl.parentElement;
      if (!container) return;
      const rect = hudEl.getBoundingClientRect?.();
      if (!rect) return;
      slotsInfo = buildDockSlots(container, 'hud');
      if (!slotsInfo) return;

      cancelFlipSettle(hudEl);
      dragging = true;
      moved = false;
      menuWasClosedOnDown = Boolean(hudEl.__agMenuClosedOnDown);
      hudEl.__agMenuClosedOnDown = false;
      activePointerId = e.pointerId ?? null;
      startX = Number.isFinite(e.clientX) ? e.clientX : 0;
      startY = Number.isFinite(e.clientY) ? e.clientY : 0;
      originRect = { left: rect.left, right: rect.right, top: rect.top, width: rect.width, height: rect.height };
      dragW = rect.width || 80;
      prevBoxShadow = hudEl.style.boxShadow || '';

      const orderedIds = normalizeDockOrder(
        dockOrder,
        slotsInfo.visibleOthers.map((v) => v.id)
      );
      const hudIdxInOrder = orderedIds.indexOf('hud');
      startIdx = slotsInfo.visibleOthers.filter((v) => orderedIds.indexOf(v.id) < hudIdxInOrder).length;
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
      const dx = (Number.isFinite(e.clientX) ? e.clientX : startX) - startX;
      const dy = (Number.isFinite(e.clientY) ? e.clientY : startY) - startY;
      if (!moved) {
        if (Math.hypot(dx, dy) <= 6) return;
        moved = true;
        hudEl.__agSuppressClickUntil = Math.max(hudEl.__agSuppressClickUntil || 0, Date.now() + 350);
        try {
          if (activePointerId !== null) hudEl.setPointerCapture?.(activePointerId);
        } catch {}
        desktopHud?.closePopover?.();
        closeThemeMenu();
        hudEl.style.transition = 'none';
        hudEl.style.willChange = 'transform';
        hudEl.style.zIndex = '20';
        hudEl.style.boxShadow = detectDarkTheme()
          ? '0 10px 24px -4px rgba(0, 0, 0, 0.45)'
          : '0 10px 22px -4px rgba(15, 23, 42, 0.20)';
      }

      const clampedDx = Math.max(minDx, Math.min(maxDx, dx));
      hudEl.style.transform = `translate3d(${clampedDx.toFixed(1)}px, 0, 0) scale(1.05)`;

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
      if (wasMoved || menuWasClosedOnDown) {
        hudEl.__agSuppressClickUntil = Math.max(hudEl.__agSuppressClickUntil || 0, Date.now() + 350);
      }
      menuWasClosedOnDown = false;
      const visualRect = wasMoved ? hudEl.getBoundingClientRect?.() : null;
      const prevLeft = visualRect && Number.isFinite(visualRect.left) ? visualRect.left : null;

      clearReorderPreviewShifts(slotsInfo?.visibleOthers);
      hudEl.style.transform = '';
      hudEl.style.transition = '';
      hudEl.style.zIndex = '';
      hudEl.style.willChange = '';
      hudEl.style.boxShadow = prevBoxShadow;

      if (!cancelled && wasMoved && slotsInfo) {
        const visibleOtherIds = slotsInfo.visibleOthers.map((v) => v.id);
        const nextOrder = applyOrderWithMovedId(dockOrder, 'hud', visibleOtherIds, currentInsertIdx);
        if (nextOrder.join(',') !== dockOrder.join(',')) {
          setDockOrder(nextOrder, true);
          runFlipSettle(hudEl, prevLeft);
        }
      }
      moved = false;
      slotsInfo = null;
    };

    const onUp = (e) => finish(e, false);
    const onCancel = (e) => finish(e, true);

    hudEl.addEventListener('pointerdown', onDown);
    boundHudDragEl = hudEl;
    removeHudDragListener = () => {
      if (dragging) {
        finish(null, true);
      } else {
        detach();
      }
      hudEl.removeEventListener('pointerdown', onDown);
      hudEl.__agyPlusDragBound = false;
    };
  }

  function syncDockOrder() {
    const hudEl = desktopHud?.getHostElement?.() || null;
    const container = hudEl?.parentElement || null;
    if (!container) return;

    const dockedMap = collectDockedSiblings(container);
    const orderedIds = normalizeDockOrder(dockOrder, [...dockedMap.keys()]);
    const orderedEls = orderedIds.map((id) => dockedMap.get(id)).filter(Boolean);
    const nativeAnchor = findNativeAnchor(container, [...dockedMap.values()]);

    const childEls = getElementChildren(container);
    const anchorIdx = nativeAnchor ? childEls.indexOf(nativeAnchor) : childEls.length;
    const slice = childEls.slice(0, anchorIdx).filter((el) => orderedEls.includes(el));
    const sameParent = orderedEls.every((el) => el.parentElement === container);
    const orderMatches =
      sameParent &&
      slice.length === orderedEls.length &&
      orderedEls.every((el, idx) => slice[idx] === el) &&
      (orderedEls.length === 0 || childEls[anchorIdx - 1] === orderedEls[orderedEls.length - 1]);

    if (!orderMatches && typeof container.insertBefore === 'function') {
      for (const el of orderedEls) {
        container.insertBefore(el, nativeAnchor);
      }
    }

    if (hudEl) {
      bindHudHorizontalDrag(hudEl);
      bindHudContextMenu(hudEl);
    }
  }

  function setDockOrder(next, persistAndBroadcast = true) {
    const normalized = normalizeDockOrder(next);
    dockOrder = normalized;
    if (persistAndBroadcast) {
      savePref(STORAGE_KEYS.dockOrder, JSON.stringify(dockOrder));
      dispatchDockSync(dockOrder);
    }
    syncDockOrder();
  }

  // ========== 5. Standalone Right-Click Appearance & Language Menu ==========
  function updateThemeMenuVisual() {
    if (!themeMenuEl) return;
    const isZh = effectiveLang === 'zh';
    const isDark = detectDarkTheme();
    const palette = getMenuStyleTokens(uiTheme, isDark);
    const labels = isZh ? THEME_LABELS.zh : THEME_LABELS.en;

    themeMenuEl.style.background = palette.bg;
    themeMenuEl.style.borderColor = palette.border;
    themeMenuEl.style.boxShadow = palette.shadow;
    themeMenuEl.style.color = palette.text;
    themeMenuEl.__agyPlusHoverBg = palette.hover;

    const themeTitle = themeMenuEl.querySelector?.('[data-agy-plus-label="theme-title"]');
    if (themeTitle) themeTitle.textContent = isZh ? '外观主题' : 'Theme';

    const themeBadge = themeMenuEl.querySelector?.('[data-agy-plus-label="theme-badge"]');
    if (themeBadge) {
      themeBadge.textContent = `${labels[uiTheme]?.full || uiTheme} ↻`;
      themeBadge.style.color = palette.subText;
    }

    const themeRow = themeMenuEl.querySelector?.('[data-agy-plus-opt="theme-cycle"]');
    if (themeRow) themeRow.style.color = palette.text;

    const divider = themeMenuEl.querySelector?.('[data-agy-plus-divider="1"]');
    if (divider) divider.style.background = palette.divider;

    const langTitle = themeMenuEl.querySelector?.('[data-agy-plus-label="lang-title"]');
    if (langTitle) {
      langTitle.textContent = isZh ? '界面语言' : 'Language';
      langTitle.style.color = palette.subText;
    }

    const themeBtns = themeMenuEl.querySelectorAll?.('[data-agy-plus-theme-choice]') || [];
    for (const cBtn of themeBtns) {
      const tid = cBtn.getAttribute('data-agy-plus-theme-choice');
      const active = tid === uiTheme;
      cBtn.style.borderColor = active ? palette.accent : isDark ? 'rgba(255,255,255,0.14)' : 'rgba(15,23,42,0.14)';
      cBtn.style.background = active ? palette.activeBg : 'transparent';
      cBtn.style.color = palette.text;
      cBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
      cBtn.setAttribute('title', labels[tid]?.full || tid);
      const dot = cBtn.querySelector?.('[data-agy-plus-dot="1"]');
      if (dot) dot.style.background = getThemeDotBackground(tid, isDark);
      const txt = cBtn.querySelector?.('[data-agy-plus-chip-text="1"]');
      if (txt) txt.textContent = labels[tid]?.short || tid;
    }

    const langBtns = themeMenuEl.querySelectorAll?.('[data-agy-plus-lang-choice]') || [];
    for (const lBtn of langBtns) {
      const mode = lBtn.getAttribute('data-agy-plus-lang-choice');
      const active = mode === langMode;
      lBtn.style.borderColor = active ? palette.accent : isDark ? 'rgba(255,255,255,0.14)' : 'rgba(15,23,42,0.14)';
      lBtn.style.background = active ? palette.activeBg : 'transparent';
      lBtn.style.color = active ? palette.accent : palette.text;
      lBtn.style.fontWeight = active ? '600' : '450';
      lBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
      if (mode === 'auto') lBtn.textContent = isZh ? '自动' : 'Auto';
    }
  }

  function closeThemeMenu() {
    if (!themeMenuEl) return;
    themeMenuEl.style.opacity = '0';
    themeMenuEl.style.transform = 'translateY(4px) scale(0.97)';
    themeMenuEl.style.pointerEvents = 'none';
    themeMenuEl.style.display = 'none';
  }

  function ensureThemeMenu() {
    if (themeMenuEl && themeMenuEl.isConnected !== false) return themeMenuEl;
    if (!document.body || typeof document.createElement !== 'function') return null;

    const menu = document.createElement('div');
    menu.setAttribute(OWN_UI_ATTR, '1');
    menu.setAttribute('data-agy-plus-menu', '1');
    menu.setAttribute('data-ag-zh-ui', '1');
    menu.setAttribute('translate', 'no');
    Object.assign(menu.style, {
      position: 'fixed',
      display: 'none',
      width: '232px',
      padding: '6px',
      borderRadius: '14px',
      border: '1.5px solid rgba(134, 142, 154, 0.34)',
      backdropFilter: 'blur(16px) saturate(185%)',
      WebkitBackdropFilter: 'blur(16px) saturate(185%)',
      zIndex: '2147483643',
      fontSize: '12px',
      opacity: '0',
      transform: 'translateY(4px) scale(0.97)',
      transition: 'opacity 0.14s ease, transform 0.18s cubic-bezier(0.32, 0.72, 0, 1)',
      fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif',
      boxSizing: 'border-box',
    });

    // Theme header row (click cycles themes)
    const titleRow = document.createElement('button');
    titleRow.type = 'button';
    titleRow.setAttribute('data-ag-zh-ui', '1');
    titleRow.setAttribute('data-agy-plus-opt', 'theme-cycle');
    Object.assign(titleRow.style, {
      width: '100%',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: '8px',
      padding: '6px 8px',
      border: 'none',
      borderRadius: '8px',
      background: 'transparent',
      cursor: 'pointer',
      fontSize: '12px',
      fontWeight: '500',
      userSelect: 'none',
      transition: 'background 0.14s ease',
    });
    const titleLbl = document.createElement('span');
    titleLbl.setAttribute('data-agy-plus-label', 'theme-title');
    const titleBadge = document.createElement('span');
    titleBadge.setAttribute('data-agy-plus-label', 'theme-badge');
    Object.assign(titleBadge.style, {
      fontSize: '11px',
      fontWeight: '500',
      whiteSpace: 'nowrap',
    });
    titleRow.appendChild(titleLbl);
    titleRow.appendChild(titleBadge);
    titleRow.addEventListener('mouseenter', () => {
      titleRow.style.background = menu.__agyPlusHoverBg || 'rgba(15, 23, 42, 0.06)';
    });
    titleRow.addEventListener('mouseleave', () => {
      titleRow.style.background = 'transparent';
    });
    titleRow.addEventListener('click', (e) => {
      e?.stopPropagation?.();
      const idx = VALID_THEMES.indexOf(uiTheme);
      setUiTheme(VALID_THEMES[(idx + 1) % VALID_THEMES.length], true);
    });

    // 4-theme swatch grid
    const paletteRow = document.createElement('div');
    paletteRow.setAttribute('data-ag-zh-ui', '1');
    Object.assign(paletteRow.style, {
      display: 'grid',
      gridTemplateColumns: 'repeat(4, 1fr)',
      gap: '4px',
      padding: '2px 4px 6px',
      boxSizing: 'border-box',
    });
    for (const themeId of VALID_THEMES) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.setAttribute('data-ag-zh-ui', '1');
      chip.setAttribute('data-agy-plus-theme-choice', themeId);
      chip.setAttribute('aria-pressed', themeId === uiTheme ? 'true' : 'false');
      Object.assign(chip.style, {
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '3px',
        padding: '5px 2px',
        border: '1px solid rgba(15, 23, 42, 0.14)',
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
      dot.setAttribute('data-agy-plus-dot', '1');
      Object.assign(dot.style, {
        width: '10px',
        height: '10px',
        borderRadius: '9999px',
        boxShadow: 'inset 0 0 0 1px rgba(0, 0, 0, 0.14)',
        flexShrink: '0',
      });
      const txt = document.createElement('span');
      txt.setAttribute('data-agy-plus-chip-text', '1');
      chip.appendChild(dot);
      chip.appendChild(txt);
      chip.addEventListener('click', (e) => {
        e?.stopPropagation?.();
        setUiTheme(themeId, true);
      });
      paletteRow.appendChild(chip);
    }

    // Divider
    const divider = document.createElement('div');
    divider.setAttribute('data-agy-plus-divider', '1');
    Object.assign(divider.style, {
      height: '1px',
      margin: '3px 6px 6px',
      pointerEvents: 'none',
    });

    // Language selector section
    const langSection = document.createElement('div');
    langSection.setAttribute('data-ag-zh-ui', '1');
    Object.assign(langSection.style, {
      padding: '0 4px 2px',
      display: 'flex',
      flexDirection: 'column',
      gap: '4px',
    });
    const langTitle = document.createElement('div');
    langTitle.setAttribute('data-agy-plus-label', 'lang-title');
    Object.assign(langTitle.style, {
      fontSize: '10.5px',
      fontWeight: '500',
      padding: '0 4px',
    });
    const langRow = document.createElement('div');
    Object.assign(langRow.style, {
      display: 'grid',
      gridTemplateColumns: 'repeat(3, 1fr)',
      gap: '4px',
    });
    for (const [mode, label] of [
      ['auto', 'Auto'],
      ['zh', '中文'],
      ['en', 'EN'],
    ]) {
      const lBtn = document.createElement('button');
      lBtn.type = 'button';
      lBtn.setAttribute('data-ag-zh-ui', '1');
      lBtn.setAttribute('data-agy-plus-lang-choice', mode);
      lBtn.setAttribute('aria-pressed', mode === langMode ? 'true' : 'false');
      lBtn.textContent = label;
      Object.assign(lBtn.style, {
        height: '24px',
        borderRadius: '7px',
        border: '1px solid rgba(15, 23, 42, 0.14)',
        background: 'transparent',
        cursor: 'pointer',
        fontSize: '11px',
        lineHeight: '1',
        userSelect: 'none',
        transition: 'border-color 0.14s ease, background 0.14s ease',
      });
      lBtn.addEventListener('click', (e) => {
        e?.stopPropagation?.();
        setLangMode(mode, true);
      });
      langRow.appendChild(lBtn);
    }
    langSection.appendChild(langTitle);
    langSection.appendChild(langRow);

    menu.appendChild(titleRow);
    menu.appendChild(paletteRow);
    menu.appendChild(divider);
    menu.appendChild(langSection);

    document.body.appendChild(menu);
    themeMenuEl = menu;
    updateThemeMenuVisual();
    return menu;
  }

  function openThemeMenu(anchorEl) {
    desktopHud?.closePopover?.();
    const menu = ensureThemeMenu();
    const anchor = anchorEl && anchorEl.isConnected !== false ? anchorEl : desktopHud?.getHostElement?.();
    if (!menu || !anchor) return;
    updateThemeMenuVisual();
    const rect = anchor.getBoundingClientRect();
    menu.style.display = 'block';
    const menuW = 232;
    const menuH = 152;
    let left = rect.right - menuW;
    let top = rect.top - menuH - 10;
    if (left < 8) left = 8;
    if (left + menuW > window.innerWidth - 8) left = Math.max(8, window.innerWidth - menuW - 8);
    if (top < 8) top = rect.bottom + 10;
    menu.style.left = `${Math.round(left)}px`;
    menu.style.top = `${Math.round(top)}px`;
    menu.style.pointerEvents = 'auto';
    menu.style.opacity = '1';
    menu.style.transform = 'translateY(0) scale(1)';
  }

  function bindHudContextMenu(hudEl) {
    if (!hudEl || typeof hudEl.addEventListener !== 'function') return;
    if (boundHudMenuEl === hudEl && hudEl.__agyPlusMenuBound) return;
    if (removeHudMenuListener) {
      try {
        removeHudMenuListener();
      } catch {}
      removeHudMenuListener = null;
      boundHudMenuEl = null;
    }
    hudEl.__agyPlusMenuBound = true;
    const onContextMenu = (e) => {
      e?.preventDefault?.();
      e?.stopPropagation?.();
      const now = Date.now();
      hudEl.__agSuppressClickUntil = Math.max(hudEl.__agSuppressClickUntil || 0, now + 350);
      if (menuClosedByContextPointerDownAt && now - menuClosedByContextPointerDownAt < 500) {
        menuClosedByContextPointerDownAt = 0;
        closeThemeMenu();
        return;
      }
      menuClosedByContextPointerDownAt = 0;
      if (themeMenuEl && themeMenuEl.style.display === 'block') {
        closeThemeMenu();
      } else {
        openThemeMenu(hudEl);
      }
    };
    hudEl.addEventListener('contextmenu', onContextMenu);
    boundHudMenuEl = hudEl;
    removeHudMenuListener = () => {
      hudEl.removeEventListener('contextmenu', onContextMenu);
      hudEl.__agyPlusMenuBound = false;
    };
  }

  // ========== 6. State Setters & Cross-Tab / Cross-Plugin Listeners ==========
  function setUiTheme(next, persist = true) {
    uiTheme = normalizeTheme(next, 'sky');
    if (persist) savePref(STORAGE_KEYS.uiTheme, uiTheme);
    desktopHud?.setUiTheme?.(uiTheme);
    updateThemeMenuVisual();
  }

  function applyEffectiveLang() {
    const next = resolveEffectiveLang(langMode);
    if (next !== effectiveLang) {
      effectiveLang = next;
      desktopHud?.setLang?.(effectiveLang);
    }
    updateThemeMenuVisual();
  }

  function setLangMode(nextMode, persist = true) {
    langMode = normalizeLangMode(nextMode);
    if (persist) savePref(STORAGE_KEYS.lang, langMode);
    applyEffectiveLang();
  }

  function onStorageSync(e) {
    if (!e) return;
    if (e.key === STORAGE_KEYS.uiTheme) {
      const next = normalizeTheme(e.newValue, 'sky');
      if (next !== uiTheme) setUiTheme(next, false);
    } else if (e.key === STORAGE_KEYS.lang) {
      setLangMode(e.newValue, false);
    } else if (e.key === STORAGE_KEYS.dockOrder) {
      setDockOrder(e.newValue, false);
    } else if (e.key === STORAGE_KEYS.legacyDockOrder && loadPref(STORAGE_KEYS.dockOrder) === null) {
      setDockOrder(e.newValue, false);
    }
  }

  function onExternalDockSync(e) {
    const incoming = e?.detail?.order;
    if (Array.isArray(incoming)) {
      setDockOrder(incoming, false);
      return;
    }
    const stored = loadPref(STORAGE_KEYS.dockOrder);
    if (stored !== null) setDockOrder(stored, false);
  }

  function onDocPointerDown(e) {
    if (!themeMenuEl || themeMenuEl.style.display !== 'block') return;
    const path = typeof e?.composedPath === 'function' ? e.composedPath() : [e?.target];
    if (path.includes(themeMenuEl)) return;
    const hudEl = desktopHud?.getHostElement?.() || boundHudMenuEl;
    const isHudTarget = Boolean(hudEl && (path.includes(hudEl) || e?.target === hudEl));
    if (isHudTarget) {
      const now = Date.now();
      const isContextGesture = e?.button === 2 || (e?.button === 0 && Boolean(e?.ctrlKey));
      if (isContextGesture) {
        menuClosedByContextPointerDownAt = now;
        hudEl.__agMenuClosedOnDown = false;
      } else {
        hudEl.__agMenuClosedOnDown = true;
      }
      hudEl.__agSuppressClickUntil = Math.max(hudEl.__agSuppressClickUntil || 0, now + 350);
    }
    closeThemeMenu();
  }

  function onDocKeyDown(e) {
    if (e?.key === 'Escape' && themeMenuEl && themeMenuEl.style.display === 'block') {
      closeThemeMenu();
    }
  }

  // ========== 7. Lifecycle ==========
  function start() {
    if (typeof createDesktopHudController === 'function') {
      desktopHud = createDesktopHudController({
        detectDarkTheme,
        getLang: () => effectiveLang,
        getUiTheme: () => uiTheme,
        isEnabled: hudEnabled,
        onAnchorChange: () => syncDockOrder(),
        onThemeChange: () => updateThemeMenuVisual(),
        onBeforeOpenPopover: () => closeThemeMenu(),
        onMaintenanceTick: () => {
          syncDockOrder();
          if (langMode === 'auto') applyEffectiveLang();
        },
      });
      window.__agHudUpdate = (snap, token) => (desktopHud ? desktopHud.update(snap, token) : false);
      window.__agHudReadPageContext = () =>
        desktopHud?.readPageContext?.() || {
          conversationId: null,
          activeModelName: '',
          hasComposer: false,
          hudEnabled,
        };
      desktopHud.start();
      syncDockOrder();
    }

    window.__agyPlusSetEnabled = (next) => {
      hudEnabled = Boolean(next);
      desktopHud?.setEnabled?.(hudEnabled);
      syncDockOrder();
    };
    window.__agyPlusSetUiTheme = (next) => setUiTheme(next, true);
    window.__agyPlusSetLangMode = (next) => setLangMode(next, true);
    window.__agyPlusSetDockOrder = (next) => setDockOrder(next, true);
    window.__agyPlusGetState = () => ({
      uiTheme,
      langMode,
      lang: effectiveLang,
      dockOrder: [...dockOrder],
      hudEnabled,
      fingerprint: FINGERPRINT,
    });

    if (typeof MutationObserver === 'function' && document.documentElement) {
      langAttrObserver = new MutationObserver(() => {
        if (langMode === 'auto') applyEffectiveLang();
      });
      try {
        langAttrObserver.observe(document.documentElement, {
          attributes: true,
          attributeFilter: ['lang'],
        });
      } catch {}
    }

    document.addEventListener('pointerdown', onDocPointerDown, true);
    document.addEventListener('keydown', onDocKeyDown, true);
    window.addEventListener('storage', onStorageSync);
    window.addEventListener('agent-dock:sync', onExternalDockSync);
  }

  window.__agyPlusCleanup = () => {
    window.removeEventListener('DOMContentLoaded', start);
    window.removeEventListener('storage', onStorageSync);
    window.removeEventListener('agent-dock:sync', onExternalDockSync);
    document.removeEventListener('pointerdown', onDocPointerDown, true);
    document.removeEventListener('keydown', onDocKeyDown, true);

    try {
      langAttrObserver?.disconnect();
    } catch {}
    langAttrObserver = null;

    if (removeHudDragListener) {
      try {
        removeHudDragListener();
      } catch {}
      removeHudDragListener = null;
      boundHudDragEl = null;
    }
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

    try {
      desktopHud?.cleanup();
      themeMenuEl?.remove();
      dockSlotIndicator?.remove();
    } catch {}

    desktopHud = null;
    themeMenuEl = null;
    dockSlotIndicator = null;
    menuClosedByContextPointerDownAt = 0;

    delete window.__agHudUpdate;
    delete window.__agHudReadPageContext;
    delete window.__agyPlusSetEnabled;
    delete window.__agyPlusSetUiTheme;
    delete window.__agyPlusSetLangMode;
    delete window.__agyPlusSetDockOrder;
    delete window.__agyPlusGetState;
  };

  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
})();
