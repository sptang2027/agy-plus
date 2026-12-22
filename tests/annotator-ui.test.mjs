import assert from 'node:assert/strict';
import test from 'node:test';
import { createAnnotationStore } from '../src/runtime/annotator-core.js';
import { createDesktopAnnotatorController } from '../src/runtime/annotator.js';

function createAnnotatorDomEnv({ convId = 'conv-annot-1' } = {}) {
  const docListeners = new Map();
  const winListeners = new Map();
  const storageMap = new Map();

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
      this.listeners = new Map();
      this._textContent = '';
      this._innerHTML = '';
      this.value = '';
      this.disabled = false;
      this.type = '';
      this.scrolledIntoView = false;
      this.clickedCount = 0;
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

    get textContent() {
      if (this.children.length > 0 && !this._textContent) {
        return this.children.map((c) => c.textContent).join('');
      }
      return this._textContent;
    }

    set textContent(v) {
      this._textContent = String(v ?? '');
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

    appendChild(child) {
      if (child.parentElement) child.remove();
      child.parentElement = this;
      child.isConnected = true;
      this.children.push(child);
      if (Array.isArray(this.childNodes)) this.childNodes.push(child);
      return child;
    }

    insertBefore(node, refNode) {
      if (node.parentElement) node.remove();
      const idx = refNode ? this.children.indexOf(refNode) : -1;
      if (idx >= 0) {
        node.parentElement = this;
        node.isConnected = true;
        this.children.splice(idx, 0, node);
        if (Array.isArray(this.childNodes)) {
          const cnIdx = this.childNodes.indexOf(refNode);
          if (cnIdx >= 0) this.childNodes.splice(cnIdx, 0, node);
          else this.childNodes.push(node);
        }
        return node;
      }
      return this.appendChild(node);
    }

    after(node) {
      if (!this.parentElement) return;
      if (node.parentElement) node.remove();
      const idx = this.parentElement.children.indexOf(this);
      node.parentElement = this.parentElement;
      node.isConnected = true;
      this.parentElement.children.splice(idx + 1, 0, node);
      if (Array.isArray(this.parentElement.childNodes)) {
        const cnIdx = this.parentElement.childNodes.indexOf(this);
        if (cnIdx >= 0) this.parentElement.childNodes.splice(cnIdx + 1, 0, node);
        else this.parentElement.childNodes.push(node);
      }
    }

    get nextSibling() {
      if (!this.parentElement) return null;
      const idx = this.parentElement.children.indexOf(this);
      return idx >= 0 ? this.parentElement.children[idx + 1] || null : null;
    }

    get lastElementChild() {
      return this.children[this.children.length - 1] || null;
    }

    remove() {
      if (this.parentElement) {
        const idx = this.parentElement.children.indexOf(this);
        if (idx >= 0) this.parentElement.children.splice(idx, 1);
        if (Array.isArray(this.parentElement.childNodes)) {
          const cnIdx = this.parentElement.childNodes.indexOf(this);
          if (cnIdx >= 0) this.parentElement.childNodes.splice(cnIdx, 1);
        }
      }
      this.parentElement = null;
      this.isConnected = false;
    }

    contains(node) {
      let cur = node;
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
        if (s === '.agy-composer-footer') return this.classList.contains('agy-composer-footer');
        const tagAttr = s.match(/^([a-z0-9]+)\[([^=\]]+)(?:=["']?([^"'\]]*)["']?)?\]$/i);
        if (tagAttr) {
          if (this.tagName !== tagAttr[1].toUpperCase()) return false;
          if (tagAttr[3] === undefined) return this.attrs.has(tagAttr[2]);
          return this.getAttribute(tagAttr[2]) === tagAttr[3];
        }
        if (s.startsWith('[') && s.endsWith(']')) {
          const inner = s.slice(1, -1);
          const eq = inner.indexOf('=');
          if (eq === -1) return this.attrs.has(inner);
          const key = inner.slice(0, eq).trim();
          const val = inner.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
          return this.getAttribute(key) === val;
        }
        if (s.includes('[data-testid="conversation-view"]')) {
          return this.getAttribute('data-testid') === 'conversation-view' && this.attrs.has('data-cascade-id');
        }
        if (/^[a-z0-9]+$/i.test(s)) return this.tagName === s.toUpperCase();
        if (s === 'textarea:not([disabled])') return this.tagName === 'TEXTAREA' && !this.disabled;
        if (s.startsWith('.')) return this.classList.contains(s.slice(1));
        return false;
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
        for (const child of node.children) {
          if (child.matches(sel)) out.push(child);
          walk(child);
        }
      };
      walk(this);
      return out;
    }

    querySelector(sel) {
      return this.querySelectorAll(sel)[0] || null;
    }

    getBoundingClientRect() {
      return { left: 120, right: 620, top: 200, bottom: 260, width: 500, height: 60 };
    }

    scrollIntoView() {
      this.scrolledIntoView = true;
    }

    focus() {
      this.focused = true;
    }

    setSelectionRange() {}

    click() {
      this.clickedCount += 1;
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

    get innerHTML() {
      return this._innerHTML;
    }

    set innerHTML(val) {
      const html = String(val ?? '');
      this._innerHTML = html;
      // 模拟 editorHost、附件列表与 sb-root 的关键交互子元素，供 UI 回归测试真实触发点击
      if (html.includes('class="ag-annot-pop-ta"')) {
        this.children = [];
        const ta = new FakeEl('textarea');
        ta.classList.add('ag-annot-pop-ta');
        const voiceBtn = new FakeEl('button');
        voiceBtn.setAttribute('data-action', 'voice-note');
        const pickBtn = new FakeEl('button');
        pickBtn.setAttribute('data-action', 'pick-files');
        const hint = new FakeEl('span');
        hint.classList.add('ag-annot-pop-hint');
        const fileInput = new FakeEl('input');
        fileInput.setAttribute('type', 'file');
        fileInput.classList.add('ag-annot-file-input');
        const attList = new FakeEl('div');
        attList.classList.add('ag-annot-att-list');
        this.appendChild(ta);
        this.appendChild(voiceBtn);
        this.appendChild(pickBtn);
        this.appendChild(hint);
        this.appendChild(fileInput);
        this.appendChild(attList);
        const modeBtnMatch = html.match(
          /<button\b([^>]*data-action="note-quote-mode"[^>]*)><span class="ag-mode-label">([^<]*)<\/span><\/button>/
        );
        if (modeBtnMatch) {
          const modeBtn = new FakeEl('button');
          const attrsStr = modeBtnMatch[1];
          const clsM = attrsStr.match(/class="([^"]*)"/);
          if (clsM) modeBtn.className = clsM[1];
          const idM = attrsStr.match(/data-note-id="([^"]*)"/);
          if (idM) modeBtn.setAttribute('data-note-id', idM[1]);
          const modeM = attrsStr.match(/data-mode="([^"]*)"/);
          if (modeM) modeBtn.setAttribute('data-mode', modeM[1]);
          modeBtn.setAttribute('data-action', 'note-quote-mode');
          modeBtn.setAttribute('data-ag-zh-ui', '1');
          modeBtn.setAttribute('aria-haspopup', 'listbox');
          modeBtn.setAttribute('aria-expanded', 'false');
          const labelSpan = new FakeEl('span');
          labelSpan.classList.add('ag-mode-label');
          labelSpan.textContent = modeBtnMatch[2];
          modeBtn.appendChild(labelSpan);
          this.appendChild(modeBtn);
        }
        const closeBtn = new FakeEl('button');
        closeBtn.setAttribute('data-action', 'close-editor');
        this.appendChild(closeBtn);
      } else if (html.includes('data-note-mode-opt=')) {
        this.children = [];
        const optRe = /<button\b([^>]*data-note-mode-opt="([^"]*)"[^>]*)>([\s\S]*?)<\/button>/g;
        let m;
        while ((m = optRe.exec(html))) {
          const optBtn = new FakeEl('button');
          const attrsStr = m[1];
          const clsM = attrsStr.match(/class="([^"]*)"/);
          if (clsM) optBtn.className = clsM[1];
          optBtn.setAttribute('role', 'option');
          optBtn.setAttribute('data-note-mode-opt', m[2]);
          const selM = attrsStr.match(/aria-selected="([^"]*)"/);
          if (selM) optBtn.setAttribute('aria-selected', selM[1]);
          optBtn.textContent = m[3].replace(/<[^>]+>/g, '');
          this.appendChild(optBtn);
        }
      } else if (html.includes('data-action="remove-missing-att"') || html.includes('data-action="remove-att"')) {
        this.children = [];
        const missRe = /data-action="remove-missing-att"\s+data-att-name="([^"]*)"/g;
        let m;
        while ((m = missRe.exec(html))) {
          const btn = new FakeEl('button');
          btn.setAttribute('data-action', 'remove-missing-att');
          btn.setAttribute('data-att-name', m[1]);
          this.appendChild(btn);
        }
        const liveRe = /data-action="remove-att"\s+data-att-id="([^"]*)"/g;
        while ((m = liveRe.exec(html))) {
          const btn = new FakeEl('button');
          btn.setAttribute('data-action', 'remove-att');
          btn.setAttribute('data-att-id', m[1]);
          this.appendChild(btn);
        }
      } else if (html.includes('data-action="toggle-quotes"')) {
        this.children = [];
        const btn = new FakeEl('button');
        btn.setAttribute('data-action', 'toggle-quotes');
        this.appendChild(btn);
      }
    }

    attachShadow() {
      const sr = new FakeEl('shadow-root');
      sr.host = this;
      Object.defineProperty(sr, 'innerHTML', {
        get: () => sr._innerHTML,
        set: (val) => {
          sr._innerHTML = String(val);
          sr._nodes = {};
          if (val.includes('class="ov-root"')) {
            const ovRoot = new FakeEl('div');
            ovRoot.classList.add('ov-root');
            const hlHover = new FakeEl('div');
            hlHover.classList.add('composite-hl', 'composite-hl-hover');
            const hlActive = new FakeEl('div');
            hlActive.classList.add('composite-hl', 'composite-hl-active');
            const hlFlash = new FakeEl('div');
            hlFlash.classList.add('composite-hl', 'composite-hl-flash');
            const hoverBtn = new FakeEl('button');
            hoverBtn.classList.add('hover-btn');
            const selBtn = new FakeEl('button');
            selBtn.classList.add('sel-btn');
            const dockWrap = new FakeEl('div');
            dockWrap.classList.add('dock-wrap');
            const panelCard = new FakeEl('div');
            panelCard.classList.add('panel-card');
            const dockBar = new FakeEl('div');
            dockBar.classList.add('dock-bar');
            const noteModePopover = new FakeEl('div');
            noteModePopover.classList.add('note-mode-popover');
            noteModePopover.setAttribute('role', 'listbox');
            noteModePopover.setAttribute('data-ag-zh-ui', '1');
            ovRoot.appendChild(hlHover);
            ovRoot.appendChild(hlActive);
            ovRoot.appendChild(hlFlash);
            ovRoot.appendChild(noteModePopover);
            sr._nodes['.ov-root'] = ovRoot;
            sr._nodes['.composite-hl-hover'] = hlHover;
            sr._nodes['.composite-hl-active'] = hlActive;
            sr._nodes['.composite-hl-flash'] = hlFlash;
            sr._nodes['.hover-btn'] = hoverBtn;
            sr._nodes['.sel-btn'] = selBtn;
            sr._nodes['.dock-wrap'] = dockWrap;
            sr._nodes['.panel-card'] = panelCard;
            sr._nodes['.dock-bar'] = dockBar;
            sr._nodes['.note-mode-popover'] = noteModePopover;
          }
          if (val.includes('class="slot-root"')) {
            const slotRoot = new FakeEl('div');
            slotRoot.classList.add('slot-root');
            sr._nodes['.slot-root'] = slotRoot;
          }
          if (val.includes('class="sb-root"')) {
            const sbRoot = new FakeEl('div');
            sbRoot.classList.add('sb-root');
            sr._nodes['.sb-root'] = sbRoot;
          }
        },
      });
      sr.querySelector = (s) => sr._nodes?.[s] || null;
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

  const resp = new FakeEl('div');
  resp.setAttribute('data-testid', 'planner-response-text');
  const p1 = new FakeEl('p');
  p1.textContent = '第一段：这是需要完整保留的长说明内容，包含所有关键细节。';
  const p2 = new FakeEl('p');
  p2.textContent = '第二段：关于发布节奏与灰度范围的具体建议。';
  resp.appendChild(p1);
  resp.appendChild(p2);
  convView.appendChild(resp);

  const composerWrap = new FakeEl('div');
  const textarea = new FakeEl('textarea');
  const footer = new FakeEl('div');
  footer.classList.add('agy-composer-footer');
  const rightGroup = new FakeEl('div');
  const sendBtn = new FakeEl('button');
  sendBtn.setAttribute('aria-label', 'Send message');
  sendBtn.disabled = true;
  rightGroup.appendChild(sendBtn);
  footer.appendChild(rightGroup);
  composerWrap.appendChild(textarea);
  composerWrap.appendChild(footer);
  convView.appendChild(composerWrap);

  // 当写入文本时模拟真实应用激活发送按钮，点击发送时模拟原生提交将按钮切回禁用态（除非测试显式拦截提交）
  textarea.addEventListener('input', () => {
    sendBtn.disabled = !textarea.value.trim();
  });
  let blockNativeSubmit = false;
  const submittedTexts = [];
  sendBtn.addEventListener('click', () => {
    if (sendBtn.disabled || sendBtn.getAttribute('aria-disabled') === 'true') return;
    if (blockNativeSubmit) return;
    const activeInput = convView.querySelector('[contenteditable="true"], textarea') || textarea;
    const text =
      activeInput.tagName === 'TEXTAREA' ? String(activeInput.value || '') : String(activeInput.textContent || '');
    submittedTexts.push(text);
    sendBtn.disabled = true;
  });

  const fakeDocument = {
    head,
    body,
    documentElement: htmlEl,
    createElement: (tag) => new FakeEl(tag),
    querySelectorAll: (sel) => htmlEl.querySelectorAll(sel),
    querySelector: (sel) => htmlEl.querySelector(sel),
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

  const fakeWindow = {
    location: { protocol: 'http:', hostname: '127.0.0.1', pathname: `/c/${convId}` },
    innerWidth: 1200,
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
    getSelection: () => ({ isCollapsed: true, toString: () => '' }),
  };
  fakeWindow.top = fakeWindow;
  fakeWindow.self = fakeWindow;

  const prev = {
    window: globalThis.window,
    document: globalThis.document,
    location: globalThis.location,
    InputEvent: globalThis.InputEvent,
    KeyboardEvent: globalThis.KeyboardEvent,
    HTMLTextAreaElement: globalThis.HTMLTextAreaElement,
    HTMLInputElement: globalThis.HTMLInputElement,
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame,
  };

  globalThis.window = fakeWindow;
  globalThis.document = fakeDocument;
  globalThis.location = fakeWindow.location;
  globalThis.InputEvent = class FakeInputEvent {
    constructor(type, init = {}) {
      this.type = type;
      Object.assign(this, init);
    }
  };
  globalThis.KeyboardEvent = class FakeKeyboardEvent {
    constructor(type, init = {}) {
      this.type = type;
      Object.assign(this, init);
    }
  };
  globalThis.HTMLTextAreaElement = { prototype: {} };
  globalThis.HTMLInputElement = { prototype: {} };
  globalThis.requestAnimationFrame = (cb) => {
    cb();
    return 1;
  };
  globalThis.cancelAnimationFrame = () => {};

  const restore = () => {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete globalThis[k];
      else globalThis[k] = v;
    }
  };

  return {
    convView,
    p1,
    p2,
    resp,
    textarea,
    sendBtn,
    body,
    head,
    fakeDocument,
    fakeWindow,
    FakeEl,
    storageMap,
    submittedTexts,
    setBlockNativeSubmit(next) {
      blockNativeSubmit = Boolean(next);
    },
    restore,
  };
}

test('点击段落原地挂载零遮挡槽位，自动保存且空输入框可直接发送', () => {
  const env = createAnnotatorDomEnv();
  let ctrl = null;
  try {
    ctrl = createDesktopAnnotatorController({
      detectDarkTheme: () => false,
      getLang: () => 'zh',
      isEnabled: true,
      storeFactory: () =>
        createAnnotationStore({
          readStorage: (k) => env.storageMap.get(k) ?? null,
          writeStorage: (k, v) => env.storageMap.set(k, v),
          removeStorage: (k) => env.storageMap.delete(k),
        }),
    });
    ctrl.start();

    // 1. 打开第一段批注：段落亮起蓝框 + 独立 Light DOM 液态磨砂浮窗打开
    ctrl.openBlockEditor(env.p1);
    assert.equal(env.p1.getAttribute('data-ag-annot-marked'), '1');
    assert.equal(env.p1.getAttribute('data-ag-annot-active'), '1');
    const editorPop = env.body.querySelector('[data-ag-annot-editor="1"]');
    assert.ok(editorPop && editorPop.classList.contains('is-open'));

    // 2. 模拟实时自动保存（不点保存按钮）并检查段落下方挂出零遮挡精致微条
    const store = ctrl.getStore();
    const draft = store.getAllAnnotations()[0];
    assert.ok(draft);
    store.updateComment(draft.id, '这里请补充一个具体时间节点', { recordUndo: true });
    assert.equal(store.getReadyAnnotations().length, 1);

    // 3. 主输入框留空，触发发送 -> 默认按「精简定位」直接写入并点击原版发送按钮
    assert.equal(env.textarea.value, '');
    assert.equal(env.sendBtn.disabled, true);
    const sent = ctrl.triggerSendWithAnnotations();
    assert.equal(sent, true);
    assert.equal(env.sendBtn.clickedCount, 1);
    assert.equal(
      env.textarea.value,
      '针对你上面的回复，我的逐条批注如下：\n\n1. 定位「第一段：这是需要完整保留…，包含所有关键细节。」\n批注：这里请补充一个具体时间节点'
    );

    // 4. 发送后清空待发队列与编辑弹框，原段落下方保留「已发」历史留痕微条
    assert.equal(store.getReadyAnnotations().length, 0);
    assert.equal(store.getSentAnnotations().length, 1);
    assert.equal(env.p1.nextSibling?.getAttribute?.('data-ag-annot-slot'), '1');
    assert.match(env.p1.nextSibling?.shadowRoot?.querySelector('.slot-root')?.innerHTML || '', /note-strip is-sent/);
    assert.equal(editorPop.classList.contains('is-open'), false);
  } finally {
    ctrl?.cleanup();
    env.restore();
  }
});

test('主输入框有额外观点时，按 Enter 自动把批注与观点合并发送', () => {
  const env = createAnnotatorDomEnv();
  let ctrl = null;
  try {
    ctrl = createDesktopAnnotatorController({
      detectDarkTheme: () => true,
      getLang: () => 'zh',
      isEnabled: true,
      storeFactory: () =>
        createAnnotationStore({
          readStorage: (k) => env.storageMap.get(k) ?? null,
          writeStorage: (k, v) => env.storageMap.set(k, v),
          removeStorage: (k) => env.storageMap.delete(k),
        }),
    });
    ctrl.start();

    ctrl.openBlockEditor(env.p2);
    const store = ctrl.getStore();
    const note = store.getAllAnnotations()[0];
    store.updateComment(note.id, '灰度先放 10% 用户');

    env.textarea.value = '整体方向没问题，按这两点改完就能发版。';
    let prevented = false;
    env.fakeDocument.dispatchEvent({
      type: 'keydown',
      key: 'Enter',
      shiftKey: false,
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      isComposing: false,
      target: env.textarea,
      preventDefault() {
        prevented = true;
      },
      stopPropagation() {},
    });

    assert.equal(prevented, true);
    assert.equal(env.sendBtn.clickedCount, 1);
    assert.equal(
      env.textarea.value,
      '针对你上面的回复，我的逐条批注如下：\n\n1. 定位「第二段：关于发布节奏与灰度范围的具体建议。」\n批注：灰度先放 10% 用户\n\n补充说明：\n整体方向没问题，按这两点改完就能发版。',
      '批注必须排在底部输入框额外文字之前'
    );
  } finally {
    ctrl?.cleanup();
    env.restore();
  }
});

test('定位原文、关闭功能开关与 cleanup 均无残留 DOM 节点', () => {
  const env = createAnnotatorDomEnv();
  let ctrl = null;
  try {
    ctrl = createDesktopAnnotatorController({
      detectDarkTheme: () => false,
      getLang: () => 'zh',
      isEnabled: true,
      storeFactory: () =>
        createAnnotationStore({
          readStorage: (k) => env.storageMap.get(k) ?? null,
          writeStorage: (k, v) => env.storageMap.set(k, v),
          removeStorage: (k) => env.storageMap.delete(k),
        }),
    });
    ctrl.start();

    ctrl.openBlockEditor(env.p1);
    const note = ctrl.getStore().getAllAnnotations()[0];
    ctrl.getStore().updateComment(note.id, '记一条测试批注');

    assert.equal(ctrl.locateBlock(note.blockKey), true);
    assert.equal(env.p1.scrolledIntoView, true);

    // 关闭开关后隐藏行内槽位和高亮
    ctrl.setEnabled(false);
    assert.equal(env.p1.getAttribute('data-ag-annot-marked'), null);
    assert.equal(env.body.querySelectorAll('[data-ag-annot-slot="1"]').length, 0);

    // cleanup 后彻底移除 style、overlay 与 Light DOM 编辑浮窗
    ctrl.cleanup();
    assert.equal(env.head.querySelectorAll('[data-ag-annot-style="1"]').length, 0);
    assert.equal(env.body.querySelectorAll('[data-ag-annot-overlay="1"]').length, 0);
    assert.equal(env.body.querySelectorAll('[data-ag-annot-editor="1"]').length, 0);
  } finally {
    ctrl?.cleanup();
    env.restore();
  }
});

