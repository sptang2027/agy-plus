import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pushDesktopTelemetryToTarget } from '../src/daemon/cdp-client.mjs';
import { createProjectHistoryCollector } from '../src/daemon/telemetry-project-history.mjs';
import { createDesktopTelemetryCollector } from '../src/daemon/telemetry.mjs';

const require = createRequire(import.meta.url);
let DatabaseSync;
try {
  DatabaseSync = require('node:sqlite').DatabaseSync;
} catch {}
const sqliteOpt = DatabaseSync ? {} : { skip: 'node:sqlite unavailable' };
const SECONDS = 1_800_000_000;

function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'agy-project-history-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function varint(number) {
  const result = [];
  let value = BigInt(number);
  do {
    const byte = Number(value & 0x7fn);
    value >>= 7n;
    result.push(byte | (value ? 0x80 : 0));
  } while (value);
  return Buffer.from(result);
}

const concat = (...fields) => Buffer.concat(fields);
const int = (field, value) => concat(varint(field * 8), varint(value));
const bytes = (field, value) => concat(varint(field * 8 + 2), varint(value.length), value);
const string = (field, value) => bytes(field, Buffer.from(value));
const timestamp = (seconds, nanos = 0) => concat(int(1, seconds), int(2, nanos));

function trajectory(id, { slug = '', remote = '', uri = '', alternateUri = '', fallbackUri = '', branch = '', created = SECONDS } = {}) {
  const workspace = concat(string(1, uri), string(2, alternateUri),
    bytes(3, concat(string(1, slug), string(2, remote))), string(4, branch));
  return concat(bytes(1, workspace), created === null ? Buffer.alloc(0) : bytes(2, timestamp(created)),
    string(6, id), string(7, fallbackUri));
}

function attachment({ name = '', mimeType = '', path = '' }) {
  return bytes(9, concat(string(1, mimeType), string(4, name), string(5, path)));
}

function stepPayload({ role = 'user', text = '', seconds, attachments = [], toolOnly = false }) {
  const time = seconds === undefined ? Buffer.alloc(0) : bytes(5, bytes(1, int(1, seconds)));
  const message = role === 'user' ? concat(string(2, text), ...attachments.map(attachment))
    : concat(string(1, text), toolOnly ? bytes(2, string(1, 'tool call')) : Buffer.alloc(0));
  return concat(time, bytes(role === 'user' ? 19 : 20, message));
}

function insertStep(db, idx, options, withMetadata = true) {
  const statement = withMetadata
    ? 'INSERT INTO steps(idx, step_type, metadata, step_payload, status) VALUES (?, ?, ?, ?, 1)'
    : 'INSERT INTO steps(idx, step_type, step_payload, status) VALUES (?, ?, ?, 1)';
  const args = [idx, options.role === 'assistant' ? 15 : (options.stepType ?? 14)];
  if (withMetadata) args.push(options.metadata ?? null);
  db.prepare(statement).run(...args, stepPayload(options));
}

function makeConversation(dir, id, options = {}) {
  const db = new DatabaseSync(join(dir, `${id}.db`));
  const withMetadata = options.withMetadata !== false;
  try {
    db.exec('CREATE TABLE trajectory_metadata_blob(id TEXT PRIMARY KEY, data BLOB)');
    db.exec('CREATE TABLE gen_metadata(idx INTEGER PRIMARY KEY, data BLOB)');
    db.exec(`CREATE TABLE steps(idx INTEGER PRIMARY KEY, step_type INTEGER, ${withMetadata ? 'metadata BLOB,' : ''} step_payload BLOB, status INTEGER)`);
    db.prepare('INSERT INTO trajectory_metadata_blob VALUES (?, ?)').run(options.rowId ?? 'main', trajectory(id, options));
    for (const [i, step] of (options.steps ?? [{ text: `message ${id}`, seconds: SECONDS }]).entries()) {
      insertStep(db, i + 1, step, withMetadata);
    }
  } finally {
    db.close();
  }
}

