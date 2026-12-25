import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  APP_DESKTOP,
  findMainProcess,
  hasDebugPortFlag,
  isPidDescendantOf,
  parseListeningPorts,
  parsePsOutput,
} from '../src/daemon/apps.mjs';
import { isLegacyLaunchAgentOwnedByRepo } from '../src/daemon/legacy-migration.mjs';
import {
  acquireRelaunchLock,
  DEFAULT_RELAUNCH_LOCK_TTL_MS,
  getRelaunchLockPath,
  releaseRelaunchLock,
} from '../src/daemon/relaunch-lock.mjs';
import { buildInjectionPayload, classifyTarget, validateCdpWsUrl } from '../src/daemon/targets.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

test('validateCdpWsUrl rejects non-loopback, wrong-port, credentialed, and malformed URLs', () => {
  assert.ok(validateCdpWsUrl('ws://127.0.0.1:9222/devtools/browser/abc', 9222, '/devtools/browser/'));
  assert.ok(validateCdpWsUrl('ws://localhost:9222/devtools/page/123', 9222, '/devtools/page/'));
  assert.equal(validateCdpWsUrl('ws://192.168.1.5:9222/devtools/page/123', 9222, '/devtools/page/'), null);
  assert.equal(validateCdpWsUrl('ws://127.0.0.1:9999/devtools/page/123', 9222, '/devtools/page/'), null);
  assert.equal(validateCdpWsUrl('ws://user:pass@127.0.0.1:9222/devtools/page/123', 9222, '/devtools/page/'), null);
  assert.equal(validateCdpWsUrl('http://127.0.0.1:9222/devtools/page/123', 9222, '/devtools/page/'), null);
  assert.equal(validateCdpWsUrl('ws://127.0.0.1:9222/other/123', 9222, '/devtools/page/'), null);
});

test('classifyTarget allows Antigravity Desktop loopback/splash pages and blocks external pages, iframes, and workers', () => {
  assert.deepEqual(
    classifyTarget({ id: '1', type: 'page', url: 'http://127.0.0.1:51234/' }, APP_DESKTOP),
    { kind: 'main' }
  );
  assert.deepEqual(
    classifyTarget({ id: '2', type: 'page', url: 'data:text/html;charset=utf-8,<html></html>' }, APP_DESKTOP),
    { kind: 'main' }
  );
  assert.equal(classifyTarget({ id: '3', type: 'page', url: 'https://google.com/' }, APP_DESKTOP), null);
  assert.equal(classifyTarget({ id: '4', type: 'service_worker', url: 'http://127.0.0.1:51234/sw.js' }, APP_DESKTOP), null);
  assert.equal(classifyTarget({ id: '5', type: 'iframe', url: 'plugin://swarm--swarm_board-a1b2c3/' }, APP_DESKTOP), null);
  assert.equal(classifyTarget({ id: '6', type: 'iframe', url: 'http://127.0.0.1:43210/settings-standalone' }, APP_DESKTOP), null);
});

test('apps.mjs identifies Antigravity Desktop main process, listening ports, and process-tree ancestry', () => {
  const fakePs = `
  100     1 /Applications/Antigravity.app/Contents/MacOS/Antigravity --remote-debugging-port=0
  101   100 /Applications/Antigravity.app/Contents/Frameworks/Antigravity Helper.app/Contents/MacOS/Antigravity Helper --type=renderer
  102   101 /Applications/Antigravity.app/Contents/Resources/language_server_macos_arm --http_port=51234
  999     1 /usr/local/bin/rogue-server --port 45001
  `;
  const table = parsePsOutput(fakePs);

  const desk = findMainProcess(APP_DESKTOP, table);
  assert.equal(desk?.pid, 100);
  assert.equal(hasDebugPortFlag(desk), true);
  assert.equal(isPidDescendantOf(102, 100, table), true);
  assert.equal(isPidDescendantOf(999, 100, table), false);

  // Opening a project folder named "agy-plus" must still match the real Antigravity main process,
  // while other binaries taking the Antigravity executable path as an argument (e.g. vim) must be rejected.
  const projectPs = parsePsOutput(`
  199     1 /usr/bin/vim /Applications/Antigravity.app/Contents/MacOS/Antigravity
  200     1 /opt/homebrew/bin/node /Users/tang/agy-plus/mac/bin/agy-plus.js --watch
  201     1 /Applications/Antigravity.app/Contents/MacOS/Antigravity /Users/tang/agy-plus --remote-debugging-port=0
  `);
  assert.equal(findMainProcess(APP_DESKTOP, projectPs)?.pid, 201);

  const lsofSample = `
  Antigravi 100 tang 22u IPv4 0x1 0t0 TCP 127.0.0.1:53471 (LISTEN)
  Antigravi 100 tang 23u IPv4 0x2 0t0 TCP 127.0.0.1:53471 (LISTEN)
  Antigravi 100 tang 24u IPv4 0x3 0t0 TCP [::1]:60000 (LISTEN)
  `;
  assert.deepEqual(parseListeningPorts(lsofSample), [53471, 60000]);
});