test('守卫：点击磨砂批注浮窗内部绝不会误关批注，按键事件不冒泡抢焦点', () => {
  const env = createAnnotatorDomEnv({ convId: 'conv-focus-guard' });
  let ctrl = null;
  try {
    ctrl = createDesktopAnnotatorController({
      detectDarkTheme: () => false,
      getLang: () => 'zh',
      isEnabled: true,
      storeFactory: () =>
        createAnnotationStore({
          readStorage: (k) => env.storageMap.get(k) ?? null,
          writeStorage: (k, v) => env.storageMap.set(k, v),
          removeStorage: (k) => env.storageMap.delete(k),
        }),
    });
    ctrl.start();

    ctrl.openBlockEditor(env.p1);
    const editorPop = env.body.querySelector('[data-ag-annot-editor="1"]');
    assert.ok(editorPop && editorPop.classList.contains('is-open'));

    // 模拟用户在磨砂浮窗内部点击（pointerdown），浮窗必须保持打开且草稿未被销毁
    env.fakeDocument.dispatchEvent({
      type: 'pointerdown',
      button: 0,
      target: editorPop,
      composedPath: () => [editorPop, env.body],
      preventDefault() {},
      stopPropagation() {},
    });
    assert.equal(editorPop.classList.contains('is-open'), true, '点击浮窗内部绝不能关闭批注');
    assert.equal(ctrl.getStore().getAllAnnotations().length, 1);

    // 验证 editorPop 自身对 keydown 调用 stopPropagation，阻止事件冒泡到宿主页面被抢焦点
    let stopped = false;
    editorPop.dispatchEvent({
      type: 'keydown',
      key: 'a',
      target: editorPop,
      stopPropagation() {
        stopped = true;
      },
    });
    assert.equal(stopped, true, '批注浮窗内的键盘事件必须阻止冒泡到宿主');
  } finally {
    ctrl?.cleanup();
    env.restore();
  }
});

test('守卫：兼容标准 agent-response + data-markdown-root 容器并自动去重嵌套', () => {
  const env = createAnnotatorDomEnv({ convId: 'conv-agent-resp' });
  let ctrl = null;
  try {
    const agentResp = new env.FakeEl('div');
    agentResp.setAttribute('data-testid', 'agent-response');
    const mdRoot = new env.FakeEl('div');
    mdRoot.setAttribute('data-markdown-root', '');
    const pNew = new env.FakeEl('p');
    pNew.textContent = '这是标准 Agent 对话正文里的段落';
    mdRoot.appendChild(pNew);
    agentResp.appendChild(mdRoot);
    env.convView.appendChild(agentResp);

    ctrl = createDesktopAnnotatorController({
      detectDarkTheme: () => false,
      getLang: () => 'zh',
      isEnabled: true,
      storeFactory: () =>
        createAnnotationStore({
          readStorage: (k) => env.storageMap.get(k) ?? null,
          writeStorage: (k, v) => env.storageMap.set(k, v),
          removeStorage: (k) => env.storageMap.delete(k),
        }),
    });
    ctrl.start();

    ctrl.openBlockEditor(pNew);
    assert.equal(pNew.getAttribute('data-ag-annot-marked'), '1');
    const draft = ctrl.getStore().getAllAnnotations()[0];
    assert.ok(draft);
    assert.equal(draft.quote, '这是标准 Agent 对话正文里的段落');
  } finally {
    ctrl?.cleanup();
    env.restore();
  }
});

test('守卫：刚切换会话立即按 Enter 绝不把旧会话批注串发到新会话', () => {
  const env = createAnnotatorDomEnv({ convId: 'conv-a' });
  let ctrl = null;
  try {
    ctrl = createDesktopAnnotatorController({
      detectDarkTheme: () => false,
      getLang: () => 'zh',
      isEnabled: true,
      storeFactory: () =>
        createAnnotationStore({
          readStorage: (k) => env.storageMap.get(k) ?? null,
          writeStorage: (k, v) => env.storageMap.set(k, v),
          removeStorage: (k) => env.storageMap.delete(k),
        }),
    });
    ctrl.start();

    ctrl.openBlockEditor(env.p1);
    const noteA = ctrl.getStore().getAllAnnotations()[0];
    ctrl.getStore().updateComment(noteA.id, '这是会话 A 的批注');

    // 模拟用户瞬间切换到会话 B（尚未触发 1.2s 定时器）并在 B 中输入文字按 Enter
    env.convView.setAttribute('data-cascade-id', 'conv-b');
    env.fakeWindow.location.pathname = '/c/conv-b';
    env.textarea.value = '会话 B 自己的正常消息';

    let prevented = false;
    env.fakeDocument.dispatchEvent({
      type: 'keydown',
      key: 'Enter',
      shiftKey: false,
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      isComposing: false,
      target: env.textarea,
      preventDefault() {
        prevented = true;
      },
      stopPropagation() {},
    });

    assert.equal(prevented, false, '会话 B 无批注，应直接放行原版 Enter');
    assert.equal(env.sendBtn.clickedCount, 0);
    assert.equal(env.textarea.value, '会话 B 自己的正常消息');

    // 会话 A 的持久化批注必须完整保留未被误清
    const savedA = JSON.parse(env.storageMap.get('agZhAnnotations:conv-a') || '[]');
    assert.equal(savedA.length, 1);
    assert.equal(savedA[0].comment, '这是会话 A 的批注');
  } finally {
    ctrl?.cleanup();
    env.restore();
  }
});

test('守卫：原版发送按钮持续禁用（发送失败）时绝不清空批注与持久化草稿', async () => {
  const env = createAnnotatorDomEnv({ convId: 'conv-fail-send' });
  let ctrl = null;
  try {
    // 强制发送按钮一直保持禁用，模拟框架拒绝提交
    Object.defineProperty(env.sendBtn, 'disabled', {
      get: () => true,
      set: () => {},
      configurable: true,
    });

    ctrl = createDesktopAnnotatorController({
      detectDarkTheme: () => false,
      getLang: () => 'zh',
      isEnabled: true,
      storeFactory: () =>
        createAnnotationStore({
          readStorage: (k) => env.storageMap.get(k) ?? null,
          writeStorage: (k, v) => env.storageMap.set(k, v),
          removeStorage: (k) => env.storageMap.delete(k),
        }),
    });
    ctrl.start();

    ctrl.openBlockEditor(env.p1);
    const note = ctrl.getStore().getAllAnnotations()[0];
    ctrl.getStore().updateComment(note.id, '这条批注绝不能在发送失败时丢失');

    ctrl.triggerSendWithAnnotations();
    // 等待 6 次 35ms 重试结束
    await new Promise((r) => setTimeout(r, 320));

    assert.equal(env.sendBtn.clickedCount, 0);
    assert.equal(ctrl.getStore().getReadyAnnotations().length, 1);
    const persisted = JSON.parse(env.storageMap.get('agZhAnnotations:conv-fail-send') || '[]');
    assert.equal(persisted.length, 1);
    assert.equal(persisted[0].comment, '这条批注绝不能在发送失败时丢失');
  } finally {
    ctrl?.cleanup();
    env.restore();
  }
});

test('守卫：在禁用发送按钮区域按右键或中键绝不误触发发送', () => {
  const env = createAnnotatorDomEnv({ convId: 'conv-right-click' });
  let ctrl = null;
  try {
    ctrl = createDesktopAnnotatorController({
      detectDarkTheme: () => false,
      getLang: () => 'zh',
      isEnabled: true,
      storeFactory: () =>
        createAnnotationStore({
          readStorage: (k) => env.storageMap.get(k) ?? null,
          writeStorage: (k, v) => env.storageMap.set(k, v),
          removeStorage: (k) => env.storageMap.delete(k),
        }),
    });
    ctrl.start();

    ctrl.openBlockEditor(env.p1);
    const note = ctrl.getStore().getAllAnnotations()[0];
    ctrl.getStore().updateComment(note.id, '右键按下不能发出去');

    for (const button of [1, 2]) {
      env.fakeDocument.dispatchEvent({
        type: 'pointerdown',
        button,
        isPrimary: true,
        clientX: 200,
        clientY: 220,
        target: env.sendBtn,
        composedPath: () => [env.sendBtn],
        preventDefault() {},
        stopPropagation() {},
      });
    }

    assert.equal(env.sendBtn.clickedCount, 0);
    assert.equal(ctrl.getStore().getReadyAnnotations().length, 1);
  } finally {
    ctrl?.cleanup();
    env.restore();
  }
});

test('守卫：同一表格多行批注槽位稳定排列，不会互相重排或触发 onDomMutations 死循环', () => {
  const env = createAnnotatorDomEnv({ convId: 'conv-table-rows' });
  let ctrl = null;
  try {
    const table = new env.FakeEl('table');
    const tbody = new env.FakeEl('tbody');
    const tr1 = new env.FakeEl('tr');
    tr1.textContent = '表格第一行数据';
    const tr2 = new env.FakeEl('tr');
    tr2.textContent = '表格第二行数据';
    tbody.appendChild(tr1);
    tbody.appendChild(tr2);
    table.appendChild(tbody);
    env.resp.appendChild(table);

    let afterMoves = 0;
    const origAfter = table.after.bind(table);
    table.after = (node) => {
      afterMoves += 1;
      return origAfter(node);
    };

    ctrl = createDesktopAnnotatorController({
      detectDarkTheme: () => false,
      getLang: () => 'zh',
      isEnabled: true,
      storeFactory: () =>
        createAnnotationStore({
          readStorage: (k) => env.storageMap.get(k) ?? null,
          writeStorage: (k, v) => env.storageMap.set(k, v),
          removeStorage: (k) => env.storageMap.delete(k),
        }),
    });
    ctrl.start();

    ctrl.openBlockEditor(tr1);
    const n1 = ctrl.getStore().getAllAnnotations()[0];
    ctrl.getStore().updateComment(n1.id, '第一行意见');

    ctrl.openBlockEditor(tr2);
    const n2 = ctrl.getStore().getAllAnnotations().find((n) => n.id !== n1.id);
    ctrl.getStore().updateComment(n2.id, '第二行意见');
    // 模拟按 Esc 手动收起批注窗，触发两行批注微条全部渲染挂载
    env.fakeDocument.dispatchEvent({
      type: 'keydown',
      key: 'Escape',
      target: env.body,
      preventDefault() {},
      stopPropagation() {},
    });

    const movesAfterInit = afterMoves;
    const slots = env.resp.children.filter((c) => c.getAttribute('data-ag-annot-slot') === '1');
    assert.equal(slots.length, 2, '两行批注槽应稳定挂在表格之后');

    // 模拟自身槽位插入引发的 childList mutation，绝不能再次引发重排或 scheduleRender
    ctrl.onDomMutations([
      {
        type: 'childList',
        target: env.resp,
        addedNodes: slots,
        removedNodes: [],
      },
    ]);
    assert.equal(afterMoves, movesAfterInit, '不应再次移动表格后的批注槽');
  } finally {
    ctrl?.cleanup();
    env.restore();
  }
});

test('守卫：发送按钮先禁用后恢复再重试，绝不重复拼接同一批注', async () => {
  const env = createAnnotatorDomEnv({ convId: 'conv-retry-dedup' });
  let ctrl = null;
  let forceDisabled = true;
  try {
    Object.defineProperty(env.sendBtn, 'disabled', {
      get: () => forceDisabled,
      set: (v) => {
        if (!forceDisabled) forceDisabled = Boolean(v);
      },
      configurable: true,
    });

    ctrl = createDesktopAnnotatorController({
      detectDarkTheme: () => false,
      getLang: () => 'zh',
      isEnabled: true,
      storeFactory: () =>
        createAnnotationStore({
          readStorage: (k) => env.storageMap.get(k) ?? null,
          writeStorage: (k, v) => env.storageMap.set(k, v),
          removeStorage: (k) => env.storageMap.delete(k),
        }),
    });
    ctrl.start();

    ctrl.openBlockEditor(env.p1);
    const note = ctrl.getStore().getAllAnnotations()[0];
    ctrl.getStore().updateComment(note.id, '只应出现一次的批注');

    ctrl.triggerSendWithAnnotations();
    await new Promise((r) => setTimeout(r, 320));
    assert.equal(env.sendBtn.clickedCount, 0);

    // 发送按钮恢复可用后再次重试发送
    forceDisabled = false;
    ctrl.triggerSendWithAnnotations();
    assert.equal(env.sendBtn.clickedCount, 1);
    const occurrences = env.textarea.value.match(/只应出现一次的批注/g) || [];
    assert.equal(occurrences.length, 1, '重试发送不得把批注重复拼成两份');
    assert.equal(ctrl.getStore().getReadyAnnotations().length, 0);
  } finally {
    ctrl?.cleanup();
    env.restore();
  }
});

test('守卫：异步提交帧期间新增的批注不会被旧提交快照误删', () => {
  const env = createAnnotatorDomEnv({ convId: 'conv-async-edit' });
  let ctrl = null;
  const queuedFrames = [];
  try {
    globalThis.requestAnimationFrame = (cb) => {
      queuedFrames.push(cb);
      return queuedFrames.length;
    };

    ctrl = createDesktopAnnotatorController({
      detectDarkTheme: () => false,
      getLang: () => 'zh',
      isEnabled: true,
      storeFactory: () =>
        createAnnotationStore({
          readStorage: (k) => env.storageMap.get(k) ?? null,
          writeStorage: (k, v) => env.storageMap.set(k, v),
          removeStorage: (k) => env.storageMap.delete(k),
        }),
    });
    ctrl.start();

    ctrl.openBlockEditor(env.p1);
    const note1 = ctrl.getStore().getAllAnnotations()[0];
    ctrl.getStore().updateComment(note1.id, '第一条旧批注');

    // 触发发送（挂在下一帧）
    queuedFrames.length = 0;
    ctrl.triggerSendWithAnnotations();

    // 在真正点击发送前，用户又给第二段新写了一条批注
    const note2 = ctrl.getStore().createDraft({
      blockKey: 'r0:b1:new',
      orderTuple: [0, 1, 0],
      quote: env.p2.textContent,
      comment: '发送间隙新加的批注必须保留',
    });

    // 执行发送帧
    while (queuedFrames.length) queuedFrames.shift()();

    assert.equal(env.sendBtn.clickedCount, 1);
    const remaining = ctrl.getStore().getReadyAnnotations();
    assert.equal(remaining.length, 1);
    assert.equal(remaining[0].id, note2.id);
    assert.equal(remaining[0].comment, '发送间隙新加的批注必须保留');
  } finally {
    ctrl?.cleanup();
    env.restore();
  }
});

test('守卫：悬停批注按钮置于段落右侧不压下一段，编辑中打字不插入行内微条不跳位置，关闭浮窗不弹撤销', () => {
  const env = createAnnotatorDomEnv({ convId: 'conv-ux-polish' });
  let ctrl = null;
  try {
    env.convView.getBoundingClientRect = () => ({ left: 200, right: 1180, top: 0, bottom: 800, width: 980, height: 800 });
    env.p1.getBoundingClientRect = () => ({ left: 320, right: 980, top: 282, bottom: 327, width: 660, height: 45 });
    ctrl = createDesktopAnnotatorController({
      detectDarkTheme: () => false,
      getLang: () => 'zh',
      isEnabled: true,
      storeFactory: () =>
        createAnnotationStore({
          readStorage: (k) => env.storageMap.get(k) ?? null,
          writeStorage: (k, v) => env.storageMap.set(k, v),
          removeStorage: (k) => env.storageMap.delete(k),
        }),
    });
    ctrl.start();

    // 1. 悬停段落时「+ 批注」按钮应定位在段落右侧留白旁（与段落齐平、绝不压在下一段上方）
    env.fakeDocument.dispatchEvent({ type: 'mousemove', clientX: 600, clientY: 300, target: env.p1 });
    const ovHost = env.body.querySelector('[data-ag-annot-overlay="1"]');
    const hoverBtn = ovHost.shadowRoot.querySelector('.hover-btn');
    assert.equal(hoverBtn.classList.contains('is-open'), true);
    const p1Rect = env.p1.getBoundingClientRect();
    const btnLeft = parseInt(hoverBtn.style.left, 10);
    const btnTop = parseInt(hoverBtn.style.top, 10);
    assert.ok(
      btnLeft > p1Rect.right,
      `宽屏下悬停批注按钮应位于段落右侧空白旁，实际 left=${btnLeft}, rect.right=${p1Rect.right}`
    );
    assert.ok(
      btnTop >= p1Rect.top && btnTop < p1Rect.bottom,
      `悬停批注按钮应与当前段落齐平不压下一段，实际 top=${btnTop}, rect=[${p1Rect.top}, ${p1Rect.bottom}]`
    );

    // 2. 先制造一条已删批注的旧 bulkUndo，再打开新段落编辑并直接关闭，绝不能在底栏冒出撤销条
    ctrl.openBlockEditor(env.p1);
    const oldNote = ctrl.getStore().getAllAnnotations()[0];
    ctrl.getStore().updateComment(oldNote.id, '旧消息批注');
    ctrl.getStore().removeAnnotation(oldNote.id);

    ctrl.openBlockEditor(env.p2);
    const editorPop = env.body.querySelector('[data-ag-annot-editor="1"]');
    const initialTop = editorPop.style.top;
    assert.ok(initialTop, '打开批注浮窗时应确定锚定位置');

    // 3. 在浮窗编辑中写入首字时，不为正在编辑的条目插入行内微条（防止段落和浮窗跳动）
    const activeNote = ctrl.getStore().getAllAnnotations()[0];
    ctrl.getStore().updateComment(activeNote.id, '第一字输入测试');
    env.fakeDocument.dispatchEvent({
      type: 'pointerdown',
      button: 0,
      target: editorPop,
      composedPath: () => [editorPop, env.body],
      preventDefault() {},
      stopPropagation() {},
    });
    assert.equal(Boolean(env.p2.nextSibling?.getAttribute?.('data-ag-annot-slot')), false, '编辑中不应在段落下方插入微条');
    assert.equal(editorPop.style.top, initialTop, '打字与编辑过程中浮窗纵向位置不得跳动');

    // 4. 手动收起后，微条才自然挂载到段落下方，且底栏不出现撤销旧消息的按钮
    env.fakeDocument.dispatchEvent({
      type: 'keydown',
      key: 'Escape',
      target: env.body,
      preventDefault() {},
      stopPropagation() {},
    });
    assert.equal(editorPop.classList.contains('is-open'), false);
    assert.equal(env.p2.nextSibling?.getAttribute?.('data-ag-annot-slot'), '1');
    const dockBar = ovHost.shadowRoot.querySelector('.dock-bar');
    assert.equal(dockBar.innerHTML.includes('undo-bulk'), false, '关闭批注框不应弹出撤销旧批注条');
  } finally {
    ctrl?.cleanup();
    env.restore();
  }
});

test('守卫：Lexical 异步接管 paste 并调用 preventDefault 时，绝不回退 execCommand 导致发送内容重复两份', () => {
  const env = createAnnotatorDomEnv({ convId: 'conv-lexical-paste-once' });
  let ctrl = null;
  const prevDT = globalThis.DataTransfer;
  const prevExec = env.fakeDocument.execCommand;
  try {
    // 把主输入框替换成模拟 Lexical 的 contenteditable div
    const lexicalDiv = new env.FakeEl('div');
    lexicalDiv.isContentEditable = true;
    lexicalDiv.setAttribute('data-lexical-editor', 'true');
    lexicalDiv.setAttribute('contenteditable', 'true');
    const composerWrap = env.textarea.parentElement;
    env.textarea.remove();
    composerWrap.children.unshift(lexicalDiv);
    lexicalDiv.parentElement = composerWrap;

    let pasteCalls = 0;
    let execCalls = 0;
    let pastedText = '';
    lexicalDiv.addEventListener('paste', (e) => {
      pasteCalls += 1;
      e.preventDefault();
      // 模拟 Lexical：同步 preventDefault 后更新内容并激活发送按钮
      pastedText = e.clipboardData?.getData('text/plain') || '';
      lexicalDiv.textContent = pastedText;
      env.sendBtn.disabled = false;
    });

    globalThis.DataTransfer = class FakeDT {
      constructor() {
        this._map = new Map();
      }
      setData(k, v) {
        this._map.set(k, String(v));
      }
      getData(k) {
        return this._map.get(k) || '';
      }
    };
    env.fakeDocument.execCommand = (cmd) => {
      if (cmd === 'insertText') execCalls += 1;
      return true;
    };

    ctrl = createDesktopAnnotatorController({
      detectDarkTheme: () => false,
      getLang: () => 'zh',
      isEnabled: true,
      storeFactory: () =>
        createAnnotationStore({
          readStorage: (k) => env.storageMap.get(k) ?? null,
          writeStorage: (k, v) => env.storageMap.set(k, v),
          removeStorage: (k) => env.storageMap.delete(k),
        }),
    });
    ctrl.start();

    ctrl.openBlockEditor(env.p1);
    const note = ctrl.getStore().getAllAnnotations()[0];
    ctrl.getStore().updateComment(note.id, '只发一次，绝不重复');

    const ok = ctrl.triggerSendWithAnnotations();
    assert.equal(ok, true);
    assert.equal(pasteCalls, 1, '应通过 paste 写入一次');
    assert.equal(execCalls, 0, 'paste 已被 Lexical preventDefault 接管，绝不可再调 execCommand');
    assert.equal(env.sendBtn.clickedCount, 1);
    assert.equal((pastedText.match(/只发一次，绝不重复/g) || []).length, 1);
  } finally {
    if (prevDT === undefined) delete globalThis.DataTransfer;
    else globalThis.DataTransfer = prevDT;
    env.fakeDocument.execCommand = prevExec;
    ctrl?.cleanup();
    env.restore();
  }
});