const empty = status => ({ status, unchanged: false, revision: '', projectKey: null, projectLabel: '', conversationCount: 0, itemCount: 0, items: [] });
const ids = result => result.items.map(item => item.conversationId);

test('归并优先级覆盖 slug、remote、worktree、备用 URI 与普通目录隔离', sqliteOpt, t => {
  const dir = tempDir(t);
  const wt = 'file:///Users/test/.gemini/antigravity/worktrees/Anti%20Gravity%20%E6%B1%89%E5%8C%96/';
  makeConversation(dir, 'slug', { slug: '  Owner/Repo ', remote: 'https://wrong.test/x/y', uri: `${wt}main` });
  makeConversation(dir, 'slugOld', { slug: 'owner/repo', uri: 'file:///different/path', branch: 'old' });
  makeConversation(dir, 'remote', { remote: 'https://user@GitHub.COM/Owner/Repo.git/', uri: `${wt}main` });
  makeConversation(dir, 'remoteSsh', { remote: 'git@github.com:owner/repo.git' });
  makeConversation(dir, 'remoteUrlSsh', { remote: 'ssh://git@github.com/owner/repo.git' });
  makeConversation(dir, 'wt', { uri: `${wt}main` });
  makeConversation(dir, 'wtOld', { alternateUri: `${wt}another`, rowId: 'legacy' });
  makeConversation(dir, 'wtFallback', { fallbackUri: `${wt}third` });
  makeConversation(dir, 'dir', { uri: 'file:///Users/test/My%20Project/' });
  makeConversation(dir, 'dirOld', { uri: 'file:///Users/test/My%20Project' });
  makeConversation(dir, 'otherDir', { uri: 'file:///Users/test/Other%20Project' });
  makeConversation(dir, 'noProject');
  const collect = createProjectHistoryCollector({ conversationsDir: dir });

  const slug = collect({ conversationId: 'slug' });
  assert.equal(slug.projectKey, 'git:owner/repo');
  assert.equal(slug.projectLabel, 'Repo');
  assert.deepEqual(ids(slug), ['slugOld']);
  const remote = collect({ conversationId: 'remote' });
  assert.equal(remote.projectKey, 'git:github.com/owner/repo');
  assert.equal(remote.projectLabel, 'repo');
  assert.deepEqual(ids(remote), ['remoteSsh', 'remoteUrlSsh']);
  const worktree = collect({ conversationId: 'wt' });
  assert.equal(worktree.projectKey, 'wt:anti gravity 汉化');
  assert.equal(worktree.projectLabel, 'Anti Gravity 汉化');
  assert.deepEqual(ids(worktree), ['wtFallback', 'wtOld']);
  assert.equal(collect({ conversationId: 'wtFallback' }).projectKey, worktree.projectKey);
  const directory = collect({ conversationId: 'dir' });
  assert.equal(directory.projectKey, 'dir:/Users/test/My Project');
  assert.equal(directory.projectLabel, 'My Project');
  assert.deepEqual(ids(directory), ['dirOld']);
  assert.deepEqual(collect({ conversationId: 'noProject' }), empty('empty'));
});

