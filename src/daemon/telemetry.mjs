import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApiUsageCollector } from './telemetry-api-usage.mjs';
import { createContextReader, isValidConversationId } from './telemetry-context.mjs';
import { createQuotaFetcher } from './telemetry-quota.mjs';

export function isPassOnPluginInstalled({ configDir = path.join(os.homedir(), '.gemini', 'config') } = {}) {
  try {
    const manifestPath = path.join(configDir, 'plugins', 'pass-on', 'plugin.json');
    if (!fs.statSync(manifestPath).isFile()) return false;
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    if (!manifest || typeof manifest !== 'object' || manifest.name !== 'pass-on' || manifest.disabled === true) {
      return false;
    }
    const configPath = path.join(configDir, 'config.json');
    if (fs.existsSync(configPath) && fs.statSync(configPath).isFile()) {
      const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      if (config?.plugins?.['pass-on']?.enabled === false) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

function unavailableApiUsage(usingLocalApiKey = false) {
  const empty = { requests: 0, conversations: 0, uncachedIn: 0, cachedIn: 0, output: 0, thinking: 0, totalOut: 0, totalTokens: 0, costUsd: null, unpricedRequests: 0, cacheHitRatePct: null };
  return {
    status: 'unavailable',
    active: Boolean(usingLocalApiKey),
    incomplete: true,
    readFailures: 0,
    updatedAtMs: null,
    current: { ...empty },
    today: { ...empty, byModel: [] },
    month: { ...empty },
    budget: { limitUsd: null, baselineSpentUsd: 0, scope: 'month', sinceMs: null, spentUsd: null, remainingUsd: null, remainingPct: null, updatedAtMs: 0, appliedRequestId: '', failedRequestId: '', saveError: null },
  };
}

export function createDesktopTelemetryCollector(options = {}) {
  const fetchQuota = createQuotaFetcher(options.quota);
  const readContext = createContextReader(options.context);
  const apiUsageOptions = {
    ...(options.context?.conversationsDir ? { conversationsDir: options.context.conversationsDir } : {}),
    ...(options.apiUsage ?? {}),
  };
  const collectApiUsage = createApiUsageCollector(apiUsageOptions);
  const detectPassOnInstalled =
    typeof options.detectPassOnInstalled === 'function'
      ? options.detectPassOnInstalled
      : () => isPassOnPluginInstalled(options.passOnConfigDir ? { configDir: options.passOnConfigDir } : undefined);

  return {
    async collect({
      conversationId,
      activeModelName,
      budgetUpdate = null,
    } = {}) {
      const id = isValidConversationId(conversationId) ? conversationId : null;
      const [quota, { isGenerating, ...context }] = await Promise.all([
        Promise.resolve().then(() => fetchQuota({ activeModelName })).catch(() => ({
          status: 'unavailable',
          stale: false,
          updatedAtMs: null,
          headlinePct: null,
          activePoolId: null,
          pools: [],
          usingLocalApiKey: false,
        })),
        Promise.resolve().then(() => readContext({ conversationId: id, activeModelName })).catch(() => ({
          status: 'unavailable',
          usedTokens: null,
          maxTokens: null,
          usagePct: null,
          modelName: '',
          tokens: null,
          cacheHitRatePct: null,
          lastActivityMs: null,
          justCompacted: false,
          compactAdvice: { level: 'none', shouldNotify: false },
          isGenerating: false,
        })),
      ]);
      const apiUsage = await Promise.resolve()
        .then(() =>
          collectApiUsage({
            conversationId: id,
            usingLocalApiKey: Boolean(quota.usingLocalApiKey),
            budgetUpdate,
          })
        )
        .catch(() => unavailableApiUsage(Boolean(quota.usingLocalApiKey)));
      let passOnInstalled = false;
      try {
        passOnInstalled = Boolean(detectPassOnInstalled());
      } catch {
        passOnInstalled = false;
      }
      return { version: 1, updatedAtMs: Date.now(), conversationId: id, isGenerating, passOnInstalled, context, quota, apiUsage };
    },
  };
}
