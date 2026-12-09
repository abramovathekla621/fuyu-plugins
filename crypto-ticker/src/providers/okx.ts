import {
  makeItemId,
  type CandlePoint,
  type ChartRange,
  type PairSearchResult,
  type WatchItem,
} from "../protocol.ts";
import { fetchJson, num, type ExchangeProvider, type FetchLike, type TickerPatch } from "./types.ts";

export const OKX_REST_BASE = "https://www.okx.com/api/v5/market";
// OKX deprecated port 8443; port 443 is the standard public WebSocket endpoint.
export const OKX_WS_URL = "wss://ws.okx.com/ws/v5/public";

interface OkxTickerRaw {
  instId?: string;
  last?: string;
  open24h?: string;
  high24h?: string;
  low24h?: string;
  vol24h?: string;
  volCcy24h?: string;
  ts?: string;
}

interface OkxCatalogEntry {
  instId: string;
  base: string;
  quote: string;
  lastPrice: number;
  quoteVolume: number;
}

const CATALOG_TTL_MS = 5 * 60 * 1000;
let cachedCatalog: { fetchedAt: number; items: OkxCatalogEntry[] } | null = null;

export function okxInstId(item: Pick<WatchItem, "base" | "quote">): string {
  return `${item.base.toUpperCase()}-${item.quote.toUpperCase()}`;
}

export function normalizeOkxTicker(
  raw: OkxTickerRaw,
  source: "ws" | "rest",
  nowMs = Date.now(),
): TickerPatch | null {
  const instId = typeof raw.instId === "string" ? raw.instId.trim().toUpperCase() : "";
  const [base, quote] = instId.split("-");
  if (!base || !quote) return null;
  const price = num(raw.last, NaN);
  if (!Number.isFinite(price) || price <= 0) return null;

  const open24h = num(raw.open24h, price);
  const change24h = price - open24h;
  const changePercent24h = open24h > 0 ? (change24h / open24h) * 100 : 0;
  const ts = num(raw.ts, nowMs);

  return {
    id: makeItemId("okx", base, quote),
    exchange: "okx",
    base,
    quote,
    price,
    open24h: open24h > 0 ? open24h : price,
    high24h: num(raw.high24h, price),
    low24h: num(raw.low24h, price),
    change24h,
    changePercent24h,
    baseVolume24h: num(raw.vol24h, 0),
    quoteVolume24h: num(raw.volCcy24h, 0),
    updatedAt: ts > 0 ? ts : nowMs,
    source,
  };
}

export function parseOkxWsMessage(rawText: string, nowMs = Date.now()): TickerPatch[] {
  if (rawText === "pong") return [];
  try {
    const parsed = JSON.parse(rawText) as {
      arg?: { channel?: string };
      data?: OkxTickerRaw[];
    };
    if (parsed.arg?.channel !== "tickers" || !Array.isArray(parsed.data)) return [];
    const out: TickerPatch[] = [];
    for (const row of parsed.data) {
      const patch = normalizeOkxTicker(row, "ws", nowMs);
      if (patch) out.push(patch);
    }
    return out;
  } catch {
    return [];
  }
}

