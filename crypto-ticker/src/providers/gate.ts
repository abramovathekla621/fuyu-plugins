import {
  makeItemId,
  type CandlePoint,
  type ChartRange,
  type PairSearchResult,
  type WatchItem,
} from "../protocol.ts";
import { fetchJson, num, type ExchangeProvider, type FetchLike, type TickerPatch } from "./types.ts";

export const GATE_REST_BASE = "https://api.gateio.ws/api/v4/spot";
export const GATE_WS_URL = "wss://api.gateio.ws/ws/v4/";

interface GateTickerRaw {
  currency_pair?: string;
  last?: string;
  change_percentage?: string;
  base_volume?: string;
  quote_volume?: string;
  high_24h?: string;
  low_24h?: string;
}

interface GatePairRaw {
  id?: string;
  base?: string;
  base_name?: string;
  quote?: string;
  precision?: number;
  trade_status?: string;
}

interface GateCatalogEntry {
  id: string;
  pair: string;
  base: string;
  quote: string;
  name: string;
  precision?: number;
}

const CATALOG_TTL_MS = 30 * 60 * 1000;
let cachedCatalog: { fetchedAt: number; items: GateCatalogEntry[] } | null = null;

export function gatePairSymbol(item: Pick<WatchItem, "base" | "quote">): string {
  return `${item.base.toUpperCase()}_${item.quote.toUpperCase()}`;
}

export function normalizeGateTicker(
  raw: GateTickerRaw,
  source: "ws" | "rest",
  nowMs = Date.now(),
): TickerPatch | null {
  const pair = typeof raw.currency_pair === "string" ? raw.currency_pair.trim().toUpperCase() : "";
  const [base, quote] = pair.split("_");
  if (!base || !quote) return null;
  const price = num(raw.last, NaN);
  if (!Number.isFinite(price) || price <= 0) return null;

  const changePercent24h = num(raw.change_percentage, 0);
  const denom = 1 + changePercent24h / 100;
  const open24h = denom > 0.0001 ? price / denom : price;
  const change24h = price - open24h;
  const high24h = num(raw.high_24h, price);
  const low24h = num(raw.low_24h, price);

  return {
    id: makeItemId("gate", base, quote),
    exchange: "gate",
    base,
    quote,
    price,
    open24h,
    high24h: high24h > 0 ? high24h : price,
    low24h: low24h > 0 ? low24h : price,
    change24h,
    changePercent24h,
    baseVolume24h: num(raw.base_volume, 0),
    quoteVolume24h: num(raw.quote_volume, 0),
    updatedAt: nowMs,
    source,
  };
}

export function parseGateWsMessage(rawText: string, nowMs = Date.now()): TickerPatch | null {
  try {
    const parsed = JSON.parse(rawText) as {
      channel?: string;
      event?: string;
      time_ms?: number;
      result?: GateTickerRaw;
    };
    if (parsed.channel !== "spot.tickers" || parsed.event !== "update" || !parsed.result) {
      return null;
    }
    const ts = typeof parsed.time_ms === "number" && parsed.time_ms > 0 ? parsed.time_ms : nowMs;
    return normalizeGateTicker(parsed.result, "ws", ts);
  } catch {
    return null;
  }
}

export function parseGateCandles(raw: unknown): CandlePoint[] {
  if (!Array.isArray(raw)) return [];
  const points: CandlePoint[] = [];
  for (const row of raw) {
    if (!Array.isArray(row) || row.length < 7) continue;
    // Gate v4 candlesticks: [ts(s), quoteVol, close, high, low, open, baseVol, isClosed]
    const ts = num(row[0], 0);
    const close = num(row[2], NaN);
    const high = num(row[3], close);
    const low = num(row[4], close);
    const open = num(row[5], close);
    const volume = num(row[1], 0);
    if (ts <= 0 || !Number.isFinite(close) || close <= 0) continue;
    points.push({ ts, open, high, low, close, volume });
  }
  points.sort((a, b) => a.ts - b.ts);
  return points;
}

function gateCandleParams(range: ChartRange): { interval: string; limit: number } {
  if (range === "1h") return { interval: "1m", limit: 60 };
  if (range === "7d") return { interval: "1h", limit: 168 };
  return { interval: "15m", limit: 96 };
}

