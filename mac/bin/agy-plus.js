#!/usr/bin/env node
'use strict';

/**
 * AGY Plus · Unified executable entry point (LaunchAgent & CLI)
 * Usage:
 *   node mac/bin/agy-plus.js --watch
 *   node mac/bin/agy-plus.js
 *   node mac/bin/agy-plus.js --status
 */
const path = require('path');
const { pathToFileURL } = require('url');

(async () => {
  const daemonUrl = pathToFileURL(path.resolve(__dirname, '../../src/daemon/index.mjs')).href;
  const overlayUrl = pathToFileURL(path.resolve(__dirname, './overlay.generated.mjs')).href;

  const [{ runCli }, overlayMod] = await Promise.all([import(daemonUrl), import(overlayUrl)]);

  await runCli(process.argv.slice(2), {
    overlay: overlayMod.OVERLAY_SOURCE,
    fingerprint: overlayMod.OVERLAY_FINGERPRINT,
  });
})().catch((err) => {
  console.error('[agy-plus] Startup failed:', err && err.stack ? err.stack : err);
  process.exit(1);
});
