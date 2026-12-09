/// <reference types="node" />
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { ExchangeRateInfo } from "./protocol.ts";
import type { FetchLike } from "./providers/types.ts";

export const FX_API_URL = "https://open.er-api.com/v6/latest/USD";
const FX_CACHE_FILE = "fx-rate-cache.json";
const FX_TTL_MS = 24 * 60 * 60 * 1000;

export function parseUsdCnyRate(body: string): number | null {
  try {
    const parsed = JSON.parse(body) as { rates?: { CNY?: unknown } };
    const cny = Number(parsed?.rates?.CNY);
    return Number.isFinite(cny) && cny >= 3 && cny <= 20 ? cny : null;
  } catch {
    return null;
  }
}

export function loadCachedFxRate(
  dataDir: string,
  fallbackRate: number,
  autoFetch: boolean,
): ExchangeRateInfo {
  const safeFallback = Number.isFinite(fallbackRate) && fallbackRate >= 3 && fallbackRate <= 20 ? fallbackRate : 7.25;
  if (!autoFetch) {
    return { rate: safeFallback, source: "fixed", fetchedAt: Date.now() };
  }
  try {
    const raw = readFileSync(join(dataDir, FX_CACHE_FILE), "utf8");
    const parsed = JSON.parse(raw) as Partial<ExchangeRateInfo>;
    if (typeof parsed.rate === "number" && Number.isFinite(parsed.rate) && parsed.rate >= 3 && parsed.rate <= 20) {
      return {
        rate: parsed.rate,
        source: "cached",
        fetchedAt: typeof parsed.fetchedAt === "number" ? parsed.fetchedAt : 0,
      };
    }
  } catch {
    // Missing or unreadable cache
  }
  return { rate: safeFallback, source: "fallback", fetchedAt: 0 };
}

export async function refreshFxRate(
  dataDir: string,
  fetcher: FetchLike,
  fallbackRate: number,
  autoFetch: boolean,
  force = false,
): Promise<ExchangeRateInfo> {
  const cached = loadCachedFxRate(dataDir, fallbackRate, autoFetch);
  if (!autoFetch) return cached;
  if (!force && cached.fetchedAt > 0 && Date.now() - cached.fetchedAt < FX_TTL_MS) {
    return cached;
  }
  try {
    const resp = await fetcher(FX_API_URL, {
      headers: { accept: "application/json", "user-agent": "fuyu-crypto-ticker/0.1" },
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const rate = parseUsdCnyRate(await resp.text());
    if (rate === null) throw new Error("Invalid CNY rate");
    const next: ExchangeRateInfo = { rate, source: "live", fetchedAt: Date.now() };
    const filePath = join(dataDir, FX_CACHE_FILE);
    const tmpPath = `${filePath}.tmp.${process.pid}`;
    try {
      mkdirSync(dirname(filePath), { recursive: true });
      writeFileSync(tmpPath, `${JSON.stringify(next, null, 2)}\n`, "utf8");
      renameSync(tmpPath, filePath);
    } catch {
      try {
        unlinkSync(tmpPath);
      } catch {
        // Ignore cleanup failure
      }
    }
    return next;
  } catch {
    return cached;
  }
}
