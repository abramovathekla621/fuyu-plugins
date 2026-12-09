/// <reference types="node" />
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { ExchangeRateSnapshot, ModelPricing, PricingSnapshot } from "./protocol.ts";

export const GEMINI_PRICING_URL = "https://aistudio.google.com/docs/pricing.md.txt";
export const CLAUDE_PRICING_URL = "https://platform.claude.com/docs/en/about-claude/pricing.md";
export const EXCHANGE_RATE_API_URL = "https://open.er-api.com/v6/latest/USD";
export const CACHE_TTL_SECONDS = 24 * 60 * 60;
export const PARSER_REVISION = 5;
export const DEFAULT_USD_TO_CNY = 7.25;

const PRICING_CACHE_FILE = "pricing-cache.json";
const EXCHANGE_RATE_CACHE_FILE = "exchange-rate-cache.json";

export type FetchLike = (
  input: string | URL,
  init?: RequestInit,
) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

const MONTHS: Record<string, number> = {
  january: 1,
  february: 2,
  march: 3,
  april: 4,
  may: 5,
  june: 6,
  july: 7,
  august: 8,
  september: 9,
  october: 10,
  november: 11,
  december: 12,
};

function utcYmd(date: Date): number {
  return date.getUTCFullYear() * 10000 + (date.getUTCMonth() + 1) * 100 + date.getUTCDate();
}

function parseMonthDayYear(text: string): number | null {
  const m = /^([A-Za-z]+)\s+(\d{1,2}),\s+(\d{4})$/.exec(text.trim());
  if (!m) return null;
  const month = MONTHS[m[1].toLowerCase()];
  const day = Number(m[2]);
  const year = Number(m[3]);
  if (!month || day < 1 || day > 31 || year < 2000) return null;
  return year * 10000 + month * 100 + day;
}

export function builtinFallbackPrices(now = new Date()): ModelPricing[] {
  const today = utcYmd(now);
  const carbon = today >= 20261201 ? { input: 4.0, output: 20.0, cached: 0.2 } : { input: 2.0, output: 10.0, cached: 0.1 };
  const flash = today >= 20270101 ? { input: 1.5, output: 7.5, cached: 0.15 } : { input: 0.75, output: 3.75, cached: 0.075 };

  return [
    { model: "gemini-4-carbon", ...carbon },
    { model: "gemini-4-argon", ...carbon },
    { model: "gemini-4-hydrogen", input: 1.5, output: 7.5, cached: 0.075 },
    { model: "gemini-4-neon", input: 3.0, output: 15.0, cached: 0.15 },
    { model: "gemini-3.8-flash", ...flash },
    { model: "gemini-3.6-flash", ...flash },
    { model: "gemini-3.5-flash-lite", input: 0.3, output: 2.5, cached: 0.03 },
    { model: "gemini-3.1-pro-preview", input: 2.0, output: 12.0, cached: 0.2 },
    { model: "gemini-3.1-flash-lite", input: 0.25, output: 1.5, cached: 0.025 },
    { model: "gemini-3-flash-preview", input: 0.5, output: 3.0, cached: 0.05 },
    { model: "gemini-2.5-pro", input: 1.25, output: 10.0, cached: 0.125 },
    { model: "gemini-2.5-flash", input: 0.3, output: 2.5, cached: 0.03 },
    { model: "gemini-2.5-flash-lite", input: 0.1, output: 0.4, cached: 0.01 },
    { model: "Claude Opus 5.5", input: 4.0, output: 20.0, cached: 0.2 },
    { model: "Claude Opus 5", input: 5.0, output: 25.0, cached: 0.5 },
    { model: "Claude Opus 4.8", input: 5.0, output: 25.0, cached: 0.5 },
    { model: "Claude Opus 4.7", input: 5.0, output: 25.0, cached: 0.5 },
    { model: "Claude Opus 4.6", input: 5.0, output: 25.0, cached: 0.5 },
    { model: "Claude Opus 4.5", input: 5.0, output: 25.0, cached: 0.5 },
    { model: "Claude Sonnet 5.5", input: 2.0, output: 10.0, cached: 0.1 },
    { model: "Claude Sonnet 5", input: 2.0, output: 10.0, cached: 0.2 },
    { model: "Claude Sonnet 4.6", input: 3.0, output: 15.0, cached: 0.3 },
    { model: "Claude Sonnet 4.5", input: 3.0, output: 15.0, cached: 0.3 },
    { model: "Claude Haiku 5.5", input: 0.1, output: 0.5, cached: 0.01 },
    { model: "Claude Haiku 4.5", input: 1.0, output: 5.0, cached: 0.1 },
  ];
}

