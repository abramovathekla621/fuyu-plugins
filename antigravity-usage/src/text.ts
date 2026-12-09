import type { BarDisplayStyle, PluginLocale } from "./textTypes.ts";
import type { ExchangeRateSnapshot, PricingSnapshot, UsageRange } from "./protocol.ts";

export const PAGE_TITLE = { "zh-CN": "Antigravity 用量", en: "Antigravity Usage" } as const;

export interface Copy {
  isZh: boolean;
  title: string;
  ranges: Record<UsageRange, string>;
  refresh: string;
  refreshing: string;
  settingsTip: string;
  estimatedCost: string;
  totalTokens: string;
  input: string;
  output: string;
  cached: string;
  cacheHit: string;
  requests: string;
  meanInput: string;
  perfTitle: string;
  firstText: string;
  outputSpeed: string;
  timeHeading: string;
  prevTimeWindow: string;
  nextTimeWindow: string;
  modelsHeading: string;
  modelCol: string;
  tokensCol: string;
  costCol: string;
  unpriced: string;
  partialEstimate: (count: number) => string;
  emptyTitle: string;
  emptyDesc: string;
  restrictedTitle: string;
  restrictedDesc: string;
  openSettings: string;
  scannedFooter: (
    clock: string,
    dbCount: number,
    changed: number,
    ms: number,
    lastActivity: string,
  ) => string;
  autoRefreshBadge: (sec: number) => string;
  manualOnlyBadge: string;
  pricingSourceLabel: (source: PricingSnapshot["source"]) => string;
  rateSourceLabel: (source: ExchangeRateSnapshot["source"]) => string;
  barTodayLabel: string;
  widgetNoData: string;
  rangeNoData: string;
  shortRequests: (count: number) => string;
  settings: {
    title: string;
    subtitle: string;
    refreshInterval: string;
    refreshIntervalHint: string;
    intervalOptions: Array<{ value: number; label: string }>;
    barStyle: string;
    barStyles: Record<BarDisplayStyle, string>;
    defaultRange: string;
    currency: string;
    autoFetchRate: string;
    fallbackRate: string;
    scanDefaultGemini: string;
    extraDirs: string;
    extraDirsHint: string;
    extraDirPlaceholder: string;
    addDir: string;
    removeDir: string;
    pricingCard: string;
    syncPricingNow: string;
    syncingPricing: string;
    rescanFull: string;
    pricingStatus: (count: number, source: string, updated: string, stale: boolean) => string;
    rateStatus: (rate: number, source: string) => string;
    warningPrefix: string;
    saved: string;
  };
}

