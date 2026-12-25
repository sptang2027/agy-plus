/**
 * macOS Antigravity Desktop application discovery, process inspection, and loopback port ownership helpers.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const APP_DESKTOP = Object.freeze({
  id: 'desktop',
  name: 'Antigravity',
  bundleName: 'Antigravity.app',
  bundleId: 'com.google.antigravity',
  exeRelPath: 'Contents/MacOS/Antigravity',
});

export const SUPPORTED_APPS = Object.freeze([APP_DESKTOP]);

/**
 * Locate the installed .app bundle (checks /Applications first, then ~/Applications).
 */
export function findAppBundle(appCfg = APP_DESKTOP, envOverride = null) {
  if (envOverride && fs.existsSync(envOverride)) return envOverride;
  const candidates = [
    path.join('/Applications', appCfg.bundleName),
    path.join(os.homedir(), 'Applications', appCfg.bundleName),
  ];
  for (const c of candidates) {
    try {
      if (fs.existsSync(c)) return c;
    } catch {}
  }
  return null;
}

/**
 * Parse `ps -eo pid,ppid,command` output.
 * @param {string} psOutput
 * @returns {Array<{ pid: number, ppid: number, command: string }>}
 */
export function parsePsOutput(psOutput) {
  const list = [];
  for (const raw of String(psOutput || '').split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const m = line.match(/^(\d+)\s+(\d+)\s+([\s\S]+)$/);
    if (!m) continue;
    list.push({
      pid: Number(m[1]),
      ppid: Number(m[2]),
      command: m[3],
    });
  }
  return list;
}

export function readProcessTable() {
  try {
    const out = execFileSync('/bin/ps', ['-eo', 'pid,ppid,command'], { encoding: 'utf8' });
    return parsePsOutput(out);
  } catch {
    return [];
  }
}

/**
 * Locate the main process record for the target App.
 */
export function findMainProcess(appCfg = APP_DESKTOP, processTable = null) {
  const table = processTable ?? readProcessTable();
  const exeMarker = `/${appCfg.bundleName}/${appCfg.exeRelPath}`;
  for (const proc of table) {
    const trimmed = String(proc.command || '').trimStart();
    const exeIdx = trimmed.indexOf(exeMarker);
    if (exeIdx < 0) continue;
    const afterExe = trimmed.slice(exeIdx + exeMarker.length);
    if (afterExe.length > 0 && !/^\s/.test(afterExe)) continue;
    const prefix = trimmed.slice(0, exeIdx);
    if (prefix && !prefix.startsWith('/')) continue;
    if (/\s+\//.test(prefix)) continue;
    if (/\s-[a-zA-Z]|\b(?:node|zsh|bash|sh|python\d*|osascript)\b/i.test(prefix)) continue;
    if (!trimmed.includes('Helper') && !trimmed.includes('--type=')) {
      return proc;
    }
  }
  return null;
}

/**
 * Check whether the main process command line includes --remote-debugging-port.
 */
export function hasDebugPortFlag(proc) {
  if (!proc || !proc.command) return false;
  return proc.command.includes('--remote-debugging-port');
}

/**
 * Parse lsof output to extract loopback TCP LISTEN ports.
 */
export function parseListeningPorts(lsofOutput) {
  const ports = new Set();
  for (const m of String(lsofOutput || '').matchAll(/(?:127\.0\.0\.1|\[::1\]):(\d+)\s+\(LISTEN\)/g)) {
    const p = Number(m[1]);
    if (p > 0 && p <= 65535) ports.add(p);
  }
  return Array.from(ports);
}

/**
 * List loopback TCP ports actively listened on by a given PID.
 */
export function listProcessListeningPorts(pid) {
  if (!pid) return [];
  try {
    const out = execFileSync('/usr/sbin/lsof', ['-nP', '-a', '-p', String(pid), '-iTCP', '-sTCP:LISTEN'], {
      encoding: 'utf8',
    });
    return parseListeningPorts(out);
  } catch {
    return [];
  }
}

/**
 * List PIDs listening on a given local TCP port.
 */
export function findPidsListeningOnPort(port) {
  if (!port || port <= 0 || port > 65535) return [];
  try {
    const out = execFileSync('/usr/sbin/lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-Fp'], {
      encoding: 'utf8',
    });
    const pids = [];
    for (const line of out.split('\n')) {
      if (line.startsWith('p')) {
        const pid = Number(line.slice(1));
        if (pid > 0) pids.push(pid);
      }
    }
    return pids;
  } catch {
    return [];
  }
}

/**
 * Verify whether childPid is within ancestorPid's process tree.
 */
export function isPidDescendantOf(childPid, ancestorPid, processTable = null) {
  if (!childPid || !ancestorPid) return false;
  if (childPid === ancestorPid) return true;
  const table = processTable ?? readProcessTable();
  const byPid = new Map(table.map((p) => [p.pid, p]));
  const visited = new Set();
  let cur = childPid;
  for (let depth = 0; depth < 32 && cur > 0 && !visited.has(cur); depth++) {
    if (cur === ancestorPid) return true;
    visited.add(cur);
    const info = byPid.get(cur);
    if (!info) break;
    cur = info.ppid;
  }
  return false;
}
