import type {
  CandlePoint,
  ChartRange,
  ExchangeId,
  PairSearchResult,
  WatchItem,
} from "../protocol.ts";

export type FetchLike = (
  input: string | URL,
  init?: RequestInit,
) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

export interface TickerPatch {
  id: string;
  exchange: ExchangeId;
  base: string;
  quote: string;
  price: number;
  open24h: number;
  high24h: number;
  low24h: number;
  change24h: number;
  changePercent24h: number;
  baseVolume24h: number;
  quoteVolume24h: number;
  updatedAt: number;
  source: "ws" | "rest";
}

export interface ExchangeProvider {
  readonly exchange: ExchangeId;
  fetchTickers(items: readonly WatchItem[], fetcher: FetchLike): Promise<TickerPatch[]>;
  fetchCandles(item: WatchItem, range: ChartRange, fetcher: FetchLike): Promise<CandlePoint[]>;
  searchPairs(query: string, fetcher: FetchLike): Promise<PairSearchResult[]>;
}

export interface WebSocketLike {
  readonly readyState: number;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  onclose: ((ev: unknown) => void) | null;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

export type WebSocketFactory = (url: string) => WebSocketLike;

export interface TimerScheduler {
  setTimeout(fn: () => void, ms: number): () => void;
  setInterval(fn: () => void, ms: number): () => void;
}

export async function fetchJson<T>(fetcher: FetchLike, url: string): Promise<T> {
  const resp = await fetcher(url, {
    headers: {
      accept: "application/json",
      "user-agent": "fuyu-crypto-ticker/0.1",
    },
  });
  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status}`);
  }
  const text = await resp.text();
  return JSON.parse(text) as T;
}

export function num(value: unknown, fallback = 0): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}
