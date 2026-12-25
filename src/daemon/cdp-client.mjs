/**
 * Event-driven CDP browser watcher, target injection, telemetry push, and cold-start self-healing.
 * Pure Node.js 22+ native WebSocket & fetch (zero external dependencies).
 */
import { execFileSync, spawn } from 'node:child_process';
import {
  APP_DESKTOP,
  findAppBundle,
  findMainProcess,
  findPidsListeningOnPort,
  hasDebugPortFlag,
  isPidDescendantOf,
  listProcessListeningPorts,
} from './apps.mjs';
import { acquireRelaunchLock, getRelaunchLockPath, releaseRelaunchLock } from './relaunch-lock.mjs';
import {
  buildInjectionPayload,
  classifyTarget,
  IGNORED_TARGET_TYPES,
  validateCdpWsUrl,
} from './targets.mjs';
import { createDesktopTelemetryCollector } from './telemetry.mjs';

const HTTP_TIMEOUT_MS = 1500;
const WS_CONNECT_TIMEOUT_MS = 2500;
const CDP_CALL_TIMEOUT_MS = 3000;
const RELAUNCH_COOLDOWN_MS = 30000;

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchLoopbackJson(port, endpoint) {
  const res = await fetch(`http://127.0.0.1:${port}${endpoint}`, {
    signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/**
 * Probe loopback ports owned by the target PID for a valid CDP `/json/version` endpoint.
 */
export async function probeAppCdpPort(pid) {
  const ports = listProcessListeningPorts(pid);
  for (const port of ports) {
    try {
      const info = await fetchLoopbackJson(port, '/json/version');
      const wsUrl = validateCdpWsUrl(info?.webSocketDebuggerUrl, port, '/devtools/browser/');
      if (wsUrl) return { port, browserWsUrl: wsUrl };
    } catch {}
  }
  return null;
}

export async function listCdpTargets(port) {
  try {
    const raw = await fetchLoopbackJson(port, '/json/list');
    if (!Array.isArray(raw)) return [];
    const valid = [];
    for (const t of raw) {
      if (!t || !t.id || IGNORED_TARGET_TYPES.has(t.type)) continue;
      const wsUrl = validateCdpWsUrl(t.webSocketDebuggerUrl, port, '/devtools/page/');
      if (!wsUrl) continue;
      if (!wsUrl.endsWith(`/${t.id}`)) continue;
      valid.push({ ...t, webSocketDebuggerUrl: wsUrl, debugPort: port });
    }
    return valid;
  } catch {
    return [];
  }
}

function openWebSocket(wsUrl, timeoutMs = WS_CONNECT_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        ws.close();
      } catch {}
      reject(new Error('WebSocket connection timeout'));
    }, timeoutMs);

    ws.addEventListener(
      'open',
      () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(ws);
      },
      { once: true }
    );
    ws.addEventListener(
      'error',
      (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(new Error(err?.message || 'WebSocket connection failed'));
      },
      { once: true }
    );
  });
}

