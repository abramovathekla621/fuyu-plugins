export type UsageRange = "today" | "yesterday" | "3d" | "7d" | "30d";
export type BarDisplayStyle = "both" | "cost" | "tokens" | "hidden";
export type DisplayCurrency = "USD" | "CNY";

export interface PluginConfig {
  /** Background auto-refresh interval in seconds; 0 disables background polling. */
  refreshIntervalSec: number;
  /** Default time range selected on the island page. */
  defaultRange: UsageRange;
  /** Collapsed island bar display format. */
  barStyle: BarDisplayStyle;
  /** Display currency for estimated API cost. */
  currency: DisplayCurrency;
  /** Whether to automatically fetch USD -> CNY rate daily. */
  autoFetchRate: boolean;
  /** Fallback or fixed USD -> CNY exchange rate. */
  fallbackRate: number;
  /** Whether to scan default ~/.gemini/antigravity* stores. */
  scanDefaultGemini: boolean;
  /** Optional extra directories to scan for conversations/*.db or token_usage_archive.db. */
  extraDirs: string[];
}

export const DEFAULT_CONFIG: PluginConfig = {
  refreshIntervalSec: 60,
  defaultRange: "today",
  barStyle: "both",
  currency: "USD",
  autoFetchRate: true,
  fallbackRate: 7.25,
  scanDefaultGemini: true,
  extraDirs: [],
};

export interface TokenTotals {
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  totalTokens: number;
  requestCount: number;
}

export interface BucketModelTokens {
  model: string;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
}

export interface DailyPoint extends TokenTotals {
  /** YYYY-MM-DD in local timezone */
  date: string;
  byModel?: BucketModelTokens[];
}

export interface HourlyPoint extends TokenTotals {
  /** YYYY-MM-DD HH:00 in local timezone */
  hour: string;
  byModel?: BucketModelTokens[];
}

export interface ModelUsageRow extends TokenTotals {
  model: string;
}

export interface RecentPerformance {
  modelCount: number;
  sourceCount: number;
  sampleCount: number;
  firstTextSeconds: number;
  bodyTokensPerSecond: number;
  lastActivity: number;
}

export interface UsageSummary {
  today: TokenTotals;
  yesterday: TokenTotals;
  last3Days: TokenTotals;
  last7Days: TokenTotals;
  last30Days: TokenTotals;
  daily: DailyPoint[];
  hourly: HourlyPoint[];
  byModelToday: ModelUsageRow[];
  byModelYesterday: ModelUsageRow[];
  byModel3Days: ModelUsageRow[];
  byModel7Days: ModelUsageRow[];
  byModel30Days: ModelUsageRow[];
  recentPerformance: RecentPerformance | null;
  databasesScanned: number;
  databasesChanged: number;
  generationsScanned: number;
  skippedLargeRecords: number;
  unreadableDatabases: number;
  lastActivity: number | null;
  scannedAt: number;
  scanDurationMs: number;
}

export interface ModelPricing {
  model: string;
  input: number;
  output: number;
  cached: number;
}

export interface PricingSnapshot {
  parserRevision: number;
  prices: ModelPricing[];
  fetchedAt: number;
  stale: boolean;
  source: "official" | "merged" | "builtin";
  warning: string | null;
}

export interface ExchangeRateSnapshot {
  rate: number;
  fetchedAt: number;
  stale: boolean;
  source: "live" | "fixed" | "cached" | "fallback";
  warning: string | null;
}

export type UsageProblem =
  | { kind: "restricted"; message: string }
  | { kind: "sqlite_unavailable"; message: string }
  | { kind: "scan_error"; message: string };

export interface UsagePluginState {
  config: PluginConfig;
  usage: UsageSummary | null;
  pricing: PricingSnapshot;
  exchangeRate: ExchangeRateSnapshot;
  scanning: boolean;
  pricingRefreshing: boolean;
  problem: UsageProblem | null;
  updatedAt: number;
}

export const METHODS = {
  getState: "getState",
  refreshUsage: "refreshUsage",
  refreshPricing: "refreshPricing",
  updateConfig: "updateConfig",
} as const;

export const TOPICS = {
  state: "usage:state",
} as const;

export function emptyTotals(): TokenTotals {
  return {
    inputTokens: 0,
    outputTokens: 0,
    cachedTokens: 0,
    totalTokens: 0,
    requestCount: 0,
  };
}

export function totalsForRange(usage: UsageSummary | null, range: UsageRange): TokenTotals {
  if (!usage) return emptyTotals();
  switch (range) {
    case "today":
      return usage.today;
    case "yesterday":
      return usage.yesterday;
    case "3d":
      return usage.last3Days;
    case "7d":
      return usage.last7Days;
    case "30d":
      return usage.last30Days;
  }
}

export function modelsForRange(usage: UsageSummary | null, range: UsageRange): ModelUsageRow[] {
  if (!usage) return [];
  switch (range) {
    case "today":
      return usage.byModelToday;
    case "yesterday":
      return usage.byModelYesterday;
    case "3d":
      return usage.byModel3Days;
    case "7d":
      return usage.byModel7Days;
    case "30d":
      return usage.byModel30Days;
  }
}
