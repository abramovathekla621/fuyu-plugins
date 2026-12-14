/// <reference types="node" />
import type { Context } from "fuyu-plugin";
import { messagesV1 } from "fuyu-plugin/services";
import { CryptoAlertEngine, type AlertTrigger } from "./alerts.ts";
import { formatCryptoPrice, formatPercent } from "./format.ts";
import { loadCachedFxRate, refreshFxRate } from "./fxRate.ts";
import { bindLocale, currentLocale } from "./locale.ts";
import {
  METHODS,
  TOPICS,
  exchangeDisplayName,
  type CandlePoint,
  type ChartRange,
  type ChartSeries,
  type CryptoPluginConfig,
  type CryptoPluginState,
  type CryptoQuote,
  type CryptoTickUpdate,
  type ExchangeId,
  type ExchangeRateInfo,
  type PairSearchResult,
  type TriggeredAlertEvent,
  type WatchItem,
  type WsConnStatus,
} from "./protocol.ts";
import { binanceProvider } from "./providers/binance.ts";
import { gateProvider } from "./providers/gate.ts";
import { okxProvider } from "./providers/okx.ts";
import type {
  ExchangeProvider,
  FetchLike,
  TickerPatch,
  TimerScheduler,
  WebSocketFactory,
} from "./providers/types.ts";
import { ExchangeWsManager } from "./providers/wsManager.ts";
import { loadCachedQuotes, loadConfig, normalizeConfig, saveCachedQuotes, saveConfig } from "./store.ts";
import { textFor } from "./text.ts";

export const name = "@abramovathekla621/crypto-ticker";
export const inject = {
  clients: null,
  commands: null,
  http: { required: false },
  settings: { required: false },
  locale: { required: false },
  "messages/v1": { required: false },
  mcp: { required: false },
};

const PROVIDERS: Record<ExchangeId, ExchangeProvider> = {
  gate: gateProvider,
  binance: binanceProvider,
  okx: okxProvider,
};

const WS_FLUSH_INTERVAL_MS = 1_000;
const SPARKLINE_REFRESH_MS = 10 * 60 * 1000;
const CHART_CACHE_TTL_MS = 60 * 1000;
const FX_CHECK_INTERVAL_MS = 60 * 60 * 1000;
const CACHE_PERSIST_INTERVAL_MS = 60 * 1000;
const MAX_RECENT_ALERTS = 30;
const MAX_SPARKLINE_POINTS = 36;