export function parseOkxCandles(raw: unknown): CandlePoint[] {
  const data =
    raw && typeof raw === "object" && Array.isArray((raw as { data?: unknown }).data)
      ? ((raw as { data: unknown[] }).data)
      : Array.isArray(raw)
        ? raw
        : [];
  const points: CandlePoint[] = [];
  for (const row of data) {
    if (!Array.isArray(row) || row.length < 7) continue;
    const tsMs = num(row[0], 0);
    const open = num(row[1], NaN);
    const high = num(row[2], NaN);
    const low = num(row[3], NaN);
    const close = num(row[4], NaN);
    const volume = num(row[6], 0);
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

function okxCandleParams(range: ChartRange): { bar: string; limit: number } {
  if (range === "1h") return { bar: "1m", limit: 60 };
  if (range === "7d") return { bar: "1H", limit: 168 };
  return { bar: "15m", limit: 96 };
}

async function getOkxCatalog(fetcher: FetchLike): Promise<OkxCatalogEntry[]> {
  if (cachedCatalog && Date.now() - cachedCatalog.fetchedAt < CATALOG_TTL_MS) {
    return cachedCatalog.items;
  }
  const resp = await fetchJson<{ data?: OkxTickerRaw[] }>(fetcher, `${OKX_REST_BASE}/tickers?instType=SPOT`);
  const items: OkxCatalogEntry[] = [];
  for (const row of Array.isArray(resp.data) ? resp.data : []) {
    if (!row.instId) continue;
    const [base, quote] = row.instId.toUpperCase().split("-");
    if (!base || !quote) continue;
    const lastPrice = num(row.last, 0);
    if (lastPrice <= 0) continue;
    items.push({
      instId: row.instId.toUpperCase(),
      base,
      quote,
      lastPrice,
      quoteVolume: num(row.volCcy24h, 0),
    });
  }
  cachedCatalog = { fetchedAt: Date.now(), items };
  return items;
}

export function clearOkxCatalogCache(): void {
  cachedCatalog = null;
}

export const okxProvider: ExchangeProvider = {
  exchange: "okx",

  async fetchTickers(items: readonly WatchItem[], fetcher: FetchLike): Promise<TickerPatch[]> {
    if (items.length === 0) return [];
    const nowMs = Date.now();

    if (items.length <= 6) {
      const settled = await Promise.allSettled(
        items.map((item) =>
          fetchJson<{ data?: OkxTickerRaw[] }>(
            fetcher,
            `${OKX_REST_BASE}/ticker?instId=${encodeURIComponent(okxInstId(item))}`,
          ),
        ),
      );
      const out: TickerPatch[] = [];
      let lastError: unknown = null;
      for (const res of settled) {
        if (res.status === "fulfilled" && Array.isArray(res.value.data)) {
          for (const raw of res.value.data) {
            const patch = normalizeOkxTicker(raw, "rest", nowMs);
            if (patch) out.push(patch);
          }
        } else if (res.status === "rejected") {
          lastError = res.reason;
        }
      }
      if (out.length === 0 && lastError) throw lastError;
      return out;
    }

    const wanted = new Set(items.map((item) => okxInstId(item)));
    const resp = await fetchJson<{ data?: OkxTickerRaw[] }>(fetcher, `${OKX_REST_BASE}/tickers?instType=SPOT`);
    const out: TickerPatch[] = [];
    for (const raw of Array.isArray(resp.data) ? resp.data : []) {
      const id = typeof raw.instId === "string" ? raw.instId.toUpperCase() : "";
      if (!wanted.has(id)) continue;
      const patch = normalizeOkxTicker(raw, "rest", nowMs);
      if (patch) out.push(patch);
    }
    return out;
  },

  async fetchCandles(item: WatchItem, range: ChartRange, fetcher: FetchLike): Promise<CandlePoint[]> {
    const { bar, limit } = okxCandleParams(range);
    const instId = okxInstId(item);
    const url = `${OKX_REST_BASE}/candles?instId=${encodeURIComponent(instId)}&bar=${bar}&limit=${limit}`;
    const raw = await fetchJson<unknown>(fetcher, url);
    return parseOkxCandles(raw);
  },

  async searchPairs(query: string, fetcher: FetchLike): Promise<PairSearchResult[]> {
    const q = query.trim().toUpperCase();
    if (!q) return [];
    const catalog = await getOkxCatalog(fetcher);
    const scored: Array<{ score: number; item: OkxCatalogEntry }> = [];

    for (const entry of catalog) {
      const pairSlash = `${entry.base}/${entry.quote}`;
      let score = 0;
      if (entry.base === q || pairSlash === q || entry.instId === q) {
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
      id: makeItemId("okx", item.base, item.quote),
      exchange: "okx",
      base: item.base,
      quote: item.quote,
      name: item.base,
      lastPrice: item.lastPrice,
      quoteVolume24h: item.quoteVolume,
    }));
  },
};