const ZH: Copy = {
  isZh: true,
  title: "Antigravity 用量",
  ranges: {
    today: "今日",
    yesterday: "昨日",
    "3d": "3 天",
    "7d": "7 天",
    "30d": "30 天",
  },
  refresh: "立即扫描",
  refreshing: "扫描中…",
  settingsTip: "插件设置",
  estimatedCost: "等效 API 费用",
  totalTokens: "总 Token",
  input: "输入",
  output: "输出",
  cached: "缓存",
  cacheHit: "缓存命中",
  requests: "请求数",
  meanInput: "均次输入",
  perfTitle: "近期响应中位数",
  firstText: "首字延迟",
  outputSpeed: "正文速度",
  timeHeading: "时间",
  prevTimeWindow: "更早时段",
  nextTimeWindow: "较新时段",
  modelsHeading: "模型用量与估算费用",
  modelCol: "模型",
  tokensCol: "Token",
  costCol: "费用",
  unpriced: "未计价",
  partialEstimate: (count) => `含 ${count} 个未计价模型（未计入合计）`,
  emptyTitle: "暂无本地 Antigravity 用量记录",
  emptyDesc: "默认只读扫描 ~/.gemini/antigravity*/conversations/*.db 与归档库，可在设置中添加其他目录。",
  restrictedTitle: "等待信任以读取本地数据库",
  restrictedDesc: "手动安装的 .fuyu 插件默认运行在受限模式，无法读取 ~/.gemini 目录。请在浮屿设置 → 插件页信任本插件。",
  openSettings: "打开设置",
  scannedFooter: (clock, dbCount, changed, ms, lastActivity) =>
    `扫描 ${clock} · ${dbCount} 库 (${changed} 变更/${ms}ms) · 最新活动 ${lastActivity}`,
  autoRefreshBadge: (sec) => `自动 ${sec >= 60 && sec % 60 === 0 ? `${sec / 60}m` : `${sec}s`}`,
  manualOnlyBadge: "手动",
  pricingSourceLabel: (source) =>
    source === "official" ? "官方实时价格" : source === "merged" ? "官方+内置融合" : "内置标准价格",
  rateSourceLabel: (source) =>
    source === "live"
      ? "实时汇率"
      : source === "fixed"
        ? "固定汇率"
        : source === "cached"
          ? "缓存汇率"
          : "兜底汇率",
  barTodayLabel: "今日 Antigravity",
  widgetNoData: "暂无今日用量",
  rangeNoData: "暂无该时段用量",
  shortRequests: (count) => `${count}次`,
  settings: {
    title: "Antigravity 本地用量看板",
    subtitle: "后台增量扫描本机 Antigravity 对话库，每日自动同步 Google / Claude 官方定价页，不上传任何对话内容。",
    refreshInterval: "后台自动刷新间隔",
    refreshIntervalHint: "基于文件指纹增量扫描，仅重读发生变动的活跃对话库，几乎零开销。",
    intervalOptions: [
      { value: 15, label: "每 15 秒" },
      { value: 30, label: "每 30 秒" },
      { value: 60, label: "每 1 分钟（推荐）" },
      { value: 300, label: "每 5 分钟" },
      { value: 0, label: "关闭后台刷新（仅手动）" },
    ],
    barStyle: "收起条显示内容",
    barStyles: {
      both: "Token + 费用",
      cost: "仅显示费用",
      tokens: "仅显示 Token",
      hidden: "不在收起条显示",
    },
    defaultRange: "看板默认时间范围",
    currency: "费用显示货币",
    autoFetchRate: "每日自动获取 USD → CNY 实时汇率（open.er-api.com）",
    fallbackRate: "兜底 / 固定汇率（USD → CNY）",
    scanDefaultGemini: "扫描默认目录（~/.gemini/antigravity*）",
    extraDirs: "额外扫描目录",
    extraDirsHint: "支持添加独立 Profile 或归档目录（如 ~/.agy-profiles/account1），自动按真实路径去重。",
    extraDirPlaceholder: "例如 ~/.agy-profiles/account1",
    addDir: "添加",
    removeDir: "移除",
    pricingCard: "官方定价与汇率缓存",
    syncPricingNow: "同步官方价格",
    syncingPricing: "同步中…",
    rescanFull: "全量重扫数据库",
    pricingStatus: (count, source, updated, stale) =>
      `已加载 ${count} 个模型价格 · ${source} · 更新于 ${updated}${stale ? "（已过期/降级）" : ""}`,
    rateStatus: (rate, source) => `当前汇率：1 USD = ${rate.toFixed(4)} CNY（${source}）`,
    warningPrefix: "提示：",
    saved: "已保存",
  },
};

