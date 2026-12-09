import type { SampleDemo, ShotsSample } from "fuyu-plugin";
import {
  DEFAULT_CONFIG,
  METHODS,
  TOPICS,
  type CandlePoint,
  type ChartRange,
  type CryptoPluginConfig,
  type CryptoPluginState,
  type CryptoQuote,
  type PairSearchResult,
  type TriggeredAlertEvent,
  type WatchItem,
} from "../src/protocol.ts";

const NOW = new Date("2026-12-09T16:45:12+08:00").getTime();

const SAMPLE_WATCHLIST: WatchItem[] = [
  { id: "binance:BTC/USDT", exchange: "binance", base: "BTC", quote: "USDT", name: "Bitcoin" },
  { id: "binance:ETH/USDT", exchange: "binance", base: "ETH", quote: "USDT", name: "Ethereum" },
  { id: "okx:SOL/USDT", exchange: "okx", base: "SOL", quote: "USDT", name: "Solana" },
  { id: "gate:PRL/USDT", exchange: "gate", base: "PRL", quote: "USDT", name: "Perle", precision: 5 },
  { id: "gate:PEPE/USDT", exchange: "gate", base: "PEPE", quote: "USDT", name: "Pepe", precision: 8 },
];

function buildCurve(base: number, offsets: readonly number[]): number[] {
  return offsets.map((pct) => Number((base * (1 + pct / 100)).toPrecision(6)));
}

const SPARKS: Record<string, number[]> = {
  "binance:BTC/USDT": buildCurve(47560, [0, 0.3, 0.6, 0.4, 0.9, 1.3, 1.1, 1.8, 1.5, 2.0, 2.35]),
  "binance:ETH/USDT": buildCurve(2610, [0, 0.2, -0.3, -0.1, 0.5, 0.8, 1.1, 0.9, 1.4, 1.72]),
  "okx:SOL/USDT": buildCurve(146.5, [0, -0.4, -0.8, -0.5, -1.2, -0.9, -1.5, -1.1, -1.36]),
  "gate:PRL/USDT": buildCurve(0.0521, [0, 0.8, 1.9, 1.2, 3.1, 4.4, 3.8, 5.2, 6.7, 6.53]),
  "gate:PEPE/USDT": buildCurve(0.00000845, [0, -0.5, 0.2, -1.1, -1.8, -1.3, -2.4, -2.1, -2.84]),
};

function makeCandles(id: string, range: ChartRange): CandlePoint[] {
  const spark = SPARKS[id] ?? buildCurve(100, [0, 0.5, 1.2, 0.8, 1.6, 2.1]);
  const stepSec = range === "1h" ? 60 : range === "7d" ? 3600 : 900;
  const nowSec = Math.floor(NOW / 1000);
  const startSec = nowSec - (spark.length - 1) * stepSec;
  return spark.map((close, idx) => {
    const prev = idx > 0 ? spark[idx - 1] : close;
    const high = Math.max(prev, close) * 1.004;
    const low = Math.min(prev, close) * 0.996;
    return {
      ts: startSec + idx * stepSec,
      open: prev,
      high,
      low,
      close,
      volume: 120_000 + idx * 14_500,
    };
  });
}

const SAMPLE_QUOTES: Record<string, CryptoQuote> = {
  "binance:BTC/USDT": {
    id: "binance:BTC/USDT",
    exchange: "binance",
    base: "BTC",
    quote: "USDT",
    price: 48678.5,
    open24h: 47560.0,
    high24h: 48920.0,
    low24h: 46840.0,
    change24h: 1118.5,
    changePercent24h: 2.35,
    baseVolume24h: 25120,
    quoteVolume24h: 1_218_400_000,
    updatedAt: NOW,
    source: "ws",
    sparkline: SPARKS["binance:BTC/USDT"],
  },
  "binance:ETH/USDT": {
    id: "binance:ETH/USDT",
    exchange: "binance",
    base: "ETH",
    quote: "USDT",
    price: 2654.9,
    open24h: 2610.0,
    high24h: 2678.0,
    low24h: 2568.5,
    change24h: 44.9,
    changePercent24h: 1.72,
    baseVolume24h: 184200,
    quoteVolume24h: 486_200_000,
    updatedAt: NOW,
    source: "ws",
    sparkline: SPARKS["binance:ETH/USDT"],
  },
  "okx:SOL/USDT": {
    id: "okx:SOL/USDT",
    exchange: "okx",
    base: "SOL",
    quote: "USDT",
    price: 144.51,
    open24h: 146.5,
    high24h: 149.2,
    low24h: 142.8,
    change24h: -1.99,
    changePercent24h: -1.36,
    baseVolume24h: 1_940_000,
    quoteVolume24h: 281_500_000,
    updatedAt: NOW,
    source: "ws",
    sparkline: SPARKS["okx:SOL/USDT"],
  },
  "gate:PRL/USDT": {
    id: "gate:PRL/USDT",
    exchange: "gate",
    base: "PRL",
    quote: "USDT",
    price: 0.0555,
    open24h: 0.0521,
    high24h: 0.0582,
    low24h: 0.0512,
    change24h: 0.0034,
    changePercent24h: 6.53,
    baseVolume24h: 6_180_000,
    quoteVolume24h: 342_800,
    updatedAt: NOW,
    source: "ws",
    sparkline: SPARKS["gate:PRL/USDT"],
  },
  "gate:PEPE/USDT": {
    id: "gate:PEPE/USDT",
    exchange: "gate",
    base: "PEPE",
    quote: "USDT",
    price: 0.00000821,
    open24h: 0.00000845,
    high24h: 0.00000868,
    low24h: 0.00000805,
    change24h: -0.00000024,
    changePercent24h: -2.84,
    baseVolume24h: 5_210_000_000_000,
    quoteVolume24h: 42_900_000,
    updatedAt: NOW,
    source: "ws",
    sparkline: SPARKS["gate:PEPE/USDT"],
  },
};

