/**
 * AntiGravity 2.0 桌面版「右侧极简时间轴 + 居中液态玻璃搜索浮层」纯逻辑模块
 * 特性：
 *   - 零 DOM / 零外部依赖，可直接被 Node 22 单测引用
 *   - 所有导出均采用 `export function` 形式，供 tools/build.mjs 内联至浏览器 IIFE
 */

const URL_EXTRACT_RE = /https?:\/\/[^\s<>"'`]+/gi;
const TRAILING_PUNCT_RE = /[.,;:!?)'"\]}>，。；：！？）》」】]+$/;

function toFiniteNumber(val) {
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeQueryTokens(query) {
  const raw = String(query ?? '').trim();
  if (!raw) return [];
  const seen = new Set();
  const tokens = [];
  for (const part of raw.split(/\s+/)) {
    const t = part.trim();
    if (!t) continue;
    const lk = t.toLowerCase();
    if (seen.has(lk)) continue;
    seen.add(lk);
    tokens.push(t);
  }
  return tokens;
}

function getAttachmentNames(item) {
  if (!Array.isArray(item?.attachments)) return [];
  const out = [];
  for (const att of item.attachments) {
    if (typeof att === 'string') {
      const s = att.trim();
      if (s) out.push(s);
    } else if (att && typeof att.name === 'string') {
      const s = att.name.trim();
      if (s) out.push(s);
    }
  }
  return out;
}

/**
 * 正则提取并去重 http(s):// URL，剥离尾部中英文标点。
 */
export function extractUrlsFromText(text, maxUrls = 20) {
  const limit = Number.isFinite(Number(maxUrls)) ? Math.floor(Number(maxUrls)) : 20;
  if (limit <= 0) return [];
  const source = String(text ?? '');
  if (!source) return [];

  const seen = new Set();
  const results = [];
  URL_EXTRACT_RE.lastIndex = 0;
  let match;
  while ((match = URL_EXTRACT_RE.exec(source)) !== null) {
    let url = match[0];
    while (TRAILING_PUNCT_RE.test(url)) {
      url = url.replace(TRAILING_PUNCT_RE, '');
    }
    if (!url || !/^https?:\/\/\S+/i.test(url)) continue;
    // 剔除仅剩协议头的无效串
    if (/^https?:\/\/$/i.test(url)) continue;
    if (seen.has(url)) continue;
    seen.add(url);
    results.push(url);
    if (results.length >= limit) break;
  }
  return results;
}

/**
 * 过滤并按相关度 / 时间排序搜索结果。
 * - filter: 'all' | 'user' | 'url' | 'media'
 * - onlyStarred: boolean（搭配 starredIds: Set）
 * - query: 空格分词多关键词 AND 模糊匹配（不区分大小写）
 */
export function filterAndRankSearchItems(
  items,
  { query = '', filter = 'all', starredIds = null, onlyStarred = false } = {}
) {
  if (!Array.isArray(items) || items.length === 0) return [];

  const normalizedFilter =
    filter === 'user' || filter === 'url' || filter === 'media' ? filter : 'all';
  const rawQuery = String(query ?? '').trim();
  const rawQueryLower = rawQuery.toLowerCase();
  const tokens = normalizeQueryTokens(rawQuery);
  const tokenLowers = tokens.map((t) => t.toLowerCase());
  const starCheck = onlyStarred
    ? (id) => Boolean(starredIds && typeof starredIds.has === 'function' && starredIds.has(id))
    : null;

  const scored = [];
  for (let idx = 0; idx < items.length; idx += 1) {
    const item = items[idx];
    if (!item || typeof item !== 'object') continue;

    const urls = Array.isArray(item.urls) ? item.urls.filter((u) => typeof u === 'string' && u) : [];
    const attachments = Array.isArray(item.attachments) ? item.attachments : [];
    const attNames = getAttachmentNames(item);

    if (normalizedFilter === 'user' && item.role !== 'user') continue;
    if (normalizedFilter === 'url' && urls.length === 0) continue;
    if (normalizedFilter === 'media' && attachments.length === 0) continue;
    if (starCheck && !starCheck(item.id)) continue;

    const textStr = String(item.text ?? '');
    const titleStr = String(item.convTitle ?? '');
    const textLower = textStr.toLowerCase();
    const titleLower = titleStr.toLowerCase();
    const urlLower = urls.join('\n').toLowerCase();
    const attLower = attNames.join('\n').toLowerCase();

    let score = 0;
    if (tokenLowers.length > 0) {
      let matchedAll = true;
      let earliestPos = Infinity;
      for (const tk of tokenLowers) {
        const titlePos = titleLower.indexOf(tk);
        const textPos = textLower.indexOf(tk);
        const urlPos = urlLower.indexOf(tk);
        const attPos = attLower.indexOf(tk);
        if (titlePos === -1 && textPos === -1 && urlPos === -1 && attPos === -1) {
          matchedAll = false;
          break;
        }
        if (titlePos !== -1) {
          score += 55 + Math.max(0, 12 - Math.floor(titlePos / 4));
        }
        if (textPos !== -1) {
          score += 24 + Math.max(0, 20 - Math.floor(textPos / 20));
          if (textPos < earliestPos) earliestPos = textPos;
        }
        if (urlPos !== -1) score += 14;
        if (attPos !== -1) score += 14;
      }
      if (!matchedAll) continue;

      if (tokenLowers.length > 1 || rawQueryLower.length >= 2) {
        if (titleLower.includes(rawQueryLower)) score += 40;
        const fullTextPos = textLower.indexOf(rawQueryLower);
        if (fullTextPos !== -1) {
          score += 36 + Math.max(0, 16 - Math.floor(fullTextPos / 25));
        }
      }
      if (item.role === 'user') score += 10;
      if (earliestPos < Infinity) {
        score += Math.max(0, 12 - Math.floor(earliestPos / 40));
      }
    }

    const ts = toFiniteNumber(item.timestampMs);
    const order = toFiniteNumber(item.order);
    scored.push({
      item,
      score,
      ts,
      order,
      idx,
    });
  }

  scored.sort((a, b) => {
    if (tokenLowers.length > 0 && a.score !== b.score) {
      return b.score - a.score;
    }
    if (a.ts !== null && b.ts !== null && a.ts !== b.ts) {
      return b.ts - a.ts;
    }
    if (a.ts !== null && b.ts === null) return -1;
    if (a.ts === null && b.ts !== null) return 1;
    if (a.order !== null && b.order !== null && a.order !== b.order) {
      return a.order - b.order;
    }
    return a.idx - b.idx;
  });

  return scored.map((entry) => entry.item);
}

/**
 * 将文本按查询词切分为 [{ text, match }] 数组，用于安全 DOM 高亮渲染（零 HTML 拼接）。
 */
export function splitHighlightParts(text, query) {
  const source = String(text ?? '');
  if (!source) return [];
  const tokens = normalizeQueryTokens(query);
  if (tokens.length === 0) {
    return [{ text: source, match: false }];
  }

  // 长词优先，避免前缀截断较长关键词
  const sortedTokens = [...tokens].sort((a, b) => b.length - a.length);
  const pattern = new RegExp(`(${sortedTokens.map(escapeRegExp).join('|')})`, 'gi');
  const parts = [];
  let lastIndex = 0;
  let match;
  while ((match = pattern.exec(source)) !== null) {
    if (match[0].length === 0) {
      pattern.lastIndex += 1;
      continue;
    }
    if (match.index > lastIndex) {
      parts.push({ text: source.slice(lastIndex, match.index), match: false });
    }
    parts.push({ text: match[0], match: true });
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < source.length) {
    parts.push({ text: source.slice(lastIndex), match: false });
  }
  return parts.length > 0 ? parts : [{ text: source, match: false }];
}

/**
 * 围绕首个匹配关键词截取可读摘要片段；无匹配或无关键词时取开头。
 */
export function formatNavigatorSnippet(text, query, maxLen = 120) {
  const cleaned = String(text ?? '').replace(/\s+/g, ' ').trim();
  const limit = Number.isFinite(Number(maxLen)) ? Math.max(12, Math.floor(Number(maxLen))) : 120;
  if (!cleaned) return '';
  if (cleaned.length <= limit) return cleaned;

  const tokens = normalizeQueryTokens(query);
  let firstMatchIdx = -1;
  if (tokens.length > 0) {
    const lower = cleaned.toLowerCase();
    for (const tk of tokens) {
      const pos = lower.indexOf(tk.toLowerCase());
      if (pos !== -1 && (firstMatchIdx === -1 || pos < firstMatchIdx)) {
        firstMatchIdx = pos;
      }
    }
  }

  if (firstMatchIdx === -1) {
    return `${cleaned.slice(0, limit).trimEnd()}…`;
  }

  const leadPad = Math.floor(limit * 0.3);
  let start = Math.max(0, firstMatchIdx - leadPad);
  let end = start + limit;
  if (end > cleaned.length) {
    end = cleaned.length;
    start = Math.max(0, end - limit);
  }
  const prefix = start > 0 ? '…' : '';
  const suffix = end < cleaned.length ? '…' : '';
  return `${prefix}${cleaned.slice(start, end).trim()}${suffix}`;
}

/**
 * 按会话持久化标星集合（上限每会话 200 条、总会话 100 个）。
 */
export function createNavigatorStarStore({
  storageKey = 'agZhNavStarsV1',
  readStorage = (key) => {
    try {
      return globalThis.window?.localStorage?.getItem(key) ?? null;
    } catch {
      return null;
    }
  },
  writeStorage = (key, value) => {
    try {
      globalThis.window?.localStorage?.setItem(key, value);
    } catch {}
  },
  maxStarsPerConv = 200,
  maxConversations = 100,
  now = () => Date.now(),
} = {}) {
  function normalizeConvId(convId) {
    const s = String(convId ?? '').trim();
    return s || '__default__';
  }

  function loadAll() {
    const map = new Map();
    try {
      const raw = readStorage(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          for (const [convId, entry] of Object.entries(parsed)) {
            if (!convId) continue;
            let rawIds = null;
            let updatedAt = 0;
            if (Array.isArray(entry)) {
              rawIds = entry;
            } else if (entry && typeof entry === 'object' && Array.isArray(entry.ids)) {
              rawIds = entry.ids;
              updatedAt = Number.isFinite(Number(entry.updatedAt)) ? Number(entry.updatedAt) : 0;
            }
            if (!rawIds) continue;
            const seen = new Set();
            const ids = [];
            for (const id of rawIds) {
              const s = String(id ?? '').trim();
              if (!s || seen.has(s)) continue;
              seen.add(s);
              ids.push(s);
            }
            if (ids.length > 0) {
              map.set(convId, {
                ids: ids.slice(-maxStarsPerConv),
                updatedAt,
              });
            }
          }
        }
      }
    } catch {}
    return map;
  }

  function persist(map) {
    if (map.size > maxConversations) {
      const entries = [...map.entries()].sort((a, b) => (a[1].updatedAt || 0) - (b[1].updatedAt || 0));
      const dropCount = map.size - maxConversations;
      for (let i = 0; i < dropCount; i += 1) {
        map.delete(entries[i][0]);
      }
    }
    const obj = {};
    for (const [convId, entry] of map.entries()) {
      if (entry.ids.length > 0) {
        obj[convId] = { ids: entry.ids, updatedAt: entry.updatedAt };
      }
    }
    try {
      writeStorage(storageKey, JSON.stringify(obj));
    } catch {}
  }

  return {
    getStars(convId) {
      const entry = loadAll().get(normalizeConvId(convId));
      return new Set(entry ? entry.ids : []);
    },

    isStarred(convId, itemId) {
      const id = String(itemId ?? '').trim();
      if (!id) return false;
      const entry = loadAll().get(normalizeConvId(convId));
      return Boolean(entry && entry.ids.includes(id));
    },

    toggleStar(convId, itemId) {
      const cid = normalizeConvId(convId);
      const id = String(itemId ?? '').trim();
      if (!id) return false;
      const map = loadAll();
      let entry = map.get(cid);
      if (!entry) {
        entry = { ids: [], updatedAt: now() };
        map.set(cid, entry);
      }
      const idx = entry.ids.indexOf(id);
      let nextStarred;
      if (idx !== -1) {
        entry.ids.splice(idx, 1);
        nextStarred = false;
        if (entry.ids.length === 0) {
          map.delete(cid);
        } else {
          entry.updatedAt = now();
        }
      } else {
        entry.ids.push(id);
        if (entry.ids.length > maxStarsPerConv) {
          entry.ids.splice(0, entry.ids.length - maxStarsPerConv);
        }
        entry.updatedAt = now();
        nextStarred = true;
      }
      persist(map);
      return nextStarred;
    },
  };
}
