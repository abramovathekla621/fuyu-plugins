export type ExchangeId = "gate" | "binance" | "okx";
export type PageLayout = "split" | "grid" | "table" | "cards";
export type ColorScheme = "green-up" | "red-up";
export type BarMode = "rotate" | "first" | "hidden";
export type DisplayCurrency = "USDT" | "CNY";
export type ChartRange = "1h" | "24h" | "7d";
export type WsConnStatus = "connected" | "connecting" | "reconnecting" | "offline" | "disabled";

export interface WatchItem {
  id: string;
  exchange: ExchangeId;
  base: string;
  quote: string;
  name?: string;
  precision?: number;
}

export interface CryptoQuote {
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
  source: "ws" | "rest" | "cache";
  sparkline: number[];
}

export interface CandlePoint {
  ts: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface ChartSeries {
  id: string;
  range: ChartRange;
  points: CandlePoint[];
  fetchedAt: number;
}

export interface PriceAlertRule {
  id: string;
  itemId: string;
  direction: "above" | "below";
  targetPrice: number;
  enabled: boolean;
  repeat: boolean;
  cooldownMin: number;
  lastTriggeredAt: number | null;
}

export interface VolatilityAlertConfig {
  enabled: boolean;
  windowMin: number;
  thresholdPct: number;
  cooldownMin: number;
}

export interface TriggeredAlertEvent {
  id: string;
  kind: "price_above" | "price_below" | "volatility_up" | "volatility_down";
  itemId: string;
  symbol: string;
  exchange: ExchangeId;
  price: number;
  detail: string;
  triggeredAt: number;
}

export interface ExchangeRateInfo {
  rate: number;
  source: "live" | "cached" | "fallback" | "fixed";
  fetchedAt: number;
}

export interface CryptoPluginConfig {
  watchlist: WatchItem[];
  pageLayout: PageLayout;
  colorScheme: ColorScheme;
  currency: DisplayCurrency;
  autoFetchRate: boolean;
  fallbackRate: number;
  wsEnabled: boolean;
  restFallbackSec: number;
  barMode: BarMode;
  barRotateSec: number;
  barShowPrice: boolean;
  alertsEnabled: boolean;
  notifyDurationSec: number;
  priceAlerts: PriceAlertRule[];
  volatilityAlert: VolatilityAlertConfig;
}

export interface CryptoPluginState {
  config: CryptoPluginConfig;
  quotes: Record<string, CryptoQuote>;
  selectedId: string | null;
  chartRange: ChartRange;
  chart: ChartSeries | null;
  chartLoading: boolean;
  wsStatus: Record<ExchangeId, WsConnStatus>;
  exchangeRate: ExchangeRateInfo;
  recentAlerts: TriggeredAlertEvent[];
  barIndex: number;
  refreshing: boolean;
  lastSyncAt: number | null;
  error: string | null;
  updatedAt: number;
}

export interface PairSearchResult {
  id: string;
  exchange: ExchangeId;
  base: string;
  quote: string;
  name: string;
  precision?: number;
  lastPrice?: number;
  quoteVolume24h?: number;
}

export const DEFAULT_WATCHLIST: WatchItem[] = [
  { id: "binance:BTC/USDT", exchange: "binance", base: "BTC", quote: "USDT", name: "Bitcoin" },
  { id: "binance:ETH/USDT", exchange: "binance", base: "ETH", quote: "USDT", name: "Ethereum" },
  { id: "okx:SOL/USDT", exchange: "okx", base: "SOL", quote: "USDT", name: "Solana" },
  { id: "gate:PEPE/USDT", exchange: "gate", base: "PEPE", quote: "USDT", name: "Pepe" },
];

export const DEFAULT_CONFIG: CryptoPluginConfig = {
  watchlist: DEFAULT_WATCHLIST,
  pageLayout: "split",
  colorScheme: "green-up",
  currency: "USDT",
  autoFetchRate: true,
  fallbackRate: 7.25,
  wsEnabled: true,
  restFallbackSec: 30,
  barMode: "rotate",
  barRotateSec: 5,
  barShowPrice: true,
  alertsEnabled: true,
  notifyDurationSec: 10,
  priceAlerts: [],
  volatilityAlert: {
    enabled: true,
    windowMin: 15,
    thresholdPct: 5,
    cooldownMin: 15,
  },
};

export function makeItemId(exchange: ExchangeId, base: string, quote: string): string {
  return `${exchange}:${base.toUpperCase()}/${quote.toUpperCase()}`;
}

export function exchangeShortLabel(exchange: ExchangeId): string {
  if (exchange === "gate") return "GATE";
  if (exchange === "okx") return "OKX";
  return "BN";
}

export function exchangeDisplayName(exchange: ExchangeId): string {
  if (exchange === "gate") return "Gate";
  if (exchange === "okx") return "OKX";
  return "Binance";
}

export interface CryptoTickUpdate {
  quotes: Record<string, CryptoQuote>;
  barIndex: number;
  wsStatus: Record<ExchangeId, WsConnStatus>;
  lastSyncAt: number | null;
  error: string | null;
  updatedAt: number;
}

export const METHODS = {
  getState: "crypto.getState",
  refresh: "crypto.refresh",
  selectCoin: "crypto.selectCoin",
  setChartRange: "crypto.setChartRange",
  updateConfig: "crypto.updateConfig",
  searchPairs: "crypto.searchPairs",
  sendTestAlert: "crypto.sendTestAlert",
  clearRecentAlerts: "crypto.clearRecentAlerts",
} as const;

export const TOPICS = {
  state: "crypto.state",
  ticks: "crypto.ticks",
} as const;