let config: CryptoPluginConfig = {
  ...DEFAULT_CONFIG,
  watchlist: SAMPLE_WATCHLIST,
  priceAlerts: [
    {
      id: "rule-btc-50k",
      itemId: "binance:BTC/USDT",
      direction: "above",
      targetPrice: 50000,
      enabled: true,
      repeat: false,
      cooldownMin: 15,
      lastTriggeredAt: null,
    },
    {
      id: "rule-prl-006",
      itemId: "gate:PRL/USDT",
      direction: "above",
      targetPrice: 0.06,
      enabled: true,
      repeat: true,
      cooldownMin: 15,
      lastTriggeredAt: null,
    },
  ],
};

let selectedId: string | null = "binance:BTC/USDT";
let chartRange: ChartRange = "24h";
let recentAlerts: TriggeredAlertEvent[] = [
  {
    id: "vol-prl-1",
    kind: "volatility_up",
    itemId: "gate:PRL/USDT",
    symbol: "PRL/USDT",
    exchange: "gate",
    price: 0.0555,
    detail: "15m +5.82%",
    triggeredAt: NOW - 4 * 60_000,
  },
];

let seq = NOW;
function makeState(): CryptoPluginState {
  seq += 1000;
  const activeId =
    selectedId && config.watchlist.some((item) => item.id === selectedId)
      ? selectedId
      : (config.watchlist[0]?.id ?? null);
  return {
    config,
    quotes: SAMPLE_QUOTES,
    selectedId: activeId,
    chartRange,
    chart: activeId
      ? { id: activeId, range: chartRange, points: makeCandles(activeId, chartRange), fetchedAt: seq }
      : null,
    chartLoading: false,
    wsStatus: { gate: "connected", binance: "connected", okx: "connected" },
    exchangeRate: { rate: 7.21, source: "live", fetchedAt: NOW },
    recentAlerts,
    barIndex: 0,
    refreshing: false,
    lastSyncAt: seq,
    error: null,
    updatedAt: seq,
  };
}

const SAMPLE_SEARCH_POOL: PairSearchResult[] = [
  { id: "gate:PRL/USDT", exchange: "gate", base: "PRL", quote: "USDT", name: "Perle", precision: 5 },
  { id: "gate:GT/USDT", exchange: "gate", base: "GT", quote: "USDT", name: "GateToken", precision: 3 },
  { id: "gate:KAS/USDT", exchange: "gate", base: "KAS", quote: "USDT", name: "Kaspa", precision: 5 },
  { id: "binance:DOGE/USDT", exchange: "binance", base: "DOGE", quote: "USDT", name: "Dogecoin" },
  { id: "okx:SUI/USDT", exchange: "okx", base: "SUI", quote: "USDT", name: "Sui" },
];

export default {
  now: NOW,
  host: {
    calls: {
      [METHODS.getState]: () => makeState(),
      [METHODS.refresh]: (_params: unknown, demo: SampleDemo) => {
        const next = makeState();
        demo.publish(TOPICS.state, next);
        return next;
      },
      [METHODS.selectCoin]: (params: unknown, demo: SampleDemo) => {
        if (params && typeof params === "object" && typeof (params as { id?: unknown }).id === "string") {
          selectedId = (params as { id: string }).id;
        }
        const next = makeState();
        demo.publish(TOPICS.state, next);
        return next;
      },
      [METHODS.setChartRange]: (params: unknown, demo: SampleDemo) => {
        const r = params && typeof params === "object" ? (params as { range?: unknown }).range : null;
        if (r === "1h" || r === "24h" || r === "7d") chartRange = r;
        const next = makeState();
        demo.publish(TOPICS.state, next);
        return next;
      },
      [METHODS.updateConfig]: (params: unknown, demo: SampleDemo) => {
        if (params && typeof params === "object") {
          config = { ...config, ...(params as Partial<CryptoPluginConfig>) };
        }
        const next = makeState();
        demo.publish(TOPICS.state, next);
        return next;
      },
      [METHODS.searchPairs]: (params: unknown) => {
        const q =
          params && typeof params === "object" && typeof (params as { query?: unknown }).query === "string"
            ? (params as { query: string }).query.trim().toUpperCase()
            : "";
        return SAMPLE_SEARCH_POOL.filter(
          (item) => item.base.includes(q) || item.name.toUpperCase().includes(q),
        );
      },
      [METHODS.sendTestAlert]: () => ({ shown: true }),
      [METHODS.clearRecentAlerts]: (_params: unknown, demo: SampleDemo) => {
        recentAlerts = [];
        const next = makeState();
        demo.publish(TOPICS.state, next);
        return next;
      },
    },
  },
} satisfies ShotsSample;
