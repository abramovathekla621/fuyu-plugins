/// <reference types="node" />
import type { Context } from "fuyu-plugin";
import { formatCompactTokens, formatCurrency, formatLocalDate } from "./format.ts";
import { bindLocale } from "./locale.ts";
import {
  isExchangeRateStale,
  isPricingStale,
  loadCachedExchangeRate,
  loadCachedPricing,
  refreshApiPricing,
  refreshExchangeRate,
  type FetchLike,
} from "./pricingFetcher.ts";
import { estimateTotalCostUsd } from "./pricingMatch.ts";
import {
  METHODS,
  TOPICS,
  modelsForRange,
  totalsForRange,
  type ExchangeRateSnapshot,
  type PluginConfig,
  type PricingSnapshot,
  type UsagePluginState,
  type UsageProblem,
  type UsageRange,
  type UsageSummary,
} from "./protocol.ts";
import { IncrementalUsageScanner, RestrictedAccessError } from "./scanner.ts";
import { loadConfig, normalizeConfig, saveConfig } from "./store.ts";

export const name = "@abramovathekla621/antigravity-usage";
export const inject = {
  clients: null,
  commands: null,
  http: { required: false },
  settings: { required: false },
  locale: { required: false },
  mcp: { required: false },
};

const PRICING_CHECK_INTERVAL_MS = 60 * 60 * 1000;

interface OptionalHostMembers {
  http?: { fetch?: FetchLike };
  mcp?: {
    tool?: (
      toolName: string,
      meta: {
        title?: { "zh-CN": string; en: string };
        description: string;
        inputSchema?: Record<string, unknown> & { type: "object" };
        readOnly?: boolean;
      },
      handler: (args: Record<string, unknown>) => unknown,
    ) => () => void;
  };
}

function resolveFetcher(ctx: Context): FetchLike {
  const opt = ctx as unknown as OptionalHostMembers;
  return (input, init) => {
    const httpFetch = opt.http?.fetch;
    return httpFetch ? httpFetch(input, init) : fetch(input, init);
  };
}

function usageSignature(summary: UsageSummary | null): string {
  if (!summary) return "null";
  const localDay = formatLocalDate(new Date((summary.scannedAt || Math.floor(Date.now() / 1000)) * 1000));
  return [
    localDay,
    summary.today.totalTokens,
    summary.today.requestCount,
    summary.yesterday.totalTokens,
    summary.last30Days.totalTokens,
    summary.last30Days.requestCount,
    summary.databasesScanned,
    summary.generationsScanned,
    summary.lastActivity ?? 0,
    summary.recentPerformance?.lastActivity ?? 0,
  ].join("|");
}

function msUntilNextLocalMidnight(nowMs = Date.now()): number {
  const now = new Date(nowMs);
  const nextMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 2).getTime();
  return Math.max(5_000, nextMidnight - nowMs);
}

function parseRangeArg(value: unknown, fallback: UsageRange): UsageRange {
  if (
    value === "today" ||
    value === "yesterday" ||
    value === "3d" ||
    value === "7d" ||
    value === "30d"
  ) {
    return value;
  }
  return fallback;
}