interface OptionalHostMembers {
  http?: { fetch?: FetchLike };
  settings?: {
    setup?: (state: { needed: boolean; hint?: { "zh-CN": string; en: string } }) => void;
  };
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

export interface HostTestDeps {
  fetcher?: FetchLike;
  createWebSocket?: WebSocketFactory;
  now?: () => number;
}

function resolveFetcher(ctx: Context, override?: FetchLike): FetchLike {
  if (override) return override;
  const opt = ctx as unknown as OptionalHostMembers;
  return (input, init) => {
    const httpFetch = opt.http?.fetch;
    return httpFetch ? httpFetch(input, init) : fetch(input, init);
  };
}

function downsampleSparkline(candles: readonly CandlePoint[], maxPoints = MAX_SPARKLINE_POINTS): number[] {
  if (candles.length === 0) return [];
  if (candles.length <= maxPoints) return candles.map((c) => c.close);
  const out: number[] = [];
  const step = (candles.length - 1) / (maxPoints - 1);
  for (let i = 0; i < maxPoints; i += 1) {
    out.push(candles[Math.round(i * step)].close);
  }
  return out;
}

function parseChartRange(value: unknown): ChartRange | null {
  if (value === "1h" || value === "24h" || value === "7d") return value;
  return null;
}

export function apply(ctx: Context, deps: HostTestDeps = {}) {
  bindLocale(ctx);
  const opt = ctx as unknown as OptionalHostMembers;
  const fetcher = resolveFetcher(ctx, deps.fetcher);
  const nowFn = deps.now ?? (() => Date.now());

  let messagesService: ReturnType<typeof ctx.services.get<typeof messagesV1>> | null = null;
  try {
    messagesService = ctx.services.get(messagesV1);
  } catch {
    messagesService = null;
  }

  let config: CryptoPluginConfig = loadConfig(ctx.dataDir);
  const quotes: Record<string, CryptoQuote> = loadCachedQuotes(ctx.dataDir);
  let selectedId: string | null = config.watchlist[0]?.id ?? null;
  let chartRange: ChartRange = "24h";
  let chart: ChartSeries | null = null;
  let chartLoading = false;
  let wsStatus: Record<ExchangeId, WsConnStatus> = {
    gate: "disabled",
    binance: "disabled",
    okx: "disabled",
  };
  let exchangeRate: ExchangeRateInfo = loadCachedFxRate(
    ctx.dataDir,
    config.fallbackRate,
    config.autoFetchRate,
  );
  let recentAlerts: TriggeredAlertEvent[] = [];
  let barIndex = 0;
  let refreshing = false;
  let lastSyncAt: number | null = null;
  let error: string | null = null;
  let disposed = false;
  let tickDirty = false;
  let fullStateDirty = false;
  let quotesCacheDirty = false;
  let lastTickSig = "";
  let consecutiveFailures = 0;
  let lastNotifiedItemId: string | null = null;

  const chartCache = new Map<string, ChartSeries>();
  const sparklineFetchedAt = new Map<string, number>();
  const alertEngine = new CryptoAlertEngine();

  let stopRestTimer: (() => Promise<void>) | null = null;
  let stopBarTimer: (() => Promise<void>) | null = null;
  let stopFlushTimer: (() => Promise<void>) | null = null;
  let stopPersistTimer: (() => Promise<void>) | null = null;
  let stopFxTimer: (() => Promise<void>) | null = null;

  const scheduler: TimerScheduler = {
    setTimeout(fn, ms) {
      const stop = ctx.setTimeout(fn, ms);
      return () => {
        void stop();
      };
    },
    setInterval(fn, ms) {
      const stop = ctx.setInterval(fn, ms);
      return () => {
        void stop();
      };
    },
  };

  function reportSetupState(): void {
    try {
      opt.settings?.setup?.({
        needed: config.watchlist.length === 0,
        hint: { "zh-CN": "添加至少一个自选币种", en: "Add at least one crypto pair" },
      });
    } catch {
      // Optional on older Fuyu builds
    }
  }

  function activeQuotesSnapshot(): Record<string, CryptoQuote> {
    const activeQuotes: Record<string, CryptoQuote> = {};
    for (const item of config.watchlist) {
      if (quotes[item.id]) activeQuotes[item.id] = quotes[item.id];
    }
    return activeQuotes;
  }

  function snapshot(): CryptoPluginState {
    return {
      config,
      quotes: activeQuotesSnapshot(),
      selectedId,
      chartRange,
      chart,
      chartLoading,
      wsStatus: { ...wsStatus },
      exchangeRate: { ...exchangeRate },
      recentAlerts: recentAlerts.slice(0, MAX_RECENT_ALERTS),
      barIndex,
      refreshing,
      lastSyncAt,
      error,
      updatedAt: nowFn(),
    };
  }

  function tickSignature(activeQuotes: Record<string, CryptoQuote>): string {
    const parts: string[] = [
      String(barIndex),
      wsStatus.gate,
      wsStatus.binance,
      wsStatus.okx,
      error ?? "",
    ];
    for (const item of config.watchlist) {
      const q = activeQuotes[item.id];
      parts.push(q ? `${item.id}:${q.price}:${q.changePercent24h.toFixed(2)}` : `${item.id}:-`);
    }
    return parts.join("|");
  }

  function publish(): void {
    if (disposed) return;
    tickDirty = false;
    fullStateDirty = false;
    const snap = snapshot();
    lastTickSig = tickSignature(snap.quotes);
    try {
      ctx.clients.publish(TOPICS.state, snap);
    } catch {
      // Host may be tearing down
    }
  }

  function publishTicksOnly(): void {
    if (disposed) return;
    if (fullStateDirty) {
      publish();
      return;
    }
    tickDirty = false;
    const activeQuotes = activeQuotesSnapshot();
    const sig = tickSignature(activeQuotes);
    if (sig === lastTickSig) return;
    lastTickSig = sig;
    const payload: CryptoTickUpdate = {
      quotes: activeQuotes,
      barIndex,
      wsStatus: { ...wsStatus },
      lastSyncAt,
      error,
      updatedAt: nowFn(),
    };
    try {
      ctx.clients.publish(TOPICS.ticks, payload);
    } catch {
      // Host may be tearing down
    }
  }

  function findWatchItem(itemId: string): WatchItem | undefined {
    return config.watchlist.find((item) => item.id === itemId);
  }

  function ensureSelection(): void {
    if (config.watchlist.length === 0) {
      selectedId = null;
      chart = null;
      return;
    }
    if (!selectedId || !findWatchItem(selectedId)) {
      selectedId = config.watchlist[0].id;
    }
    if (barIndex >= config.watchlist.length) {
      barIndex = 0;
    }
  }

  async function dispatchAlertTriggers(triggers: readonly AlertTrigger[]): Promise<void> {
    if (triggers.length === 0 || disposed) return;
    const copy = textFor(currentLocale());
    const durationMs = config.notifyDurationSec * 1000;

    for (const trig of triggers) {
      const item = findWatchItem(trig.itemId);
      const exLabel = exchangeDisplayName(trig.exchange);
      const priceText = formatCryptoPrice(trig.price, {
        currency: config.currency,
        rate: exchangeRate.rate,
        precision: item?.precision,
      });

      let title: string;
      let body: string;
      let detail: string;

      if ("targetPrice" in trig) {
        const dir = trig.kind === "price_above" ? "above" : "below";
        const targetText = formatCryptoPrice(trig.targetPrice, {
          currency: config.currency,
          rate: exchangeRate.rate,
          precision: item?.precision,
        });
        title = copy.noticePriceTitle(trig.symbol, dir);
        body = copy.noticePriceBody(exLabel, priceText, targetText);
        detail = `${dir === "above" ? copy.alertAbove : copy.alertBelow} ${targetText}`;
      } else {
        const up = trig.kind === "volatility_up";
        const pctText = formatPercent(trig.changePct);
        const fromText = formatCryptoPrice(trig.basePrice, {
          currency: config.currency,
          rate: exchangeRate.rate,
          precision: item?.precision,
        });
        title = copy.noticeVolTitle(trig.symbol, pctText, up);
        body = copy.noticeVolBody(exLabel, trig.windowMin, fromText, priceText);
        detail = `${trig.windowMin}m ${pctText}`;
      }

      const eventRecord: TriggeredAlertEvent = {
        id: `${trig.kind}:${trig.itemId}:${trig.triggeredAt}`,
        kind: trig.kind,
        itemId: trig.itemId,
        symbol: trig.symbol,
        exchange: trig.exchange,
        price: trig.price,
        detail,
        triggeredAt: trig.triggeredAt,
      };
      recentAlerts = [eventRecord, ...recentAlerts].slice(0, MAX_RECENT_ALERTS);
      lastNotifiedItemId = trig.itemId;
      fullStateDirty = true;
      tickDirty = true;

      if (messagesService) {
        try {
          await messagesService.notify({
            source: name,
            pluginId: name,
            title,
            body,
            receivedAt: trig.triggeredAt,
            durationMs,
            actions: [copy.noticeOpenAction],
          });
        } catch {
          // Island notification rejection is non-fatal
        }
      }
    }
  }

  function applyTickerPatch(patch: TickerPatch): void {
    const item = findWatchItem(patch.id);
    if (!item) return;

    const prev = quotes[patch.id];
    let sparkline: number[];
    if (prev?.sparkline && prev.sparkline.length > 0) {
      sparkline = prev.sparkline;
      sparkline[sparkline.length - 1] = patch.price;
    } else {
      sparkline = [patch.open24h > 0 ? patch.open24h : patch.price, patch.price];
    }

    quotes[patch.id] = {
      ...patch,
      sparkline,
    };
    lastSyncAt = Math.max(lastSyncAt ?? 0, patch.updatedAt);
    quotesCacheDirty = true;
    error = null;

    // Update the active chart's rightmost point in place without allocating full copies on every tick.
    if (chart && chart.id === patch.id && chart.points.length > 0) {
      const tail = chart.points[chart.points.length - 1];
      tail.close = patch.price;
      if (patch.price > tail.high) tail.high = patch.price;
      if (patch.price < tail.low) tail.low = patch.price;
    }

    const { triggers, rulesChanged } = alertEngine.evaluateTick({
      item,
      price: patch.price,
      nowMs: nowFn(),
      alertsEnabled: config.alertsEnabled,
      priceAlerts: config.priceAlerts,
      volatility: config.volatilityAlert,
    });

    if (rulesChanged) {
      saveConfig(ctx.dataDir, config);
      fullStateDirty = true;
    }
    if (triggers.length > 0) {
      void dispatchAlertTriggers(triggers);
    }
    tickDirty = true;
  }

  const wsManager = new ExchangeWsManager({
    scheduler,
    createWebSocket: deps.createWebSocket,
    onTick: (patch) => {
      if (disposed) return;
      applyTickerPatch(patch);
    },
    onStatusChange: (next) => {
      wsStatus = next;
      publish();
    },
  });

  async function loadChartFor(itemId: string, range: ChartRange, force = false): Promise<void> {
    const item = findWatchItem(itemId);
    if (!item || disposed) {
      chart = null;
      chartLoading = false;
      publish();
      return;
    }

    const cacheKey = `${itemId}|${range}`;
    const cached = chartCache.get(cacheKey);
    if (!force && cached && nowFn() - cached.fetchedAt < CHART_CACHE_TTL_MS) {
      chart = cached;
      chartLoading = false;
      publish();
      return;
    }

    chartLoading = true;
    publish();
    try {
      const points = await PROVIDERS[item.exchange].fetchCandles(item, range, fetcher);
      if (disposed) return;
      if (points.length > 0) {
        const series: ChartSeries = { id: itemId, range, points, fetchedAt: nowFn() };
        chartCache.set(cacheKey, series);
        if (range === "24h" && quotes[itemId]) {
          quotes[itemId] = { ...quotes[itemId], sparkline: downsampleSparkline(points) };
          sparklineFetchedAt.set(itemId, nowFn());
          quotesCacheDirty = true;
        }
        if (selectedId === itemId && chartRange === range) {
          chart = series;
        }
      }
    } catch {
      // Keep previous chart on transient error
    } finally {
      if (!disposed && selectedId === itemId && chartRange === range) {
        chartLoading = false;
        publish();
      }
    }
  }

  async function refreshMissingSparklines(): Promise<void> {
    if (disposed || config.watchlist.length === 0) return;
    const now = nowFn();
    const staleItems = config.watchlist.filter((item) => {
      const last = sparklineFetchedAt.get(item.id) ?? 0;
      const existing = quotes[item.id]?.sparkline?.length ?? 0;
      return existing < 6 || now - last >= SPARKLINE_REFRESH_MS;
    });
    if (staleItems.length === 0) return;

    const batch = staleItems.slice(0, 8);
    await Promise.allSettled(
      batch.map(async (item) => {
        try {
          const points = await PROVIDERS[item.exchange].fetchCandles(item, "24h", fetcher);
          if (disposed || points.length === 0) return;
          const spark = downsampleSparkline(points);
          sparklineFetchedAt.set(item.id, nowFn());
          chartCache.set(`${item.id}|24h`, { id: item.id, range: "24h", points, fetchedAt: nowFn() });
          if (quotes[item.id]) {
            quotes[item.id] = { ...quotes[item.id], sparkline: spark };
            quotesCacheDirty = true;
            tickDirty = true;
          }
          if (selectedId === item.id && chartRange === "24h" && !chart) {
            chart = { id: item.id, range: "24h", points, fetchedAt: nowFn() };
          }
        } catch {
          // Ignore individual sparkline error
        }
      }),
    );
  }

  async function refreshRest(forceAll = false): Promise<CryptoPluginState> {
    if (disposed || refreshing) return snapshot();
    ensureSelection();
    if (config.wsEnabled) {
      wsManager.ensureHealthy(nowFn());
    }
    if (config.watchlist.length === 0) {
      publish();
      return snapshot();
    }

    const grouped: Record<ExchangeId, WatchItem[]> = { gate: [], binance: [], okx: [] };
    for (const item of config.watchlist) {
      // When WS is healthy, skip routine REST ticker polls unless forced.
      if (!forceAll && config.wsEnabled && wsStatus[item.exchange] === "connected" && quotes[item.id]?.source === "ws") {
        continue;
      }
      grouped[item.exchange].push(item);
    }

    const activeExchanges = (["gate", "binance", "okx"] as ExchangeId[]).filter(
      (ex) => grouped[ex].length > 0,
    );

    if (activeExchanges.length === 0) {
      if (forceAll && selectedId) {
        await loadChartFor(selectedId, chartRange, true);
      }
      return snapshot();
    }

    refreshing = true;
    if (forceAll) publish();

    try {
      const results = await Promise.allSettled(
        activeExchanges.map((ex) => PROVIDERS[ex].fetchTickers(grouped[ex], fetcher)),
      );
      if (disposed) return snapshot();

      let applied = 0;
      const errs: string[] = [];
      for (let i = 0; i < results.length; i += 1) {
        const res = results[i];
        const ex = activeExchanges[i];
        if (res.status === "fulfilled") {
          for (const patch of res.value) {
            applyTickerPatch(patch);
            applied += 1;
          }
        } else {
          const msg = res.reason instanceof Error ? res.reason.message : String(res.reason);
          errs.push(`${exchangeDisplayName(ex)}: ${msg}`);
        }
      }

      if (applied > 0) {
        consecutiveFailures = 0;
        error = errs.length > 0 ? errs.join("; ") : null;
      } else if (errs.length > 0) {
        consecutiveFailures += 1;
        error = errs.join("; ");
      }
    } finally {
      refreshing = false;
      publish();
    }

    if (selectedId && (!chart || forceAll)) {
      await loadChartFor(selectedId, chartRange, forceAll);
    }
    void refreshMissingSparklines();

    return snapshot();
  }

  function syncRestSchedule(): void {
    if (stopRestTimer) {
      void stopRestTimer();
      stopRestTimer = null;
    }
    const baseMs = Math.max(10, config.restFallbackSec) * 1000;
    const backoffFactor = consecutiveFailures > 0 ? Math.min(8, 2 ** (consecutiveFailures - 1)) : 1;
    const intervalMs = Math.min(5 * 60 * 1000, baseMs * backoffFactor);
    stopRestTimer = ctx.setInterval(() => {
      void refreshRest(false);
    }, intervalMs);
  }

  function syncBarRotation(): void {
    if (stopBarTimer) {
      void stopBarTimer();
      stopBarTimer = null;
    }
    if (config.barMode !== "rotate" || config.watchlist.length <= 1) {
      barIndex = 0;
      return;
    }
    stopBarTimer = ctx.setInterval(() => {
      if (disposed || config.watchlist.length <= 1) return;
      barIndex = (barIndex + 1) % config.watchlist.length;
      publishTicksOnly();
    }, Math.max(2, config.barRotateSec) * 1000);
  }

  async function syncFx(force = false): Promise<void> {
    const next = await refreshFxRate(
      ctx.dataDir,
      fetcher,
      config.fallbackRate,
      config.autoFetchRate,
      force,
    );
    if (!disposed) {
      exchangeRate = next;
      publish();
    }
  }

  async function handleUpdateConfig(rawPatch: unknown): Promise<CryptoPluginState> {
    const prev = config;
    config = normalizeConfig(rawPatch, config);
    saveConfig(ctx.dataDir, config);
    reportSetupState();
    ensureSelection();

    const activeIds = new Set(config.watchlist.map((item) => item.id));
    alertEngine.pruneSymbols(activeIds);

    const watchlistChanged =
      JSON.stringify(config.watchlist.map((i) => i.id)) !== JSON.stringify(prev.watchlist.map((i) => i.id));
    const wsChanged = config.wsEnabled !== prev.wsEnabled || watchlistChanged;
    const barChanged =
      config.barMode !== prev.barMode || config.barRotateSec !== prev.barRotateSec || watchlistChanged;
    const restChanged = config.restFallbackSec !== prev.restFallbackSec;
    const fxChanged =
      config.autoFetchRate !== prev.autoFetchRate || config.fallbackRate !== prev.fallbackRate;

    if (wsChanged) {
      wsManager.sync(config.watchlist, config.wsEnabled);
    }
    if (barChanged) {
      syncBarRotation();
    }
    if (restChanged) {
      syncRestSchedule();
    }
    if (fxChanged) {
      exchangeRate = loadCachedFxRate(ctx.dataDir, config.fallbackRate, config.autoFetchRate);
      if (config.autoFetchRate) void syncFx(false);
    }

    publish();

    if (watchlistChanged) {
      await refreshRest(true);
      if (selectedId) {
        await loadChartFor(selectedId, chartRange, false);
      }
    }

    return snapshot();
  }

  async function handleSearchPairs(params: unknown): Promise<PairSearchResult[]> {
    const obj = params && typeof params === "object" ? (params as Record<string, unknown>) : {};
    const query = typeof obj.query === "string" ? obj.query.trim() : "";
    if (!query) return [];
    const ex = obj.exchange;
    const targets: ExchangeId[] =
      ex === "gate" || ex === "binance" || ex === "okx" ? [ex] : ["gate", "binance", "okx"];

    const settled = await Promise.allSettled(
      targets.map((exchange) => PROVIDERS[exchange].searchPairs(query, fetcher)),
    );
    const merged: PairSearchResult[] = [];
    for (const res of settled) {
      if (res.status === "fulfilled") merged.push(...res.value);
    }
    const q = query.toUpperCase();
    merged.sort((a, b) => {
      const exactA = a.base === q ? 1 : 0;
      const exactB = b.base === q ? 1 : 0;
      if (exactA !== exactB) return exactB - exactA;
      const usdtA = a.quote === "USDT" ? 1 : 0;
      const usdtB = b.quote === "USDT" ? 1 : 0;
      if (usdtA !== usdtB) return usdtB - usdtA;
      return (b.quoteVolume24h ?? 0) - (a.quoteVolume24h ?? 0) || a.base.localeCompare(b.base);
    });
    return merged.slice(0, 30);
  }

  async function handleSendTestAlert(): Promise<{ shown: boolean }> {
    if (!messagesService) return { shown: false };
    const copy = textFor(currentLocale());
    try {
      const res = await messagesService.notify({
        source: name,
        pluginId: name,
        title: copy.testNoticeTitle,
        body: copy.testNoticeBody,
        durationMs: config.notifyDurationSec * 1000,
        actions: [copy.noticeOpenAction],
      });
      return { shown: Boolean(res?.shown) };
    } catch {
      return { shown: false };
    }
  }

  const offAction = messagesService?.on("action", (event) => {
    if (event.pluginId !== name && event.source !== name) return;
    if (lastNotifiedItemId && findWatchItem(lastNotifiedItemId)) {
      selectedId = lastNotifiedItemId;
      void loadChartFor(selectedId, chartRange, false);
      publish();
    }
  });

  ctx.effect(() => () => {
    disposed = true;
    offAction?.();
    wsManager.stop();
    if (quotesCacheDirty) {
      saveCachedQuotes(ctx.dataDir, quotes);
      quotesCacheDirty = false;
    }
  });

  ctx.clients.handle(METHODS.getState, () => snapshot());
  ctx.clients.handle(METHODS.refresh, () => refreshRest(true));
  ctx.clients.handle(METHODS.selectCoin, async (params: unknown) => {
    const id =
      params && typeof params === "object" && typeof (params as { id?: unknown }).id === "string"
        ? (params as { id: string }).id
        : null;
    if (id && findWatchItem(id)) {
      selectedId = id;
      await loadChartFor(id, chartRange, false);
    }
    return snapshot();
  });
  ctx.clients.handle(METHODS.setChartRange, async (params: unknown) => {
    const nextRange =
      params && typeof params === "object"
        ? parseChartRange((params as { range?: unknown }).range)
        : null;
    if (nextRange && nextRange !== chartRange) {
      chartRange = nextRange;
      if (selectedId) {
        await loadChartFor(selectedId, chartRange, false);
      } else {
        publish();
      }
    }
    return snapshot();
  });
  ctx.clients.handle(METHODS.updateConfig, (params: unknown) => handleUpdateConfig(params));
  ctx.clients.handle(METHODS.searchPairs, (params: unknown) => handleSearchPairs(params));
  ctx.clients.handle(METHODS.sendTestAlert, () => handleSendTestAlert());
  ctx.clients.handle(METHODS.clearRecentAlerts, () => {
    recentAlerts = [];
    publish();
    return snapshot();
  });

  ctx.commands.register("refresh", () => refreshRest(true));

  try {
    opt.mcp?.tool?.(
      "crypto_quotes",
      {
        title: { "zh-CN": "加密币实时行情摘要", en: "Live crypto watchlist quotes" },
        description:
          "Read live spot prices, 24h changes, WebSocket status, and active price/volatility alerts for watched Gate, Binance, and OKX coins.",
        inputSchema: {
          type: "object",
          properties: {
            refresh: {
              type: "boolean",
              description: "Force a fresh REST fetch before replying (default: false).",
            },
          },
        },
        readOnly: true,
      },
      async (args) => {
        if (args?.refresh === true) await refreshRest(true);
        return {
          currency: config.currency,
          usdToCny: exchangeRate.rate,
          wsStatus,
          items: config.watchlist.map((item) => {
            const q = quotes[item.id];
            return {
              id: item.id,
              exchange: item.exchange,
              symbol: `${item.base}/${item.quote}`,
              name: item.name ?? item.base,
              price: q?.price ?? null,
              priceFormatted: q
                ? formatCryptoPrice(q.price, {
                    currency: config.currency,
                    rate: exchangeRate.rate,
                    precision: item.precision,
                  })
                : null,
              changePercent24h: q ? Number(q.changePercent24h.toFixed(2)) : null,
              high24h: q?.high24h ?? null,
              low24h: q?.low24h ?? null,
              quoteVolume24h: q?.quoteVolume24h ?? null,
              source: q?.source ?? null,
              updatedAt: q?.updatedAt ?? null,
            };
          }),
          activePriceAlerts: config.priceAlerts.filter((r) => r.enabled).length,
          volatilityAlert: config.volatilityAlert,
          recentAlerts: recentAlerts.slice(0, 5),
        };
      },
    );
  } catch {
    // Older Fuyu or restricted build without MCP
  }

  // Coalesce second-level WebSocket updates into lightweight 1-second tick broadcasts (skipping chart/config payload).
  stopFlushTimer = ctx.setInterval(() => {
    if (tickDirty || fullStateDirty) publishTicksOnly();
  }, WS_FLUSH_INTERVAL_MS);

  stopPersistTimer = ctx.setInterval(() => {
    if (quotesCacheDirty) {
      saveCachedQuotes(ctx.dataDir, quotes);
      quotesCacheDirty = false;
    }
  }, CACHE_PERSIST_INTERVAL_MS);

  stopFxTimer = ctx.setInterval(() => {
    if (config.autoFetchRate) void syncFx(false);
  }, FX_CHECK_INTERVAL_MS);

  ctx.effect(() => () => {
    if (stopRestTimer) void stopRestTimer();
    if (stopBarTimer) void stopBarTimer();
    if (stopFlushTimer) void stopFlushTimer();
    if (stopPersistTimer) void stopPersistTimer();
    if (stopFxTimer) void stopFxTimer();
  });

  reportSetupState();
  ensureSelection();
  syncBarRotation();
  syncRestSchedule();
  wsManager.sync(config.watchlist, config.wsEnabled);
  void refreshRest(true);
  if (config.autoFetchRate) void syncFx(false);
}