test('提取原话、附件、可见 AI 回复与完整链接，按指定时间戳顺序回退', sqliteOpt, t => {
  const dir = tempDir(t);
  const slug = 'owner/repo';
  makeConversation(dir, 'current', { slug, steps: [{ text: 'current must be excluded', seconds: SECONDS + 100 }] });
  const longText = `第一行\n第二行 ${'甲'.repeat(490)} https://example.com/a， https://example.com/a。 https://example.com/b)]`;
  const attachmentList = [{ name: 'source.png', mimeType: 'image/png', path: '/private/unused.png' },
    { path: '/private/report.pdf', mimeType: 'application/pdf' }];
  makeConversation(dir, 'history', { slug, branch: 'feature', steps: [
    { text: longText, seconds: SECONDS + 1, attachments: attachmentList },
    { role: 'assistant', text: '乙'.repeat(430) + ' https://example.com/answer！', seconds: SECONDS + 2 },
    { role: 'assistant', text: '  ', toolOnly: true, seconds: SECONDS + 200 },
    { role: 'assistant', toolOnly: true, seconds: SECONDS + 201 },
    { text: '  ', attachments: [{ name: 'only.txt', mimeType: 'text/plain' }],
      metadata: bytes(6, timestamp(SECONDS + 3, 456_000_000)) },
    { text: '  ', seconds: SECONDS + 9 },
    { stepType: 23, text: 'ignored step', seconds: SECONDS + 10 },
    { role: 'assistant', text: 'creation fallback' },
  ] });
  makeConversation(dir, 'legacy', { slug, withMetadata: false, created: null, steps: [{ role: 'assistant', text: 'mtime fallback' }] });
  const result = createProjectHistoryCollector({ conversationsDir: dir })({ conversationId: 'current' });
  const mtimeMs = statSync(join(dir, 'legacy.db')).mtimeMs;
  assert.equal(result.status, 'ok');
  assert.equal(result.conversationCount, 2);
  assert.equal(result.itemCount, 5);
  assert.match(result.revision, /^[0-9a-f]{12}$/);
  assert.deepEqual(result.items.map(item => item.timestampMs), [mtimeMs, (SECONDS + 3) * 1000 + 456,
    (SECONDS + 2) * 1000, (SECONDS + 1) * 1000, SECONDS * 1000].sort((a, b) => b - a));
  const expectedTitle = longText.replace(/\s+/g, ' ').slice(0, 48);
  const byId = new Map(result.items.map(item => [item.id, item]));
  assert.deepEqual(byId.get('history:1'), {
    id: 'history:1', conversationId: 'history', convTitle: expectedTitle, branch: 'feature', role: 'user',
    text: longText.slice(0, 500), urls: ['https://example.com/a', 'https://example.com/b'],
    attachments: [{ name: 'source.png', mimeType: 'image/png' }, { name: 'report.pdf', mimeType: 'application/pdf' }],
    timestampMs: (SECONDS + 1) * 1000,
  });
  assert.deepEqual(byId.get('history:2'), {
    id: 'history:2', conversationId: 'history', convTitle: expectedTitle, branch: 'feature', role: 'assistant',
    text: '乙'.repeat(420), urls: ['https://example.com/answer'], attachments: [], timestampMs: (SECONDS + 2) * 1000,
  });
  assert.equal(byId.get('history:5').text, '');
  assert.deepEqual(byId.get('history:5').attachments, [{ name: 'only.txt', mimeType: 'text/plain' }]);
  assert.equal(byId.get('legacy:1').convTitle, 'legacy');
  assert.equal(byId.get('legacy:1').timestampMs, mtimeMs);
});

test('限制最新会话、每会话消息、全局条目及附件和链接数量', sqliteOpt, t => {
  const dir = tempDir(t);
  const slug = 'owner/repo';
  makeConversation(dir, 'current', { slug });
  makeConversation(dir, 'old', { slug, steps: [{ text: 'old', seconds: SECONDS - 1 }] });
  makeConversation(dir, 'older', { slug, steps: [{ text: 'original title', seconds: SECONDS + 1 },
    { text: 'second', seconds: SECONDS + 2 }, { text: 'latest', seconds: SECONDS + 3 }] });
  const links = Array.from({ length: 25 }, (_, i) => `https://example.com/${i}`);
  const attachments = Array.from({ length: 25 }, (_, i) => ({ name: `${i}.txt`, mimeType: 'text/plain' }));
  makeConversation(dir, 'latest', { slug, steps: [{ text: 'first', seconds: SECONDS + 4 },
    { text: links.join(' '), attachments, seconds: SECONDS + 5 }] });
  const result = createProjectHistoryCollector({ conversationsDir: dir, maxConversations: 2, maxItemsPerConv: 1, maxTotalItems: 2 })({ conversationId: 'current' });
  assert.equal(result.conversationCount, 2);
  assert.deepEqual(result.items.map(item => item.id), ['latest:2', 'older:3']);
  assert.equal(result.items[1].convTitle, 'original title');
  assert.deepEqual(result.items[0].urls, links.slice(0, 20));
  assert.deepEqual(result.items[0].attachments, attachments.slice(0, 20));
  const capped = createProjectHistoryCollector({ conversationsDir: dir, maxConversations: 2, maxItemsPerConv: 2, maxTotalItems: 3 })({ conversationId: 'current' });
  assert.deepEqual(capped.items.map(item => item.id), ['latest:2', 'latest:1', 'older:3']);
});