function cleanText(raw: string): string {
  return raw
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseEffectivePrice(raw: string, now: Date, preferImage: boolean): number | null {
  const value = cleanText(raw);
  if (preferImage) {
    const img = /\$(\d+(?:\.\d+)?)\s*\(\s*images?\s*\)/i.exec(value);
    if (img) {
      const parsed = Number(img[1]);
      if (Number.isFinite(parsed)) return parsed;
    }
  }

  const today = utcYmd(now);
  const moneyMatches = [...value.matchAll(/\$(\d+(?:\.\d+)?)/g)];
  let fallback: number | null = null;
  const dateRegex = /(through|starting)\s+([A-Za-z]+\s+\d{1,2},\s+\d{4})/i;

  for (let i = 0; i < moneyMatches.length; i += 1) {
    const match = moneyMatches[i];
    const amount = Number(match[1]);
    if (!Number.isFinite(amount)) continue;
    if (fallback === null) fallback = amount;

    const start = (match.index ?? 0) + match[0].length;
    const nextStart = i + 1 < moneyMatches.length ? (moneyMatches[i + 1].index ?? value.length) : value.length;
    const context = value.slice(start, nextStart);
    const dateCap = dateRegex.exec(context);
    if (!dateCap) continue;

    const parsedDate = parseMonthDayYear(dateCap[2]);
    if (parsedDate === null) continue;
    const kind = dateCap[1].toLowerCase();
    if ((kind === "through" && today <= parsedDate) || (kind === "starting" && today >= parsedDate)) {
      return amount;
    }
  }

  return fallback;
}

function parseHtmlTableRows(table: string): string[][] {
  const rows: string[][] = [];
  for (const rowMatch of table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells: string[] = [];
    for (const cellMatch of rowMatch[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)) {
      cells.push(cleanText(cellMatch[1]));
    }
    if (cells.length > 0) rows.push(cells);
  }
  return rows;
}

function parseMarkdownTableRows(tableContent: string): string[][] {
  const rows: string[][] = [];
  for (const block of tableContent.split(/^[ \t]*---[ \t]*$/m)) {
    const cells: string[] = [];
    let currentCell: string | null = null;
    for (const line of block.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (trimmed.startsWith("* ")) {
        if (currentCell !== null) cells.push(currentCell);
        currentCell = trimmed.slice(2).trim();
      } else if (currentCell !== null && trimmed.length > 0) {
        currentCell = `${currentCell} ${trimmed}`;
      }
    }
    if (currentCell !== null) cells.push(currentCell);
    if (cells.length > 0) rows.push(cells);
  }
  return rows;
}

export function parseGeminiPrices(content: string, now = new Date()): ModelPricing[] {
  if (content.includes("<h2")) return parseGeminiHtmlPrices(content, now);
  return parseGeminiMarkdownPrices(content, now);
}

function parseGeminiHtmlPrices(html: string, now: Date): ModelPricing[] {
  const headings: Array<{ start: number; end: number; model: string }> = [];
  for (const match of html.matchAll(/<h2\b[^>]*\bid="(gemini-[^"]+)"[^>]*>[\s\S]*?<\/h2>/gi)) {
    const start = match.index ?? 0;
    headings.push({ start, end: start + match[0].length, model: match[1] });
  }

  const results: ModelPricing[] = [];
  for (let i = 0; i < headings.length; i += 1) {
    const sectionEnd = i + 1 < headings.length ? headings[i + 1].start : html.length;
    const section = html.slice(headings[i].end, sectionEnd);
    const stdHeading = /<h3\b[^>]*\bid="standard(?:_\d+)?"[^>]*>[\s\S]*?<\/h3>/i.exec(section);
    if (!stdHeading) continue;

    const after = section.slice((stdHeading.index ?? 0) + stdHeading[0].length);
    const tableStart = after.indexOf("<table");
    if (tableStart < 0) continue;
    const tableTail = after.slice(tableStart);
    const tableEnd = tableTail.indexOf("</table>");
    if (tableEnd < 0) continue;

    const rows = parseHtmlTableRows(tableTail.slice(0, tableEnd + 8));
    let input: number | null = null;
    let output: number | null = null;
    let cached: number | null = null;
    for (const cells of rows) {
      if (cells.length < 3) continue;
      const label = cells[0].toLowerCase();
      if (label.startsWith("input price")) input = parseEffectivePrice(cells[2], now, false);
      else if (label.startsWith("output price")) {
        output = parseEffectivePrice(cells[2], now, headings[i].model.includes("image"));
      } else if (label.startsWith("context caching price")) {
        cached = parseEffectivePrice(cells[2], now, false);
      }
    }
    if (input !== null && output !== null) {
      results.push({ model: headings[i].model, input, output, cached: cached ?? 0 });
    }
  }
  return results;
}

