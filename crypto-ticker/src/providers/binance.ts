import {
  makeItemId,
  type CandlePoint,
  type ChartRange,
  type PairSearchResult,
  type WatchItem,
} from "../protocol.ts";
import { fetchJson, num, type ExchangeProvider, type FetchLike, type TickerPatch } from "./types.ts";

export const BINANCE_REST_BASE = "https://data-api.binance.vision/api/v3";
export const BINANCE_WS_BASE = "wss://data-stream.binance.vision/stream";

interface BinanceTickerRaw {
  symbol?: string;
  lastPrice?: string;
  openPrice?: string;
  highPrice?: string;
  lowPrice?: string;
  priceChange?: string;
  priceChangePercent?: string;
  volume?: string;
  quoteVolume?: string;
  closeTime?: number;
}

interface BinanceCatalogEntry {
  symbol: string;
  base: string;
  quote: string;
  lastPrice: number;
  quoteVolume: number;
}

const KNOWN_QUOTES = ["USDT", "USDC", "FDUSD", "BTC", "ETH", "BNB"];
const CATALOG_TTL_MS = 5 * 60 * 1000;
let cachedCatalog: { fetchedAt: number; items: BinanceCatalogEntry[] } | null = null;

export function binanceSymbol(item: Pick<WatchItem, "base" | "quote">): string {
  return `${item.base.toUpperCase()}${item.quote.toUpperCase()}`;
}

export function splitBinanceSymbol(symbol: string): { base: string; quote: string } | null {
  const upper = symbol.trim().toUpperCase();
  for (const quote of KNOWN_QUOTES) {
    if (upper.endsWith(quote) && upper.length > quote.length) {
      return { base: upper.slice(0, -quote.length), quote };
    }
  }
  return null;
}

export function normalizeBinanceTicker(
  raw: BinanceTickerRaw,
  knownItem: Pick<WatchItem, "base" | "quote"> | null,
  nowMs = Date.now(),
): TickerPatch | null {
  const sym = typeof raw.symbol === "string" ? raw.symbol.trim().toUpperCase() : "";
  const pair = knownItem ?? splitBinanceSymbol(sym);
  if (!pair) return null;
  const price = num(raw.lastPrice, NaN);
  if (!Number.isFinite(price) || price <= 0) return null;
  const open24h = num(raw.openPrice, price);
  const change24h = num(raw.priceChange, price - open24h);
  const changePercent24h = num(raw.priceChangePercent, open24h > 0 ? ((price - open24h) / open24h) * 100 : 0);

  return {
    id: makeItemId("binance", pair.base, pair.quote),
    exchange: "binance",
    base: pair.base.toUpperCase(),
    quote: pair.quote.toUpperCase(),
    price,
    open24h: open24h > 0 ? open24h : price,
    high24h: num(raw.highPrice, price),
    low24h: num(raw.lowPrice, price),
    change24h,
    changePercent24h,
    baseVolume24h: num(raw.volume, 0),
    quoteVolume24h: num(raw.quoteVolume, 0),
    updatedAt: typeof raw.closeTime === "number" && raw.closeTime > 0 ? raw.closeTime : nowMs,
    source: "rest",
  };
}

export function parseBinanceWsMessage(
  rawText: string,
  symbolLookup: ReadonlyMap<string, WatchItem>,
  nowMs = Date.now(),
): TickerPatch | null {
  try {
    const outer = JSON.parse(rawText) as {
      data?: Record<string, unknown>;
      e?: string;
      s?: string;
    };
    const payload = (outer.data && typeof outer.data === "object" ? outer.data : outer) as Record<string, unknown>;
    const eventType = payload.e;
    if (eventType !== "24hrTicker" && eventType !== "24hrMiniTicker") return null;
    const sym = typeof payload.s === "string" ? payload.s.toUpperCase() : "";
    const item = symbolLookup.get(sym) ?? splitBinanceSymbol(sym);
    if (!item) return null;

    const price = num(payload.c, NaN);
    if (!Number.isFinite(price) || price <= 0) return null;
    const open24h = num(payload.o, price);
    const change24h = payload.p !== undefined ? num(payload.p, price - open24h) : price - open24h;
    const changePercent24h =
      payload.P !== undefined
        ? num(payload.P, 0)
        : open24h > 0
          ? ((price - open24h) / open24h) * 100
          : 0;

    return {
      id: makeItemId("binance", item.base, item.quote),
      exchange: "binance",
      base: item.base.toUpperCase(),
      quote: item.quote.toUpperCase(),
      price,
      open24h: open24h > 0 ? open24h : price,
      high24h: num(payload.h, price),
      low24h: num(payload.l, price),
      change24h,
      changePercent24h,
      baseVolume24h: num(payload.v, 0),
      quoteVolume24h: num(payload.q, 0),
      updatedAt: typeof payload.E === "number" && payload.E > 0 ? payload.E : nowMs,
      source: "ws",
    };
  } catch {
    return null;
  }
}

export function buildBinanceWsUrl(items: readonly WatchItem[]): string | null {
  if (items.length === 0) return null;
  const streams = items.map((item) => `${binanceSymbol(item).toLowerCase()}@ticker`);
  return `${BINANCE_WS_BASE}?streams=${streams.join("/")}`;
}