test('增量缓存未修改库零重读，更新、删除、切换项目会刷新 revision', sqliteOpt, t => {
  const dir = tempDir(t);
  const slug = 'owner/repo';
  makeConversation(dir, 'current', { slug });
  makeConversation(dir, 'history', { slug });
  makeConversation(dir, 'other', { slug: 'another/repo' });
  const opened = [];
  class CountingDb {
    constructor(location, options) {
      assert.equal(options.readOnly, true);
      const db = new DatabaseSync(location, options);
      opened.push(location);
      return db;
    }
  }
  const collect = createProjectHistoryCollector({ conversationsDir: dir, DatabaseSyncCtor: CountingDb });
  const first = collect({ conversationId: 'current' });
  assert.equal(opened.length, 3);
  assert.deepEqual(collect({ conversationId: 'current', knownRevision: first.revision }), {
    status: 'ok', unchanged: true, revision: first.revision, projectKey: first.projectKey, projectLabel: first.projectLabel,
    conversationCount: 1, itemCount: 1,
  });
  assert.equal(opened.length, 3);
  const db = new DatabaseSync(join(dir, 'history.db'));
  try {
    insertStep(db, 2, { role: 'assistant', text: 'new response', seconds: SECONDS + 1 });
  } finally {
    db.close();
  }
  const updated = collect({ conversationId: 'current', knownRevision: first.revision });
  assert.equal(updated.unchanged, false);
  assert.notEqual(updated.revision, first.revision);
  assert.equal(updated.items[0].text, 'new response');
  assert.equal(opened.length, 4);
  rmSync(join(dir, 'history.db'));
  const deleted = collect({ conversationId: 'current', knownRevision: updated.revision });
  assert.equal(deleted.unchanged, false);
  assert.deepEqual(deleted.items, []);
  assert.equal(deleted.conversationCount, 0);
  const other = collect({ conversationId: 'other', knownRevision: deleted.revision });
  assert.equal(other.unchanged, false);
  assert.equal(other.projectKey, 'git:another/repo');
  assert.notEqual(other.revision, deleted.revision);
  assert.equal(opened.length, 4);
  assert.deepEqual(readdirSync(dir).sort(), ['current.db', 'other.db']);
});

