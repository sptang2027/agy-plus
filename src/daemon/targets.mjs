/**
 * CDP target allowlist filtering, loopback WebSocket URL validation, and injection payload wrapping.
 */
import { APP_DESKTOP } from './apps.mjs';

export const IGNORED_TARGET_TYPES = new Set([
  'worker',
  'service_worker',
  'shared_worker',
  'background_page',
]);

export function isLoopbackHost(hostname) {
  const h = String(hostname || '').toLowerCase();
  return h === '127.0.0.1' || h === 'localhost' || h === '::1' || h === '[::1]';
}

/**
 * Strictly validate a CDP WebSocket URL: loopback-only, exact expected port, valid path prefix.
 */
export function validateCdpWsUrl(rawUrl, expectedPort, expectedPathPrefix = '/devtools/') {
  if (typeof rawUrl !== 'string' || !rawUrl) return null;
  let u;
  try {
    u = new URL(rawUrl);
  } catch {
    return null;
  }
  if (u.protocol !== 'ws:') return null;
  if (u.username || u.password) return null;
  if (!isLoopbackHost(u.hostname)) return null;
  if (Number(u.port) !== Number(expectedPort)) return null;
  if (!u.pathname.startsWith(expectedPathPrefix)) return null;
  return u.toString();
}

/**
 * Check whether a target URL belongs to the Antigravity Desktop main window.
 */
export function isMainTargetUrl(rawURL, appCfg = APP_DESKTOP) {
  if (typeof rawURL !== 'string' || !rawURL) return false;
  if (appCfg && appCfg.id !== APP_DESKTOP.id) return false;
  const lower = rawURL.toLowerCase();

  // Desktop splash (data:text/html) or loopback http(s) UI
  if (lower.startsWith('data:text/html')) return true;
  let u;
  try {
    u = new URL(rawURL);
  } catch {
    return false;
  }
  if (u.username || u.password) return false;
  return (u.protocol === 'http:' || u.protocol === 'https:') && isLoopbackHost(u.hostname);
}

/**
 * Classify a CDP target against the Antigravity Desktop allowlist.
 * @returns {null | { kind: 'main' }}
 */
export function classifyTarget(target, appCfg = APP_DESKTOP) {
  if (!target || !target.id || IGNORED_TARGET_TYPES.has(target.type)) return null;
  if (target.type === 'page' && isMainTargetUrl(target.url, appCfg)) {
    return { kind: 'main' };
  }
  return null;
}

/**
 * Wrap the overlay bundle with the requested build fingerprint.
 */
export function buildInjectionPayload(classification, baseSource, options = {}) {
  if (!classification || classification.kind !== 'main') return '';
  const { fingerprint = '' } = options;
  return `window.__agyPlusRequestedFingerprint = ${JSON.stringify(fingerprint)};\n${baseSource}`;
}