class CdpSession {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    this.onMessage = (event) => {
      let msg;
      try {
        msg = JSON.parse(String(event.data));
      } catch {
        return;
      }
      if (msg.id && this.pending.has(msg.id)) {
        const entry = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        clearTimeout(entry.timer);
        if (msg.error) entry.reject(new Error(msg.error.message || 'CDP error'));
        else entry.resolve(msg.result);
      }
    };
    this.ws.addEventListener('message', this.onMessage);
  }

  call(method, params = {}, timeoutMs = CDP_CALL_TIMEOUT_MS) {
    return new Promise((resolve, reject) => {
      if (this.ws.readyState !== WebSocket.OPEN) {
        reject(new Error('WebSocket is not open'));
        return;
      }
      const id = this.nextId++;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method} timed out`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.ws.send(JSON.stringify({ id, method, params }));
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err);
      }
    });
  }

  close() {
    this.ws.removeEventListener('message', this.onMessage);
    for (const [, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.reject(new Error('CDP session closed'));
    }
    this.pending.clear();
    try {
      this.ws.close();
    } catch {}
  }
}

async function isTargetInjectedOnSession(session, expectedFingerprint) {
  const expr =
    `window.__agyPlusInstalled === true && window.__agyPlusDocument === document && ` +
    `window.__agyPlusFingerprint === ${JSON.stringify(expectedFingerprint)}`;
  try {
    const res = await session.call('Runtime.evaluate', { expression: expr, returnByValue: true });
    return res?.result?.value === true;
  } catch {
    return false;
  }
}

/**
 * Fingerprint check -> inject -> verify on a single classified CDP target.
 */
export async function ensureTargetInjected(target, classification, bundle) {
  const { overlay, fingerprint } = bundle;
  const ws = await openWebSocket(target.webSocketDebuggerUrl);
  const session = new CdpSession(ws);
  try {
    if (await isTargetInjectedOnSession(session, fingerprint)) {
      return { ok: true, alreadyInjected: true };
    }

    const payload = buildInjectionPayload(classification, overlay, { fingerprint });
    if (!payload) return { ok: false, skipped: true };

    await session.call('Page.enable').catch(() => {});
    await session.call('Page.addScriptToEvaluateOnNewDocument', { source: payload }).catch(() => {});

    const evalRes = await session.call('Runtime.evaluate', {
      expression: payload,
      awaitPromise: false,
    });
    if (evalRes?.exceptionDetails) {
      throw new Error(evalRes.exceptionDetails.text || 'Runtime.evaluate threw an exception');
    }

    const verified = await isTargetInjectedOnSession(session, fingerprint);
    return { ok: verified, alreadyInjected: false };
  } finally {
    session.close();
  }
}

async function waitForProcessExit(pid, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      execFileSync('/bin/kill', ['-0', String(pid)], { stdio: 'ignore' });
    } catch {
      return true;
    }
    await sleep(400);
  }
  return false;
}

/**
 * Gracefully quit an app started without a debug port and relaunch with --remote-debugging-port=0.
 * Uses the shared cold-start lock so companion plugins never double-restart the app.
 */
async function relaunchAppWithDebugPort(appCfg, pid) {
  const appPath = findAppBundle(appCfg);
  if (!appPath) return false;

  const lock = acquireRelaunchLock(getRelaunchLockPath(appCfg.id));
  if (!lock.acquired) {
    if (lock.error) {
      console.error(`[agy-plus] Failed to acquire relaunch lock: ${lock.error.message || lock.error}`);
    } else {
      console.error(`[agy-plus] Another daemon is relaunching ${appCfg.name}; waiting to share CDP port...`);
    }
    return false;
  }

  try {
    const currentProc = findMainProcess(appCfg);
    if (!currentProc || hasDebugPortFlag(currentProc) || currentProc.pid !== pid) {
      return false;
    }

    console.error(`[agy-plus] ${appCfg.name} launched without CDP flag; restarting with --remote-debugging-port=0...`);
    try {
      execFileSync('/usr/bin/osascript', ['-e', `tell application id "${appCfg.bundleId}" to quit`], {
        timeout: 8000,
        stdio: 'ignore',
      });
    } catch {}

    const exited = await waitForProcessExit(pid, 9000);
    if (!exited) {
      try {
        execFileSync('/bin/kill', ['-TERM', String(pid)], { stdio: 'ignore' });
      } catch {}
      await waitForProcessExit(pid, 4000);
    }

    const cleanEnv = { ...process.env };
    delete cleanEnv.ELECTRON_RUN_AS_NODE;

    spawn('/usr/bin/open', ['-a', appPath, '--args', '--remote-debugging-port=0'], {
      detached: true,
      stdio: 'ignore',
      env: cleanEnv,
    }).unref();

    return true;
  } finally {
    releaseRelaunchLock(lock);
  }
}

/**
 * Verify that the desktop UI origin's loopback port is owned by the Antigravity process tree.
 */
export function isTrustedDesktopUiOrigin(rawUrl, desktopMainPid, options = {}) {
  if (!rawUrl || !desktopMainPid) return false;
  let u;
  try {
    u = new URL(rawUrl);
  } catch {
    return false;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
  const host = u.hostname.toLowerCase();
  if (host !== '127.0.0.1' && host !== 'localhost' && host !== '::1' && host !== '[::1]') return false;
  const port = Number(u.port || (u.protocol === 'https:' ? 443 : 80));
  if (!Number.isInteger(port) || port <= 0 || port > 65535) return false;
  const pids = options.listeningPids ?? findPidsListeningOnPort(port);
  if (!pids.length) return false;
  return pids.some((pid) => isPidDescendantOf(pid, desktopMainPid, options.processTable ?? null));
}

/**
 * Push a read-only local quota, context, and API usage snapshot to a verified desktop target.
 */
export async function pushDesktopTelemetryToTarget(wsUrl, collector, { appMainPid = null, targetUrl = '' } = {}) {
  if (!wsUrl || !collector) return false;
  if (appMainPid && !isTrustedDesktopUiOrigin(targetUrl, appMainPid)) return false;
  let expectedOrigin = '';
  try {
    expectedOrigin = new URL(targetUrl).origin;
  } catch {
    return false;
  }
  const ws = await openWebSocket(wsUrl);
  const session = new CdpSession(ws);
  try {
    const originLit = JSON.stringify(expectedOrigin);
    const ctxRes = await session.call('Runtime.evaluate', {
      expression:
        `(location.origin === ${originLit} && typeof window.__agHudReadPageContext === "function") ` +
        `? JSON.stringify(window.__agHudReadPageContext()) : ""`,
      returnByValue: true,
    });
    const raw = ctxRes?.result?.value;
    if (typeof raw !== 'string' || !raw) return false;
    let pageCtx;
    try {
      pageCtx = JSON.parse(raw);
    } catch {
      return false;
    }
    if (
      !pageCtx?.hasComposer ||
      pageCtx.hudEnabled === false ||
      typeof pageCtx.docToken !== 'string' ||
      !pageCtx.docToken
    ) {
      return false;
    }
    const snapshot = await collector.collect({
      conversationId: pageCtx.conversationId ?? null,
      activeModelName: pageCtx.activeModelName ?? '',
      budgetUpdate: pageCtx.budgetUpdate ?? null,
    });
    await session.call('Runtime.evaluate', {
      expression:
        `(location.origin === ${originLit} && typeof window.__agHudUpdate === "function") ` +
        `&& window.__agHudUpdate(${JSON.stringify(snapshot)}, ${JSON.stringify(pageCtx.docToken)})`,
      awaitPromise: false,
    });
    return true;
  } finally {
    session.close();
  }
}

/**
 * Single scan and injection pass (never restarts the app).
 */
export async function injectAppOnce(appCfg, bundle) {
  const proc = findMainProcess(appCfg);
  if (!proc) return { app: appCfg.name, running: false, port: null, injected: 0 };

  const cdpInfo = await probeAppCdpPort(proc.pid);
  if (!cdpInfo) return { app: appCfg.name, running: true, port: null, injected: 0 };

  const targets = await listCdpTargets(cdpInfo.port);
  const collector = appCfg.id === APP_DESKTOP.id ? createDesktopTelemetryCollector() : null;
  let count = 0;

  for (const target of targets) {
    const cls = classifyTarget(target, appCfg);
    if (!cls) continue;
    try {
      const res = await ensureTargetInjected(target, cls, bundle);
      if (res.ok) {
        count += 1;
        if (collector && cls.kind === 'main') {
          await pushDesktopTelemetryToTarget(target.webSocketDebuggerUrl, collector, {
            appMainPid: proc.pid,
            targetUrl: target.url || '',
          }).catch(() => {});
        }
      }
    } catch {}
  }

  return { app: appCfg.name, running: true, port: cdpInfo.port, injected: count };
}

/**
 * Event-driven resident watcher for Antigravity Desktop.
 */
export class AppWatcher {
  constructor(appCfg, bundle) {
    this.appCfg = appCfg;
    this.bundle = bundle;
    this.stopped = false;
    this.lastRelaunch = 0;
    this.inFlight = new Set();
    this.injectedFingerprints = new Map();
    this.mainTargets = new Map();
    this.telemetry = appCfg.id === APP_DESKTOP.id ? createDesktopTelemetryCollector() : null;
    this.telemetrySyncing = false;
    this.activePort = null;
    this.activePid = null;
    this.browserWs = null;
    this.browserSession = null;
  }

  stop() {
    this.stopped = true;
    this.closeBrowserConnection();
  }

  closeBrowserConnection() {
    if (this.browserSession) {
      this.browserSession.close();
      this.browserSession = null;
    }
    this.browserWs = null;
    this.activePort = null;
    this.injectedFingerprints.clear();
    this.mainTargets.clear();
  }

  async syncDesktopTelemetry() {
    if (!this.telemetry || this.telemetrySyncing || this.mainTargets.size === 0 || this.stopped) return;
    this.telemetrySyncing = true;
    try {
      for (const [targetId, entry] of Array.from(this.mainTargets.entries())) {
        if (this.stopped) break;
        try {
          await pushDesktopTelemetryToTarget(entry.wsUrl, this.telemetry, {
            appMainPid: this.activePid,
            targetUrl: entry.url,
          });
        } catch {
          if (!this.injectedFingerprints.has(targetId)) {
            this.mainTargets.delete(targetId);
          }
        }
      }
    } finally {
      this.telemetrySyncing = false;
    }
  }

  async handleTarget(target) {
    if (!target || !target.id) return;
    const cls = classifyTarget(target, this.appCfg);
    if (!cls) {
      this.injectedFingerprints.delete(target.id);
      this.mainTargets.delete(target.id);
      return;
    }

    const expectedFp = this.bundle.fingerprint;
    if (this.injectedFingerprints.get(target.id) === expectedFp) {
      if (this.telemetry && cls.kind === 'main') {
        const wsUrl = validateCdpWsUrl(
          target.webSocketDebuggerUrl || `ws://127.0.0.1:${this.activePort}/devtools/page/${target.id}`,
          this.activePort,
          '/devtools/page/'
        );
        if (wsUrl && isTrustedDesktopUiOrigin(target.url || '', this.activePid)) {
          this.mainTargets.set(target.id, { wsUrl, url: target.url || '' });
          this.syncDesktopTelemetry().catch(() => {});
        } else {
          this.mainTargets.delete(target.id);
        }
      }
      return;
    }

    if (this.inFlight.has(target.id)) return;
    this.inFlight.add(target.id);

    try {
      const wsUrl = validateCdpWsUrl(
        target.webSocketDebuggerUrl || `ws://127.0.0.1:${this.activePort}/devtools/page/${target.id}`,
        this.activePort,
        '/devtools/page/'
      );
      if (!wsUrl) return;
      const normalizedTarget = { ...target, webSocketDebuggerUrl: wsUrl, debugPort: this.activePort };

      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          const res = await ensureTargetInjected(normalizedTarget, cls, this.bundle);
          if (res.ok) {
            this.injectedFingerprints.set(target.id, expectedFp);
            if (this.telemetry && cls.kind === 'main') {
              if (isTrustedDesktopUiOrigin(target.url || '', this.activePid)) {
                this.mainTargets.set(target.id, { wsUrl, url: target.url || '' });
                this.syncDesktopTelemetry().catch(() => {});
              } else {
                this.mainTargets.delete(target.id);
              }
            }
            return;
          }
          if (res.skipped) return;
        } catch {}
        if (attempt < 3) await sleep(attempt * 250);
      }
    } finally {
      this.inFlight.delete(target.id);
    }
  }

  async scanAllTargets() {
    if (!this.activePort) return;
    const targets = await listCdpTargets(this.activePort);
    const liveIds = new Set(targets.map((t) => t.id));
    for (const id of this.injectedFingerprints.keys()) {
      if (!liveIds.has(id)) {
        this.injectedFingerprints.delete(id);
        this.mainTargets.delete(id);
      }
    }
    await Promise.all(targets.map((t) => this.handleTarget(t)));
    if (this.telemetry) {
      await this.syncDesktopTelemetry();
    }
  }

  async attachBrowser(pid, cdpInfo) {
    this.activePid = pid;
    this.activePort = cdpInfo.port;
    const ws = await openWebSocket(cdpInfo.browserWsUrl);
    const session = new CdpSession(ws);
    this.browserWs = ws;
    this.browserSession = session;

    const onEvent = (event) => {
      let msg;
      try {
        msg = JSON.parse(String(event.data));
      } catch {
        return;
      }
      if (msg.method === 'Target.targetDestroyed') {
        const id = msg.params?.targetId;
        if (id) {
          this.injectedFingerprints.delete(id);
          this.mainTargets.delete(id);
        }
        return;
      }
      if (msg.method === 'Target.targetCreated' || msg.method === 'Target.targetInfoChanged') {
        const info = msg.params?.targetInfo;
        if (!info || !info.targetId || IGNORED_TARGET_TYPES.has(info.type)) return;
        this.handleTarget({
          id: info.targetId,
          type: info.type,
          title: info.title || '',
          url: info.url || '',
        }).catch(() => {});
      }
    };
    ws.addEventListener('message', onEvent);

    await session.call('Target.setDiscoverTargets', { discover: true });
    await this.scanAllTargets();

    await new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearInterval(watchdog);
        ws.removeEventListener('message', onEvent);
        resolve();
      };
      ws.addEventListener('close', finish, { once: true });
      ws.addEventListener('error', finish, { once: true });

      const watchdog = setInterval(() => {
        if (this.stopped || ws.readyState !== WebSocket.OPEN) {
          finish();
          return;
        }
        this.scanAllTargets().catch(() => {});
      }, 4000);
    });

    this.closeBrowserConnection();
  }

  async runLoop() {
    while (!this.stopped) {
      try {
        const proc = findMainProcess(this.appCfg);
        if (!proc) {
          await sleep(3000);
          continue;
        }

        if (!hasDebugPortFlag(proc)) {
          if (Date.now() - this.lastRelaunch > RELAUNCH_COOLDOWN_MS) {
            const relaunched = await relaunchAppWithDebugPort(this.appCfg, proc.pid);
            if (relaunched) {
              this.lastRelaunch = Date.now();
              await sleep(7000);
            } else {
              await sleep(5000);
            }
            continue;
          }
          await sleep(3000);
          continue;
        }

        const cdpInfo = await probeAppCdpPort(proc.pid);
        if (!cdpInfo) {
          await sleep(1500);
          continue;
        }

        await this.attachBrowser(proc.pid, cdpInfo);
      } catch (err) {
        console.error(`[agy-plus][${this.appCfg.name}] Watcher error: ${err?.message || err}`);
        this.closeBrowserConnection();
      }
      await sleep(2000);
    }
  }
}