test('损坏、缺失、超限、符号链接及不安全日志文件互相隔离，禁用与无 SQLite 优雅降级', sqliteOpt, t => {
  const dir = tempDir(t);
  const slug = 'owner/repo';
  for (const id of ['current', 'valid', 'journal', 'walNoShm', 'oversize', 'linkedSidecar']) makeConversation(dir, id, { slug });
  writeFileSync(join(dir, 'corrupt.db'), 'not sqlite');
  writeFileSync(join(dir, 'journal.db-journal'), 'active journal');
  writeFileSync(join(dir, 'walNoShm.db-wal'), 'wal without shm');
  symlinkSync(join(dir, 'valid.db'), join(dir, 'symlink.db'));
  symlinkSync(join(dir, 'valid.db'), join(dir, 'linkedSidecar.db-wal'));
  const maxDbBytes = statSync(join(dir, 'current.db')).size;
  const oversized = new DatabaseSync(join(dir, 'oversize.db'));
  try {
    oversized.exec('CREATE TABLE large(data BLOB); INSERT INTO large VALUES (zeroblob(100000))');
  } finally {
    oversized.close();
  }
  const before = readdirSync(dir).sort();
  const collect = createProjectHistoryCollector({ conversationsDir: dir, maxDbBytes });
  assert.deepEqual(collect({ conversationId: 'current', enabled: false }), { status: 'disabled', unchanged: true, revision: '' });
  for (const conversationId of ['../unsafe', 'missing', 'corrupt', 'symlink', 'oversize', 'journal', 'walNoShm']) {
    assert.deepEqual(collect({ conversationId }), empty('empty'));
  }
  assert.deepEqual(ids(collect({ conversationId: 'current' })), ['valid']);
  assert.deepEqual(readdirSync(dir).sort(), before);
  const unavailable = createProjectHistoryCollector({ conversationsDir: dir, DatabaseSyncCtor: null });
  assert.deepEqual(unavailable({ conversationId: 'current' }), empty('unavailable'));
  assert.deepEqual(unavailable({ conversationId: 'current', enabled: false }), { status: 'disabled', unchanged: true, revision: '' });
});

test('WAL 增量更新与 immutable URI 兼容降级均采用只读打开', sqliteOpt, t => {
  const dir = tempDir(t);
  const slug = 'owner/repo';
  makeConversation(dir, 'current', { slug });
  makeConversation(dir, 'history', { slug });
  const db = new DatabaseSync(join(dir, 'history.db'));
  t.after(() => db.close());
  db.exec('PRAGMA journal_mode = WAL');
  insertStep(db, 2, { text: 'in WAL', seconds: SECONDS + 1 });
  const opened = [];
  class FallbackDb {
    constructor(location, options) {
      assert.equal(options.readOnly, true);
      opened.push(location);
      if (location.startsWith('file:')) throw new Error('URI unsupported');
      return new DatabaseSync(location, options);
    }
  }
  const collect = createProjectHistoryCollector({ conversationsDir: dir, DatabaseSyncCtor: FallbackDb });
  const first = collect({ conversationId: 'current' });
  assert.equal(first.items[0].text, 'in WAL');
  assert.equal(opened.length, 3);
  assert.match(opened[0], /^file:.*\?immutable=1$/);
  assert.equal(opened[1], join(dir, 'current.db'));
  assert.equal(opened[2], join(dir, 'history.db'));
  insertStep(db, 3, { role: 'assistant', text: 'new WAL message', seconds: SECONDS + 2 });
  const updated = collect({ conversationId: 'current', knownRevision: first.revision });
  assert.equal(updated.items[0].text, 'new WAL message');
  assert.notEqual(updated.revision, first.revision);
  assert.equal(opened.length, 4);
});