async function getGateCatalog(fetcher: FetchLike): Promise<GateCatalogEntry[]> {
  if (cachedCatalog && Date.now() - cachedCatalog.fetchedAt < CATALOG_TTL_MS) {
    return cachedCatalog.items;
  }
  const raw = await fetchJson<GatePairRaw[]>(fetcher, `${GATE_REST_BASE}/currency_pairs`);
  const items: GateCatalogEntry[] = [];
  for (const row of Array.isArray(raw) ? raw : []) {
    if (row.trade_status && row.trade_status !== "tradable") continue;
    const base = typeof row.base === "string" ? row.base.trim().toUpperCase() : "";
    const quote = typeof row.quote === "string" ? row.quote.trim().toUpperCase() : "";
    if (!base || !quote) continue;
    items.push({
      id: makeItemId("gate", base, quote),
      pair: `${base}_${quote}`,
      base,
      quote,
      name: typeof row.base_name === "string" && row.base_name.trim() ? row.base_name.trim() : base,
      precision: typeof row.precision === "number" ? row.precision : undefined,
    });
  }
  cachedCatalog = { fetchedAt: Date.now(), items };
  return items;
}

export function clearGateCatalogCache(): void {
  cachedCatalog = null;
}

export const gateProvider: ExchangeProvider = {
  exchange: "gate",

  async fetchTickers(items: readonly WatchItem[], fetcher: FetchLike): Promise<TickerPatch[]> {
    if (items.length === 0) return [];
    const wantedPairs = new Set(items.map((item) => gatePairSymbol(item)));
    const nowMs = Date.now();

    if (items.length <= 6) {
      const settled = await Promise.allSettled(
        items.map((item) =>
          fetchJson<GateTickerRaw[]>(
            fetcher,
            `${GATE_REST_BASE}/tickers?currency_pair=${encodeURIComponent(gatePairSymbol(item))}`,
          ),
        ),
      );
      const out: TickerPatch[] = [];
      let lastError: unknown = null;
      for (const res of settled) {
        if (res.status === "fulfilled" && Array.isArray(res.value)) {
          for (const raw of res.value) {
            const patch = normalizeGateTicker(raw, "rest", nowMs);
            if (patch) out.push(patch);
          }
        } else if (res.status === "rejected") {
          lastError = res.reason;
        }
      }
      if (out.length === 0 && lastError) throw lastError;
      return out;
    }

    const all = await fetchJson<GateTickerRaw[]>(fetcher, `${GATE_REST_BASE}/tickers`);
    const out: TickerPatch[] = [];
    for (const raw of Array.isArray(all) ? all : []) {
      const pair = typeof raw.currency_pair === "string" ? raw.currency_pair.toUpperCase() : "";
      if (!wantedPairs.has(pair)) continue;
      const patch = normalizeGateTicker(raw, "rest", nowMs);
      if (patch) out.push(patch);
    }
    return out;
  },

  async fetchCandles(item: WatchItem, range: ChartRange, fetcher: FetchLike): Promise<CandlePoint[]> {
    const { interval, limit } = gateCandleParams(range);
    const pair = gatePairSymbol(item);
    const url = `${GATE_REST_BASE}/candlesticks?currency_pair=${encodeURIComponent(pair)}&interval=${interval}&limit=${limit}`;
    const raw = await fetchJson<unknown>(fetcher, url);
    return parseGateCandles(raw);
  },

  async searchPairs(query: string, fetcher: FetchLike): Promise<PairSearchResult[]> {
    const q = query.trim().toUpperCase();
    if (!q) return [];
    const catalog = await getGateCatalog(fetcher);
    const scored: Array<{ score: number; item: GateCatalogEntry }> = [];

    for (const entry of catalog) {
      const pairSlash = `${entry.base}/${entry.quote}`;
      const upperName = entry.name.toUpperCase();
      let score = 0;
      if (entry.base === q || pairSlash === q || entry.pair === q) {
        score = 100;
      } else if (entry.base.startsWith(q)) {
        score = 80;
      } else if (pairSlash.startsWith(q)) {
        score = 70;
      } else if (upperName.startsWith(q)) {
        score = 60;
      } else if (entry.base.includes(q) || upperName.includes(q)) {
        score = 40;
      } else {
        continue;
      }
      if (entry.quote === "USDT") score += 15;
      else if (entry.quote === "USDC") score += 8;
      scored.push({ score, item: entry });
    }

    scored.sort((a, b) => b.score - a.score || a.item.base.length - b.item.base.length || a.item.base.localeCompare(b.item.base));
    return scored.slice(0, 20).map(({ item }) => ({
      id: item.id,
      exchange: "gate",
      base: item.base,
      quote: item.quote,
      name: item.name,
      precision: item.precision,
    }));
  },
};