function parseGeminiMarkdownPrices(content: string, now: Date): ModelPricing[] {
  const headings: Array<{ start: number; end: number; model: string }> = [];
  for (const match of content.matchAll(/^##\s+[^\n]*?\{%\s*id="(gemini-[^"]+)"\s*%\}/gm)) {
    const start = match.index ?? 0;
    headings.push({ start, end: start + match[0].length, model: match[1] });
  }

  const results: ModelPricing[] = [];
  for (let i = 0; i < headings.length; i += 1) {
    const sectionEnd = i + 1 < headings.length ? headings[i + 1].start : content.length;
    const section = content.slice(headings[i].end, sectionEnd);

    const stdMarker = '{% tab title="Standard" %}';
    const stdIdx = section.indexOf(stdMarker);
    let tabContent = section;
    if (stdIdx >= 0) {
      const after = section.slice(stdIdx + stdMarker.length);
      const tabEnd = after.indexOf("{% /tab %}");
      tabContent = tabEnd >= 0 ? after.slice(0, tabEnd) : after;
    }

    const tblMarker = "{% table %}";
    const tblIdx = tabContent.indexOf(tblMarker);
    let tableContent = tabContent;
    if (tblIdx >= 0) {
      const after = tabContent.slice(tblIdx + tblMarker.length);
      const tblEnd = after.indexOf("{% /table %}");
      tableContent = tblEnd >= 0 ? after.slice(0, tblEnd) : after;
    }

    const rows = parseMarkdownTableRows(tableContent);
    let input: number | null = null;
    let output: number | null = null;
    let cached: number | null = null;
    for (const cells of rows) {
      if (cells.length < 3) continue;
      const label = cells[0].toLowerCase();
      if (label.startsWith("input price")) input = parseEffectivePrice(cells[2], now, false);
      else if (label.startsWith("output price")) {
        output = parseEffectivePrice(cells[2], now, headings[i].model.includes("image"));
      } else if (label.startsWith("context caching price")) {
        cached = parseEffectivePrice(cells[2], now, false);
      }
    }
    if (input !== null && output !== null) {
      results.push({ model: headings[i].model, input, output, cached: cached ?? 0 });
    }
  }
  return results;
}

export function parseClaudePrices(content: string, now = new Date()): ModelPricing[] {
  if (content.includes("<table") || content.includes("<tr")) {
    return parseClaudeHtmlPrices(content, now);
  }
  return parseClaudeMarkdownPrices(content, now);
}

function parseClaudeHtmlPrices(html: string, now: Date): ModelPricing[] {
  const records = new Map<string, ModelPricing>();
  let currentModel: string | null = null;

  for (const cells of parseHtmlTableRows(html)) {
    if (cells.length < 3) continue;
    if (cells[0]) currentModel = cells[0];
    if (!currentModel || !currentModel.toLowerCase().includes("claude")) continue;

    const kind = cells[1].toLowerCase();
    if (kind !== "input" && kind !== "output" && kind !== "cache hit") continue;
    const val = parseEffectivePrice(cells[2], now, false);
    if (val === null) continue;

    let entry = records.get(currentModel);
    if (!entry) {
      entry = { model: currentModel, input: 0, output: 0, cached: 0 };
      records.set(currentModel, entry);
    }
    if (kind === "input" && entry.input === 0) entry.input = val;
    else if (kind === "output" && entry.output === 0) entry.output = val;
    else if (kind === "cache hit" && entry.cached === 0) entry.cached = val;
  }

  return [...records.values()].filter((p) => p.input > 0 && p.output > 0);
}

function parseClaudeMarkdownPrices(content: string, now: Date): ModelPricing[] {
  const records = new Map<string, ModelPricing>();
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("|")) continue;
    const cells = trimmed.split("|").map((s) => s.trim());
    if (cells[0] === "") cells.shift();
    if (cells[cells.length - 1] === "") cells.pop();
    if (cells.length < 6) continue;

    const rawName = cells[0];
    const parenIdx = rawName.indexOf("(");
    const cleanName = (parenIdx >= 0 ? rawName.slice(0, parenIdx) : rawName)
      .replaceAll("**", "")
      .trim();
    const lowerName = cleanName.toLowerCase();
    if (
      !lowerName.startsWith("claude ") ||
      (!lowerName.includes("opus") && !lowerName.includes("sonnet") && !lowerName.includes("haiku"))
    ) {
      continue;
    }
    if (records.has(lowerName)) continue;

    const input = parseEffectivePrice(cells[1], now, false);
    const cached = parseEffectivePrice(cells[4], now, false);
    const output = parseEffectivePrice(cells[5], now, false);
    if (input !== null && output !== null && input > 0 && output > 0) {
      records.set(lowerName, { model: cleanName, input, output, cached: cached ?? 0 });
    }
  }
  return [...records.values()];
}