test('桌面遥测集成透传 revision、禁用门控，并隔离历史采集异常', sqliteOpt, async t => {
  const dir = tempDir(t);
  const slug = 'owner/repo';
  makeConversation(dir, 'current', { slug });
  makeConversation(dir, 'history', { slug });
  const db = new DatabaseSync(join(dir, 'current.db'));
  try {
    const generation = bytes(1, concat(bytes(4, concat(int(2, 300), int(5, 450))), bytes(9, bytes(10, int(4, 1000)))));
    db.prepare('INSERT INTO gen_metadata VALUES (1, ?)').run(generation);
  } finally {
    db.close();
  }
  const options = {
    context: { conversationsDir: dir },
    quota: {
      now: () => SECONDS * 1000,
      run: async file => file === '/bin/ps'
        ? '101 1 /fixture/Antigravity.app/Contents/Resources/language_server_macos_arm --csrf_token=fixture-token --http_port=5123'
        : 'ls 101 u 4u IPv4 0x1 0t0 TCP 127.0.0.1:5123 (LISTEN)',
      fetch: async () => ({ ok: true, json: async () => ({ userStatus: { userTier: { id: 'agy-business-paygo-tier' } } }) }),
    },
    apiUsage: { budgetPath: null, ledgerPath: null },
  };
  const { collect } = createDesktopTelemetryCollector(options);
  const first = await collect({ conversationId: 'current' });
  assert.equal(first.context.status, 'ready');
  assert.equal(first.context.usedTokens, 750);
  assert.equal(first.quota.status, 'paygo');
  assert.equal(first.apiUsage.status, 'idle');
  assert.equal(first.projectHistory.status, 'ok');
  assert.deepEqual(ids(first.projectHistory), ['history']);
  const unchanged = await collect({ conversationId: 'current', historyRevision: first.projectHistory.revision });
  assert.equal(unchanged.projectHistory.unchanged, true);
  assert.ok(!('items' in unchanged.projectHistory));
  const disabled = await collect({ conversationId: 'current', includeProjectHistory: false });
  assert.deepEqual(disabled.projectHistory, { status: 'disabled', unchanged: true, revision: '' });

  const unavailable = createDesktopTelemetryCollector({ ...options, projectHistory: { DatabaseSyncCtor: null } });
  const noSqlite = await unavailable.collect({ conversationId: 'current' });
  assert.deepEqual(noSqlite.projectHistory, empty('unavailable'));
  const broken = createDesktopTelemetryCollector({ ...options, projectHistory: {
    maxTotalItems: { valueOf() { throw new Error('fixture history failure'); } },
  } });
  const fault = await broken.collect({ conversationId: 'current' });
  assert.deepEqual(fault.projectHistory, empty('unavailable'));
  assert.deepEqual(fault.context, first.context);
  assert.deepEqual(fault.quota, first.quota);
  assert.equal(fault.apiUsage.status, first.apiUsage.status);
});

test('CDP 在仅开启导航器时推送历史，两项均关闭时跳过采集', async t => {
  const originalWebSocket = globalThis.WebSocket;
  t.after(() => { globalThis.WebSocket = originalWebSocket; });
  let pageCtx = { hasComposer: true, hudEnabled: false, navigatorEnabled: true, docToken: 'doc',
    conversationId: 'current', historyRevision: 'abc123' };
  const expressions = [];
  class FixtureWebSocket extends EventTarget {
    static OPEN = 1;
    readyState = FixtureWebSocket.OPEN;

    constructor() {
      super();
      queueMicrotask(() => this.dispatchEvent(new Event('open')));
    }

    send(raw) {
      const { id, params } = JSON.parse(raw);
      const expression = params.expression;
      expressions.push(expression);
      const result = expression.includes('__agHudReadPageContext')
        ? { result: { value: JSON.stringify(pageCtx) } } : {};
      this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ id, result }) }));
    }

    close() {}
  }
  globalThis.WebSocket = FixtureWebSocket;
  const calls = [];
  const collector = { collect: async input => { calls.push(input); return { projectHistory: { status: 'ok' } }; } };
  const push = () => pushDesktopTelemetryToTarget('ws://127.0.0.1:5123/devtools/page/fixture', collector,
    { targetUrl: 'http://127.0.0.1:5123' });
  assert.equal(await push(), true);
  assert.deepEqual(calls[0], { conversationId: 'current', activeModelName: '', budgetUpdate: null,
    historyRevision: 'abc123', includeProjectHistory: true });
  assert.match(expressions[1], /__agHudUpdate\(\{"projectHistory":\{"status":"ok"\}\}, "doc"\)/);
  pageCtx = { ...pageCtx, navigatorEnabled: false };
  assert.equal(await push(), false);
  assert.equal(calls.length, 1);
  pageCtx = { ...pageCtx, hudEnabled: true, historyRevision: 42 };
  assert.equal(await push(), true);
  assert.equal(calls[1].includeProjectHistory, false);
  assert.equal(calls[1].historyRevision, '');
});