export function apply(ctx: Context) {
  bindLocale(ctx);
  const opt = ctx as unknown as OptionalHostMembers;
  const fetcher = resolveFetcher(ctx);
  const scanner = new IncrementalUsageScanner();

  let config: PluginConfig = loadConfig(ctx.dataDir);
  let usage: UsageSummary | null = null;
  let pricing: PricingSnapshot = loadCachedPricing(ctx.dataDir);
  let exchangeRate: ExchangeRateSnapshot = loadCachedExchangeRate(
    ctx.dataDir,
    config.fallbackRate,
    config.autoFetchRate,
  );
  let cacheLoaded = false;
  let scanning = false;
  let pendingRescan: { forceFull: boolean; alwaysPublish: boolean } | null = null;
  let pricingRefreshing = false;
  let problem: UsageProblem | null = null;
  let disposed = false;
  let lastUsageSig = "";
  let stopScanTimer: (() => Promise<void>) | null = null;
  let stopPricingTimer: (() => Promise<void>) | null = null;
  let stopMidnightTimer: (() => Promise<void>) | null = null;
  let persistChain: Promise<void> = Promise.resolve();
  let persistQueued = false;

  ctx.effect(() => () => {
    disposed = true;
  });

  const snapshot = (): UsagePluginState => ({
    config,
    usage,
    pricing,
    exchangeRate,
    scanning,
    pricingRefreshing,
    problem,
    updatedAt: Date.now(),
  });

  const publish = () => {
    if (disposed) return;
    try {
      ctx.clients.publish(TOPICS.state, snapshot());
    } catch {
      // Ignore if host is tearing down
    }
  };

  function schedulePersistCache(): void {
    if (disposed || persistQueued) return;
    persistQueued = true;
    persistChain = persistChain
      .then(async () => {
        persistQueued = false;
        if (disposed) return;
        await scanner.savePersistentCacheAsync(ctx.dataDir);
      })
      .catch(() => {
        persistQueued = false;
      });
  }

  async function runScan(forceFull = false, alwaysPublish = true): Promise<UsagePluginState> {
    if (disposed) return snapshot();
    if (scanning) {
      if (forceFull || alwaysPublish) {
        pendingRescan = {
          forceFull: Boolean(pendingRescan?.forceFull || forceFull),
          alwaysPublish: Boolean(pendingRescan?.alwaysPublish || alwaysPublish),
        };
      }
      return snapshot();
    }
    scanning = true;
    if (alwaysPublish) publish();

    try {
      if (!cacheLoaded) {
        cacheLoaded = true;
        if (!forceFull) {
          await scanner.loadPersistentCacheAsync(ctx.dataDir);
          if (disposed) {
            scanning = false;
            return snapshot();
          }
        }
      }

      const next = await scanner.scanAsync(
        {
          scanDefaultGemini: config.scanDefaultGemini,
          extraDirs: config.extraDirs,
          forceFull,
        },
        () => ctx.sleep(0),
      );
      if (disposed) {
        scanning = false;
        return snapshot();
      }
      if (next.databasesChanged > 0 || forceFull) {
        schedulePersistCache();
      }
      const sig = usageSignature(next);
      const changed = sig !== lastUsageSig || problem !== null || forceFull;
      usage = next;
      problem = null;
      lastUsageSig = sig;
      scanning = false;
      if (alwaysPublish || changed) publish();
    } catch (error) {
      scanning = false;
      if (disposed) return snapshot();
      const msg = error instanceof Error ? error.message : String(error);
      if (error instanceof RestrictedAccessError) {
        problem = { kind: "restricted", message: msg };
      } else if (/sqlite|DatabaseSync/i.test(msg)) {
        problem = { kind: "sqlite_unavailable", message: msg };
      } else {
        problem = { kind: "scan_error", message: msg };
      }
      publish();
    }

    if (pendingRescan && !disposed) {
      const queued = pendingRescan;
      pendingRescan = null;
      return runScan(queued.forceFull, queued.alwaysPublish);
    }

    return snapshot();
  }

  async function runPricingSync(force = false): Promise<UsagePluginState> {
    if (disposed || pricingRefreshing) return snapshot();
    const now = new Date();
    const pricingStale = force || isPricingStale(pricing, now);
    const rateStale = config.autoFetchRate && (force || isExchangeRateStale(exchangeRate, true, now));
    if (!pricingStale && !rateStale) return snapshot();

    pricingRefreshing = true;
    publish();
    try {
      const [nextPricing, nextRate] = await Promise.all([
        pricingStale ? refreshApiPricing(ctx.dataDir, fetcher, force, now) : Promise.resolve(pricing),
        rateStale || force
          ? refreshExchangeRate(
              ctx.dataDir,
              fetcher,
              config.fallbackRate,
              config.autoFetchRate,
              force,
              now,
            )
          : Promise.resolve(exchangeRate),
      ]);
      if (!disposed) {
        pricing = nextPricing;
        exchangeRate = nextRate;
      }
    } finally {
      pricingRefreshing = false;
      publish();
    }
    return snapshot();
  }

  function syncScanSchedule(): void {
    if (stopScanTimer) {
      void stopScanTimer();
      stopScanTimer = null;
    }
    if (config.refreshIntervalSec <= 0) return;
    stopScanTimer = ctx.setInterval(() => {
      // Background incremental poll: skips full UI flicker and only broadcasts when data changes.
      void runScan(false, false);
    }, config.refreshIntervalSec * 1000);
  }

  function syncPricingSchedule(): void {
    if (stopPricingTimer) {
      void stopPricingTimer();
      stopPricingTimer = null;
    }
    stopPricingTimer = ctx.setInterval(() => {
      void runPricingSync(false);
    }, PRICING_CHECK_INTERVAL_MS);
  }

  function scheduleMidnightRollover(): void {
    if (stopMidnightTimer) {
      void stopMidnightTimer();
      stopMidnightTimer = null;
    }
    if (disposed) return;
    stopMidnightTimer = ctx.setTimeout(() => {
      stopMidnightTimer = null;
      if (disposed) return;
      void runScan(false, false);
      scheduleMidnightRollover();
    }, msUntilNextLocalMidnight());
  }

  async function updateConfig(rawPatch: unknown): Promise<UsagePluginState> {
    const prev = config;
    config = normalizeConfig(rawPatch, config);
    saveConfig(ctx.dataDir, config);

    if (config.refreshIntervalSec !== prev.refreshIntervalSec) {
      syncScanSchedule();
    }

    const dirsChanged =
      config.scanDefaultGemini !== prev.scanDefaultGemini ||
      JSON.stringify(config.extraDirs) !== JSON.stringify(prev.extraDirs);

    const rateConfigChanged =
      config.autoFetchRate !== prev.autoFetchRate || config.fallbackRate !== prev.fallbackRate;

    if (rateConfigChanged) {
      exchangeRate = loadCachedExchangeRate(
        ctx.dataDir,
        config.fallbackRate,
        config.autoFetchRate,
      );
      if (config.autoFetchRate && isExchangeRateStale(exchangeRate, true)) {
        void runPricingSync(false);
      }
    }

    if (dirsChanged) {
      if (!scanning) scanner.clearCache();
      return runScan(true, true);
    }

    publish();
    return snapshot();
  }

  ctx.clients.handle(METHODS.getState, () => snapshot());
  ctx.clients.handle(METHODS.refreshUsage, (params: unknown) => {
    const forceFull =
      Boolean(params && typeof params === "object" && (params as { forceFull?: unknown }).forceFull === true);
    return runScan(forceFull, true);
  });
  ctx.clients.handle(METHODS.refreshPricing, () => runPricingSync(true));
  ctx.clients.handle(METHODS.updateConfig, (params: unknown) => updateConfig(params));

  ctx.commands.register("refresh", () => runScan(false, true));
  ctx.commands.register("refreshPricing", () => runPricingSync(true));

  // Optional MCP read-only tool so AI agents can query local Antigravity token usage & cost.
  try {
    opt.mcp?.tool?.(
      "usage_summary",
      {
        title: { "zh-CN": "Antigravity 本地用量摘要", en: "Antigravity local usage summary" },
        description:
          "Read local Antigravity token usage and estimated API-equivalent cost for today, yesterday, 3d, 7d or 30d.",
        inputSchema: {
          type: "object",
          properties: {
            range: {
              type: "string",
              enum: ["today", "yesterday", "3d", "7d", "30d"],
              description: "Time window to summarize (default: today).",
            },
            refresh: {
              type: "boolean",
              description: "Run an incremental scan before answering (default: true).",
            },
          },
        },
        readOnly: true,
      },
      async (args) => {
        const range = parseRangeArg(args?.range, config.defaultRange);
        if (args?.refresh !== false) await runScan(false, false);
        const totals = totalsForRange(usage, range);
        const models = modelsForRange(usage, range);
        const cost = estimateTotalCostUsd(models, pricing.prices);
        return {
          range,
          currency: config.currency,
          estimatedCost: formatCurrency(cost.usd, config.currency, exchangeRate.rate),
          estimatedCostUsd: Number(cost.usd.toFixed(4)),
          unpricedModels: cost.unpricedModels,
          totalTokens: totals.totalTokens,
          totalTokensCompact: formatCompactTokens(totals.totalTokens),
          inputTokens: totals.inputTokens,
          outputTokens: totals.outputTokens,
          cachedTokens: totals.cachedTokens,
          requestCount: totals.requestCount,
          models: models.slice(0, 10),
          recentPerformance: usage?.recentPerformance ?? null,
          scannedAt: usage?.scannedAt ?? null,
          problem,
        };
      },
    );
  } catch {
    // Restricted mode or older Fuyu without MCP support: keep plugin running smoothly.
  }

  // Initial startup scan & background schedules
  syncScanSchedule();
  syncPricingSchedule();
  scheduleMidnightRollover();
  void runScan(false, true);
  void runPricingSync(false);
}