export function parseExchangeRateJson(jsonStr: string): number | null {
  try {
    const parsed = JSON.parse(jsonStr) as { rates?: { CNY?: unknown } };
    const cny = parsed?.rates?.CNY;
    return typeof cny === "number" && Number.isFinite(cny) && cny >= 3 && cny <= 20 ? cny : null;
  } catch {
    return null;
  }
}

function readJsonFile<T>(filePath: string): T | null {
  try {
    const raw = readFileSync(filePath, "utf8");
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function writeJsonFile(filePath: string, value: unknown): void {
  const tmpPath = `${filePath}.tmp.${process.pid}`;
  try {
    mkdirSync(dirname(filePath), { recursive: true });
    writeFileSync(tmpPath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
    renameSync(tmpPath, filePath);
  } catch {
    try {
      unlinkSync(tmpPath);
    } catch {
      // Cache persistence failures are non-fatal
    }
  }
}

export function isPricingStale(pricing: PricingSnapshot, now = new Date()): boolean {
  const nowSec = Math.floor(now.getTime() / 1000);
  return (
    pricing.stale ||
    pricing.parserRevision !== PARSER_REVISION ||
    pricing.fetchedAt <= 0 ||
    nowSec - pricing.fetchedAt >= CACHE_TTL_SECONDS
  );
}

export function isExchangeRateStale(
  snapshot: ExchangeRateSnapshot,
  autoFetch: boolean,
  now = new Date(),
): boolean {
  if (!autoFetch) return false;
  const nowSec = Math.floor(now.getTime() / 1000);
  return (
    snapshot.stale ||
    snapshot.fetchedAt <= 0 ||
    nowSec - snapshot.fetchedAt >= CACHE_TTL_SECONDS
  );
}

export function loadCachedPricing(dataDir: string, now = new Date()): PricingSnapshot {
  const nowSec = Math.floor(now.getTime() / 1000);
  const cached = readJsonFile<PricingSnapshot>(join(dataDir, PRICING_CACHE_FILE));
  if (cached && Array.isArray(cached.prices) && cached.prices.length > 0) {
    const stale =
      cached.parserRevision !== PARSER_REVISION ||
      nowSec - (cached.fetchedAt ?? 0) >= CACHE_TTL_SECONDS;
    return { ...cached, stale };
  }
  return {
    parserRevision: PARSER_REVISION,
    prices: builtinFallbackPrices(now),
    fetchedAt: 0,
    stale: true,
    source: "builtin",
    warning: null,
  };
}

export function loadCachedExchangeRate(
  dataDir: string,
  fallbackRate: number,
  autoFetch: boolean,
  now = new Date(),
): ExchangeRateSnapshot {
  const nowSec = Math.floor(now.getTime() / 1000);
  const safeFallback =
    Number.isFinite(fallbackRate) && fallbackRate >= 3 && fallbackRate <= 20
      ? fallbackRate
      : DEFAULT_USD_TO_CNY;
  if (!autoFetch) {
    return {
      rate: safeFallback,
      fetchedAt: nowSec,
      stale: false,
      source: "fixed",
      warning: null,
    };
  }
  const cached = readJsonFile<ExchangeRateSnapshot>(join(dataDir, EXCHANGE_RATE_CACHE_FILE));
  if (cached && Number.isFinite(cached.rate) && cached.rate >= 3 && cached.rate <= 20) {
    const stale = nowSec - (cached.fetchedAt ?? 0) >= CACHE_TTL_SECONDS;
    return { ...cached, stale };
  }
  return {
    rate: safeFallback,
    fetchedAt: 0,
    stale: true,
    source: "fallback",
    warning: null,
  };
}

async function fetchText(fetcher: FetchLike, url: string): Promise<string> {
  const resp = await fetcher(url, {
    headers: { "user-agent": "fuyu-antigravity-usage/0.1" },
  });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  return resp.text();
}

export async function refreshApiPricing(
  dataDir: string,
  fetcher: FetchLike,
  force = false,
  now = new Date(),
): Promise<PricingSnapshot> {
  const nowSec = Math.floor(now.getTime() / 1000);
  if (!force) {
    const cached = loadCachedPricing(dataDir, now);
    if (!cached.stale && cached.fetchedAt > 0) return cached;
  }

  const [geminiRes, claudeRes] = await Promise.allSettled([
    fetchText(fetcher, GEMINI_PRICING_URL),
    fetchText(fetcher, CLAUDE_PRICING_URL),
  ]);

  const parsedPrices: ModelPricing[] = [];
  const warnings: string[] = [];

  if (geminiRes.status === "fulfilled") {
    const items = parseGeminiPrices(geminiRes.value, now);
    if (items.length === 0) warnings.push("Gemini pricing page parsed 0 models");
    else parsedPrices.push(...items);
  } else {
    const msg = geminiRes.reason instanceof Error ? geminiRes.reason.message : String(geminiRes.reason);
    warnings.push(`Gemini: ${msg}`);
  }

  if (claudeRes.status === "fulfilled") {
    const items = parseClaudePrices(claudeRes.value, now);
    if (items.length === 0) warnings.push("Claude pricing page parsed 0 models");
    else parsedPrices.push(...items);
  } else {
    const msg = claudeRes.reason instanceof Error ? claudeRes.reason.message : String(claudeRes.reason);
    warnings.push(`Claude: ${msg}`);
  }

  const merged = new Map<string, ModelPricing>();
  for (const item of builtinFallbackPrices(now)) {
    merged.set(item.model.toLowerCase(), item);
  }
  for (const item of parsedPrices) {
    merged.set(item.model.toLowerCase(), item);
  }

  const snapshot: PricingSnapshot = {
    parserRevision: PARSER_REVISION,
    prices: [...merged.values()],
    fetchedAt: nowSec,
    stale: warnings.length > 0,
    source: warnings.length === 0 ? "official" : parsedPrices.length > 0 ? "merged" : "builtin",
    warning: warnings.length > 0 ? warnings.join("; ") : null,
  };
  writeJsonFile(join(dataDir, PRICING_CACHE_FILE), snapshot);
  return snapshot;
}

export async function refreshExchangeRate(
  dataDir: string,
  fetcher: FetchLike,
  fallbackRate: number,
  autoFetch: boolean,
  force = false,
  now = new Date(),
): Promise<ExchangeRateSnapshot> {
  const nowSec = Math.floor(now.getTime() / 1000);
  const safeFallback =
    Number.isFinite(fallbackRate) && fallbackRate >= 3 && fallbackRate <= 20
      ? fallbackRate
      : DEFAULT_USD_TO_CNY;

  if (!autoFetch) {
    return {
      rate: safeFallback,
      fetchedAt: nowSec,
      stale: false,
      source: "fixed",
      warning: null,
    };
  }

  if (!force) {
    const cached = loadCachedExchangeRate(dataDir, safeFallback, true, now);
    if (!cached.stale && cached.fetchedAt > 0) return cached;
  }

  try {
    const body = await fetchText(fetcher, EXCHANGE_RATE_API_URL);
    const rate = parseExchangeRateJson(body);
    if (rate !== null) {
      const snapshot: ExchangeRateSnapshot = {
        rate,
        fetchedAt: nowSec,
        stale: false,
        source: "live",
        warning: null,
      };
      writeJsonFile(join(dataDir, EXCHANGE_RATE_CACHE_FILE), snapshot);
      return snapshot;
    }
    throw new Error("invalid CNY rate");
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    const cached = readJsonFile<ExchangeRateSnapshot>(join(dataDir, EXCHANGE_RATE_CACHE_FILE));
    if (cached && Number.isFinite(cached.rate) && cached.rate >= 3 && cached.rate <= 20) {
      return {
        ...cached,
        stale: true,
        source: "cached",
        warning: msg,
      };
    }
    return {
      rate: safeFallback,
      fetchedAt: nowSec,
      stale: true,
      source: "fallback",
      warning: msg,
    };
  }
}
