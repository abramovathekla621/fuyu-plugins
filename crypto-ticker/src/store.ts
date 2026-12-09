/// <reference types="node" />
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  DEFAULT_CONFIG,
  makeItemId,
  type BarMode,
  type ColorScheme,
  type CryptoPluginConfig,
  type CryptoQuote,
  type DisplayCurrency,
  type ExchangeId,
  type PageLayout,
  type PriceAlertRule,
  type VolatilityAlertConfig,
  type WatchItem,
} from "./protocol.ts";

const CONFIG_FILE = "config.json";
const QUOTES_CACHE_FILE = "quotes-cache.json";

const VALID_EXCHANGES = new Set<ExchangeId>(["gate", "binance", "okx"]);
const VALID_LAYOUTS = new Set<PageLayout>(["split", "grid", "table", "cards"]);
const VALID_COLORS = new Set<ColorScheme>(["green-up", "red-up"]);
const VALID_CURRENCIES = new Set<DisplayCurrency>(["USDT", "CNY"]);
const VALID_BAR_MODES = new Set<BarMode>(["rotate", "first", "hidden"]);

function normalizeWatchItem(raw: unknown): WatchItem | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const exchange = typeof obj.exchange === "string" && VALID_EXCHANGES.has(obj.exchange as ExchangeId)
    ? (obj.exchange as ExchangeId)
    : null;
  const base = typeof obj.base === "string" ? obj.base.trim().toUpperCase().replace(/[^A-Z0-9]/g, "") : "";
  const quote = typeof obj.quote === "string" ? obj.quote.trim().toUpperCase().replace(/[^A-Z0-9]/g, "") : "USDT";
  if (!exchange || !base || !quote) return null;
  const name = typeof obj.name === "string" && obj.name.trim() ? obj.name.trim().slice(0, 40) : undefined;
  const precision =
    typeof obj.precision === "number" && Number.isInteger(obj.precision) && obj.precision >= 0 && obj.precision <= 10
      ? obj.precision
      : undefined;
  return {
    id: makeItemId(exchange, base, quote),
    exchange,
    base,
    quote,
    ...(name ? { name } : {}),
    ...(precision !== undefined ? { precision } : {}),
  };
}

function normalizePriceAlert(raw: unknown, validItemIds: Set<string>): PriceAlertRule | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const itemId = typeof obj.itemId === "string" ? obj.itemId.trim() : "";
  if (!itemId || !validItemIds.has(itemId)) return null;
  const direction = obj.direction === "below" ? "below" : obj.direction === "above" ? "above" : null;
  const targetPrice = Number(obj.targetPrice);
  if (!direction || !Number.isFinite(targetPrice) || targetPrice <= 0) return null;
  const id =
    typeof obj.id === "string" && obj.id.trim()
      ? obj.id.trim().slice(0, 64)
      : `${itemId}:${direction}:${targetPrice}`;
  const enabled = typeof obj.enabled === "boolean" ? obj.enabled : true;
  const repeat = typeof obj.repeat === "boolean" ? obj.repeat : false;
  const rawCooldown = Number(obj.cooldownMin);
  const cooldownMin = Number.isFinite(rawCooldown) ? Math.min(1440, Math.max(1, Math.round(rawCooldown))) : 15;
  const lastTriggeredAt =
    typeof obj.lastTriggeredAt === "number" && Number.isFinite(obj.lastTriggeredAt) && obj.lastTriggeredAt > 0
      ? Math.trunc(obj.lastTriggeredAt)
      : null;
  return { id, itemId, direction, targetPrice, enabled, repeat, cooldownMin, lastTriggeredAt };
}

function normalizeVolatility(raw: unknown, base: VolatilityAlertConfig): VolatilityAlertConfig {
  if (!raw || typeof raw !== "object") return { ...base };
  const obj = raw as Record<string, unknown>;
  const enabled = typeof obj.enabled === "boolean" ? obj.enabled : base.enabled;
  const rawWin = Number(obj.windowMin);
  const windowMin = Number.isFinite(rawWin) ? Math.min(60, Math.max(1, Math.round(rawWin))) : base.windowMin;
  const rawPct = Number(obj.thresholdPct);
  const thresholdPct = Number.isFinite(rawPct)
    ? Math.min(50, Math.max(0.5, Math.round(rawPct * 10) / 10))
    : base.thresholdPct;
  const rawCd = Number(obj.cooldownMin);
  const cooldownMin = Number.isFinite(rawCd) ? Math.min(1440, Math.max(1, Math.round(rawCd))) : base.cooldownMin;
  return { enabled, windowMin, thresholdPct, cooldownMin };
}