const EN: Copy = {
  isZh: false,
  title: "Antigravity Usage",
  ranges: {
    today: "Today",
    yesterday: "Yesterday",
    "3d": "3D",
    "7d": "7D",
    "30d": "30D",
  },
  refresh: "Scan now",
  refreshing: "Scanning…",
  settingsTip: "Plugin settings",
  estimatedCost: "Est. API Cost",
  totalTokens: "Total Tokens",
  input: "Input",
  output: "Output",
  cached: "Cached",
  cacheHit: "Cache Hit",
  requests: "Requests",
  meanInput: "Mean Input",
  perfTitle: "Recent Median Speed",
  firstText: "TTFT",
  outputSpeed: "Body TPS",
  timeHeading: "Time",
  prevTimeWindow: "Earlier",
  nextTimeWindow: "Later",
  modelsHeading: "Usage & Estimated Cost by Model",
  modelCol: "Model",
  tokensCol: "Tokens",
  costCol: "Cost",
  unpriced: "Unpriced",
  partialEstimate: (count) => `${count} unpriced model(s) excluded from total`,
  emptyTitle: "No local Antigravity usage found",
  emptyDesc:
    "Scans ~/.gemini/antigravity*/conversations/*.db and archives read-only. You can add custom folders in Settings.",
  restrictedTitle: "Trust plugin to read local databases",
  restrictedDesc:
    "Manually installed .fuyu packages run in restricted mode and cannot read ~/.gemini. Trust this plugin in Fuyu Settings → Plugins.",
  openSettings: "Open settings",
  scannedFooter: (clock, dbCount, changed, ms, lastActivity) =>
    `Scan ${clock} · ${dbCount} DBs (${changed} changed/${ms}ms) · Latest ${lastActivity}`,
  autoRefreshBadge: (sec) =>
    `Auto ${sec >= 60 && sec % 60 === 0 ? `${sec / 60}m` : `${sec}s`}`,
  manualOnlyBadge: "Manual",
  pricingSourceLabel: (source) =>
    source === "official" ? "Official pricing" : source === "merged" ? "Official + built-in" : "Built-in fallback",
  rateSourceLabel: (source) =>
    source === "live"
      ? "Live FX"
      : source === "fixed"
        ? "Fixed FX"
        : source === "cached"
          ? "Cached FX"
          : "Fallback FX",
  barTodayLabel: "Antigravity today",
  widgetNoData: "No usage today",
  rangeNoData: "No usage in this period",
  shortRequests: (count) => `${count} req`,
  settings: {
    title: "Antigravity Local Usage Dashboard",
    subtitle:
      "Incrementally scans local Antigravity SQLite stores in the background and syncs Google/Claude public pricing daily. Conversation text never leaves your device.",
    refreshInterval: "Background auto-refresh interval",
    refreshIntervalHint:
      "Uses per-file mtime/size fingerprints to re-read only active databases that changed.",
    intervalOptions: [
      { value: 15, label: "Every 15 seconds" },
      { value: 30, label: "Every 30 seconds" },
      { value: 60, label: "Every 1 minute (recommended)" },
      { value: 300, label: "Every 5 minutes" },
      { value: 0, label: "Off (manual only)" },
    ],
    barStyle: "Collapsed bar display",
    barStyles: {
      both: "Tokens + Cost",
      cost: "Cost only",
      tokens: "Tokens only",
      hidden: "Hidden on bar",
    },
    defaultRange: "Default dashboard range",
    currency: "Display currency",
    autoFetchRate: "Fetch daily USD → CNY exchange rate (open.er-api.com)",
    fallbackRate: "Fallback / fixed USD → CNY rate",
    scanDefaultGemini: "Scan default stores (~/.gemini/antigravity*)",
    extraDirs: "Extra scan directories",
    extraDirsHint:
      "Add custom profile or archive roots (e.g. ~/.agy-profiles/account1). Duplicates and symlinks are deduplicated automatically.",
    extraDirPlaceholder: "e.g. ~/.agy-profiles/account1",
    addDir: "Add",
    removeDir: "Remove",
    pricingCard: "Pricing & exchange rate cache",
    syncPricingNow: "Sync pricing now",
    syncingPricing: "Syncing…",
    rescanFull: "Full rescan",
    pricingStatus: (count, source, updated, stale) =>
      `${count} models · ${source} · Updated ${updated}${stale ? " (stale/fallback)" : ""}`,
    rateStatus: (rate, source) => `Exchange rate: 1 USD = ${rate.toFixed(4)} CNY (${source})`,
    warningPrefix: "Note: ",
    saved: "Saved",
  },
};

export function textFor(locale: PluginLocale): Copy {
  return locale === "zh-CN" ? ZH : EN;
}