test('右侧栏停靠 + 底栏默认精简定位 + 单条独立切模式 + Lexical 合并发送顺序与去重守卫', () => {
  const runCase = (mode, checkFn) => {
    const env = createAnnotatorDomEnv({ convId: `conv-mode-${mode}` });
    let ctrl = null;
    try {
      env.p1.textContent = '这是一段很长的原文内容，用来验证平时默认只发批注，也能单独给某条切精简定位或完整原文。';
      ctrl = createDesktopAnnotatorController({
        detectDarkTheme: () => false,
        getLang: () => 'zh',
        isEnabled: true,
        storeFactory: () =>
          createAnnotationStore({
            readStorage: (k) => env.storageMap.get(k) ?? null,
            writeStorage: (k, v) => env.storageMap.set(k, v),
            removeStorage: (k) => env.storageMap.delete(k),
          }),
      });
      ctrl.start();

      // 模拟右侧打开浏览器面板时 conversation-view 宽度缩窄为 [300..1100]（窗口总宽 1200）
      env.convView.getBoundingClientRect = () => ({
        left: 300,
        right: 1100,
        top: 48,
        bottom: 780,
        width: 800,
        height: 732,
      });

      ctrl.openBlockEditor(env.p1);
      const editorPop = env.body.querySelector('[data-ag-annot-editor="1"]');
      const popLeft = parseInt(editorPop.style.left, 10);
      const popWidth = parseInt(editorPop.style.width, 10);
      assert.equal(env.convView.getAttribute('data-ag-annot-pane-shifted'), '1', '打开批注面板时必须为正文右侧让出专属留白，做到完全不挡文字');
      assert.ok(popLeft >= 300 && popLeft + popWidth <= 1100, `批注面板必须严守对话区右边界以内，不被右侧浏览器面板遮挡 (left=${popLeft}, width=${popWidth})`);

      const note = ctrl.getStore().getAllAnnotations()[0];
      ctrl.getStore().updateComment(note.id, '突然想到一个新功能方向');
      ctrl.setQuoteMode(mode);

      const ovHost = env.body.querySelector('[data-ag-annot-overlay="1"]');
      const dockBar = ovHost.shadowRoot.querySelector('.dock-bar');
      checkFn({ ctrl, env, dockBar });
    } finally {
      ctrl?.cleanup();
      env.restore();
    }
  };

  // 1. 默认「精简定位」，带下拉箭头且列表中「精简定位」排第一
  runCase('anchor', ({ ctrl, env, dockBar }) => {
    const html = String(dockBar.innerHTML);
    assert.ok(html.includes('精简定位'));
    assert.ok(html.includes('▾'), '模式切换按钮必须带下拉指示箭头');
    const idxAnchor = html.indexOf('data-quote-mode="anchor"');
    const idxNone = html.indexOf('data-quote-mode="none"');
    const idxFull = html.indexOf('data-quote-mode="full"');
    assert.ok(idxAnchor > 0 && idxAnchor < idxNone && idxNone < idxFull, '三档顺序应为：精简定位 > 仅发批注 > 完整原文');
    ctrl.triggerSendWithAnnotations();
    assert.match(env.textarea.value, /定位「这是一段很长的原文内容，…精简定位或完整原文。」/);
    assert.match(env.textarea.value, /批注：突然想到一个新功能方向/);
  });

  // 2. 切到「仅发批注」
  runCase('none', ({ ctrl, env, dockBar }) => {
    assert.ok(String(dockBar.innerHTML).includes('仅发批注'));
    ctrl.triggerSendWithAnnotations();
    assert.equal(env.textarea.value, '突然想到一个新功能方向');
  });

  // 3. 切到「完整原文」
  runCase('full', ({ ctrl, env, dockBar }) => {
    assert.ok(String(dockBar.innerHTML).includes('完整原文'));
    ctrl.triggerSendWithAnnotations();
    assert.match(env.textarea.value, /> 这是一段很长的原文内容，用来验证平时默认只发批注，也能单独给某条切精简定位或完整原文。/);
    assert.match(env.textarea.value, /批注：突然想到一个新功能方向/);
  });

  // 4. Lexical 主输入框已有草稿时合并发送：先同步 selectionchange 再覆盖粘贴，批注在前、草稿在后且绝不重复
  const env = createAnnotatorDomEnv({ convId: 'conv-lexical-merge-order' });
  let ctrl = null;
  const prevDT = globalThis.DataTransfer;
  try {
    const lexicalDiv = new env.FakeEl('div');
    lexicalDiv.isContentEditable = true;
    lexicalDiv.setAttribute('data-lexical-editor', 'true');
    lexicalDiv.setAttribute('contenteditable', 'true');
    lexicalDiv.textContent = '这是底部主输入框的补充文字';
    const composerWrap = env.textarea.parentElement;
    env.textarea.remove();
    composerWrap.children.unshift(lexicalDiv);
    lexicalDiv.parentElement = composerWrap;

    let selectionSynced = false;
    env.fakeDocument.addEventListener('selectionchange', () => {
      selectionSynced = true;
    });
    lexicalDiv.addEventListener('paste', (e) => {
      e.preventDefault();
      const pasted = e.clipboardData?.getData('text/plain') || '';
      // 模拟真实 Lexical：只有先收到 selectionchange 才会替换旧草稿，否则会追加到旧草稿后面
      lexicalDiv.textContent = selectionSynced ? pasted : `${lexicalDiv.textContent}${pasted}`;
      env.sendBtn.disabled = false;
    });

    globalThis.DataTransfer = class FakeDT {
      constructor() {
        this._map = new Map();
      }
      setData(k, v) {
        this._map.set(k, String(v));
      }
      getData(k) {
        return this._map.get(k) || '';
      }
    };

    ctrl = createDesktopAnnotatorController({
      detectDarkTheme: () => false,
      getLang: () => 'zh',
      isEnabled: true,
      storeFactory: () =>
        createAnnotationStore({
          readStorage: (k) => env.storageMap.get(k) ?? null,
          writeStorage: (k, v) => env.storageMap.set(k, v),
          removeStorage: (k) => env.storageMap.delete(k),
        }),
    });
    ctrl.start();

    ctrl.openBlockEditor(env.p1);
    const n1 = ctrl.getStore().getAllAnnotations()[0];
    ctrl.getStore().updateComment(n1.id, '第一条批注');
    ctrl.openBlockEditor(env.p2);
    const n2 = ctrl.getStore().getAllAnnotations().find((n) => n.id !== n1.id);
    ctrl.getStore().updateComment(n2.id, '第二条批注');

    ctrl.triggerSendWithAnnotations();
    assert.equal(env.sendBtn.clickedCount, 1);
    assert.equal(
      lexicalDiv.textContent,
      [
        '针对你上面的回复，我的逐条批注如下：',
        '',
        '1. 定位「第一段：这是需要完整保留…，包含所有关键细节。」\n批注：第一条批注',
        '',
        '2. 定位「第二段：关于发布节奏与灰度范围的具体建议。」\n批注：第二条批注',
        '',
        '补充说明：\n这是底部主输入框的补充文字',
      ].join('\n'),
      '批注必须排在底部输入框文字之前，且底部文字绝不可重复出现'
    );
  } finally {
    if (prevDT === undefined) delete globalThis.DataTransfer;
    else globalThis.DataTransfer = prevDT;
    ctrl?.cleanup();
    env.restore();
  }
});

test('守卫：行内微条内容未变时不重复重建 DOM（防止下拉菜单被定时冲掉），且 paste 未接管时合并发送正确回退写入', () => {
  const env = createAnnotatorDomEnv({ convId: 'conv-dsh-guards' });
  let ctrl = null;
  const prevDT = globalThis.DataTransfer;
  const prevExec = env.fakeDocument.execCommand;
  try {
    const lexicalDiv = new env.FakeEl('div');
    lexicalDiv.isContentEditable = true;
    lexicalDiv.setAttribute('data-lexical-editor', 'true');
    lexicalDiv.setAttribute('contenteditable', 'true');
    lexicalDiv.textContent = '旧草稿内容';
    const composerWrap = env.textarea.parentElement;
    env.textarea.remove();
    composerWrap.children.unshift(lexicalDiv);
    lexicalDiv.parentElement = composerWrap;

    let execInsertPayload = '';
    globalThis.DataTransfer = class FakeDT {
      setData() {}
    };
    // 故意不注册 paste listener（模拟 paste 未被接管、defaultPrevented=false 且文本未变），验证必须回退 execCommand('insertText')
    env.fakeDocument.execCommand = (cmd, _ui, val) => {
      if (cmd === 'insertText') {
        execInsertPayload = String(val || '');
        lexicalDiv.textContent = execInsertPayload;
        env.sendBtn.disabled = false;
      }
      return true;
    };

    ctrl = createDesktopAnnotatorController({
      detectDarkTheme: () => false,
      getLang: () => 'zh',
      isEnabled: true,
      storeFactory: () =>
        createAnnotationStore({
          readStorage: (k) => env.storageMap.get(k) ?? null,
          writeStorage: (k, v) => env.storageMap.set(k, v),
          removeStorage: (k) => env.storageMap.delete(k),
        }),
    });
    ctrl.start();

    // 1. 写入批注并手动收起，挂载行内微条
    ctrl.openBlockEditor(env.p1);
    const note = ctrl.getStore().getAllAnnotations()[0];
    ctrl.getStore().updateComment(note.id, '微条稳定性验证');
    env.fakeDocument.dispatchEvent({
      type: 'keydown',
      key: 'Escape',
      target: env.body,
      preventDefault() {},
      stopPropagation() {},
    });

    const slotHost = env.p1.nextSibling;
    assert.equal(slotHost?.getAttribute?.('data-ag-annot-slot'), '1');
    const slotRoot = slotHost.shadowRoot.querySelector('.slot-root');
    let innerHtmlWrites = 0;
    let curHtml = slotRoot.innerHTML;
    Object.defineProperty(slotRoot, 'innerHTML', {
      get: () => curHtml,
      set: (v) => {
        innerHtmlWrites += 1;
        curHtml = String(v);
      },
      configurable: true,
    });

    // 模拟 1.2s 定时器触发 renderAll -> renderInlineSlots，内容未变时绝不可重写 slotRoot.innerHTML
    ctrl.setEnabled(true);
    assert.equal(innerHtmlWrites, 0, '批注内容未变化时不得销毁重建行内微条 DOM');

    // 2. 合并发送：paste 未接管且输入框已有旧草稿时，不得把旧草稿误判为写入成功，必须回退 execCommand 写入合并内容
    ctrl.triggerSendWithAnnotations();
    assert.equal(
      execInsertPayload,
      '针对你上面的回复，我的逐条批注如下：\n\n1. 定位「第一段：这是需要完整保留…，包含所有关键细节。」\n批注：微条稳定性验证\n\n补充说明：\n旧草稿内容'
    );
    assert.equal(env.sendBtn.clickedCount, 1);
  } finally {
    if (prevDT === undefined) delete globalThis.DataTransfer;
    else globalThis.DataTransfer = prevDT;
    env.fakeDocument.execCommand = prevExec;
    ctrl?.cleanup();
    env.restore();
  }
});

