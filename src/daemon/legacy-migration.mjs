/**
 * Strict ownership verification for migrating the legacy LaunchAgent (`com.a1412.antigravity.zhpatch`).
 * Reads ONLY `ProgramArguments` from a parsed plist JSON object and checks whether the resolved
 * entry script matches `<repoDir>/mac/bin/antigravity-zh-patch.js` exactly.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const LEGACY_ENTRY_REL = path.join('mac', 'bin', 'antigravity-zh-patch.js');
const NODE_BASENAME_RE = /^node(?:\d+(?:\.\d+)*)?$/i;
const NODE_VALUE_FLAGS = new Set([
  '-r',
  '--require',
  '--import',
  '--loader',
  '--experimental-loader',
  '--conditions',
  '-C',
  '--env-file',
  '--env-file-if-exists',
  '--input-type',
  '--redirect-warnings',
  '--title',
  '--max-http-header-size',
]);
const NODE_NON_SCRIPT_FLAGS = new Set(['-e', '--eval', '-p', '--print', '-c', '--check', '-i', '--interactive']);

/**
 * Resolve an absolute path and canonicalize its deepest existing ancestor (handles macOS /var -> /private/var
 * symlinks even when the target legacy file itself has already been deleted during upgrade).
 */
export function normalizePathWithExistingAncestor(rawPath) {
  if (typeof rawPath !== 'string') return null;
  const trimmed = rawPath.trim();
  if (!trimmed || !path.isAbsolute(trimmed)) return null;

  const resolved = path.resolve(trimmed);
  const tailSegments = [];
  let cursor = resolved;

  while (true) {
    try {
      const real = fs.realpathSync(cursor);
      return tailSegments.length ? path.join(real, ...tailSegments.reverse()) : real;
    } catch {
      const parent = path.dirname(cursor);
      if (parent === cursor) return resolved;
      tailSegments.push(path.basename(cursor));
      cursor = parent;
    }
  }
}

/**
 * Extract the executed entry script path from LaunchAgent `ProgramArguments`.
 */
export function extractEntryScriptFromProgramArguments(programArguments) {
  if (!Array.isArray(programArguments) || programArguments.length === 0) return null;
  const args = programArguments.map((item) => (typeof item === 'string' ? item.trim() : '')).filter(Boolean);
  if (args.length === 0) return null;

  const first = args[0];
  if (NODE_BASENAME_RE.test(path.basename(first))) {
    for (let i = 1; i < args.length; i += 1) {
      const arg = args[i];
      if (arg === '--') return args[i + 1] || null;
      if (NODE_NON_SCRIPT_FLAGS.has(arg)) return null;
      if (NODE_VALUE_FLAGS.has(arg)) {
        i += 1;
        continue;
      }
      if (arg.startsWith('-')) continue;
      return arg;
    }
    return null;
  }

  return first;
}

/**
 * Return true iff `plistData.ProgramArguments` executes `<repoDir>/mac/bin/antigravity-zh-patch.js`.
 */
export function isLegacyLaunchAgentOwnedByRepo(plistData, repoDir) {
  if (!plistData || typeof plistData !== 'object') return false;
  if (typeof repoDir !== 'string' || !repoDir.trim()) return false;

  const expectedScript = normalizePathWithExistingAncestor(path.join(path.resolve(repoDir), LEGACY_ENTRY_REL));
  if (!expectedScript) return false;

  const entryScript = extractEntryScriptFromProgramArguments(plistData.ProgramArguments);
  if (!entryScript) return false;

  const actualScript = normalizePathWithExistingAncestor(entryScript);
  if (!actualScript) return false;

  return actualScript === expectedScript;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain && process.argv[2] === '--check-stdin') {
  const repoDir = process.argv[3] || '';
  try {
    const raw = fs.readFileSync(0, 'utf8');
    const parsed = JSON.parse(raw);
    process.exit(isLegacyLaunchAgentOwnedByRepo(parsed, repoDir) ? 0 : 1);
  } catch {
    process.exit(1);
  }
}
