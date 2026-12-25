/**
 * AGY Plus · macOS CDP daemon CLI entry point (Antigravity Desktop)
 *
 * Flags:
 *   --watch   Resident event-driven daemon mode (LaunchAgent default)
 *   --status  Read-only status check (never restarts Antigravity)
 *   (none)    Single-pass scan & injection into running Antigravity Desktop with CDP port
 */
import { createRequire } from 'node:module';
import { APP_DESKTOP, findAppBundle, findMainProcess, hasDebugPortFlag } from './apps.mjs';
import { AppWatcher, injectAppOnce, probeAppCdpPort } from './cdp-client.mjs';

function hasBuiltinSqlite() {
  try {
    const require = createRequire(import.meta.url);
    return Boolean(require('node:sqlite')?.DatabaseSync);
  } catch {
    return false;
  }
}

export async function runCli(argv, bundle) {
  const cfg = APP_DESKTOP;

  if (argv.includes('--status')) {
    const bundlePath = findAppBundle(cfg);
    const proc = findMainProcess(cfg);
    const hasFlag = proc ? hasDebugPortFlag(proc) : false;
    const cdp = proc ? await probeAppCdpPort(proc.pid) : null;
    console.log('=== AGY Plus Status ===');
    console.log(`Overlay fingerprint: ${bundle.fingerprint}`);
    console.log(`Node.js:             ${process.version} (node:sqlite: ${hasBuiltinSqlite() ? 'ready' : 'unavailable'})`);
    console.log(
      `- ${cfg.name}: installed=${bundlePath || 'not found'} | running=${proc ? `PID ${proc.pid}` : 'no'} | debugFlag=${hasFlag ? 'yes' : 'no'} | cdpPort=${cdp ? cdp.port : 'none'}`
    );
    return;
  }

  if (argv.includes('--watch')) {
    const watcher = new AppWatcher(cfg, bundle);
    const shutdown = () => {
      watcher.stop();
      process.exit(0);
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
    await watcher.runLoop();
    return;
  }

  const res = await injectAppOnce(cfg, bundle);
  if (res.running && res.port) {
    console.log(`[${cfg.name}] Injected AGY Plus overlay via port ${res.port} into ${res.injected} target(s).`);
  } else {
    console.log(`Injected AGY Plus overlay into ${res.injected} target(s).`);
  }
}