test('buildInjectionPayload injects isolated __agyPlusRequestedFingerprint preamble', () => {
  const payload = buildInjectionPayload({ kind: 'main' }, '/*overlay*/', { fingerprint: 'agy-plus-abc123' });
  assert.ok(payload.includes('window.__agyPlusRequestedFingerprint = "agy-plus-abc123";'));
  assert.ok(payload.includes('/*overlay*/'));
  assert.equal(buildInjectionPayload(null, '/*overlay*/', { fingerprint: 'x' }), '');
});

test('relaunch-lock prevents double restart, preserves shared lock path contract, and safely reaps stale locks', (t) => {
  assert.ok(DEFAULT_RELAUNCH_LOCK_TTL_MS >= 45000);
  assert.equal(
    getRelaunchLockPath('desktop'),
    path.join(os.tmpdir(), 'antigravity-cdp-relaunch-desktop.lock')
  );
  assert.notEqual(getRelaunchLockPath('desktop'), getRelaunchLockPath('ide'));

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-plus-lock-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const lockPath = path.join(dir, 'antigravity-cdp-relaunch-desktop.lock');

  const first = acquireRelaunchLock(lockPath, DEFAULT_RELAUNCH_LOCK_TTL_MS, { pid: process.pid, now: 1000 });
  assert.equal(first.acquired, true);

  const blocked = acquireRelaunchLock(lockPath, DEFAULT_RELAUNCH_LOCK_TTL_MS, { pid: process.pid, now: 26000 });
  assert.equal(blocked.acquired, false);

  const skewBlocked = acquireRelaunchLock(lockPath, DEFAULT_RELAUNCH_LOCK_TTL_MS, { pid: process.pid, now: 500 });
  assert.equal(skewBlocked.acquired, false);

  const reaperDir = `${lockPath}.reap`;
  fs.mkdirSync(reaperDir);
  const raceBlocked = acquireRelaunchLock(lockPath, 10000, { pid: process.pid, now: 20000 });
  assert.equal(raceBlocked.acquired, false);
  fs.rmdirSync(reaperDir);

  const expired = acquireRelaunchLock(lockPath, 10000, { pid: process.pid, now: 20000 });
  assert.equal(expired.acquired, true);
  assert.equal(releaseRelaunchLock(first), false);
  assert.equal(releaseRelaunchLock(expired), true);
  assert.equal(fs.existsSync(lockPath), false);

  fs.writeFileSync(lockPath, JSON.stringify({ pid: 99999999, ts: 20000 }), 'utf8');
  const deadRecovered = acquireRelaunchLock(lockPath, DEFAULT_RELAUNCH_LOCK_TTL_MS, { pid: process.pid, now: 21000 });
  assert.equal(deadRecovered.acquired, true);
  assert.equal(releaseRelaunchLock(deadRecovered), true);
});

