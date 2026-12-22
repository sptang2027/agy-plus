/**
 * 跨进程冷启动防重拉协调锁（与 agent-finder 共享同一锁协议），
 * 确保同时运行 AGY Plus 与 agent-finder 时绝不会并发重启同一款 App。
 *
 * 设计要点：
 * - 默认 TTL 为 45 秒（大于 osascript + 双段退出等待的 21 秒上限 + 启动缓冲）
 * - 回收过期/僵尸锁时通过原子目录互斥锁（`${lockPath}.reap`）二次校验，彻底消除 TOCTOU 竞态
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const DEFAULT_RELAUNCH_LOCK_TTL_MS = 45000;

export function getRelaunchLockPath(appId = 'desktop') {
  const safeId = String(appId || 'desktop').replace(/[^a-z0-9_-]/gi, '').toLowerCase() || 'desktop';
  return path.join(os.tmpdir(), `antigravity-cdp-relaunch-${safeId}.lock`);
}

export const DEFAULT_RELAUNCH_LOCK_PATH = getRelaunchLockPath('desktop');

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

function readLockInfo(lockPath) {
  try {
    const raw = fs.readFileSync(lockPath, 'utf8');
    const parsed = JSON.parse(raw);
    const pid = Number(parsed?.pid);
    const ts = Number(parsed?.ts);
    return {
      pid: Number.isInteger(pid) && pid > 0 ? pid : 0,
      ts: Number.isFinite(ts) ? ts : 0,
    };
  } catch {
    return null;
  }
}

function isLockStale(lockPath, now, ttlMs, isPidAliveFn = isPidAlive) {
  const existing = readLockInfo(lockPath);
  if (existing) {
    // 另一进程可能在当前读取 now 之后才写入更大的 ts，此时时间差为负，必须视为有效持锁而非过期
    const withinTtl = now - existing.ts < ttlMs;
    return { stale: !withinTtl || !isPidAliveFn(existing.pid), holder: existing };
  }
  try {
    const stat = fs.statSync(lockPath);
    return { stale: now - stat.mtimeMs >= ttlMs, holder: null };
  } catch (err) {
    if (err?.code === 'ENOENT') return { stale: true, holder: null, missing: true };
    return { stale: false, holder: null };
  }
}

function tryCreateLock(lockPath, pid, now) {
  const fd = fs.openSync(lockPath, 'wx', 0o600);
  try {
    fs.writeFileSync(fd, JSON.stringify({ pid, ts: now }), 'utf8');
  } finally {
    fs.closeSync(fd);
  }
  return { acquired: true, lockPath, pid, ts: now };
}

export function acquireRelaunchLock(
  lockPath = DEFAULT_RELAUNCH_LOCK_PATH,
  ttlMs = DEFAULT_RELAUNCH_LOCK_TTL_MS,
  { pid = process.pid, now = Date.now(), isPidAliveFn = isPidAlive } = {}
) {
  const effectiveTtl =
    Number.isFinite(Number(ttlMs)) && Number(ttlMs) > 0 ? Number(ttlMs) : DEFAULT_RELAUNCH_LOCK_TTL_MS;
  const checkStale = () => isLockStale(lockPath, now, effectiveTtl, isPidAliveFn);

  try {
    return tryCreateLock(lockPath, pid, now);
  } catch (err) {
    if (err?.code !== 'EEXIST') {
      return { acquired: false, lockPath, error: err };
    }
  }

  const initial = checkStale();
  if (!initial.stale) {
    return { acquired: false, lockPath, holder: initial.holder };
  }

  // 通过原子目录锁串行化过期锁回收，杜绝双进程同时 unlink 新建的锁文件
  const reaperDir = `${lockPath}.reap`;
  let reaperAcquired = false;
  try {
    fs.mkdirSync(reaperDir, { mode: 0o700 });
    reaperAcquired = true;
  } catch (err) {
    if (err?.code === 'EEXIST') {
      // 如果回收锁本身已严重过期（如进程崩溃残留），仅清理超过 TTL 的僵尸目录
      try {
        const stat = fs.statSync(reaperDir);
        if (now - stat.mtimeMs >= effectiveTtl) {
          fs.rmdirSync(reaperDir);
          fs.mkdirSync(reaperDir, { mode: 0o700 });
          reaperAcquired = true;
        }
      } catch {}
    }
    if (!reaperAcquired) {
      return { acquired: false, lockPath, holder: initial.holder };
    }
  }

  try {
    const recheck = checkStale();
    if (!recheck.stale) {
      return { acquired: false, lockPath, holder: recheck.holder };
    }
    if (!recheck.missing) {
      try {
        fs.unlinkSync(lockPath);
      } catch (err) {
        if (err?.code !== 'ENOENT') {
          return { acquired: false, lockPath, error: err };
        }
      }
    }
    try {
      return tryCreateLock(lockPath, pid, now);
    } catch (err) {
      return { acquired: false, lockPath, error: err };
    }
  } finally {
    try {
      fs.rmdirSync(reaperDir);
    } catch {}
  }
}

export function releaseRelaunchLock(handle) {
  if (!handle || !handle.acquired || !handle.lockPath) return false;
  try {
    const current = readLockInfo(handle.lockPath);
    if (current && current.pid === handle.pid && current.ts === handle.ts) {
      fs.unlinkSync(handle.lockPath);
      return true;
    }
  } catch {}
  return false;
}