export function normalizeConfig(patch: unknown, base: CryptoPluginConfig = DEFAULT_CONFIG): CryptoPluginConfig {
  const input = patch && typeof patch === "object" ? (patch as Record<string, unknown>) : {};

  let watchlist = base.watchlist;
  if (Array.isArray(input.watchlist)) {
    const seen = new Set<string>();
    const list: WatchItem[] = [];
    for (const raw of input.watchlist) {
      const item = normalizeWatchItem(raw);
      if (!item || seen.has(item.id)) continue;
      seen.add(item.id);
      list.push(item);
      if (list.length >= 30) break;
    }
    watchlist = list;
  }

  const validItemIds = new Set(watchlist.map((item) => item.id));

  let priceAlerts = base.priceAlerts.filter((rule) => validItemIds.has(rule.itemId));
  if (Array.isArray(input.priceAlerts)) {
    const seen = new Set<string>();
    const list: PriceAlertRule[] = [];
    for (const raw of input.priceAlerts) {
      const rule = normalizePriceAlert(raw, validItemIds);
      if (!rule || seen.has(rule.id)) continue;
      seen.add(rule.id);
      list.push(rule);
      if (list.length >= 60) break;
    }
    priceAlerts = list;
  }

  const pageLayout =
    typeof input.pageLayout === "string" && VALID_LAYOUTS.has(input.pageLayout as PageLayout)
      ? (input.pageLayout as PageLayout)
      : base.pageLayout;

  const colorScheme =
    typeof input.colorScheme === "string" && VALID_COLORS.has(input.colorScheme as ColorScheme)
      ? (input.colorScheme as ColorScheme)
      : base.colorScheme;

  const currency =
    typeof input.currency === "string" && VALID_CURRENCIES.has(input.currency as DisplayCurrency)
      ? (input.currency as DisplayCurrency)
      : base.currency;

  const autoFetchRate =
    typeof input.autoFetchRate === "boolean" ? input.autoFetchRate : base.autoFetchRate;

  let fallbackRate = base.fallbackRate;
  if (typeof input.fallbackRate === "number" && Number.isFinite(input.fallbackRate)) {
    fallbackRate = Math.min(20, Math.max(3, Math.round(input.fallbackRate * 1000) / 1000));
  }

  const wsEnabled = typeof input.wsEnabled === "boolean" ? input.wsEnabled : base.wsEnabled;

  let restFallbackSec = base.restFallbackSec;
  if (typeof input.restFallbackSec === "number" && Number.isFinite(input.restFallbackSec)) {
    restFallbackSec = Math.min(300, Math.max(10, Math.round(input.restFallbackSec)));
  }

  const barMode =
    typeof input.barMode === "string" && VALID_BAR_MODES.has(input.barMode as BarMode)
      ? (input.barMode as BarMode)
      : base.barMode;

  let barRotateSec = base.barRotateSec;
  if (typeof input.barRotateSec === "number" && Number.isFinite(input.barRotateSec)) {
    barRotateSec = Math.min(30, Math.max(2, Math.round(input.barRotateSec)));
  }

  const barShowPrice = typeof input.barShowPrice === "boolean" ? input.barShowPrice : base.barShowPrice;
  const alertsEnabled = typeof input.alertsEnabled === "boolean" ? input.alertsEnabled : base.alertsEnabled;

  let notifyDurationSec = base.notifyDurationSec;
  if (typeof input.notifyDurationSec === "number" && Number.isFinite(input.notifyDurationSec)) {
    notifyDurationSec = Math.min(30, Math.max(3, Math.round(input.notifyDurationSec)));
  }

  const volatilityAlert = normalizeVolatility(input.volatilityAlert, base.volatilityAlert);

  return {
    watchlist,
    pageLayout,
    colorScheme,
    currency,
    autoFetchRate,
    fallbackRate,
    wsEnabled,
    restFallbackSec,
    barMode,
    barRotateSec,
    barShowPrice,
    alertsEnabled,
    notifyDurationSec,
    priceAlerts,
    volatilityAlert,
  };
}

function writeJsonAtomic(filePath: string, value: unknown): void {
  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  try {
    mkdirSync(dirname(filePath), { recursive: true });
    writeFileSync(tmpPath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
    renameSync(tmpPath, filePath);
  } catch {
    try {
      unlinkSync(tmpPath);
    } catch {
      // Ignore cleanup failures
    }
  }
}

export function loadConfig(dataDir: string): CryptoPluginConfig {
  try {
    const raw = readFileSync(join(dataDir, CONFIG_FILE), "utf8");
    return normalizeConfig(JSON.parse(raw), DEFAULT_CONFIG);
  } catch {
    return {
      ...DEFAULT_CONFIG,
      watchlist: DEFAULT_CONFIG.watchlist.map((item) => ({ ...item })),
      priceAlerts: [],
      volatilityAlert: { ...DEFAULT_CONFIG.volatilityAlert },
    };
  }
}

export function saveConfig(dataDir: string, config: CryptoPluginConfig): void {
  writeJsonAtomic(join(dataDir, CONFIG_FILE), config);
}

export function loadCachedQuotes(dataDir: string): Record<string, CryptoQuote> {
  try {
    const raw = readFileSync(join(dataDir, QUOTES_CACHE_FILE), "utf8");
    const parsed = JSON.parse(raw) as Record<string, CryptoQuote>;
    if (!parsed || typeof parsed !== "object") return {};
    const result: Record<string, CryptoQuote> = {};
    for (const [id, q] of Object.entries(parsed)) {
      if (!q || typeof q !== "object" || !Number.isFinite(q.price) || q.price <= 0) continue;
      result[id] = {
        ...q,
        source: "cache",
        sparkline: Array.isArray(q.sparkline) ? q.sparkline.filter((v) => Number.isFinite(v)) : [],
      };
    }
    return result;
  } catch {
    return {};
  }
}

export function saveCachedQuotes(dataDir: string, quotes: Record<string, CryptoQuote>): void {
  writeJsonAtomic(join(dataDir, QUOTES_CACHE_FILE), quotes);
}