test('守卫：收起后已批注原文不套整段蓝框底色，批注卡片使用独立暖砂色块与暗灰字色区分原文', () => {
  const env = createAnnotatorDomEnv({ convId: 'conv-visual-separation' });
  let ctrl = null;
  try {
    ctrl = createDesktopAnnotatorController({
      detectDarkTheme: () => false,
      getLang: () => 'zh',
      isEnabled: true,
      storeFactory: () =>
        createAnnotationStore({
          readStorage: (k) => env.storageMap.get(k) ?? null,
          writeStorage: (k, v) => env.storageMap.set(k, v),
          removeStorage: (k) => env.storageMap.delete(k),
        }),
    });
    ctrl.start();

    const styleEl = env.head.querySelector('[data-ag-annot-style="1"]');
    assert.ok(styleEl, '应注入批注主样式');
    const hostCss = styleEl.textContent || '';
    // 收起后的 [data-ag-annot-marked="1"] 单独选择器不得再套整段底色和四边蓝框（仅 hover/active 才亮提示）
    assert.equal(
      /\[data-ag-annot-marked="1"\]\s*\{/.test(hostCss),
      false,
      '已批注段落收起态不得整体框成蓝色底块，避免与列表内批注条混在同一个色块'
    );
    // 批注输入框使用暖砂底色与柔和暗灰字色，与原文引用区明显区分
    assert.match(hostCss, /--ag-p-note-fg:\s*#57534e/);
    assert.match(hostCss, /--ag-p-input-bg:\s*rgba\(253,\s*247,\s*236/);

    ctrl.openBlockEditor(env.p1);
    const note = ctrl.getStore().getAllAnnotations()[0];
    ctrl.getStore().updateComment(note.id, '这条批注应独立呈暖砂便签色');
    env.fakeDocument.dispatchEvent({
      type: 'keydown',
      key: 'Escape',
      target: env.body,
      preventDefault() {},
      stopPropagation() {},
    });

    const slotHost = env.p1.nextSibling;
    const slotCss = slotHost?.shadowRoot?.innerHTML || '';
    assert.match(slotCss, /--chip-bg:\s*rgba\(253,\s*246,\s*233/);
    assert.match(slotCss, /--fg:\s*#57534e/);
  } finally {
    ctrl?.cleanup();
    env.restore();
  }
});

test('守卫：多条批注与带子节点的列表项插入槽位后 blockKey 绝不漂移，彻底根治反复闪现折叠', () => {
  const env = createAnnotatorDomEnv({ convId: 'conv-no-flicker' });
  let ctrl = null;
  try {
    // 构造一个带 <p> 子节点的 <li>，并故意让 innerText 与 textContent 存在换行差异，复现旧版每 1.2s 乒乓闪烁场景
    const ol = new env.FakeEl('ol');
    const li1 = new env.FakeEl('li');
    const li1p = new env.FakeEl('p');
    li1p.textContent = '第一条列表建议内容';
    li1.appendChild(li1p);
    Object.defineProperty(li1, 'innerText', { get: () => '第一条列表建议内容\n', configurable: true });

    const li2 = new env.FakeEl('li');
    const li2p1 = new env.FakeEl('p');
    li2p1.textContent = '第二条列表首行';
    const li2p2 = new env.FakeEl('p');
    li2p2.textContent = '第二条列表次行';
    li2.appendChild(li2p1);
    li2.appendChild(li2p2);
    // 模拟浏览器 innerText 含单个换行而 clone.textContent 直接拼接无换行的差异
    Object.defineProperty(li2, 'innerText', { get: () => '第二条列表首行\n第二条列表次行', configurable: true });
    ol.appendChild(li1);
    ol.appendChild(li2);
    env.p1.parentElement.appendChild(ol);

    ctrl = createDesktopAnnotatorController({
      detectDarkTheme: () => false,
      getLang: () => 'zh',
      isEnabled: true,
      storeFactory: () =>
        createAnnotationStore({
          readStorage: (k) => env.storageMap.get(k) ?? null,
          writeStorage: (k, v) => env.storageMap.set(k, v),
          removeStorage: (k) => env.storageMap.delete(k),
        }),
    });
    ctrl.start();

    // 批注第 1 条列表项并收起
    ctrl.openBlockEditor(li1);
    const n1 = ctrl.getStore().getAllAnnotations()[0];
    ctrl.getStore().updateComment(n1.id, '第一条同意');
    // 批注第 2 条列表项并手动收起
    ctrl.openBlockEditor(li2);
    const n2 = ctrl.getStore().getAllAnnotations().find((n) => n.id !== n1.id);
    ctrl.getStore().updateComment(n2.id, '第二条需要展开讲讲');
    env.fakeDocument.dispatchEvent({
      type: 'keydown',
      key: 'Escape',
      target: env.body,
      preventDefault() {},
      stopPropagation() {},
    });

    const slot2 = li2.children.find((c) => c.getAttribute?.('data-ag-annot-slot') === '1');
    assert.ok(slot2, '第 2 条列表项应挂载行内批注微条');
    const keyBefore = ctrl.getStore().getById(n2.id).blockKey;

    // 连续多次触发维护刷新，验证 slot2 绝不被移除或反复重建
    for (let i = 0; i < 6; i += 1) {
      ctrl.setEnabled(true);
      const currentSlot2 = li2.children.find((c) => c.getAttribute?.('data-ag-annot-slot') === '1');
      assert.equal(currentSlot2, slot2, `第 ${i + 1} 次刷新后第 2 条批注槽位必须保持同一节点不闪烁`);
      assert.equal(ctrl.getStore().getById(n2.id).blockKey, keyBefore, '插入槽位后 blockKey 绝不可漂移');
    }
  } finally {
    ctrl?.cleanup();
    env.restore();
  }
});

test('守卫：已发送的批注跨多轮与重新加载后一直保留在原段落下方，且不重复发送、不被清空误删', () => {
  const env = createAnnotatorDomEnv({ convId: 'conv-persist-sent' });
  let ctrl = null;
  let ctrl2 = null;
  try {
    const makeStore = () =>
      createAnnotationStore({
        readStorage: (k) => env.storageMap.get(k) ?? null,
        writeStorage: (k, v) => env.storageMap.set(k, v),
        removeStorage: (k) => env.storageMap.delete(k),
      });

    ctrl = createDesktopAnnotatorController({
      detectDarkTheme: () => false,
      getLang: () => 'zh',
      isEnabled: true,
      storeFactory: makeStore,
    });
    ctrl.start();

    // 第 1 轮给 p1 打批注并发送
    ctrl.openBlockEditor(env.p1);
    const n1 = ctrl.getStore().getAllAnnotations()[0];
    ctrl.getStore().updateComment(n1.id, '第一轮保留的历史意见');
    ctrl.triggerSendWithAnnotations();

    assert.equal(env.sendBtn.clickedCount, 1);
    assert.equal(ctrl.getStore().getReadyAnnotations().length, 0, '发送后待发队列必须清空，绝不重复发送');
    assert.equal(ctrl.getStore().getSentAnnotations().length, 1, '已发送批注应归档留痕');
    assert.equal(ctrl.getStore().getSentAnnotations()[0].status, 'sent');

    // 原段落 p1 下方依然保留已发送批注微条（带 is-sent 与 已发 标记）
    const slotAfterSend = env.p1.nextSibling;
    assert.equal(slotAfterSend?.getAttribute?.('data-ag-annot-slot'), '1');
    const slotHtml = slotAfterSend.shadowRoot.querySelector('.slot-root')?.innerHTML || '';
    assert.match(slotHtml, /note-strip is-sent/);
    assert.match(slotHtml, /已发/);
    assert.match(slotHtml, /第一轮保留的历史意见/);

    // 模拟对话又翻了 2 轮（追加多条新的 AI 回复）
    const resp2 = new env.FakeEl('div');
    resp2.setAttribute('data-testid', 'planner-response-text');
    const p3 = new env.FakeEl('p');
    p3.textContent = '第二轮 AI 回复的新段落。';
    resp2.appendChild(p3);
    env.convView.appendChild(resp2);

    const resp3 = new env.FakeEl('div');
    resp3.setAttribute('data-testid', 'planner-response-text');
    const p4 = new env.FakeEl('p');
    p4.textContent = '第三轮 AI 回复的新段落。';
    resp3.appendChild(p4);
    env.convView.appendChild(resp3);

    // 模拟重新加载页面（销毁旧实例并挂载新控制器）
    ctrl.cleanup();
    ctrl = null;

    ctrl2 = createDesktopAnnotatorController({
      detectDarkTheme: () => false,
      getLang: () => 'zh',
      isEnabled: true,
      storeFactory: makeStore,
    });
    ctrl2.start();

    // 翻过多轮且重载后，第 1 轮原段落 p1 下方的已发送批注仍在
    const restoredSlot = env.p1.nextSibling;
    assert.equal(restoredSlot?.getAttribute?.('data-ag-annot-slot'), '1');
    assert.match(restoredSlot.shadowRoot.querySelector('.slot-root')?.innerHTML || '', /第一轮保留的历史意见/);

    // 同一段落 p1 可以继续新建一条全新待发送批注，互不覆盖；清空本轮待发送绝不删掉历史已发批注
    ctrl2.openBlockEditor(env.p1);
    const n2 = ctrl2.getStore().getAllAnnotations().find((n) => n.status !== 'sent');
    assert.ok(n2 && n2.id !== n1.id, '对已有历史批注的段落应新建待发送批注，不篡改历史记录');
    ctrl2.getStore().updateComment(n2.id, '新一轮补充意见');
    ctrl2.getStore().clearAll();
    assert.equal(ctrl2.getStore().getReadyAnnotations().length, 0);
    assert.equal(ctrl2.getStore().getSentAnnotations().length, 1, '清空本轮待发送绝不可删掉已发送的历史批注');
  } finally {
    ctrl?.cleanup();
    ctrl2?.cleanup();
    env.restore();
  }
});

test('守卫：单击段落直弹批注且仅手动完成/叉掉/Esc 才收起，期间滑动复制与外部点击绝不误关或跳动', () => {
  const env = createAnnotatorDomEnv({ convId: 'conv-trackpad-copy-safe' });
  let ctrl = null;
  const origGetSelection = globalThis.window.getSelection;
  let mockSelText = '';
  try {
    globalThis.window.getSelection = () => ({
      isCollapsed: mockSelText.length === 0,
      toString: () => mockSelText,
      removeAllRanges() {
        mockSelText = '';
      },
    });

    ctrl = createDesktopAnnotatorController({
      detectDarkTheme: () => false,
      getLang: () => 'zh',
      isEnabled: true,
      storeFactory: () =>
        createAnnotationStore({
          readStorage: (k) => env.storageMap.get(k) ?? null,
          writeStorage: (k, v) => env.storageMap.set(k, v),
          removeStorage: (k) => env.storageMap.delete(k),
        }),
    });
    env.convView.getBoundingClientRect = () => ({ left: 200, right: 1180, top: 0, bottom: 800, width: 980, height: 800 });
    env.p1.getBoundingClientRect = () => ({ left: 320, right: 980, top: 280, bottom: 320, width: 660, height: 40 });
    env.p2.getBoundingClientRect = () => ({ left: 320, right: 980, top: 324, bottom: 364, width: 660, height: 40 });
    ctrl.start();

    const editorPop = env.body.querySelector('[data-ag-annot-editor="1"]');
    const ovHost = env.body.querySelector('[data-ag-annot-overlay="1"]');
    const hoverBtn = ovHost.shadowRoot.querySelector('.hover-btn');

    // 1. 拖动划选文字（位移 >= 5px）或点一下取消旧选区时，绝不误弹批注窗
    mockSelText = '刚才复制过的旧选区';
    env.fakeDocument.dispatchEvent({
      type: 'pointerdown',
      button: 0,
      clientX: 600,
      clientY: 300,
      target: env.p1,
      composedPath: () => [env.p1, env.resp, env.body],
      preventDefault() {},
      stopPropagation() {},
    });
    mockSelText = '';
    env.fakeDocument.dispatchEvent({
      type: 'click',
      button: 0,
      detail: 1,
      clientX: 600,
      clientY: 300,
      target: env.p1,
      composedPath: () => [env.p1, env.resp, env.body],
      preventDefault() {},
      stopPropagation() {},
    });
    assert.equal(editorPop.classList.contains('is-open'), false, '取消旧选区的点击不得误弹批注窗');

    env.fakeDocument.dispatchEvent({
      type: 'pointerdown',
      button: 0,
      clientX: 500,
      clientY: 300,
      target: env.p1,
      composedPath: () => [env.p1, env.resp, env.body],
      preventDefault() {},
      stopPropagation() {},
    });
    env.fakeDocument.dispatchEvent({ type: 'mousemove', buttons: 1, clientX: 620, clientY: 300, target: env.p1 });
    assert.equal(hoverBtn.classList.contains('is-open'), false, '按住拖动选字时不得显示悬停按钮');
    mockSelText = '拖动划选准备复制';
    env.fakeDocument.dispatchEvent({
      type: 'click',
      button: 0,
      detail: 1,
      clientX: 640,
      clientY: 302,
      target: env.p1,
      composedPath: () => [env.p1, env.resp, env.body],
      preventDefault() {},
      stopPropagation() {},
    });
    assert.equal(editorPop.classList.contains('is-open'), false, '拖动划选复制不得误弹批注窗');

    // 2. 无选区时在段落上做干净单击，立刻一键弹出批注面板（最少操作）
    mockSelText = '';
    env.fakeDocument.dispatchEvent({
      type: 'pointerdown',
      button: 0,
      clientX: 600,
      clientY: 300,
      target: env.p1,
      composedPath: () => [env.p1, env.resp, env.body],
      preventDefault() {},
      stopPropagation() {},
    });
    env.fakeDocument.dispatchEvent({
      type: 'click',
      button: 0,
      detail: 1,
      clientX: 600,
      clientY: 300,
      target: env.p1,
      composedPath: () => [env.p1, env.resp, env.body],
      preventDefault() {},
      stopPropagation() {},
    });
    assert.equal(editorPop.classList.contains('is-open'), true, '干净单击段落应立刻弹出批注面板');
    assert.equal(env.convView.getAttribute('data-ag-annot-pane-shifted'), '1');
    const note = ctrl.getStore().getAllAnnotations()[0];
    assert.ok(note.quote.includes('第一段'));
    ctrl.getStore().updateComment(note.id, '保留这条批注直到手动叉掉或完成');

    // 3. 批注窗打开后：拖动框选复制与点击外部空白区绝不自动关闭或跳动布局
    for (const [label, target, x1, y1, x2, y2, sel] of [
      ['按下拖动框选正文', env.p2, 420, 340, 660, 344, '第二段复制文本'],
      ['单击外部空白区域', env.body, 40, 40, 40, 40, ''],
    ]) {
      mockSelText = '';
      env.fakeDocument.dispatchEvent({
        type: 'pointerdown',
        button: 0,
        clientX: x1,
        clientY: y1,
        target,
        composedPath: () => [target, env.body],
        preventDefault() {},
        stopPropagation() {},
      });
      mockSelText = sel;
      env.fakeDocument.dispatchEvent({
        type: 'click',
        button: 0,
        detail: 1,
        clientX: x2,
        clientY: y2,
        target,
        composedPath: () => [target, env.body],
        preventDefault() {},
        stopPropagation() {},
      });
      assert.equal(editorPop.classList.contains('is-open'), true, `${label}绝不能自动关掉批注窗`);
      assert.equal(env.convView.getAttribute('data-ag-annot-pane-shifted'), '1', `${label}绝不能导致布局移位`);
    }

    // 3b. 打开第一段批注后，直接干净单击第二段：应自动保存第一段并无缝切到第二段（方便连续多段批注且零横向跳动）
    mockSelText = '';
    env.fakeDocument.dispatchEvent({
      type: 'pointerdown',
      button: 0,
      clientX: 500,
      clientY: 340,
      target: env.p2,
      composedPath: () => [env.p2, env.resp, env.body],
      preventDefault() {},
      stopPropagation() {},
    });
    env.fakeDocument.dispatchEvent({
      type: 'click',
      button: 0,
      detail: 1,
      clientX: 500,
      clientY: 340,
      target: env.p2,
      composedPath: () => [env.p2, env.resp, env.body],
      preventDefault() {},
      stopPropagation() {},
    });
    assert.equal(editorPop.classList.contains('is-open'), true, '点下一段应保持批注窗打开并直接切换');
    assert.equal(env.convView.getAttribute('data-ag-annot-pane-shifted'), '1', '切段批注全程不得撤掉右侧留白');
    assert.equal(env.p1.nextSibling?.getAttribute?.('data-ag-annot-slot'), '1', '切到第二段后第一段批注应自动保存并落成行内微条');
    const note2 = ctrl.getStore().getAllAnnotations().find((n) => n.id !== note.id);
    assert.ok(note2 && note2.quote.includes('第二段'), '批注窗应已无缝切换到第二段');
    ctrl.getStore().updateComment(note2.id, '第二段连续批注');

    // 4. 只有手动按 Esc（或点完成/叉掉）才会保存并收起批注窗
    mockSelText = '';
    env.fakeDocument.dispatchEvent({
      type: 'keydown',
      key: 'Escape',
      target: env.body,
      preventDefault() {},
      stopPropagation() {},
    });
    assert.equal(editorPop.classList.contains('is-open'), false, '手动按 Esc 应保存并收起批注窗');
    assert.equal(env.convView.getAttribute('data-ag-annot-pane-shifted'), null);
    assert.equal(ctrl.getStore().getReadyAnnotations().length, 2);

    // 5. 悬停段落右侧按钮并穿过空白间隙点击「＋ 批注」同样稳定可用
    env.fakeDocument.dispatchEvent({ type: 'mousemove', buttons: 0, clientX: 700, clientY: 300, target: env.p1 });
    env.fakeDocument.dispatchEvent({ type: 'mousemove', buttons: 0, clientX: 986, clientY: 300, target: env.body });
    assert.equal(hoverBtn.classList.contains('is-open'), true);
    hoverBtn.click();
    assert.equal(editorPop.classList.contains('is-open'), true);
  } finally {
    globalThis.window.getSelection = origGetSelection;
    ctrl?.cleanup();
    env.restore();
  }
});

test('守卫：已发送精简定位批注在用户气泡中清爽展示且可折叠查看定位，普通消息不受影响，cleanup 无损还原', () => {
  const env = createAnnotatorDomEnv({ convId: 'conv-clean-bubble' });
  let ctrl = null;
  try {
    const bubble1 = new env.FakeEl('div');
    bubble1.setAttribute('data-testid', 'user-message-content');
    const raw1 = new env.FakeEl('div');
    raw1.setAttribute('data-quotable', 'true');
    raw1.textContent = [
      '针对你上面的回复，我的逐条批注如下：',
      '',
      '1. 定位「第一段：这是需要完整保留…，包含所有关键细节。」',
      '批注：帮我加个截止日期',
      '',
      '2. 定位「第二段：关于发布节奏与灰度范围的具体建议。」',
      '批注：灰度先放 10%',
      '',
      '补充说明：',
      '今晚之前发版',
    ].join('\n');
    bubble1.appendChild(raw1);
    env.convView.appendChild(bubble1);

    const bubble2 = new env.FakeEl('div');
    bubble2.setAttribute('data-testid', 'user-message-content');
    const raw2 = new env.FakeEl('div');
    raw2.setAttribute('data-quotable', 'true');
    raw2.textContent = '这是一条普通聊天消息，不应被改写。';
    bubble2.appendChild(raw2);
    env.convView.appendChild(bubble2);

    ctrl = createDesktopAnnotatorController({
      detectDarkTheme: () => false,
      getLang: () => 'zh',
      isEnabled: true,
      storeFactory: () =>
        createAnnotationStore({
          readStorage: (k) => env.storageMap.get(k) ?? null,
          writeStorage: (k, v) => env.storageMap.set(k, v),
          removeStorage: (k) => env.storageMap.delete(k),
        }),
    });
    ctrl.start();

    // 普通消息原封不动
    assert.equal(raw2.getAttribute('data-ag-annot-raw-hidden'), null);
    assert.equal(bubble2.querySelector('[data-ag-annot-bubble-view="1"]'), null);

    // 批注消息无损隐藏原模板，展示清爽卡片，默认折叠定位依据
    assert.equal(raw1.getAttribute('data-ag-annot-raw-hidden'), '1');
    const viewHost = bubble1.querySelector('[data-ag-annot-bubble-view="1"]');
    assert.ok(viewHost, '应为结构化批注消息挂载清爽视图卡片');
    const sbRoot = viewHost.shadowRoot.querySelector('.sb-root');
    assert.ok(sbRoot.innerHTML.includes('帮我加个截止日期'));
    assert.ok(sbRoot.innerHTML.includes('灰度先放 10%'));
    assert.ok(sbRoot.innerHTML.includes('今晚之前发版'));
    assert.ok(sbRoot.innerHTML.includes('精简定位 · 2 处'));
    assert.equal(sbRoot.innerHTML.includes('针对你上面的回复'), false, '默认清爽视图不得显示冗长套话');
    assert.equal(sbRoot.innerHTML.includes('定位「第一段'), false, '默认折叠定位锚点');

    // 点击折叠胶囊后展开定位依据
    const toggleBtn = sbRoot.querySelector('[data-action="toggle-quotes"]');
    assert.ok(toggleBtn);
    toggleBtn.click();
    assert.ok(sbRoot.innerHTML.includes('定位「第一段：这是需要完整保留…，包含所有关键细节。」'));
    assert.ok(sbRoot.innerHTML.includes('收起定位依据'));

    // cleanup 后必须彻底删除视图并恢复原始文本可见
    ctrl.cleanup();
    ctrl = null;
    assert.equal(raw1.getAttribute('data-ag-annot-raw-hidden'), null);
    assert.equal(bubble1.querySelector('[data-ag-annot-bubble-view="1"]'), null);
  } finally {
    ctrl?.cleanup();
    env.restore();
  }
});

test('守卫：空底框直发双通道（禁用原生发送键左键直发、缺失原生发送键自动补发键并在清空后卸载）', () => {
  const env = createAnnotatorDomEnv({ convId: 'conv-empty-direct-send' });
  let ctrl = null;
  try {
    ctrl = createDesktopAnnotatorController({
      detectDarkTheme: () => false,
      getLang: () => 'zh',
      isEnabled: true,
      storeFactory: () =>
        createAnnotationStore({
          readStorage: (k) => env.storageMap.get(k) ?? null,
          writeStorage: (k, v) => env.storageMap.set(k, v),
          removeStorage: (k) => env.storageMap.delete(k),
        }),
    });
    ctrl.start();

    // 1. 场景 A：原生发送按钮存在且 disabled=true，左键按下直接发掉批注
    ctrl.openBlockEditor(env.p1);
    const n1 = ctrl.getStore().getAllAnnotations()[0];
    ctrl.getStore().updateComment(n1.id, '空底框点禁用发送键直发');
    ctrl.setEnabled(true);
    assert.equal(env.sendBtn.disabled, true);
    assert.equal(env.sendBtn.getAttribute('data-ag-annot-send-ready'), '1');

    env.fakeDocument.dispatchEvent({
      type: 'pointerdown',
      button: 0,
      clientX: 200,
      clientY: 220,
      target: env.sendBtn,
      composedPath: () => [env.sendBtn],
      preventDefault() {},
      stopPropagation() {},
    });
    assert.equal(env.sendBtn.clickedCount, 1, '左键点禁用原生发送按钮应直接写入并触发发送');
    assert.equal(ctrl.getStore().getReadyAnnotations().length, 0);
    assert.equal(env.sendBtn.getAttribute('data-ag-annot-send-ready'), null);

    // 2. 场景 B：模拟 Antigravity 2.0 空底框隐藏原生发送按钮，且同时存在语音模式与取消按钮，
    // 绝不可把取消按钮误认成发送按钮，必须自动在底栏右侧挂载原生风格直发按钮
    env.textarea.value = '';
    const sendBtnParent = env.sendBtn.parentElement;
    env.sendBtn.remove();
    const cancelBtn = new env.FakeEl('button');
    cancelBtn.setAttribute('data-testid', 'input-cancel-button');
    cancelBtn.setAttribute('aria-label', '取消 (⌃C)');
    sendBtnParent.appendChild(cancelBtn);

    ctrl.openBlockEditor(env.p2);
    const n2 = ctrl.getStore().getAllAnnotations().find((n) => n.status !== 'sent');
    ctrl.getStore().updateComment(n2.id, '无原生发送键时自动补按钮');
    ctrl.setEnabled(true);

    const inlineBtn = sendBtnParent.querySelector('[data-ag-annot-inline-send="1"]');
    assert.ok(inlineBtn, '原生发送键隐藏且有待发批注时应在底栏挂载直发按钮');
    assert.ok(inlineBtn.innerHTML.includes('>1<'));
    assert.equal(cancelBtn.clickedCount, 0);

    // 批注清空后自动卸载直发按钮
    ctrl.getStore().clearAll();
    ctrl.setEnabled(true);
    assert.equal(sendBtnParent.querySelector('[data-ag-annot-inline-send="1"]'), null);
  } finally {
    ctrl?.cleanup();
    env.restore();
  }
});

test('守卫：批注框语音输入优先桥接原生底栏录音（实时同步并还原底框草稿），无原生录音时平滑降级 SpeechRecognition', async () => {
  const env = createAnnotatorDomEnv({ convId: 'conv-voice-bridge' });
  let ctrl = null;
  const origSR = globalThis.window.SpeechRecognition;
  try {
    const rightGroup = env.sendBtn.parentElement;
    const nativeMicBtn = new env.FakeEl('button');
    nativeMicBtn.setAttribute('data-tooltip-id', 'input-send-button-record-tooltip');
    nativeMicBtn.setAttribute('aria-label', '录制语音备忘');
    let nativeRec = false;
    nativeMicBtn.addEventListener('click', () => {
      nativeRec = !nativeRec;
      nativeMicBtn.setAttribute('aria-label', nativeRec ? '停止录制' : '录制语音备忘');
      if (nativeRec) {
        // 模拟原生流式语音把识别文字追加写进底部主输入框
        env.textarea.value = `${env.textarea.value} 语音识别出来的批注内容`.trim();
      }
    });
    rightGroup.appendChild(nativeMicBtn);

    env.textarea.value = '原本底框里的草稿';

    ctrl = createDesktopAnnotatorController({
      detectDarkTheme: () => false,
      getLang: () => 'zh',
      isEnabled: true,
      storeFactory: () =>
        createAnnotationStore({
          readStorage: (k) => env.storageMap.get(k) ?? null,
          writeStorage: (k, v) => env.storageMap.set(k, v),
          removeStorage: (k) => env.storageMap.delete(k),
        }),
    });
    ctrl.start();

    // 1. 打开批注窗并点麦克风按钮，启动原生录音桥接
    ctrl.openBlockEditor(env.p1);
    const editorPop = env.body.querySelector('[data-ag-annot-editor="1"]');
    const voiceBtn = editorPop.querySelector('[data-action="voice-note"]');
    assert.ok(voiceBtn, '批注面板必须提供内置语音输入按钮');

    voiceBtn.click();
    assert.equal(nativeRec, true, '应点击并启动 Antigravity 原生底部录音');
    assert.equal(voiceBtn.classList.contains('is-recording'), true);

    // 等待一个轮询周期同步识别文本到批注框
    await new Promise((r) => setTimeout(r, 170));
    const note1 = ctrl.getStore().getAllAnnotations()[0];
    assert.equal(note1.comment, '语音识别出来的批注内容');

    // 再次点击麦克风停止录音，等待收尾还原底部原草稿
    voiceBtn.click();
    assert.equal(nativeRec, false, '停止时应关闭原生底部录音');
    await new Promise((r) => setTimeout(r, 380));
    assert.equal(voiceBtn.classList.contains('is-recording'), false);
    assert.equal(env.textarea.value, '原本底框里的草稿', '停止录音后必须无损还原底部主框原草稿，不留转写残字');

    // 2. 移除原生录音按钮，验证自动平滑降级到 Web SpeechRecognition
    nativeMicBtn.remove();
    let createdRec = null;
    globalThis.window.SpeechRecognition = class MockSR {
      constructor() {
        createdRec = this;
        this.started = false;
        this.stopped = false;
      }
      start() {
        this.started = true;
      }
      stop() {
        this.stopped = true;
      }
    };

    ctrl.openBlockEditor(env.p2);
    const voiceBtn2 = editorPop.querySelector('[data-action="voice-note"]');
    voiceBtn2.click();
    assert.ok(createdRec && createdRec.started, '无原生录音键时应降级启动 SpeechRecognition');
    createdRec.onresult({
      results: [{ isFinal: true, 0: { transcript: '降级语音识别文本' } }],
    });
    const note2 = ctrl.getStore().getAllAnnotations().find((n) => n.id !== note1.id);
    assert.equal(note2.comment, '降级语音识别文本');

    // 关闭批注面板时必须自动停止录音防止泄漏
    env.fakeDocument.dispatchEvent({
      type: 'keydown',
      key: 'Escape',
      target: env.body,
      preventDefault() {},
      stopPropagation() {},
    });
    assert.equal(createdRec.stopped, true, '关闭批注面板必须自动停止进行中的语音录音');
  } finally {
    if (origSR === undefined) delete globalThis.window.SpeechRecognition;
    else globalThis.window.SpeechRecognition = origSR;
    ctrl?.cleanup();
    env.restore();
  }
});

test('守卫：批注语音全程隐藏空白底框文字，等待 audioPhase 收尾并用 Lexical setEditorState 原子清空，迟到尾字 0 残留且发送不重复', async () => {
  const env = createAnnotatorDomEnv({ convId: 'conv-voice-lexical-clean' });
  let ctrl = null;
  try {
    // 构造模拟 Lexical 编辑器（含 getEditorState / setEditorState / registerUpdateListener）
    const composerWrap = env.textarea.parentElement;
    env.textarea.remove();
    const lexicalInput = new env.FakeEl('div');
    lexicalInput.setAttribute('data-lexical-editor', 'true');
    lexicalInput.setAttribute('contenteditable', 'true');
    lexicalInput.isContentEditable = true;
    lexicalInput.textContent = '';
    const updateListeners = new Set();
    let setEditorStateCalls = 0;
    const emitLexicalUpdate = () => {
      for (const fn of updateListeners) fn();
    };
    lexicalInput.__lexicalEditor = {
      getEditorState() {
        return { snapshotText: lexicalInput.textContent };
      },
      setEditorState(state) {
        setEditorStateCalls += 1;
        lexicalInput.textContent = state?.snapshotText || '';
      },
      registerUpdateListener(fn) {
        updateListeners.add(fn);
        return () => updateListeners.delete(fn);
      },
    };
    const placeholderP = new env.FakeEl('p');
    placeholderP.textContent = '输入任何问题，@ 引用上下文，/ 执行操作';
    const inputWrap = new env.FakeEl('div');
    inputWrap.appendChild(lexicalInput);
    inputWrap.appendChild(placeholderP);
    composerWrap.appendChild(inputWrap);

    // 构造模拟 Antigravity 原生麦克风按钮与 ORd audioPhase Fiber
    const rightGroup = env.sendBtn.parentElement;
    const nativeMicBtn = new env.FakeEl('button');
    nativeMicBtn.setAttribute('data-tooltip-id', 'input-send-button-record-tooltip');
    nativeMicBtn.setAttribute('aria-label', '录制语音备忘');
    const ordFiber = { memoizedProps: { audioPhase: 'idle' }, return: null };
    nativeMicBtn.__reactFiber$test = { memoizedProps: {}, return: ordFiber };
    nativeMicBtn.addEventListener('click', () => {
      if (ordFiber.memoizedProps.audioPhase === 'idle') {
        ordFiber.memoizedProps.audioPhase = 'recording';
        nativeMicBtn.setAttribute('aria-label', '停止录制');
      } else if (ordFiber.memoizedProps.audioPhase === 'recording') {
        ordFiber.memoizedProps.audioPhase = 'finalizing';
        nativeMicBtn.setAttribute('aria-label', '录制语音备忘');
        // 模拟云端流式收尾在 160ms 后写入最终尾字，随后在 240ms 回到 idle
        setTimeout(() => {
          lexicalInput.textContent = '这一段帮我改成更口语一点';
          emitLexicalUpdate();
        }, 160);
        setTimeout(() => {
          ordFiber.memoizedProps.audioPhase = 'idle';
        }, 240);
      }
    });
    rightGroup.appendChild(nativeMicBtn);

    ctrl = createDesktopAnnotatorController({
      detectDarkTheme: () => false,
      getLang: () => 'zh',
      isEnabled: true,
      storeFactory: () =>
        createAnnotationStore({
          readStorage: (k) => env.storageMap.get(k) ?? null,
          writeStorage: (k, v) => env.storageMap.set(k, v),
          removeStorage: (k) => env.storageMap.delete(k),
        }),
    });
    ctrl.start();

    ctrl.openBlockEditor(env.p1);
    const editorPop = env.body.querySelector('[data-ag-annot-editor="1"]');
    const voiceBtn = editorPop.querySelector('[data-action="voice-note"]');
    voiceBtn.click();

    // 1. 录音开始：空白底部主框必须立即套上视觉隔离遮罩，对外呈现为空白占位，不出现文字
    assert.equal(ordFiber.memoizedProps.audioPhase, 'recording');
    assert.equal(lexicalInput.getAttribute('data-ag-annot-voice-mirror'), '1');
    assert.equal(lexicalInput.getAttribute('data-ag-annot-voice-empty'), '1');
    assert.equal(inputWrap.getAttribute('data-ag-annot-voice-wrap'), '1');
    assert.equal(
      inputWrap.getAttribute('data-ag-annot-voice-placeholder'),
      '输入任何问题，@ 引用上下文，/ 执行操作'
    );

    // 2. 流式识别出前半句：经由 registerUpdateListener 零延迟同步到批注框，且底栏按钮不误显“合并发送”
    lexicalInput.textContent = '这一段帮我改成';
    emitLexicalUpdate();
    const note1 = ctrl.getStore().getAllAnnotations()[0];
    assert.equal(note1.comment, '这一段帮我改成');
    const ovHost = env.body.querySelector('[data-ag-annot-overlay="1"]');
    const dockBar = ovHost.shadowRoot.querySelector('.dock-bar');
    assert.ok(dockBar.innerHTML.includes('发送 1 条批注'), '空白底框录批注语音时不应误显合并发送');
    assert.equal(dockBar.innerHTML.includes('合并发送'), false);

    // 3. 点击停止：进入 finalizing 收尾，等待尾字落盘并回到 idle 后才原子清空 Lexical 并撤除遮罩
    voiceBtn.click();
    assert.equal(ordFiber.memoizedProps.audioPhase, 'finalizing');
    assert.equal(lexicalInput.getAttribute('data-ag-annot-voice-mirror'), '1', '收尾期间遮罩必须保持不露字');

    await new Promise((r) => setTimeout(r, 580));
    assert.equal(ctrl.getStore().getById(note1.id).comment, '这一段帮我改成更口语一点', '收尾期间的晚到尾字必须完整补入批注');
    assert.ok(setEditorStateCalls >= 1, '必须通过 Lexical setEditorState 原子级恢复底框状态');
    assert.equal(lexicalInput.textContent, '', '收尾完成后底部主框必须彻底为空，0 残留');
    assert.equal(lexicalInput.getAttribute('data-ag-annot-voice-mirror'), null, '清空后应撤除视觉隔离遮罩');

    // 4. 收尾后 6 秒内若有极慢迟到回调再往非聚焦底部主框塞字，晚到守卫必须立刻拦截补进批注并在微任务原子清回空
    lexicalInput.textContent = '这一段帮我改成更口语一点谢谢';
    emitLexicalUpdate();
    await Promise.resolve();
    assert.equal(ctrl.getStore().getById(note1.id).comment, '这一段帮我改成更口语一点谢谢', '晚到守卫应补全迟到的尾字');
    assert.equal(lexicalInput.textContent, '', '晚到守卫必须再次原子清空底部主框，绝不留字');

    // 5. 录音中途直接点「发送批注」，立刻清干净底框且发送内容绝不把批注语音重复拼成补充说明
    ctrl.openBlockEditor(env.p2);
    const voiceBtn2 = editorPop.querySelector('[data-action="voice-note"]');
    voiceBtn2.click();
    lexicalInput.textContent = '第二段直接发出去';
    emitLexicalUpdate();
    env.sendBtn.disabled = false;
    ctrl.triggerSendWithAnnotations();
    await new Promise((r) => setTimeout(r, 40));
    const matches = lexicalInput.textContent.match(/第二段直接发出去/g) || [];
    assert.equal(matches.length, 1, '录音中直发时语音内容只能出现一次，绝不重复拼进补充说明');
    assert.equal(lexicalInput.textContent.includes('补充说明'), false);
  } finally {
    ctrl?.cleanup();
    env.restore();
  }
});

test('守卫：Lexical setEditorState 异步提交时连续录第 1/2/3 条批注语音，底框全程零露字、绝不串脏且不破坏 Lexical DOM', async () => {
  const env = createAnnotatorDomEnv({ convId: 'conv-voice-multi-turn-async' });
  let ctrl = null;
  try {
    const p3 = new env.FakeEl('p');
    p3.textContent = '第三段：需要连续做第三条语音批注的段落内容。';
    env.resp.appendChild(p3);

    const composerWrap = env.textarea.parentElement;
    env.textarea.remove();
    const lexicalInput = new env.FakeEl('div');
    lexicalInput.setAttribute('data-lexical-editor', 'true');
    lexicalInput.setAttribute('contenteditable', 'true');
    lexicalInput.isContentEditable = true;
    lexicalInput.textContent = '';

    // 真实模拟 Antigravity Lexical：setEditorState 是异步刷新 DOM 的（20ms 后才生效）
    let asyncSetStateCount = 0;
    let execDeleteCalls = 0;
    const origExec = env.fakeDocument.execCommand;
    env.fakeDocument.execCommand = (cmd, ...args) => {
      if (cmd === 'delete') execDeleteCalls += 1;
      return origExec ? origExec.call(env.fakeDocument, cmd, ...args) : false;
    };
    const updateListeners = new Set();
    const emitLexicalUpdate = () => {
      for (const fn of updateListeners) fn();
    };
    lexicalInput.__lexicalEditor = {
      getEditorState() {
        return { snapshotText: lexicalInput.textContent };
      },
      setEditorState(state) {
        asyncSetStateCount += 1;
        const target = state?.snapshotText || '';
        setTimeout(() => {
          lexicalInput.textContent = target;
        }, 20);
      },
      registerUpdateListener(fn) {
        updateListeners.add(fn);
        return () => updateListeners.delete(fn);
      },
    };

    const placeholderP = new env.FakeEl('p');
    placeholderP.textContent = '输入任何问题，@ 引用上下文，/ 执行操作';
    const inputWrap = new env.FakeEl('div');
    inputWrap.appendChild(lexicalInput);
    inputWrap.appendChild(placeholderP);
    composerWrap.appendChild(inputWrap);

    const rightGroup = env.sendBtn.parentElement;
    const nativeMicBtn = new env.FakeEl('button');
    nativeMicBtn.setAttribute('data-tooltip-id', 'input-send-button-record-tooltip');
    nativeMicBtn.setAttribute('aria-label', '录制语音备忘');
    const ordFiber = { memoizedProps: { audioPhase: 'idle' }, return: null };
    nativeMicBtn.__reactFiber$test = { memoizedProps: {}, return: ordFiber };
    nativeMicBtn.addEventListener('click', () => {
      if (ordFiber.memoizedProps.audioPhase === 'idle') {
        ordFiber.memoizedProps.audioPhase = 'recording';
        nativeMicBtn.setAttribute('aria-label', '停止录制');
      } else if (ordFiber.memoizedProps.audioPhase === 'recording') {
        ordFiber.memoizedProps.audioPhase = 'finalizing';
        nativeMicBtn.setAttribute('aria-label', '录制语音备忘');
        setTimeout(() => {
          ordFiber.memoizedProps.audioPhase = 'idle';
        }, 90);
      }
    });
    rightGroup.appendChild(nativeMicBtn);

    ctrl = createDesktopAnnotatorController({
      detectDarkTheme: () => false,
      getLang: () => 'zh',
      isEnabled: true,
      storeFactory: () =>
        createAnnotationStore({
          readStorage: (k) => env.storageMap.get(k) ?? null,
          writeStorage: (k, v) => env.storageMap.set(k, v),
          removeStorage: (k) => env.storageMap.delete(k),
        }),
    });
    ctrl.start();

    const editorPop = env.body.querySelector('[data-ag-annot-editor="1"]');

    // 第 1 条：空底框开始录音 -> 说完直接切到第 2 段（此时第 1 条处于 stopping 且 Lexical 还没异步刷新 DOM！）
    ctrl.openBlockEditor(env.p1);
    editorPop.querySelector('[data-action="voice-note"]').click();
    lexicalInput.textContent = '第一条语音内容';
    emitLexicalUpdate();
    assert.equal(lexicalInput.getAttribute('data-ag-annot-voice-empty'), '1');
    assert.equal(inputWrap.getAttribute('data-ag-annot-voice-has-draft'), null);

    // 不等第 1 条彻底收尾，直接切第 2 段并马上点麦克风（最容易把第 1 条字当成原草稿的场景！）
    ctrl.openBlockEditor(env.p2);
    editorPop.querySelector('[data-action="voice-note"]').click();
    assert.equal(
      lexicalInput.getAttribute('data-ag-annot-voice-empty'),
      '1',
      '第 2 条开始时底框必须仍保持空白遮罩，绝不可把第 1 条未刷完的字当原草稿显示'
    );
    assert.equal(
      inputWrap.getAttribute('data-ag-annot-voice-has-draft'),
      null,
      '第 2 条不得进入 has-draft 显示第 1 条文字'
    );
    // 等前一条 finalizing -> idle 并自动拉起第 2 条录音
    await new Promise((r) => setTimeout(r, 180));
    assert.equal(ordFiber.memoizedProps.audioPhase, 'recording', '第 2 条应自动在 idle 后顺利启动新一轮原生录音');
    lexicalInput.textContent = '第二条语音内容';
    emitLexicalUpdate();
    editorPop.querySelector('[data-action="voice-note"]').click();
    await new Promise((r) => setTimeout(r, 480));
    assert.equal(lexicalInput.textContent, '', '第 2 条收尾后底框必须彻底清空');

    // 第 3 条：模拟第 2 条停完后底框意外被云端迟到写回了一句残字，再开第 3 条麦克风也绝不露字
    lexicalInput.textContent = '第二条迟到残字';
    ctrl.openBlockEditor(p3);
    editorPop.querySelector('[data-action="voice-note"]').click();
    assert.equal(lexicalInput.getAttribute('data-ag-annot-voice-empty'), '1', '第 3 条底框必须依然保持空白遮罩');
    assert.equal(inputWrap.getAttribute('data-ag-annot-voice-has-draft'), null);
    await new Promise((r) => setTimeout(r, 40));
    lexicalInput.textContent = '第三条语音内容';
    emitLexicalUpdate();
    editorPop.querySelector('[data-action="voice-note"]').click();
    await new Promise((r) => setTimeout(r, 480));

    assert.equal(lexicalInput.textContent, '', '第 3 条结束后底框必须彻底清空，0 残留');
    assert.equal(lexicalInput.getAttribute('data-ag-annot-voice-mirror'), null, '第 3 条结束后遮罩应干净撤除');
    assert.ok(asyncSetStateCount >= 3, '应始终通过 Lexical setEditorState 原子恢复状态');
    assert.equal(execDeleteCalls, 0, 'Lexical 存在时绝不可回退 execCommand(delete) 或暴力破坏 DOM');

    const notes = ctrl.getStore().getReadyAnnotations();
    assert.equal(notes.length, 3);
    assert.equal(notes[0].comment, '第一条语音内容');
    assert.equal(notes[1].comment, '第二条语音内容');
    assert.equal(notes[2].comment, '第三条语音内容');
  } finally {
    ctrl?.cleanup();
    env.restore();
  }
});

test('守卫：录音中途直发与 1.5s+ 晚到 audio-streaming-sync 云端回写，绝不把批注语音重复塞进补充说明且调用 cancelRecording', async () => {
  const env = createAnnotatorDomEnv({ convId: 'conv-voice-mid-send-and-late-sync' });
  let ctrl = null;
  try {
    const composerWrap = env.textarea.parentElement;
    env.textarea.remove();
    const lexicalInput = new env.FakeEl('div');
    lexicalInput.setAttribute('data-lexical-editor', 'true');
    lexicalInput.setAttribute('contenteditable', 'true');
    lexicalInput.isContentEditable = true;
    lexicalInput.textContent = '';

    const setStateTags = [];
    const updateListeners = new Set();
    const emitLexicalUpdate = (tags = new Set(['audio-streaming-sync'])) => {
      for (const fn of updateListeners) fn({ tags, dirtyElements: new Map(), dirtyLeaves: new Set() });
    };
    lexicalInput.__lexicalEditor = {
      getEditorState() {
        return { snapshotText: lexicalInput.textContent };
      },
      setEditorState(state, opts) {
        setStateTags.push(opts?.tag || null);
        const target = state?.snapshotText || '';
        // 真实模拟异步刷新：同步读 DOM 仍是脏字，25ms 后才落盘
        setTimeout(() => {
          lexicalInput.textContent = target;
        }, 25);
      },
      registerUpdateListener(fn) {
        updateListeners.add(fn);
        return () => updateListeners.delete(fn);
      },
    };

    const placeholderP = new env.FakeEl('p');
    placeholderP.textContent = '输入任何问题，@ 引用上下文，/ 执行操作';
    const inputWrap = new env.FakeEl('div');
    inputWrap.appendChild(lexicalInput);
    inputWrap.appendChild(placeholderP);
    composerWrap.appendChild(inputWrap);

    const rightGroup = env.sendBtn.parentElement;
    const nativeMicBtn = new env.FakeEl('button');
    nativeMicBtn.setAttribute('data-tooltip-id', 'input-send-button-record-tooltip');
    nativeMicBtn.setAttribute('aria-label', '录制语音备忘');
    let cancelCalls = 0;
    const vrdFiber = {
      memoizedProps: {
        cancelRecording() {
          cancelCalls += 1;
          ordFiber.memoizedProps.audioPhase = 'idle';
          nativeMicBtn.setAttribute('aria-label', '录制语音备忘');
        },
      },
      return: null,
    };
    const ordFiber = { memoizedProps: { audioPhase: 'idle' }, return: vrdFiber };
    nativeMicBtn.__reactFiber$test = { memoizedProps: {}, return: ordFiber };
    nativeMicBtn.addEventListener('click', () => {
      if (ordFiber.memoizedProps.audioPhase === 'idle') {
        ordFiber.memoizedProps.audioPhase = 'recording';
        nativeMicBtn.setAttribute('aria-label', '停止录制');
      } else if (ordFiber.memoizedProps.audioPhase === 'recording') {
        // 真实模拟 isFinal 已提前为 true 导致 audioPhase 立刻回 idle，但云端 endAudioSession 1.5s 后才回写
        ordFiber.memoizedProps.audioPhase = 'idle';
        nativeMicBtn.setAttribute('aria-label', '录制语音备忘');
      }
    });
    rightGroup.appendChild(nativeMicBtn);

    ctrl = createDesktopAnnotatorController({
      detectDarkTheme: () => false,
      getLang: () => 'zh',
      isEnabled: true,
      storeFactory: () =>
        createAnnotationStore({
          readStorage: (k) => env.storageMap.get(k) ?? null,
          writeStorage: (k, v) => env.storageMap.set(k, v),
          removeStorage: (k) => env.storageMap.delete(k),
        }),
    });
    ctrl.start();

    const editorPop = env.body.querySelector('[data-ag-annot-editor="1"]');
    const ovHost = env.body.querySelector('[data-ag-annot-overlay="1"]');
    const dockBar = ovHost.shadowRoot.querySelector('.dock-bar');

    // 场景 1：停录后 audioPhase 秒回 idle，但 1400ms 后才收到 audio-streaming-sync 云端回写，6 秒守卫必须拦截清空且不让底栏变合并发送
    ctrl.openBlockEditor(env.p1);
    editorPop.querySelector('[data-action="voice-note"]').click();
    lexicalInput.textContent = '我来看一下';
    emitLexicalUpdate();
    editorPop.querySelector('[data-action="voice-note"]').click();
    await new Promise((r) => setTimeout(r, 420));
    assert.equal(lexicalInput.textContent, '', '正常收尾后底框必须为空');

    // 模拟 1400ms 后（远超旧版 1200ms 守卫）云端 endAudioSession 晚到写回整句带句号
    await new Promise((r) => setTimeout(r, 1100));
    lexicalInput.textContent = '我来看一下。';
    emitLexicalUpdate(new Set(['audio-streaming-sync']));
    await new Promise((r) => setTimeout(r, 60));
    const n1 = ctrl.getStore().getAllAnnotations()[0];
    assert.equal(n1.comment, '我来看一下。', '6 秒 audio-streaming-sync 守卫应完整接住 1.4s 后的晚到句号');
    assert.equal(lexicalInput.textContent, '', '晚到 audio-streaming-sync 回写必须被微任务原子清回空，0 残留');
    assert.ok(setStateTags.includes('skip-dom-selection'), '恢复 Lexical 必须带 skip-dom-selection 避免抢夺焦点');
    assert.equal(dockBar.innerHTML.includes('合并发送'), false, '守卫期间底栏绝不可误切为合并发送');

    // 场景 2：在另一段录音中途（Lexical 异步还没刷新清空！）直接点发送批注，绝不能把语音文字重复塞进「补充说明」
    ctrl.openBlockEditor(env.p2);
    editorPop.querySelector('[data-action="voice-note"]').click();
    lexicalInput.textContent = '录音中直接发送的内容';
    emitLexicalUpdate();
    env.sendBtn.disabled = false;
    ctrl.triggerSendWithAnnotations();
    await new Promise((r) => setTimeout(r, 80));
    assert.ok(cancelCalls >= 1, '录音中途直发应调用原生 cancelRecording 干净中断残留流');
    assert.equal(lexicalInput.textContent.includes('补充说明'), false, '录音中途异步未刷完时直发绝不可出现重复的补充说明');
    assert.equal(
      (lexicalInput.textContent.match(/录音中直接发送的内容/g) || []).length,
      1,
      '语音批注内容在最终发出的消息里只能出现一次'
    );
  } finally {
    ctrl?.cleanup();
    env.restore();
  }
});

test('守卫：dictationRework 收尾卸载麦克风按钮 + Lexical 抢焦点 + 标点重算（半角变全角）全程零漏字且真实点击才放行手打', async () => {
  const env = createAnnotatorDomEnv({ convId: 'conv-voice-rework-unmount-focus-theft' });
  let ctrl = null;
  try {
    const composerWrap = env.textarea.parentElement;
    env.textarea.remove();
    const lexicalInput = new env.FakeEl('div');
    lexicalInput.setAttribute('data-lexical-editor', 'true');
    lexicalInput.setAttribute('contenteditable', 'true');
    lexicalInput.isContentEditable = true;
    lexicalInput.textContent = '';

    const updateListeners = new Set();
    const emitLexicalUpdate = (tags = new Set(['audio-streaming-sync']), { stealFocus = true } = {}) => {
      if (stealFocus) env.fakeDocument.activeElement = lexicalInput;
      for (const fn of updateListeners) fn({ tags, dirtyElements: new Map([['root', true]]), dirtyLeaves: new Set(['t1']) });
    };
    lexicalInput.__lexicalEditor = {
      getEditorState() {
        return { snapshotText: lexicalInput.textContent };
      },
      setEditorState(state) {
        lexicalInput.textContent = state?.snapshotText || '';
      },
      registerUpdateListener(fn) {
        updateListeners.add(fn);
        return () => updateListeners.delete(fn);
      },
    };

    const placeholderP = new env.FakeEl('p');
    placeholderP.textContent = '输入任何问题，@ 引用上下文，/ 执行操作';
    const inputWrap = new env.FakeEl('div');
    inputWrap.appendChild(lexicalInput);
    inputWrap.appendChild(placeholderP);
    composerWrap.appendChild(inputWrap);

    const footerEl = env.sendBtn.parentElement.parentElement;
    const rightGroup = env.sendBtn.parentElement;
    const nativeMicBtn = new env.FakeEl('button');
    nativeMicBtn.setAttribute('data-tooltip-id', 'input-send-button-record-tooltip');
    nativeMicBtn.setAttribute('aria-label', '录制语音备忘');

    // 真实模拟 React 18 双缓冲 Fiber：DOM 上挂载的旧 fiber 停在 idle，HostRoot.stateNode.current 指向 alternate（最新 committed fiber）
    const rootOld = { tag: 3, return: null, stateNode: { current: null }, alternate: null };
    const rootLive = { tag: 3, return: null, stateNode: rootOld.stateNode, alternate: rootOld };
    rootOld.alternate = rootLive;
    rootOld.stateNode.current = rootLive;

    const vrdOld = { memoizedProps: { audioPhase: 'idle' }, return: rootOld, alternate: null };
    const vrdLive = {
      memoizedProps: {
        audioPhase: 'idle',
        cancelRecording() {
          vrdLive.memoizedProps.audioPhase = 'idle';
        },
      },
      return: rootLive,
      alternate: vrdOld,
    };
    vrdOld.alternate = vrdLive;

    const footerOldFiber = { memoizedProps: {}, return: vrdOld, alternate: null };
    const footerLiveFiber = { memoizedProps: {}, return: vrdLive, alternate: footerOldFiber };
    footerOldFiber.alternate = footerLiveFiber;
    footerEl.__reactFiber$test = footerOldFiber;

    const btnLiveFiber = { memoizedProps: {}, return: vrdLive };
    nativeMicBtn.__reactFiber$test = btnLiveFiber;

    nativeMicBtn.addEventListener('click', () => {
      if (vrdLive.memoizedProps.audioPhase === 'idle') {
        vrdLive.memoizedProps.audioPhase = 'recording';
        nativeMicBtn.setAttribute('aria-label', '停止录制');
      } else if (vrdLive.memoizedProps.audioPhase === 'recording') {
        // 真实还原 Antigravity dictationRework 行为：一进入 finalizing 就直接把麦克风按钮从 DOM 卸载！
        vrdLive.memoizedProps.audioPhase = 'finalizing';
        nativeMicBtn.remove();
        // 600ms 后（远超旧版 320ms 误判窗）才完成 runAfterStopTail + endAudioSession，把半角逗号重算为全角逗号并抢走焦点
        setTimeout(() => {
          lexicalInput.textContent = '不行啊，还是有字。';
          emitLexicalUpdate(new Set(['audio-streaming-sync']), { stealFocus: true });
          vrdLive.memoizedProps.audioPhase = 'idle';
          nativeMicBtn.setAttribute('aria-label', '录制语音备忘');
          rightGroup.appendChild(nativeMicBtn);
        }, 600);
      }
    });
    rightGroup.appendChild(nativeMicBtn);

    ctrl = createDesktopAnnotatorController({
      detectDarkTheme: () => false,
      getLang: () => 'zh',
      isEnabled: true,
      storeFactory: () =>
        createAnnotationStore({
          readStorage: (k) => env.storageMap.get(k) ?? null,
          writeStorage: (k, v) => env.storageMap.set(k, v),
          removeStorage: (k) => env.storageMap.delete(k),
        }),
    });
    ctrl.start();

    const editorPop = env.body.querySelector('[data-ag-annot-editor="1"]');
    const ovHost = env.body.querySelector('[data-ag-annot-overlay="1"]');
    const dockBar = ovHost.shadowRoot.querySelector('.dock-bar');

    ctrl.openBlockEditor(env.p1);
    editorPop.querySelector('[data-action="voice-note"]').click();
    lexicalInput.textContent = '不行啊, 还是有字。';
    emitLexicalUpdate(new Set(['audio-streaming-sync']), { stealFocus: true });
    editorPop.querySelector('[data-action="voice-note"]').click();

    // 在 420ms 时（旧版 320ms 会提前撤遮罩导致漏字），应仍从常驻 footer 读到 finalizing 并保持遮罩！
    await new Promise((r) => setTimeout(r, 420));
    assert.equal(
      lexicalInput.getAttribute('data-ag-annot-voice-mirror'),
      '1',
      '麦克风按钮在 finalizing 被卸载后，必须从常驻 footer 的 current Fiber 读到 finalizing 并继续保住遮罩'
    );

    // 等 600ms 重算完成 + 240ms idle 静默窗落稳
    await new Promise((r) => setTimeout(r, 560));
    const n1 = ctrl.getStore().getAllAnnotations()[0];
    assert.equal(n1.comment, '不行啊，还是有字。', '收尾重算的全角标点终稿应完整写入批注框');
    assert.equal(lexicalInput.textContent, '', '终稿落稳后底部主框必须彻底清空，0 残留');
    assert.equal(lexicalInput.getAttribute('data-ag-annot-voice-mirror'), null, '收尾清空后应撤除遮罩');
    assert.equal(dockBar.innerHTML.includes('合并发送'), false, '底框干净时不得误切为合并发送');

    // 即使在守卫期内 Lexical 程序化抢焦点并再吐一次晚到尾包，守卫也不得自杀，必须照样拦截清空
    env.fakeDocument.activeElement = lexicalInput;
    await new Promise((r) => setTimeout(r, 200));
    lexicalInput.textContent = '不行啊，还是有字。补一句';
    emitLexicalUpdate(new Set(['audio-streaming-sync']), { stealFocus: true });
    await Promise.resolve();
    assert.equal(ctrl.getStore().getAllAnnotations()[0].comment, '不行啊，还是有字。补一句', '焦点被 Lexical 抢走后守卫仍应接住晚到尾字');
    assert.equal(lexicalInput.textContent, '', '焦点被 Lexical 抢走后守卫仍应把底框清回空白');

    // 只有用户真实点击底部主框准备自己打字时，才立刻解除守卫放行手打
    env.fakeDocument.dispatchEvent({
      type: 'pointerdown',
      button: 0,
      target: lexicalInput,
      composedPath: () => [lexicalInput, inputWrap, composerWrap, env.body],
      preventDefault() {},
      stopPropagation() {},
    });
    lexicalInput.textContent = '这是我自己手打的补充';
    await new Promise((r) => setTimeout(r, 220));
    assert.equal(lexicalInput.textContent, '这是我自己手打的补充', '用户真实点进底部主框后守卫必须放行，绝不误清手打内容');
  } finally {
    ctrl?.cleanup();
    env.restore();
  }
});

test('守卫：录音中切换会话（SPA 同节点复用或切换新编辑器）绝不把 B 会话草稿读进 A 批注，也绝不用 A 旧草稿覆盖 B 输入框', () => {
  const env = createAnnotatorDomEnv({ convId: 'conv-voice-a' });
  let ctrl = null;
  try {
    const rightGroup = env.sendBtn.parentElement;
    const nativeMicBtn = new env.FakeEl('button');
    nativeMicBtn.setAttribute('data-tooltip-id', 'input-send-button-record-tooltip');
    nativeMicBtn.setAttribute('aria-label', '录制语音备忘');
    let cancelCalls = 0;
    const vrdFiber = {
      memoizedProps: {
        audioPhase: 'idle',
        cancelRecording() {
          cancelCalls += 1;
          vrdFiber.memoizedProps.audioPhase = 'idle';
          nativeMicBtn.setAttribute('aria-label', '录制语音备忘');
        },
      },
      return: null,
    };
    nativeMicBtn.__reactFiber$test = { memoizedProps: {}, return: vrdFiber };
    nativeMicBtn.addEventListener('click', () => {
      if (vrdFiber.memoizedProps.audioPhase === 'idle') {
        vrdFiber.memoizedProps.audioPhase = 'recording';
        nativeMicBtn.setAttribute('aria-label', '停止录制');
      } else {
        vrdFiber.memoizedProps.audioPhase = 'idle';
        nativeMicBtn.setAttribute('aria-label', '录制语音备忘');
      }
    });
    rightGroup.appendChild(nativeMicBtn);

    // 会话 A 原本有自己的草稿
    env.textarea.value = '会话 A 原有草稿';

    ctrl = createDesktopAnnotatorController({
      detectDarkTheme: () => false,
      getLang: () => 'zh',
      isEnabled: true,
      storeFactory: () =>
        createAnnotationStore({
          readStorage: (k) => env.storageMap.get(k) ?? null,
          writeStorage: (k, v) => env.storageMap.set(k, v),
          removeStorage: (k) => env.storageMap.delete(k),
        }),
    });
    ctrl.start();

    ctrl.openBlockEditor(env.p1);
    const noteA = ctrl.getStore().getAllAnnotations()[0];
    const editorPop = env.body.querySelector('[data-ag-annot-editor="1"]');
    editorPop.querySelector('[data-action="voice-note"]').click();
    assert.equal(vrdFiber.memoizedProps.audioPhase, 'recording');

    // 先在会话 A 录进一句正常话
    env.textarea.value = '会话 A 原有草稿 这是A的批注';
    // 立刻模拟切到会话 B（SPA 复用同一个输入框，并载入会话 B 的草稿）
    env.convView.setAttribute('data-cascade-id', 'conv-voice-b');
    env.fakeWindow.location.pathname = '/c/conv-voice-b';
    env.textarea.value = '会话 B 正在写的重要草稿，绝不能被覆盖';

    // 触发会话同步（或停止/切换）
    ctrl.syncConversation();

    assert.equal(cancelCalls, 1, '切会话时应干净取消原生录音流');
    assert.equal(
      env.textarea.value,
      '会话 B 正在写的重要草稿，绝不能被覆盖',
      '录音中切换会话后，绝不能用会话 A 的旧草稿覆盖会话 B 的输入框'
    );

    // 核查会话 A 的持久化批注，绝不能串入会话 B 的草稿文字
    const savedA = JSON.parse(env.storageMap.get('agZhAnnotations:conv-voice-a') || '[]');
    for (const item of savedA) {
      assert.equal(
        String(item.comment || '').includes('会话 B 正在写的重要草稿'),
        false,
        '会话 B 的草稿绝不可被当成听写增量写进会话 A 的批注'
      );
    }
    assert.ok(noteA.id);
  } finally {
    ctrl?.cleanup();
    env.restore();
  }
});

test('守卫：异步提交等待期间正文被改写时取消自动发送不误标已发；原生按钮收到点击但未提交时绝不归档批注', async () => {
  // 场景 1：等待异步提交帧期间，输入框内容被改写成其他正文 -> 取消发送且保留批注
  {
    const env = createAnnotatorDomEnv({ convId: 'conv-submit-tampered' });
    let ctrl = null;
    const queuedFrames = [];
    try {
      env.fakeWindow.requestAnimationFrame = (cb) => {
        queuedFrames.push(cb);
        return queuedFrames.length;
      };
      globalThis.requestAnimationFrame = env.fakeWindow.requestAnimationFrame;

      ctrl = createDesktopAnnotatorController({
        detectDarkTheme: () => false,
        getLang: () => 'zh',
        isEnabled: true,
        storeFactory: () =>
          createAnnotationStore({
            readStorage: (k) => env.storageMap.get(k) ?? null,
            writeStorage: (k, v) => env.storageMap.set(k, v),
            removeStorage: (k) => env.storageMap.delete(k),
          }),
      });
      ctrl.start();

      ctrl.openBlockEditor(env.p1);
      const note = ctrl.getStore().getAllAnnotations()[0];
      ctrl.getStore().updateComment(note.id, '原始批注内容');

      queuedFrames.length = 0;
      ctrl.triggerSendWithAnnotations();
      assert.ok(queuedFrames.length > 0, '提交应排在下一帧执行');

      // 在异步提交帧执行前，输入框正文被改成别的文本
      env.textarea.value = '用户在发送瞬间改写成的另一段话';
      while (queuedFrames.length > 0) {
        const fn = queuedFrames.shift();
        fn();
      }

      assert.equal(env.sendBtn.clickedCount, 0, '输入框正文被改写后绝不可点击原版发送按钮发出其他正文');
      assert.equal(ctrl.getStore().getReadyAnnotations().length, 1, '取消自动发送后原批注必须保留在待发队列');
      assert.equal(ctrl.getStore().getSentAnnotations().length, 0, '未发出的批注绝不可标为已发');
      assert.equal(env.textarea.value, '用户在发送瞬间改写成的另一段话', '用户改写后的输入框内容应保持不动');
    } finally {
      ctrl?.cleanup();
      env.restore();
    }
  }

  // 场景 2：原生按钮可点但点击后未实际提交（输入框未清空、按钮未禁用、无新消息）-> 确认超时后绝不归档批注
  {
    const env = createAnnotatorDomEnv({ convId: 'conv-submit-unconfirmed' });
    let ctrl = null;
    try {
      env.setBlockNativeSubmit(true);

      ctrl = createDesktopAnnotatorController({
        detectDarkTheme: () => false,
        getLang: () => 'zh',
        isEnabled: true,
        storeFactory: () =>
          createAnnotationStore({
            readStorage: (k) => env.storageMap.get(k) ?? null,
            writeStorage: (k, v) => env.storageMap.set(k, v),
            removeStorage: (k) => env.storageMap.delete(k),
          }),
      });
      ctrl.start();

      ctrl.openBlockEditor(env.p1);
      const note = ctrl.getStore().getAllAnnotations()[0];
      ctrl.getStore().updateComment(note.id, '原生提交被拦截时绝不能丢的批注');

      ctrl.triggerSendWithAnnotations();
      assert.equal(env.sendBtn.clickedCount, 1, '应尝试点击原版发送按钮');
      // 同步和等待 360ms 确认窗口结束后，因为原生按钮毫无提交反应，绝不可把批注标成已发或移出待发队列
      await new Promise((r) => setTimeout(r, 380));
      assert.equal(ctrl.getStore().getReadyAnnotations().length, 1, '未确认原生提交成功时批注必须保留在待发队列');
      assert.equal(ctrl.getStore().getSentAnnotations().length, 0, '未确认提交成功时绝不可归档为已发');
      const persisted = JSON.parse(env.storageMap.get('agZhAnnotations:conv-submit-unconfirmed') || '[]');
      assert.equal(persisted.length, 1);
      assert.equal(persisted[0].status, 'draft');
    } finally {
      ctrl?.cleanup();
      env.restore();
    }
  }
});

test('守卫：切换会话 A→B→A 保留批注真实附件可正常发送；刷新后仅剩持久化文件名且文件缺失时阻止误发并支持移除', async () => {
  const prevDT = globalThis.DataTransfer;
  try {
    const transferredFiles = [];
    globalThis.DataTransfer = class FakeDT {
      constructor() {
        this._files = [];
        this.items = {
          add: (f) => this._files.push(f),
        };
      }
      get files() {
        return this._files;
      }
      setData() {}
      getData() {
        return '';
      }
    };

    // 场景 1：会话 A 添加附件 -> 切到会话 B -> 切回会话 A -> 附件 File 仍完好保留并成功随消息挂载发送
    {
      const env = createAnnotatorDomEnv({ convId: 'conv-att-a' });
      let ctrl = null;
      try {
        const composerFileInput = new env.FakeEl('input');
        composerFileInput.setAttribute('type', 'file');
        composerFileInput.addEventListener('change', () => {
          for (const f of composerFileInput.files || []) transferredFiles.push(f.name);
        });
        env.textarea.parentElement.appendChild(composerFileInput);

        ctrl = createDesktopAnnotatorController({
          detectDarkTheme: () => false,
          getLang: () => 'zh',
          isEnabled: true,
          storeFactory: () =>
            createAnnotationStore({
              readStorage: (k) => env.storageMap.get(k) ?? null,
              writeStorage: (k, v) => env.storageMap.set(k, v),
              removeStorage: (k) => env.storageMap.delete(k),
            }),
        });
        ctrl.start();

        ctrl.openBlockEditor(env.p1);
        const editorPop = env.body.querySelector('[data-ag-annot-editor="1"]');
        const fileInput = editorPop.querySelector('.ag-annot-file-input');
        fileInput.files = [{ name: 'sample.txt', type: 'text/plain', size: 12 }];
        fileInput.dispatchEvent({ type: 'change', target: fileInput, stopPropagation() {} });

        // 切到会话 B 再切回会话 A
        env.convView.setAttribute('data-cascade-id', 'conv-att-b');
        env.fakeWindow.location.pathname = '/c/conv-att-b';
        ctrl.syncConversation();

        env.convView.setAttribute('data-cascade-id', 'conv-att-a');
        env.fakeWindow.location.pathname = '/c/conv-att-a';
        ctrl.syncConversation();

        const sent = ctrl.triggerSendWithAnnotations();
        assert.equal(sent, true, '切会话返回后附件仍完好，应正常允许发送');
        await new Promise((r) => setTimeout(r, 230));
        assert.deepEqual(transferredFiles, ['sample.txt'], '实际文件对象必须成功挂载到原生输入框');
        assert.equal(env.sendBtn.clickedCount, 1);
        assert.equal(ctrl.getStore().getReadyAnnotations().length, 0);
      } finally {
        ctrl?.cleanup();
        env.restore();
      }
    }

    // 场景 2：页面刷新/重载后，localStorage 恢复出带 attachmentNames 但内存无真实 File 的批注 -> 阻止误发并允许一键移除失效附件
    {
      const env = createAnnotatorDomEnv({ convId: 'conv-att-reloaded' });
      let ctrl = null;
      try {
        env.storageMap.set(
          'agZhAnnotations:conv-att-reloaded',
          JSON.stringify([
            {
              id: 'reloaded-note-1',
              blockKey: 'r0:b0:x',
              orderTuple: [0, 0, 0],
              quote: '第一段：这是需要完整保留的长说明内容，包含所有关键细节。',
              isSelection: false,
              comment: '请看附件里的报错日志',
              attachmentNames: ['sample.txt'],
              status: 'draft',
              createdAt: 1000,
              updatedAt: 1000,
            },
          ])
        );

        ctrl = createDesktopAnnotatorController({
          detectDarkTheme: () => false,
          getLang: () => 'zh',
          isEnabled: true,
          storeFactory: () =>
            createAnnotationStore({
              readStorage: (k) => env.storageMap.get(k) ?? null,
              writeStorage: (k, v) => env.storageMap.set(k, v),
              removeStorage: (k) => env.storageMap.delete(k),
            }),
        });
        ctrl.start();

        const blocked = ctrl.triggerSendWithAnnotations();
        assert.equal(blocked, false, '文件对象缺失时必须阻止发出只写附件名却无真实文件的消息');
        assert.equal(env.sendBtn.clickedCount, 0);
        assert.equal(ctrl.getStore().getReadyAnnotations().length, 1, '拦截后原批注必须完好保留');

        // 拦截时自动打开对应批注弹窗并标出“需重传”失效附件，点击移除后即可正常发送纯文字批注
        const editorPop = env.body.querySelector('[data-ag-annot-editor="1"]');
        const attListEl = editorPop.querySelector('.ag-annot-att-list');
        assert.ok(attListEl.innerHTML.includes('需重传'), '弹窗中应明确提示该附件需要重传');
        const removeMissingBtn = editorPop.querySelector('[data-action="remove-missing-att"]');
        assert.ok(removeMissingBtn, '应提供一键移除失效附件的按钮');
        removeMissingBtn.click();
        assert.deepEqual(ctrl.getStore().getById('reloaded-note-1').attachmentNames, []);

        const sentAfterRemove = ctrl.triggerSendWithAnnotations();
        assert.equal(sentAfterRemove, true, '移除失效附件后应可正常发送批注');
        assert.equal(env.sendBtn.clickedCount, 1);
        assert.equal(ctrl.getStore().getReadyAnnotations().length, 0);
      } finally {
        ctrl?.cleanup();
        env.restore();
      }
    }
  } finally {
    if (prevDT === undefined) delete globalThis.DataTransfer;
    else globalThis.DataTransfer = prevDT;
  }
});

test('守卫：发送失败确认窗口内用户继续编辑不误标已发；修改批注后重试必发最新正文且不重复拼接旧内容', async () => {
  const env = createAnnotatorDomEnv({ convId: 'conv-retry-edited-and-user-edit' });
  let ctrl = null;
  try {
    env.setBlockNativeSubmit(true);
    ctrl = createDesktopAnnotatorController({
      detectDarkTheme: () => false,
      getLang: () => 'zh',
      isEnabled: true,
      storeFactory: () =>
        createAnnotationStore({
          readStorage: (k) => env.storageMap.get(k) ?? null,
          writeStorage: (k, v) => env.storageMap.set(k, v),
          removeStorage: (k) => env.storageMap.delete(k),
        }),
    });
    ctrl.start();

    ctrl.openBlockEditor(env.p1);
    const note = ctrl.getStore().getAllAnnotations()[0];
    ctrl.getStore().updateComment(note.id, '原批注');

    // 1. 第一次发送被原生按钮静默拦截；在 300ms 确认窗口内用户往输入框末尾继续打字
    ctrl.triggerSendWithAnnotations();
    await new Promise((r) => setTimeout(r, 40));
    env.textarea.value = `${env.textarea.value} 用户继续补字`;
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(ctrl.getStore().getReadyAnnotations().length, 1, '用户在确认窗口内编辑主框绝不能误判为提交成功');
    assert.equal(ctrl.getStore().getSentAnnotations().length, 0);

    // 2. 再次触发一次失败发送使输入框保留上次注入正文，随后用户把批注改为「新批注」并重试
    env.textarea.value = '';
    ctrl.triggerSendWithAnnotations();
    await new Promise((r) => setTimeout(r, 360));
    assert.equal(ctrl.getStore().getReadyAnnotations().length, 1);

    // 修改批注内容并恢复原生提交能力，再点重试
    ctrl.getStore().updateComment(note.id, '修改后的新批注');
    env.setBlockNativeSubmit(false);
    const retried = ctrl.triggerSendWithAnnotations();
    assert.equal(retried, true);
    assert.equal(env.submittedTexts.length, 1, '修改后重试应成功提交');
    assert.ok(env.submittedTexts[0].includes('修改后的新批注'), '重试必须发出修改后的最新批注正文');
    assert.equal(env.submittedTexts[0].includes('批注：原批注'), false, '重试绝不能复用旧正文或把旧正文拼成补充说明');
    assert.equal(ctrl.getStore().getReadyAnnotations().length, 0);
  } finally {
    ctrl?.cleanup();
    env.restore();
  }
});

test('守卫：找不到原生上传控件且 paste 未被框架接管时取消发送并保留批注与附件，绝不发出缺文件消息', () => {
  const prevDT = globalThis.DataTransfer;
  const env = createAnnotatorDomEnv({ convId: 'conv-att-paste-rejected' });
  let ctrl = null;
  try {
    globalThis.DataTransfer = class FakeDT {
      constructor() {
        this._files = [];
        this.items = { add: (f) => this._files.push(f) };
      }
      get files() {
        return this._files;
      }
      setData() {}
      getData() {
        return '';
      }
    };

    ctrl = createDesktopAnnotatorController({
      detectDarkTheme: () => false,
      getLang: () => 'zh',
      isEnabled: true,
      storeFactory: () =>
        createAnnotationStore({
          readStorage: (k) => env.storageMap.get(k) ?? null,
          writeStorage: (k, v) => env.storageMap.set(k, v),
          removeStorage: (k) => env.storageMap.delete(k),
        }),
    });
    ctrl.start();

    ctrl.openBlockEditor(env.p1);
    const editorPop = env.body.querySelector('[data-ag-annot-editor="1"]');
    const fileInput = editorPop.querySelector('.ag-annot-file-input');
    fileInput.files = [{ name: 'sample.txt', type: 'text/plain', size: 12 }];
    fileInput.dispatchEvent({ type: 'change', target: fileInput, stopPropagation() {} });

    // 环境中没有原生 <input type="file">，且 textarea 上也没有接管 paste 的监听器 -> 必须拦截发送
    const sent = ctrl.triggerSendWithAnnotations();
    assert.equal(sent, false, '附件未被原生输入框接管时必须中止发送');
    assert.equal(env.sendBtn.clickedCount, 0);
    assert.equal(ctrl.getStore().getReadyAnnotations().length, 1, '取消发送后批注必须保留在待发队列');
    assert.equal(ctrl.getStore().getSentAnnotations().length, 0);
  } finally {
    if (prevDT === undefined) delete globalThis.DataTransfer;
    else globalThis.DataTransfer = prevDT;
    ctrl?.cleanup();
    env.restore();
  }
});

test('守卫：移除有效附件时同步清空文件名，点一次彻底移除绝不变为需重传', () => {
  const env = createAnnotatorDomEnv({ convId: 'conv-att-remove-once' });
  let ctrl = null;
  try {
    ctrl = createDesktopAnnotatorController({
      detectDarkTheme: () => false,
      getLang: () => 'zh',
      isEnabled: true,
      storeFactory: () =>
        createAnnotationStore({
          readStorage: (k) => env.storageMap.get(k) ?? null,
          writeStorage: (k, v) => env.storageMap.set(k, v),
          removeStorage: (k) => env.storageMap.delete(k),
        }),
    });
    ctrl.start();

    ctrl.openBlockEditor(env.p1);
    const note = ctrl.getStore().getAllAnnotations()[0];
    ctrl.getStore().updateComment(note.id, '带附件测试');
    const editorPop = env.body.querySelector('[data-ag-annot-editor="1"]');
    const fileInput = editorPop.querySelector('.ag-annot-file-input');
    fileInput.files = [{ name: 'remove-me.txt', type: 'text/plain', size: 12 }];
    fileInput.dispatchEvent({ type: 'change', target: fileInput, stopPropagation() {} });

    const removeBtn = editorPop.querySelector('[data-action="remove-att"]');
    assert.ok(removeBtn, '应渲染有效附件的移除按钮');
    removeBtn.click();

    assert.deepEqual(ctrl.getStore().getById(note.id).attachmentNames, [], '点一次移除后 attachmentNames 必须立即清空');
    const attListHtml = editorPop.querySelector('.ag-annot-att-list')?.innerHTML || '';
    assert.equal(attListHtml.includes('需重传'), false, '刚移除的有效附件绝不可变成需重传');

    // 直接发送应一次成功，无需再删第二次
    const sent = ctrl.triggerSendWithAnnotations();
    assert.equal(sent, true);
    assert.equal(env.sendBtn.clickedCount, 1);
    assert.equal(ctrl.getStore().getReadyAnnotations().length, 0);
  } finally {
    ctrl?.cleanup();
    env.restore();
  }
});

test('守卫：AI 刚刷新 DOM、触控板 10px 微颤或点击回复区空白/段间间隙时，单击批注弹窗均 0ms 秒弹且不干扰划选复制', () => {
  const env = createAnnotatorDomEnv({ convId: 'conv-fast-click-open' });
  let ctrl = null;
  try {
    env.p1.getBoundingClientRect = () => ({ left: 120, right: 620, top: 100, bottom: 140, width: 500, height: 40 });
    env.p2.getBoundingClientRect = () => ({ left: 120, right: 620, top: 160, bottom: 200, width: 500, height: 40 });

    ctrl = createDesktopAnnotatorController({
      detectDarkTheme: () => false,
      getLang: () => 'zh',
      isEnabled: true,
      storeFactory: () =>
        createAnnotationStore({
          readStorage: (k) => env.storageMap.get(k) ?? null,
          writeStorage: (k, v) => env.storageMap.set(k, v),
          removeStorage: (k) => env.storageMap.delete(k),
        }),
    });
    ctrl.start();

    // 1. 刚发生 AI DOM 变化（旧版会被 isStreamingActive 锁死 1.1s），此时带 10px 触控板微颤点击 p1 仍应 0ms 秒弹
    ctrl.onDomMutations([{ type: 'childList', target: env.resp, addedNodes: [env.p1], removedNodes: [] }]);
    env.fakeDocument.dispatchEvent({
      type: 'pointerdown',
      button: 0,
      clientX: 200,
      clientY: 120,
      target: env.p1,
      composedPath: () => [env.p1, env.resp, env.body],
      preventDefault() {},
      stopPropagation() {},
    });
    env.fakeDocument.dispatchEvent({
      type: 'click',
      button: 0,
      detail: 2,
      clientX: 210,
      clientY: 123,
      target: env.p1,
      composedPath: () => [env.p1, env.resp, env.body],
      preventDefault() {},
      stopPropagation() {},
    });

    const editorPop = env.body.querySelector('[data-ag-annot-editor="1"]');
    assert.equal(editorPop.classList.contains('is-open'), true, '流式刚结束且轻微抖动 10px 应立即弹出批注窗');
    const ta1 = editorPop.querySelector('.ag-annot-pop-ta');
    assert.equal(ta1?.focused, true, '弹出后应同步聚焦批注输入框');

    // 2. 点击落在回复容器 env.resp 的空白区域（如段尾右侧留白/段间小间隙，y=175 贴近 p2），应精准切换到 p2 批注窗
    env.fakeDocument.dispatchEvent({
      type: 'pointerdown',
      button: 0,
      clientX: 640,
      clientY: 175,
      target: env.resp,
      composedPath: () => [env.resp, env.convView, env.body],
      preventDefault() {},
      stopPropagation() {},
    });
    env.fakeDocument.dispatchEvent({
      type: 'click',
      button: 0,
      detail: 1,
      clientX: 640,
      clientY: 175,
      target: env.resp,
      composedPath: () => [env.resp, env.convView, env.body],
      preventDefault() {},
      stopPropagation() {},
    });
    assert.ok(editorPop.innerHTML.includes('第二段：关于发布节奏与灰度范围的具体建议。'), '点击回复区空白处应按最近段落秒切到 p2');
  } finally {
    ctrl?.cleanup();
    env.restore();
  }
});

test('守卫：Lexical 富文本多行粘贴后 innerText 展开连续换行/零宽字符且异步刷新时，点发送一次成功且绝不重复拼接正文', async () => {
  const prevDT = globalThis.DataTransfer;
  const env = createAnnotatorDomEnv({ convId: 'conv-lexical-multiline-send' });
  let ctrl = null;
  try {
    const lexicalDiv = new env.FakeEl('div');
    lexicalDiv.isContentEditable = true;
    lexicalDiv.setAttribute('data-lexical-editor', 'true');
    lexicalDiv.setAttribute('contenteditable', 'true');
    const composerWrap = env.textarea.parentElement;
    env.textarea.remove();
    composerWrap.children.unshift(lexicalDiv);
    lexicalDiv.parentElement = composerWrap;

    env.sendBtn.addEventListener('click', () => {
      // 模拟 Lexical 清空后残留零宽字符
      lexicalDiv.textContent = '\u200B';
    });

    globalThis.DataTransfer = class FakeDT {
      constructor() {
        this._data = new Map();
      }
      setData(type, val) {
        this._data.set(type, val);
      }
      getData(type) {
        return this._data.get(type) || '';
      }
    };

    // 模拟真实 Chromium + Lexical：
    // 1) paste 事件异步 20ms 后才刷新 DOM；
    // 2) <p> + <p><br></p> 导致 innerText 把 \n\n 展开成 \n\n\n\n\n、把 \n 展开成 \n\n，并带 NBSP 与零宽字符
    const expandLikeChromiumLexical = (raw) =>
      String(raw || '')
        .replace(/\n\n/g, '\n\n\n\n\n')
        .replace(/(?<!\n)\n(?!\n)/g, '\n\n')
        .replace(/ /g, '\u00A0') + '\u200B';

    lexicalDiv.addEventListener('paste', (ev) => {
      const plain = ev.clipboardData?.getData?.('text/plain') || '';
      if (!plain) return;
      ev.preventDefault();
      setTimeout(() => {
        lexicalDiv.textContent = expandLikeChromiumLexical(plain);
        env.sendBtn.disabled = false;
      }, 20);
    });

    ctrl = createDesktopAnnotatorController({
      detectDarkTheme: () => false,
      getLang: () => 'zh',
      isEnabled: true,
      storeFactory: () =>
        createAnnotationStore({
          readStorage: (k) => env.storageMap.get(k) ?? null,
          writeStorage: (k, v) => env.storageMap.set(k, v),
          removeStorage: (k) => env.storageMap.delete(k),
        }),
    });
    ctrl.start();

    ctrl.openBlockEditor(env.p1);
    const note = ctrl.getStore().getAllAnnotations()[0];
    ctrl.getStore().updateComment(note.id, '这段写得很清楚，按方案一走。');

    // 场景 1：底框原有草稿，粘贴覆盖走异步刷新 + Lexical 换行展开 -> 应一次发送成功并清空待发队列
    lexicalDiv.textContent = '补充一句关于 SEO 的问题';
    env.sendBtn.disabled = false;
    const ok1 = ctrl.triggerSendWithAnnotations();
    assert.equal(ok1, true);
    await new Promise((r) => setTimeout(r, 140));
    assert.equal(env.submittedTexts.length, 1, 'Lexical 展开换行与异步 paste 刷新必须一次提交成功');
    assert.equal(ctrl.getStore().getReadyAnnotations().length, 0, '提交成功后应归档待发批注');
    const normalizedSent1 = env.submittedTexts[0].replace(/\u00A0/g, ' ');
    assert.ok(normalizedSent1.includes('这段写得很清楚，按方案一走。'));
    assert.ok(normalizedSent1.includes('补充一句关于 SEO 的问题'));

    // 场景 2：哪怕底框里已经残留了同批注的 Lexical 展开正文（例如重载后 lastInjectedPayload 为空），再次点发送也绝不重复包装成补充说明
    ctrl.openBlockEditor(env.p2);
    const note2 = ctrl.getStore().getAllAnnotations().at(-1);
    ctrl.getStore().updateComment(note2.id, '第二条批注测试');
    const expectedBase = ctrl.getStore().buildSendPayload('', 'zh', { quoteMode: 'compact' });
    lexicalDiv.textContent = expandLikeChromiumLexical(expectedBase);
    env.sendBtn.disabled = false;

    const ok2 = ctrl.triggerSendWithAnnotations();
    assert.equal(ok2, true);
    await new Promise((r) => setTimeout(r, 140));
    assert.equal(env.submittedTexts.length, 2, '底框已有当前批注展开正文时点发送应直接提交');
    assert.equal(env.submittedTexts[1].includes('补充说明：'), false, '绝不可把已有批注正文再次包装成补充说明重复拼接');
    assert.equal(ctrl.getStore().getReadyAnnotations().length, 0);
  } finally {
    if (prevDT === undefined) delete globalThis.DataTransfer;
    else globalThis.DataTransfer = prevDT;
    ctrl?.cleanup();
    env.restore();
  }
});

test('守卫：批注上传图片发送失败后改字重试，原生输入框只收到 1 次附件挂载绝不叠加成 2 张同图', async () => {
  const prevDT = globalThis.DataTransfer;
  const env = createAnnotatorDomEnv({ convId: 'conv-att-no-duplicate-retry' });
  let ctrl = null;
  try {
    globalThis.DataTransfer = class FakeDT {
      constructor() {
        this._files = [];
        this.items = { add: (f) => this._files.push(f) };
      }
      get files() {
        return this._files;
      }
      setData() {}
      getData() {
        return '';
      }
    };

    const nativeFileInput = new env.FakeEl('input');
    nativeFileInput.setAttribute('type', 'file');
    let attachChangeCount = 0;
    const attachedNames = [];
    nativeFileInput.addEventListener('change', () => {
      attachChangeCount += 1;
      for (const f of nativeFileInput.files || []) attachedNames.push(f.name);
    });
    env.textarea.parentElement.appendChild(nativeFileInput);

    env.setBlockNativeSubmit(true);
    ctrl = createDesktopAnnotatorController({
      detectDarkTheme: () => false,
      getLang: () => 'zh',
      isEnabled: true,
      storeFactory: () =>
        createAnnotationStore({
          readStorage: (k) => env.storageMap.get(k) ?? null,
          writeStorage: (k, v) => env.storageMap.set(k, v),
          removeStorage: (k) => env.storageMap.delete(k),
        }),
    });
    ctrl.start();

    ctrl.openBlockEditor(env.p1);
    const note = ctrl.getStore().getAllAnnotations()[0];
    ctrl.getStore().updateComment(note.id, '看这张图');
    const editorPop = env.body.querySelector('[data-ag-annot-editor="1"]');
    const fileInput = editorPop.querySelector('.ag-annot-file-input');
    fileInput.files = [{ name: 'shot.png', type: 'image/png', size: 2048 }];
    fileInput.dispatchEvent({ type: 'change', target: fileInput, stopPropagation() {} });

    // 1. 首次发送被原生按钮静默拦截（附件已挂载进原生输入框）
    assert.equal(ctrl.triggerSendWithAnnotations(), true);
    await new Promise((r) => setTimeout(r, 560));
    assert.equal(attachChangeCount, 1, '首次发送应只挂载 1 次附件');
    assert.deepEqual(attachedNames, ['shot.png']);

    // 2. 用户修改批注文字后重试，原生输入框不得重复挂载同一张图片
    ctrl.getStore().updateComment(note.id, '看这张图（补充一句）');
    env.setBlockNativeSubmit(false);
    assert.equal(ctrl.triggerSendWithAnnotations(), true);
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(attachChangeCount, 1, '修改文字后重试绝不可再次挂载已传过的同一张图片');
    assert.deepEqual(attachedNames, ['shot.png']);
    assert.equal(env.submittedTexts.length, 1);
    assert.equal(ctrl.getStore().getReadyAnnotations().length, 0);
  } finally {
    if (prevDT === undefined) delete globalThis.DataTransfer;
    else globalThis.DataTransfer = prevDT;
    ctrl?.cleanup();
    env.restore();
  }
});

test('守卫：getUiTheme 默认 mix 解析为 sky，setUiTheme 实时同步四端节点且 destroy 清理根节点属性', () => {
  const env = createAnnotatorDomEnv({ convId: 'conv-annot-theme-sync' });
  let ctrl = null;
  try {
    ctrl = createDesktopAnnotatorController({
      detectDarkTheme: () => false,
      getLang: () => 'zh',
      getUiTheme: () => 'mix',
      isEnabled: true,
      storeFactory: () =>
        createAnnotationStore({
          readStorage: (k) => env.storageMap.get(k) ?? null,
          writeStorage: (k, v) => env.storageMap.set(k, v),
          removeStorage: (k) => env.storageMap.delete(k),
        }),
    });
    ctrl.start();

    const editorHost = env.body.querySelector('[data-ag-annot-editor="1"]');
    const overlayHost = env.body.querySelector('[data-ag-annot-overlay="1"]');
    const ovRoot = overlayHost?.shadowRoot?.querySelector('.ov-root');
    assert.ok(editorHost);
    assert.ok(ovRoot);

    const docEl = env.fakeDocument.documentElement;
    assert.equal(docEl.getAttribute('data-ag-annot-theme'), 'sky');
    assert.equal(editorHost.getAttribute('data-theme'), 'sky');
    assert.equal(ovRoot.getAttribute('data-theme'), 'sky');

    // 创建一条批注并按 Esc 收起编辑窗以触发 .slot-root 渲染
    ctrl.openBlockEditor(env.p1);
    const note = ctrl.getStore().getAllAnnotations()[0];
    ctrl.getStore().updateComment(note.id, '主题切换测试批注');
    env.fakeDocument.dispatchEvent({
      type: 'keydown',
      key: 'Escape',
      target: env.body,
      preventDefault() {},
      stopPropagation() {},
    });
    const slotHost = env.p1.nextSibling;
    assert.equal(slotHost?.getAttribute?.('data-ag-annot-slot'), '1');
    const slotRoot = slotHost?.shadowRoot?.querySelector('.slot-root');
    assert.ok(slotRoot);
    assert.equal(slotRoot.getAttribute('data-theme'), 'sky');

    for (const theme of ['apollo', 'mint', 'sky', 'glass']) {
      ctrl.setUiTheme(theme);
      assert.equal(docEl.getAttribute('data-ag-annot-theme'), theme);
      assert.equal(editorHost.getAttribute('data-theme'), theme);
      assert.equal(ovRoot.getAttribute('data-theme'), theme);
      assert.equal(slotRoot.getAttribute('data-theme'), theme);
    }

    ctrl.destroy();
    assert.equal(docEl.getAttribute('data-ag-annot-theme'), null);
    ctrl = null;
  } finally {
    ctrl?.cleanup();
    env.restore();
  }
});

test('批注编辑卡发送方式按钮为自定义 button，点击弹出主题化浮层并支持切换 quoteMode', () => {
  const env = createAnnotatorDomEnv({ convId: 'conv-annot-custom-mode-menu' });
  let ctrl = null;
  try {
    ctrl = createDesktopAnnotatorController({
      detectDarkTheme: () => false,
      getLang: () => 'zh',
      getUiTheme: () => 'apollo',
      isEnabled: true,
      storeFactory: () =>
        createAnnotationStore({
          readStorage: (k) => env.storageMap.get(k) ?? null,
          writeStorage: (k, v) => env.storageMap.set(k, v),
          removeStorage: (k) => env.storageMap.delete(k),
        }),
    });
    ctrl.start();

    ctrl.openBlockEditor(env.p1);
    const editorPop = env.body.querySelector('[data-ag-annot-editor="1"]');
    const ovHost = env.body.querySelector('[data-ag-annot-overlay="1"]');
    const modeBtn = editorPop.querySelector('[data-action="note-quote-mode"]');
    assert.ok(modeBtn, '编辑卡内应存在 [data-action="note-quote-mode"] 按钮');
    assert.equal(modeBtn.tagName, 'BUTTON', '发送方式触发器必须为 <button>，不得为原生 <select>');
    assert.equal(modeBtn.textContent.trim(), '精简定位');

    modeBtn.click();
    const popover = ovHost.shadowRoot.querySelector('.note-mode-popover');
    assert.ok(popover, 'overlayShadow 内应存在 .note-mode-popover');
    assert.equal(popover.classList.contains('is-open'), true, '点击按钮后 .note-mode-popover 应展开 is-open');
    assert.equal(modeBtn.getAttribute('aria-expanded'), 'true');
    const opts = popover.querySelectorAll('[data-note-mode-opt]');
    assert.equal(opts.length, 3, '浮层菜单应包含 3 个发送方式选项');

    const fullOpt = popover.querySelector('[data-note-mode-opt="full"]');
    assert.ok(fullOpt, '浮层菜单应包含 [data-note-mode-opt="full"] 选项');
    fullOpt.click();

    const note = ctrl.getStore().getAllAnnotations()[0];
    assert.equal(note.quoteMode, 'full', '点击完整原文选项后应将批注 quoteMode 设为 full');
    assert.equal(modeBtn.getAttribute('data-mode'), 'full');
    assert.equal(modeBtn.textContent.trim(), '完整原文', '切换后按钮文字应更新为 完整原文');
    assert.equal(popover.classList.contains('is-open'), false, '选中选项后应自动收起浮层菜单');
    assert.equal(modeBtn.getAttribute('aria-expanded'), 'false');

    // 再次点击打开后，按 Escape 收起菜单（不关闭编辑卡）
    modeBtn.click();
    assert.equal(popover.classList.contains('is-open'), true);
    env.fakeDocument.dispatchEvent({
      type: 'keydown',
      key: 'Escape',
      target: env.body,
      preventDefault() {},
      stopPropagation() {},
    });
    assert.equal(popover.classList.contains('is-open'), false, '按 Escape 应收起浮层菜单');
    assert.equal(editorPop.classList.contains('is-open'), true, '按 Escape 仅收起下拉浮层，不应误关编辑卡');
  } finally {
    ctrl?.cleanup();
    env.restore();
  }
});

test('回归：点击 close-editor 关闭右侧批注框时 .dock-wrap 立刻按恢复后的 composer 同步坐标，且 ResizeObserver 回调会更新位置', () => {
  const env = createAnnotatorDomEnv({ convId: 'conv-annot-dock-sync' });
  const prevResizeObserver = globalThis.ResizeObserver;
  const observerRecords = [];
  class FakeResizeObserver {
    constructor(cb) {
      this.cb = cb;
      this.targets = new Set();
      this.disconnected = false;
      observerRecords.push(this);
    }
    observe(target) {
      this.targets.add(target);
    }
    disconnect() {
      this.disconnected = true;
      this.targets.clear();
    }
  }
  globalThis.ResizeObserver = FakeResizeObserver;

  let ctrl = null;
  try {
    const composerEl = env.textarea.parentElement;
    let customComposerRect = null;
    env.convView.getBoundingClientRect = () => ({ left: 0, right: 1200, top: 0, bottom: 800, width: 1200, height: 800 });
    composerEl.getBoundingClientRect = () => {
      if (customComposerRect) return customComposerRect;
      const shifted = env.convView.getAttribute('data-ag-annot-pane-shifted') === '1';
      return shifted
        ? { left: 80, right: 640, top: 680, bottom: 760, width: 560, height: 80 }
        : { left: 260, right: 940, top: 680, bottom: 760, width: 680, height: 80 };
    };

    ctrl = createDesktopAnnotatorController({
      detectDarkTheme: () => false,
      getLang: () => 'zh',
      isEnabled: true,
      storeFactory: () =>
        createAnnotationStore({
          readStorage: (k) => env.storageMap.get(k) ?? null,
          writeStorage: (k, v) => env.storageMap.set(k, v),
          removeStorage: (k) => env.storageMap.delete(k),
        }),
    });
    ctrl.start();

    // 打开批注框并输入一条有效批注，使 .dock-wrap 打开并位于缩窄态位置
    ctrl.openBlockEditor(env.p1);
    const editorPop = env.body.querySelector('[data-ag-annot-editor="1"]');
    const ta = editorPop.querySelector('.ag-annot-pop-ta');
    assert.ok(ta, 'editorPop 内应存在 .ag-annot-pop-ta');
    ta.value = '定位延迟回归验证';
    ta.dispatchEvent({ type: 'input', target: ta, stopPropagation() {} });

    const ovHost = env.body.querySelector('[data-ag-annot-overlay="1"]');
    const dockWrap = ovHost.shadowRoot.querySelector('.dock-wrap');
    assert.equal(dockWrap.classList.contains('is-open'), true);
    assert.equal(env.convView.getAttribute('data-ag-annot-pane-shifted'), '1');
    assert.equal(dockWrap.style.left, '80px');
    assert.equal(dockWrap.style.width, '560px');

    // 点击 close-editor 关闭批注框，.dock-wrap 必须同步立刻按恢复后的 composer 更新 left 与 width
    const closeBtn = editorPop.querySelector('[data-action="close-editor"]');
    assert.ok(closeBtn, 'editorPop 内应存在 [data-action="close-editor"]');
    closeBtn.click();

    assert.equal(env.convView.getAttribute('data-ag-annot-pane-shifted'), null);
    assert.equal(dockWrap.style.left, '260px', '关闭批注框后 .dock-wrap 应立刻同步恢复后的 left');
    assert.equal(dockWrap.style.width, '680px', '关闭批注框后 .dock-wrap 应立刻同步恢复后的 width');

    // 验证 ResizeObserver 已监听 composer 并会在回调触发时即时更新 .dock-wrap 位置
    const activeObserver = [...observerRecords].reverse().find((o) => !o.disconnected);
    assert.ok(activeObserver, '应挂载有效的 ResizeObserver');
    assert.equal(activeObserver.targets.has(composerEl), true, 'ResizeObserver 应监听 composer 容器');

    customComposerRect = { left: 320, right: 920, top: 680, bottom: 760, width: 600, height: 80 };
    activeObserver.cb([]);
    assert.equal(dockWrap.style.left, '320px', 'ResizeObserver 回调应同步更新 .dock-wrap left');
    assert.equal(dockWrap.style.width, '600px', 'ResizeObserver 回调应同步更新 .dock-wrap width');
  } finally {
    ctrl?.cleanup();
    if (prevResizeObserver === undefined) delete globalThis.ResizeObserver;
    else globalThis.ResizeObserver = prevResizeObserver;
    env.restore();
  }
});

test('回归：紧凑型嵌套列表父 li 可单独悬停高亮与点击批注，不吞并子列表且多层子项各自独立', () => {
  const env = createAnnotatorDomEnv({ convId: 'conv-compact-nested-li' });
  const prevCreateRange = env.fakeDocument.createRange;
  const textNodeRects = new WeakMap();
  let ctrl = null;
  try {
    const makeText = (val, rect) => {
      const node = { nodeType: 3, nodeValue: val, textContent: val, parentElement: null };
      if (rect) textNodeRects.set(node, rect);
      return node;
    };
    const attachMixedNodes = (el, nodes) => {
      el.childNodes = [];
      for (const n of nodes) {
        if (n.nodeType === 1) {
          el.appendChild(n);
        } else {
          n.parentElement = el;
          el.childNodes.push(n);
        }
      }
    };
    const clickEl = (target, x, y) => {
      env.fakeDocument.dispatchEvent({
        type: 'pointerdown',
        button: 0,
        clientX: x,
        clientY: y,
        target,
        preventDefault() {},
        stopPropagation() {},
        composedPath: () => [target],
      });
      env.fakeDocument.dispatchEvent({
        type: 'click',
        clientX: x,
        clientY: y,
        target,
        shiftKey: false,
        preventDefault() {},
        stopPropagation() {},
      });
    };
    const closeEditorWithEsc = () => {
      env.fakeDocument.dispatchEvent({
        type: 'keydown',
        key: 'Escape',
        target: env.body,
        preventDefault() {},
        stopPropagation() {},
      });
    };

    env.fakeDocument.createRange = () => {
      let current = null;
      return {
        selectNodeContents(node) {
          current = node;
        },
        getClientRects() {
          const r = current ? textNodeRects.get(current) : null;
          return r ? [r] : [];
        },
        getBoundingClientRect() {
          return (current && textNodeRects.get(current)) || { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
        },
      };
    };

    env.convView.getBoundingClientRect = () => ({ left: 0, right: 1200, top: 0, bottom: 900, width: 1200, height: 900 });
    env.sendBtn.getBoundingClientRect = () => ({ left: 860, right: 900, top: 820, bottom: 860, width: 40, height: 40 });

    const rootUl = new env.FakeEl('ul');
    const parentLi = new env.FakeEl('li');
    const strong = new env.FakeEl('strong');
    strong.textContent = '推荐方案：方案 A';
    strong.getBoundingClientRect = () => ({ left: 160, right: 320, top: 200, bottom: 224, width: 160, height: 24 });

    const parentTailText = makeText(' 正文说明...', { left: 322, right: 420, top: 200, bottom: 224, width: 98, height: 24 });

    const subUl = new env.FakeEl('ul');
    subUl.getBoundingClientRect = () => ({ left: 190, right: 620, top: 234, bottom: 390, width: 430, height: 156 });

    const childLi1 = new env.FakeEl('li');
    childLi1.textContent = '子项一';
    childLi1.getBoundingClientRect = () => ({ left: 190, right: 620, top: 234, bottom: 266, width: 430, height: 32 });

    const childLi2 = new env.FakeEl('li');
    const childLi2Text = makeText('子项二', { left: 190, right: 260, top: 274, bottom: 300, width: 70, height: 26 });
    const subSubUl = new env.FakeEl('ul');
    subSubUl.getBoundingClientRect = () => ({ left: 220, right: 620, top: 310, bottom: 380, width: 400, height: 70 });
    const grandChildLi = new env.FakeEl('li');
    grandChildLi.textContent = '三级子项';
    grandChildLi.getBoundingClientRect = () => ({ left: 220, right: 620, top: 310, bottom: 344, width: 400, height: 34 });
    subSubUl.appendChild(grandChildLi);
    attachMixedNodes(childLi2, [childLi2Text, subSubUl]);
    childLi2.getBoundingClientRect = () => ({ left: 190, right: 620, top: 274, bottom: 380, width: 430, height: 106 });

    subUl.appendChild(childLi1);
    subUl.appendChild(childLi2);
    attachMixedNodes(parentLi, [strong, parentTailText, subUl]);
    parentLi.getBoundingClientRect = () => ({ left: 140, right: 620, top: 200, bottom: 390, width: 480, height: 190 });
    rootUl.appendChild(parentLi);
    env.resp.appendChild(rootUl);

    ctrl = createDesktopAnnotatorController({
      detectDarkTheme: () => false,
      getLang: () => 'zh',
      isEnabled: true,
      storeFactory: () =>
        createAnnotationStore({
          readStorage: (k) => env.storageMap.get(k) ?? null,
          writeStorage: (k, v) => env.storageMap.set(k, v),
          removeStorage: (k) => env.storageMap.delete(k),
        }),
    });
    ctrl.start();

    const styleEl = env.head.querySelector('[data-ag-annot-style="1"]');
    assert.ok(styleEl?.textContent?.includes(':not([data-ag-annot-composite="1"])'), '宿主高亮样式必须排除复合容器本体');

    const ovHost = env.body.querySelector('[data-ag-annot-overlay="1"]');
    const hlHover = ovHost.shadowRoot.querySelector('.composite-hl-hover');
    const hlActive = ovHost.shadowRoot.querySelector('.composite-hl-active');

    // 悬停父 li 自身 <strong> 区域：高亮浮层仅覆盖父正文，不覆盖子 ul
    env.fakeDocument.dispatchEvent({ type: 'mousemove', clientX: 200, clientY: 212, target: strong, buttons: 0 });
    assert.equal(parentLi.getAttribute('data-ag-annot-composite'), '1');
    assert.equal(parentLi.getAttribute('data-ag-annot-hover'), '1');
    assert.equal(hlHover.classList.contains('is-open'), true);
    const hoverTop = parseInt(hlHover.style.top, 10);
    const hoverHeight = parseInt(hlHover.style.height, 10);
    assert.ok(hoverTop + hoverHeight <= 234, `父 li 悬停高亮底部 ${hoverTop + hoverHeight} 不得越过子 ul 顶部 234`);

    // 切到子项一会立即切换悬停，不再高亮父 li
    env.fakeDocument.dispatchEvent({ type: 'mousemove', clientX: 240, clientY: 250, target: childLi1, buttons: 0 });
    assert.equal(parentLi.getAttribute('data-ag-annot-hover'), null);
    assert.equal(childLi1.getAttribute('data-ag-annot-hover'), '1');

    // 先按 Esc 清除当前悬停，再验证移入子 ul 或父 li 下方子列表纵坐标范围均不会误高亮父 li
    closeEditorWithEsc();
    assert.equal(childLi1.getAttribute('data-ag-annot-hover'), null);
    env.fakeDocument.dispatchEvent({ type: 'mousemove', clientX: 300, clientY: 320, target: subUl, buttons: 0 });
    assert.equal(parentLi.getAttribute('data-ag-annot-hover'), null);
    assert.equal(hlHover.classList.contains('is-open'), false);
    env.fakeDocument.dispatchEvent({ type: 'mousemove', clientX: 150, clientY: 320, target: parentLi, buttons: 0 });
    assert.equal(parentLi.getAttribute('data-ag-annot-hover'), null);

    // 点击父 li 的 <strong>：弹出批注，quote 仅含自身正文
    clickEl(strong, 200, 212);
    const parentNote = ctrl.getStore().getAllAnnotations()[0];
    assert.ok(parentNote, '点击紧凑父 li 正文必须能创建批注');
    assert.equal(parentNote.quote, '推荐方案：方案 A 正文说明...');
    assert.equal(hlActive.classList.contains('is-open'), true);
    const activeTop = parseInt(hlActive.style.top, 10);
    const activeHeight = parseInt(hlActive.style.height, 10);
    assert.ok(activeTop + activeHeight <= 234, `父 li 编辑高亮底部 ${activeTop + activeHeight} 不得越过子 ul 顶部 234`);
    ctrl.getStore().updateComment(parentNote.id, '父项批注');
    closeEditorWithEsc();

    // 槽位必须紧贴父正文下方、严格位于子 ul 之前
    const parentSlot = parentLi.children.find((c) => c.getAttribute?.('data-ag-annot-slot') === '1');
    assert.ok(parentSlot, '父 li 应挂载行内批注槽位');
    assert.equal(parentSlot.nextSibling, subUl, '父 li 的批注槽位必须位于子 ul 之前');
    const parentKeyBefore = ctrl.getStore().getById(parentNote.id).blockKey;
    for (let i = 0; i < 3; i += 1) {
      ctrl.setEnabled(true);
      assert.equal(
        parentLi.children.find((c) => c.getAttribute?.('data-ag-annot-slot') === '1'),
        parentSlot,
        '多次刷新后父 li 槽位节点应稳定不重建'
      );
      assert.equal(ctrl.getStore().getById(parentNote.id).blockKey, parentKeyBefore, '父 li blockKey 不可漂移');
    }

    // 子项一、子项二（复合父 li）、三级子项均可独立点击批注
    clickEl(childLi1, 240, 250);
    const nChild1 = ctrl.getStore().getAllAnnotations().find((n) => n.quote === '子项一');
    assert.ok(nChild1, '子项一应可独立批注');
    ctrl.getStore().updateComment(nChild1.id, '子项一批注');
    closeEditorWithEsc();

    clickEl(childLi2, 220, 286);
    const nChild2 = ctrl.getStore().getAllAnnotations().find((n) => n.quote === '子项二');
    assert.ok(nChild2, '二级复合父 li 子项二应可独立批注且不吞并三级子项');
    ctrl.getStore().updateComment(nChild2.id, '子项二批注');
    closeEditorWithEsc();
    const child2Slot = childLi2.children.find((c) => c.getAttribute?.('data-ag-annot-slot') === '1');
    assert.ok(child2Slot && child2Slot.nextSibling === subSubUl, '二级复合 li 槽位应位于三级子 ul 之前');

    clickEl(grandChildLi, 260, 326);
    const nGrand = ctrl.getStore().getAllAnnotations().find((n) => n.quote === '三级子项');
    assert.ok(nGrand, '三级子项应可独立批注');
    ctrl.getStore().updateComment(nGrand.id, '三级子项批注');
    closeEditorWithEsc();

    assert.equal(ctrl.getStore().getReadyAnnotations().length, 4);
  } finally {
    ctrl?.cleanup();
    env.fakeDocument.createRange = prevCreateRange;
    env.restore();
  }
});

test('回归：宽松嵌套列表、混合列表与带代码块列表项各自独立点击批注且互不吞并', () => {
  const env = createAnnotatorDomEnv({ convId: 'conv-loose-mixed-li' });
  let ctrl = null;
  try {
    const makeText = (val) => ({ nodeType: 3, nodeValue: val, textContent: val, parentElement: null });
    const attachMixedNodes = (el, nodes) => {
      el.childNodes = [];
      for (const n of nodes) {
        if (n.nodeType === 1) el.appendChild(n);
        else {
          n.parentElement = el;
          el.childNodes.push(n);
        }
      }
    };
    const clickEl = (target, x = 220, y = 220) => {
      env.fakeDocument.dispatchEvent({
        type: 'pointerdown',
        button: 0,
        clientX: x,
        clientY: y,
        target,
        preventDefault() {},
        stopPropagation() {},
        composedPath: () => [target],
      });
      env.fakeDocument.dispatchEvent({
        type: 'click',
        clientX: x,
        clientY: y,
        target,
        shiftKey: false,
        preventDefault() {},
        stopPropagation() {},
      });
    };

    env.convView.getBoundingClientRect = () => ({ left: 0, right: 1200, top: 0, bottom: 900, width: 1200, height: 900 });
    env.sendBtn.getBoundingClientRect = () => ({ left: 860, right: 900, top: 820, bottom: 860, width: 40, height: 40 });

    const ul = new env.FakeEl('ul');

    // 1. 宽松嵌套列表：<li><p><strong>宽松推荐：</strong>正文</p><ul><li>宽松子项</li></ul></li>
    const looseLi = new env.FakeEl('li');
    const looseP = new env.FakeEl('p');
    const looseStrong = new env.FakeEl('strong');
    looseStrong.textContent = '宽松推荐：';
    attachMixedNodes(looseP, [looseStrong, makeText('正文')]);
    const looseSubUl = new env.FakeEl('ul');
    const looseChildLi = new env.FakeEl('li');
    looseChildLi.textContent = '宽松子项';
    looseSubUl.appendChild(looseChildLi);
    looseLi.appendChild(looseP);
    looseLi.appendChild(looseSubUl);

    // 2. 混合列表：<li>直接引导语<p>补充段落</p><ul><li>混合子项</li></ul></li>
    const mixedLi = new env.FakeEl('li');
    const mixedP = new env.FakeEl('p');
    mixedP.textContent = '补充段落';
    const mixedSubUl = new env.FakeEl('ul');
    const mixedChildLi = new env.FakeEl('li');
    mixedChildLi.textContent = '混合子项';
    mixedSubUl.appendChild(mixedChildLi);
    attachMixedNodes(mixedLi, [makeText('直接引导语'), mixedP, mixedSubUl]);

    // 3. 带代码块列表项：<li>先执行检查：<pre><code>npm test</code></pre></li>
    const codeLi = new env.FakeEl('li');
    const pre = new env.FakeEl('pre');
    const code = new env.FakeEl('code');
    code.textContent = 'npm test';
    pre.appendChild(code);
    attachMixedNodes(codeLi, [makeText('先执行检查：'), pre]);

    ul.appendChild(looseLi);
    ul.appendChild(mixedLi);
    ul.appendChild(codeLi);
    env.resp.appendChild(ul);

    ctrl = createDesktopAnnotatorController({
      detectDarkTheme: () => false,
      getLang: () => 'zh',
      isEnabled: true,
      storeFactory: () =>
        createAnnotationStore({
          readStorage: (k) => env.storageMap.get(k) ?? null,
          writeStorage: (k, v) => env.storageMap.set(k, v),
          removeStorage: (k) => env.storageMap.delete(k),
        }),
    });
    ctrl.start();

    // 宽松嵌套列表：父 li 自身无文本不重复成块，<p> 与子 li 各自独立
    clickEl(looseP);
    const nLooseP = ctrl.getStore().getAllAnnotations().find((n) => n.quote === '宽松推荐：正文');
    assert.ok(nLooseP, '宽松嵌套列表的 <p> 应独立成块可批注');
    ctrl.getStore().updateComment(nLooseP.id, '宽松段批注');
    assert.equal(looseLi.getAttribute('data-ag-annot-composite'), null, '宽松嵌套父 li 不应作为复合块成块');

    clickEl(looseChildLi);
    assert.ok(ctrl.getStore().getAllAnnotations().find((n) => n.quote === '宽松子项'));

    // 混合列表：直接引导语、补充段落、混合子项全部可独立批注
    clickEl(mixedLi);
    const nMixedLead = ctrl.getStore().getAllAnnotations().find((n) => n.quote === '直接引导语');
    assert.ok(nMixedLead, '混合列表父 li 直接文本应独立可批注且不吞并 <p> 和 <ul>');
    ctrl.getStore().updateComment(nMixedLead.id, '引导语批注');

    clickEl(mixedP);
    const nMixedP = ctrl.getStore().getAllAnnotations().find((n) => n.quote === '补充段落');
    assert.ok(nMixedP, '混合列表内的 <p> 应独立可批注');
    ctrl.getStore().updateComment(nMixedP.id, '补充段批注');

    clickEl(mixedChildLi);
    assert.ok(ctrl.getStore().getAllAnnotations().find((n) => n.quote === '混合子项'));

    // 带代码块列表项：说明文本与 <pre> 各自独立批注
    clickEl(codeLi);
    const nCodeLead = ctrl.getStore().getAllAnnotations().find((n) => n.quote === '先执行检查：');
    assert.ok(nCodeLead, '带代码块的 li 文本应独立可批注且不吞并 <pre>');
    ctrl.getStore().updateComment(nCodeLead.id, '说明批注');

    clickEl(pre);
    const nPre = ctrl.getStore().getAllAnnotations().find((n) => n.quote === 'npm test');
    assert.ok(nPre, '列表项内的 <pre> 代码块应独立可批注');
    ctrl.getStore().updateComment(nPre.id, '命令批注');

    // 验证复合 li 的槽位均位于第一个子块之前
    env.fakeDocument.dispatchEvent({ type: 'keydown', key: 'Escape', target: env.body, preventDefault() {}, stopPropagation() {} });
    const mixedSlot = mixedLi.children.find((c) => c.getAttribute?.('data-ag-annot-slot') === '1');
    assert.ok(mixedSlot && mixedSlot.nextSibling === mixedP, '混合 li 槽位应位于 <p> 之前');
    const codeSlot = codeLi.children.find((c) => c.getAttribute?.('data-ag-annot-slot') === '1');
    assert.ok(codeSlot && codeSlot.nextSibling === pre, '带代码块 li 槽位应位于 <pre> 之前');
  } finally {
    ctrl?.cleanup();
    env.restore();
  }
});

test('回归：BLOCKQUOTE 纯文本、纯子块、混合子块与嵌套引用全覆盖，且 cleanup 彻底清理标记与浮层', () => {
  const env = createAnnotatorDomEnv({ convId: 'conv-blockquote-composite' });
  let ctrl = null;
  try {
    const makeText = (val) => ({ nodeType: 3, nodeValue: val, textContent: val, parentElement: null });
    const attachMixedNodes = (el, nodes) => {
      el.childNodes = [];
      for (const n of nodes) {
        if (n.nodeType === 1) el.appendChild(n);
        else {
          n.parentElement = el;
          el.childNodes.push(n);
        }
      }
    };
    const clickEl = (target, x = 220, y = 212) => {
      env.fakeDocument.dispatchEvent({
        type: 'pointerdown',
        button: 0,
        clientX: x,
        clientY: y,
        target,
        preventDefault() {},
        stopPropagation() {},
        composedPath: () => [target],
      });
      env.fakeDocument.dispatchEvent({
        type: 'click',
        clientX: x,
        clientY: y,
        target,
        shiftKey: false,
        preventDefault() {},
        stopPropagation() {},
      });
    };

    env.convView.getBoundingClientRect = () => ({ left: 0, right: 1200, top: 0, bottom: 900, width: 1200, height: 900 });
    env.sendBtn.getBoundingClientRect = () => ({ left: 860, right: 900, top: 820, bottom: 860, width: 40, height: 40 });

    // 1. 纯直接文本 blockquote
    const plainBq = new env.FakeEl('blockquote');
    plainBq.textContent = '纯文本引用';

    // 2. 纯子块 blockquote（<p>）
    const pOnlyBq = new env.FakeEl('blockquote');
    const bqP1 = new env.FakeEl('p');
    bqP1.textContent = '引用段1';
    const bqP2 = new env.FakeEl('p');
    bqP2.textContent = '引用段2';
    pOnlyBq.appendChild(bqP1);
    pOnlyBq.appendChild(bqP2);

    // 3. 纯子块 blockquote（<h3> + <pre>）
    const hPreBq = new env.FakeEl('blockquote');
    const bqH3 = new env.FakeEl('h3');
    bqH3.textContent = '引用标题';
    const bqPre = new env.FakeEl('pre');
    bqPre.textContent = 'console.log(1)';
    hPreBq.appendChild(bqH3);
    hPreBq.appendChild(bqPre);

    // 4. 混合 blockquote：<strong>注意：</strong>直接前导语<ul><li>引用子项</li></ul>
    const mixedBq = new env.FakeEl('blockquote');
    const bqStrong = new env.FakeEl('strong');
    bqStrong.textContent = '注意：';
    bqStrong.getBoundingClientRect = () => ({ left: 160, right: 240, top: 200, bottom: 224, width: 80, height: 24 });
    const bqUl = new env.FakeEl('ul');
    bqUl.getBoundingClientRect = () => ({ left: 180, right: 600, top: 236, bottom: 280, width: 420, height: 44 });
    const bqLi = new env.FakeEl('li');
    bqLi.textContent = '引用子项';
    bqLi.getBoundingClientRect = () => ({ left: 180, right: 600, top: 236, bottom: 270, width: 420, height: 34 });
    bqUl.appendChild(bqLi);
    attachMixedNodes(mixedBq, [bqStrong, makeText('直接前导语'), bqUl]);
    mixedBq.getBoundingClientRect = () => ({ left: 140, right: 600, top: 200, bottom: 280, width: 460, height: 80 });

    // 5. 嵌套 blockquote：<blockquote>外层直接文字<blockquote><p>内层引用</p></blockquote></blockquote>
    const outerBq = new env.FakeEl('blockquote');
    const innerBq = new env.FakeEl('blockquote');
    const innerP = new env.FakeEl('p');
    innerP.textContent = '内层引用';
    innerBq.appendChild(innerP);
    attachMixedNodes(outerBq, [makeText('外层直接文字'), innerBq]);
    outerBq.getBoundingClientRect = () => ({ left: 140, right: 600, top: 300, bottom: 380, width: 460, height: 80 });
    innerBq.getBoundingClientRect = () => ({ left: 160, right: 600, top: 336, bottom: 376, width: 440, height: 40 });

    env.resp.appendChild(plainBq);
    env.resp.appendChild(pOnlyBq);
    env.resp.appendChild(hPreBq);
    env.resp.appendChild(mixedBq);
    env.resp.appendChild(outerBq);

    ctrl = createDesktopAnnotatorController({
      detectDarkTheme: () => false,
      getLang: () => 'zh',
      isEnabled: true,
      storeFactory: () =>
        createAnnotationStore({
          readStorage: (k) => env.storageMap.get(k) ?? null,
          writeStorage: (k, v) => env.storageMap.set(k, v),
          removeStorage: (k) => env.storageMap.delete(k),
        }),
    });
    ctrl.start();

    clickEl(plainBq);
    assert.ok(ctrl.getStore().getAllAnnotations().find((n) => n.quote === '纯文本引用'));

    clickEl(bqP1);
    assert.ok(ctrl.getStore().getAllAnnotations().find((n) => n.quote === '引用段1'));
    clickEl(bqP2);
    assert.ok(ctrl.getStore().getAllAnnotations().find((n) => n.quote === '引用段2'));

    clickEl(bqH3);
    assert.ok(ctrl.getStore().getAllAnnotations().find((n) => n.quote === '引用标题'));
    clickEl(bqPre);
    assert.ok(ctrl.getStore().getAllAnnotations().find((n) => n.quote === 'console.log(1)'));
    assert.equal(pOnlyBq.getAttribute('data-ag-annot-composite'), null);
    assert.equal(hPreBq.getAttribute('data-ag-annot-composite'), null);

    // 混合 blockquote：先收起上一个编辑浮窗，再验证前导语高亮不覆盖 ul，槽位在 ul 之前，子 li 独立
    env.fakeDocument.dispatchEvent({ type: 'keydown', key: 'Escape', target: env.body, preventDefault() {}, stopPropagation() {} });
    const ovHost = env.body.querySelector('[data-ag-annot-overlay="1"]');
    const hlHover = ovHost.shadowRoot.querySelector('.composite-hl-hover');
    env.fakeDocument.dispatchEvent({ type: 'mousemove', clientX: 200, clientY: 212, target: bqStrong, buttons: 0 });
    assert.equal(mixedBq.getAttribute('data-ag-annot-composite'), '1');
    assert.equal(hlHover.classList.contains('is-open'), true);
    assert.ok(parseInt(hlHover.style.top, 10) + parseInt(hlHover.style.height, 10) <= 236);

    clickEl(bqStrong);
    const nMixedBq = ctrl.getStore().getAllAnnotations().find((n) => n.quote === '注意：直接前导语');
    assert.ok(nMixedBq, '混合 blockquote 自身文本应独立可批注');
    ctrl.getStore().updateComment(nMixedBq.id, '引用前导语批注');

    clickEl(bqLi, 220, 250);
    assert.ok(ctrl.getStore().getAllAnnotations().find((n) => n.quote === '引用子项'));

    // 嵌套 blockquote：外层直接文字独立可批注且不吞并内层
    clickEl(outerBq, 200, 312);
    const nOuterBq = ctrl.getStore().getAllAnnotations().find((n) => n.quote === '外层直接文字');
    assert.ok(nOuterBq, '嵌套 blockquote 外层直接文字应独立可批注');
    ctrl.getStore().updateComment(nOuterBq.id, '外层引用批注');

    clickEl(innerP, 220, 350);
    assert.ok(ctrl.getStore().getAllAnnotations().find((n) => n.quote === '内层引用'));

    env.fakeDocument.dispatchEvent({ type: 'keydown', key: 'Escape', target: env.body, preventDefault() {}, stopPropagation() {} });
    const mixedBqSlot = mixedBq.children.find((c) => c.getAttribute?.('data-ag-annot-slot') === '1');
    assert.ok(mixedBqSlot && mixedBqSlot.nextSibling === bqUl, '混合 blockquote 槽位应位于子 ul 之前');
    const outerBqSlot = outerBq.children.find((c) => c.getAttribute?.('data-ag-annot-slot') === '1');
    assert.ok(outerBqSlot && outerBqSlot.nextSibling === innerBq, '嵌套 blockquote 槽位应位于内层 blockquote 之前');

    // 验证 cleanup 清理干净
    ctrl.cleanup();
    assert.equal(env.body.querySelectorAll('[data-ag-annot-composite="1"]').length, 0);
    assert.equal(env.body.querySelectorAll('[data-ag-annot-hover="1"]').length, 0);
    assert.equal(env.body.querySelectorAll('[data-ag-annot-active="1"]').length, 0);
    assert.equal(env.body.querySelectorAll('[data-ag-annot-marked="1"]').length, 0);
    assert.equal(env.body.querySelectorAll('[data-ag-annot-slot="1"]').length, 0);
  } finally {
    ctrl?.cleanup();
    env.restore();
  }
});
