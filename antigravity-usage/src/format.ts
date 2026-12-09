import type { DisplayCurrency } from "./protocol.ts";

export function formatCompactTokens(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "0";
  if (value >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(2)}B`;
  if (value >= 100_000_000) return `${(value / 1_000_000).toFixed(0)}M`;
  if (value >= 10_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 100_000) return `${(value / 1_000).toFixed(0)}K`;
  if (value >= 10_000) return `${(value / 1_000).toFixed(1)}K`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(2)}K`;
  return String(Math.round(value));
}

export function formatExactInt(value: number): string {
  if (!Number.isFinite(value)) return "0";
  return Math.round(value).toLocaleString("en-US");
}

export function formatCurrency(
  usd: number | null,
  currency: DisplayCurrency,
  rate: number,
  compact = false,
): string {
  if (usd === null || !Number.isFinite(usd)) return "—";
  const amount = currency === "CNY" ? usd * rate : usd;
  const symbol = currency === "CNY" ? "¥" : "$";
  if (amount <= 0) return `${symbol}0.00`;
  if (amount < 0.01 && !compact) return `${symbol}${amount.toFixed(4)}`;
  if (amount >= 1000 && compact) return `${symbol}${(amount / 1000).toFixed(1)}k`;
  if (amount >= 100) return `${symbol}${amount.toFixed(1)}`;
  return `${symbol}${amount.toFixed(2)}`;
}

export function formatPercent(ratio: number | null): string {
  if (ratio === null || !Number.isFinite(ratio)) return "—";
  return `${(ratio * 100).toFixed(1)}%`;
}

export function cacheHitRatio(inputTokens: number, cachedTokens: number): number | null {
  const denom = inputTokens + cachedTokens;
  if (denom <= 0) return null;
  return cachedTokens / denom;
}

export function meanRequestInput(
  inputTokens: number,
  cachedTokens: number,
  requestCount: number,
): number | null {
  if (requestCount <= 0) return null;
  return Math.round((inputTokens + cachedTokens) / requestCount);
}

export function formatClock(epochSec: number | null): string {
  if (!epochSec || !Number.isFinite(epochSec)) return "—";
  const date = new Date(epochSec * 1000);
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  const ss = String(date.getSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

export function formatDateTime(epochSec: number | null): string {
  if (!epochSec || !Number.isFinite(epochSec)) return "—";
  const date = new Date(epochSec * 1000);
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  if (sameDay) return `${hh}:${mm}`;
  const mo = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  return `${mo}-${dd} ${hh}:${mm}`;
}

export function formatLocalDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function formatLocalHour(date: Date): string {
  const hh = String(date.getHours()).padStart(2, "0");
  return `${formatLocalDate(date)} ${hh}:00`;
}

export function shortModelLabel(model: string): string {
  return model.replace(/^models\//i, "").trim();
}
