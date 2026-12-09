/// <reference types="node" />
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  DEFAULT_CONFIG,
  type BarDisplayStyle,
  type DisplayCurrency,
  type PluginConfig,
  type UsageRange,
} from "./protocol.ts";

const CONFIG_FILE = "config.json";

const VALID_RANGES = new Set<UsageRange>(["today", "yesterday", "3d", "7d", "30d"]);
const VALID_BAR_STYLES = new Set<BarDisplayStyle>(["both", "cost", "tokens", "hidden"]);
const VALID_CURRENCIES = new Set<DisplayCurrency>(["USD", "CNY"]);

export function normalizeConfig(patch: unknown, base: PluginConfig = DEFAULT_CONFIG): PluginConfig {
  const input = patch && typeof patch === "object" ? (patch as Record<string, unknown>) : {};

  let refreshIntervalSec = base.refreshIntervalSec;
  if (typeof input.refreshIntervalSec === "number" && Number.isFinite(input.refreshIntervalSec)) {
    const rounded = Math.round(input.refreshIntervalSec);
    refreshIntervalSec = rounded <= 0 ? 0 : Math.min(3600, Math.max(10, rounded));
  }

  const defaultRange =
    typeof input.defaultRange === "string" && VALID_RANGES.has(input.defaultRange as UsageRange)
      ? (input.defaultRange as UsageRange)
      : base.defaultRange;

  const barStyle =
    typeof input.barStyle === "string" && VALID_BAR_STYLES.has(input.barStyle as BarDisplayStyle)
      ? (input.barStyle as BarDisplayStyle)
      : base.barStyle;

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

  const scanDefaultGemini =
    typeof input.scanDefaultGemini === "boolean" ? input.scanDefaultGemini : base.scanDefaultGemini;

  let extraDirs = base.extraDirs;
  if (Array.isArray(input.extraDirs)) {
    const seen = new Set<string>();
    const cleaned: string[] = [];
    for (const item of input.extraDirs) {
      if (typeof item !== "string") continue;
      const trimmed = item.trim();
      if (!trimmed || seen.has(trimmed)) continue;
      seen.add(trimmed);
      cleaned.push(trimmed);
      if (cleaned.length >= 16) break;
    }
    extraDirs = cleaned;
  }

  return {
    refreshIntervalSec,
    defaultRange,
    barStyle,
    currency,
    autoFetchRate,
    fallbackRate,
    scanDefaultGemini,
    extraDirs,
  };
}

export function loadConfig(dataDir: string): PluginConfig {
  try {
    const raw = readFileSync(join(dataDir, CONFIG_FILE), "utf8");
    return normalizeConfig(JSON.parse(raw), DEFAULT_CONFIG);
  } catch {
    return { ...DEFAULT_CONFIG, extraDirs: [] };
  }
}

export function saveConfig(dataDir: string, config: PluginConfig): void {
  const filePath = join(dataDir, CONFIG_FILE);
  const tmpPath = `${filePath}.tmp.${process.pid}`;
  try {
    mkdirSync(dirname(filePath), { recursive: true });
    writeFileSync(tmpPath, `${JSON.stringify(config, null, 2)}\n`, "utf8");
    renameSync(tmpPath, filePath);
  } catch {
    try {
      unlinkSync(tmpPath);
    } catch {
      // Non-fatal in read-only environments
    }
  }
}