test('legacy LaunchAgent ownership strictly matches ProgramArguments entry script to <repo>/mac/bin/antigravity-zh-patch.js', (t) => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-plus-migrate-'));
  t.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));

  const repoDir = path.join(tmpRoot, 'agy-plus');
  const nestedDir = path.join(repoDir, 'sub-install');
  const otherDir = path.join(tmpRoot, 'agy-zh');
  fs.mkdirSync(path.join(repoDir, 'mac', 'bin'), { recursive: true });
  fs.mkdirSync(path.join(nestedDir, 'mac', 'bin'), { recursive: true });
  fs.mkdirSync(path.join(otherDir, 'mac', 'bin'), { recursive: true });

  const exactEntry = path.join(repoDir, 'mac', 'bin', 'antigravity-zh-patch.js');
  const unnormalizedEntry = path.join(repoDir, 'mac', 'bin', '..', 'bin', 'antigravity-zh-patch.js');

  // 1. Exact entry script match -> true
  assert.equal(
    isLegacyLaunchAgentOwnedByRepo(
      {
        Label: 'com.a1412.antigravity.zhpatch',
        ProgramArguments: ['/opt/homebrew/bin/node', exactEntry, '--watch'],
      },
      repoDir
    ),
    true
  );

  // 1b. Normalized path & direct executable entry -> true
  assert.equal(
    isLegacyLaunchAgentOwnedByRepo({ ProgramArguments: ['/opt/homebrew/bin/node', '--no-warnings', unnormalizedEntry] }, repoDir),
    true
  );
  assert.equal(isLegacyLaunchAgentOwnedByRepo({ ProgramArguments: [exactEntry, '--watch'] }, repoDir), true);

  // 2. Only StandardOutPath / StandardErrorPath inside repoDir while ProgramArguments belongs elsewhere -> false
  assert.equal(
    isLegacyLaunchAgentOwnedByRepo(
      {
        Label: 'com.a1412.antigravity.zhpatch',
        ProgramArguments: ['/opt/homebrew/bin/node', path.join(otherDir, 'mac', 'bin', 'antigravity-zh-patch.js'), '--watch'],
        StandardOutPath: path.join(repoDir, 'mac', 'logs', 'zhpatch.log'),
        StandardErrorPath: path.join(repoDir, 'mac', 'logs', 'zhpatch.err.log'),
      },
      repoDir
    ),
    false
  );

  // 3. Independent install inside a subdirectory of repoDir -> false
  assert.equal(
    isLegacyLaunchAgentOwnedByRepo(
      {
        ProgramArguments: ['/opt/homebrew/bin/node', path.join(nestedDir, 'mac', 'bin', 'antigravity-zh-patch.js'), '--watch'],
      },
      repoDir
    ),
    false
  );

  // 4. Other script receiving repo's legacy path merely as a CLI arg, or new agy-plus.js entry -> false
  assert.equal(
    isLegacyLaunchAgentOwnedByRepo(
      { ProgramArguments: ['/opt/homebrew/bin/node', path.join(otherDir, 'runner.js'), exactEntry] },
      repoDir
    ),
    false
  );
  assert.equal(
    isLegacyLaunchAgentOwnedByRepo(
      { ProgramArguments: ['/opt/homebrew/bin/node', path.join(repoDir, 'mac', 'bin', 'agy-plus.js'), '--watch'] },
      repoDir
    ),
    false
  );

  // 5. End-to-end plutil -convert json -o - | node legacy-migration.mjs --check-stdin check
  if (process.platform === 'darwin') {
    const buildPlistXml = (progArgs, logDir) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.a1412.antigravity.zhpatch</string>
  <key>ProgramArguments</key>
  <array>
    ${progArgs.map((a) => `<string>${a}</string>`).join('\n    ')}
  </array>
  <key>StandardOutPath</key>
  <string>${path.join(logDir, 'zhpatch.log')}</string>
</dict>
</plist>`;

    const runCliPipe = (plistXml) => {
      const plistFile = path.join(tmpRoot, `case-${Math.random().toString(36).slice(2)}.plist`);
      fs.writeFileSync(plistFile, plistXml, 'utf8');
      const jsonOut = execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', plistFile], { encoding: 'utf8' });
      try {
        execFileSync(process.execPath, [path.join(ROOT, 'src', 'daemon', 'legacy-migration.mjs'), '--check-stdin', repoDir], {
          input: jsonOut,
          stdio: ['pipe', 'ignore', 'ignore'],
        });
        return true;
      } catch {
        return false;
      }
    };

    assert.equal(runCliPipe(buildPlistXml(['/opt/homebrew/bin/node', exactEntry, '--watch'], repoDir)), true);
    assert.equal(
      runCliPipe(
        buildPlistXml(['/opt/homebrew/bin/node', path.join(otherDir, 'mac', 'bin', 'antigravity-zh-patch.js'), '--watch'], repoDir)
      ),
      false
    );
    assert.equal(
      runCliPipe(
        buildPlistXml(['/opt/homebrew/bin/node', path.join(nestedDir, 'mac', 'bin', 'antigravity-zh-patch.js'), '--watch'], nestedDir)
      ),
      false
    );
  }
});