export function parseBinanceCandles(raw: unknown): CandlePoint[] {
  if (!Array.isArray(raw)) return [];
  const points: CandlePoint[] = [];
  for (const row of raw) {
    if (!Array.isArray(row) || row.length < 8) continue;
    const tsMs = num(row[0], 0);
    const open = num(row[1], NaN);
    const high = num(row[2], NaN);
    const low = num(row[3], NaN);
    const close = num(row[4], NaN);
    const volume = num(row[7], 0);
    if (tsMs <= 0 || !Number.isFinite(close) || close <= 0) continue;
    points.push({
      ts: Math.floor(tsMs / 1000),
      open: Number.isFinite(open) ? open : close,
      high: Number.isFinite(high) ? high : close,
      low: Number.isFinite(low) ? low : close,
      close,
      volume,
    });
  }
  points.sort((a, b) => a.ts - b.ts);
  return points;
}

function binanceCandleParams(range: ChartRange): { interval: string; limit: number } {
  if (range === "1h") return { interval: "1m", limit: 60 };
  if (range === "7d") return { interval: "1h", limit: 168 };
  return { interval: "15m", limit: 96 };
}

async function getBinanceCatalog(fetcher: FetchLike): Promise<BinanceCatalogEntry[]> {
  if (cachedCatalog && Date.now() - cachedCatalog.fetchedAt < CATALOG_TTL_MS) {
    return cachedCatalog.items;
  }
  const raw = await fetchJson<BinanceTickerRaw[]>(fetcher, `${BINANCE_REST_BASE}/ticker/24hr`);
  const items: BinanceCatalogEntry[] = [];
  for (const row of Array.isArray(raw) ? raw : []) {
    if (!row.symbol) continue;
    const split = splitBinanceSymbol(row.symbol);
    if (!split) continue;
    const lastPrice = num(row.lastPrice, 0);
    if (lastPrice <= 0) continue;
    items.push({
      symbol: row.symbol.toUpperCase(),
      base: split.base,
      quote: split.quote,
      lastPrice,
      quoteVolume: num(row.quoteVolume, 0),
    });
  }
  cachedCatalog = { fetchedAt: Date.now(), items };
  return items;
}

export function clearBinanceCatalogCache(): void {
  cachedCatalog = null;
}

export const binanceProvider: ExchangeProvider = {
  exchange: "binance",

  async fetchTickers(items: readonly WatchItem[], fetcher: FetchLike): Promise<TickerPatch[]> {
    if (items.length === 0) return [];
    const lookup = new Map(items.map((item) => [binanceSymbol(item), item]));
    const symbols = [...lookup.keys()];
    const nowMs = Date.now();

    try {
      const encoded = encodeURIComponent(JSON.stringify(symbols));
      const raw = await fetchJson<BinanceTickerRaw[]>(fetcher, `${BINANCE_REST_BASE}/ticker/24hr?symbols=${encoded}`);
      const out: TickerPatch[] = [];
      for (const row of Array.isArray(raw) ? raw : []) {
        const sym = typeof row.symbol === "string" ? row.symbol.toUpperCase() : "";
        const patch = normalizeBinanceTicker(row, lookup.get(sym) ?? null, nowMs);
        if (patch) out.push(patch);
      }
      return out;
    } catch {
      // One invalid symbol fails the batch endpoint; fall back to per-symbol fetches.
      const settled = await Promise.allSettled(
        items.map((item) =>
          fetchJson<BinanceTickerRaw>(
            fetcher,
            `${BINANCE_REST_BASE}/ticker/24hr?symbol=${encodeURIComponent(binanceSymbol(item))}`,
          ),
        ),
      );
      const out: TickerPatch[] = [];
      let lastError: unknown = null;
      for (let i = 0; i < settled.length; i += 1) {
        const res = settled[i];
        if (res.status === "fulfilled") {
          const patch = normalizeBinanceTicker(res.value, items[i], nowMs);
          if (patch) out.push(patch);
        } else {
          lastError = res.reason;
        }
      }
      if (out.length === 0 && lastError) throw lastError;
      return out;
    }
  },

  async fetchCandles(item: WatchItem, range: ChartRange, fetcher: FetchLike): Promise<CandlePoint[]> {
    const { interval, limit } = binanceCandleParams(range);
    const sym = binanceSymbol(item);
    const url = `${BINANCE_REST_BASE}/klines?symbol=${encodeURIComponent(sym)}&interval=${interval}&limit=${limit}`;
    const raw = await fetchJson<unknown>(fetcher, url);
    return parseBinanceCandles(raw);
  },

  async searchPairs(query: string, fetcher: FetchLike): Promise<PairSearchResult[]> {
    const q = query.trim().toUpperCase();
    if (!q) return [];
    const catalog = await getBinanceCatalog(fetcher);
    const scored: Array<{ score: number; item: BinanceCatalogEntry }> = [];

    for (const entry of catalog) {
      const pairSlash = `${entry.base}/${entry.quote}`;
      let score = 0;
      if (entry.base === q || pairSlash === q || entry.symbol === q) {
        score = 100;
      } else if (entry.base.startsWith(q)) {
        score = 80;
      } else if (entry.base.includes(q)) {
        score = 50;
      } else {
        continue;
      }
      if (entry.quote === "USDT") score += 15;
      else if (entry.quote === "USDC") score += 8;
      scored.push({ score, item: entry });
    }

    scored.sort((a, b) => b.score - a.score || b.item.quoteVolume - a.item.quoteVolume);
    return scored.slice(0, 15).map(({ item }) => ({
      id: makeItemId("binance", item.base, item.quote),
      exchange: "binance",
      base: item.base,
      quote: item.quote,
      name: item.base,
      lastPrice: item.lastPrice,
      quoteVolume24h: item.quoteVolume,
    }));
  },
};
