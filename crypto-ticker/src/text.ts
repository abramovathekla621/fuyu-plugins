import type { Locale } from "./locale.ts";
import type {
  BarMode,
  ChartRange,
  ColorScheme,
  ExchangeId,
  PageLayout,
  WsConnStatus,
} from "./protocol.ts";

export const PAGE_TITLE = {
  "zh-CN": "加密行情",
  en: "Crypto",
};

export interface Copy {
  isZh: boolean;
  title: string;
  refresh: string;
  refreshing: string;
  settingsTip: string;
  openSettings: string;
  emptyTitle: string;
  emptyDesc: string;
  loadingChart: string;
  noChartData: string;
  liveWs: string;
  liveRest: string;
  connecting: string;
  offline: string;
  metricOpen: string;
  metricHigh: string;
  metricLow: string;
  metricVol: string;
  chartOpenRef: (price: string) => string;
  ranges: Record<ChartRange, string>;
  alertsBadge: (count: number) => string;
  alertAbove: string;
  alertBelow: string;
  alertVolUp: string;
  alertVolDown: string;
  noticePriceTitle: (symbol: string, dir: "above" | "below") => string;
  noticePriceBody: (exchange: string, price: string, target: string) => string;
  noticeVolTitle: (symbol: string, pct: string, up: boolean) => string;
  noticeVolBody: (exchange: string, windowMin: number, fromPrice: string, toPrice: string) => string;
  noticeOpenAction: string;
  testNoticeTitle: string;
  testNoticeBody: string;
  widgetNoCoins: string;
  widgetAlertsOn: (count: number) => string;
  barTooltip: (symbol: string, exchange: string, price: string, pct: string) => string;
  wsLabel: (status: WsConnStatus) => string;
  settings: {
    title: string;
    subtitle: string;
    saved: string;
    watchlistTitle: string;
    watchlistHint: string;
    searchPlaceholder: string;
    searchBtn: string;
    searching: string;
    addManualBtn: string;
    noSearchResults: string;
    addedTag: string;
    addBtn: string;
    moveUp: string;
    moveDown: string;
    remove: string;
    exchangeAll: string;
    exchanges: Record<ExchangeId, string>;
    appearanceTitle: string;
    pageLayout: string;
    layouts: Record<PageLayout, string>;
    colorScheme: string;
    colors: Record<ColorScheme, string>;
    currency: string;
    autoFetchRate: string;
    fallbackRate: string;
    streamTitle: string;
    wsEnabled: string;
    wsHint: string;
    restFallback: string;
    barTitle: string;
    barMode: string;
    barModes: Record<BarMode, string>;
    barRotateSec: string;
    barShowPrice: string;
    alertsTitle: string;
    alertsMaster: string;
    notifyDuration: string;
    testAlertBtn: string;
    volEnabled: string;
    volWindow: string;
    volThreshold: string;
    volCooldown: string;
    priceAlertsTitle: string;
    priceAlertEmpty: string;
    targetPricePlaceholder: string;
    addAlertBtn: string;
    repeatLabel: string;
    onceLabel: string;
    recentAlertsTitle: string;
    clearAlerts: string;
    statusLine: (wsConnected: number, wsTotal: number, clock: string) => string;
  };
}

const ZH: Copy = {
  isZh: true,
  title: "加密行情",
  refresh: "立即刷新行情",
  refreshing: "正在刷新…",
  settingsTip: "行情与提醒设置",
  openSettings: "去自定义自选与提醒",
  emptyTitle: "还没有自选币种",
  emptyDesc: "在设置里搜索添加 Gate、Binance 或 OKX 现货交易对（支持各类小币）。",
  loadingChart: "正在加载走势…",
  noChartData: "暂无走势数据",
  liveWs: "WS 实时",
  liveRest: "REST 同步",
  connecting: "连接中",
  offline: "暂缓连接",
  metricOpen: "24h开",
  metricHigh: "24h高",
  metricLow: "24h低",
  metricVol: "24h额",
  chartOpenRef: (price) => `24h基准 ${price}`,
  ranges: { "1h": "1H", "24h": "24H", "7d": "7D" },
  alertsBadge: (count) => `${count} 条提醒`,
  alertAbove: "涨破",
  alertBelow: "跌破",
  alertVolUp: "急涨",
  alertVolDown: "急跌",
  noticePriceTitle: (symbol, dir) => `${symbol} ${dir === "above" ? "突破目标价" : "跌破目标价"}`,
  noticePriceBody: (exchange, price, target) => `${exchange} 现价 ${price}（目标 ${target}）`,
  noticeVolTitle: (symbol, pct, up) => `${symbol} 短时${up ? "急涨" : "急跌"} ${pct}`,
  noticeVolBody: (exchange, windowMin, fromPrice, toPrice) =>
    `${exchange} · ${windowMin}分钟内 ${fromPrice} → ${toPrice}`,
  noticeOpenAction: "查看行情",
  testNoticeTitle: "加密行情提醒已就绪",
  testNoticeBody: "到价与剧烈波动提醒将直接弹出在灵动岛上。",
  widgetNoCoins: "未添加自选币",
  widgetAlertsOn: (count) => `${count} 提醒`,
  barTooltip: (symbol, exchange, price, pct) => `${symbol} (${exchange}) ${price} · ${pct}`,
  wsLabel: (status) => {
    if (status === "connected") return "WS 实时";
    if (status === "connecting" || status === "reconnecting") return "重连中";
    if (status === "disabled") return "仅 REST";
    return "REST 兜底";
  },
  settings: {
    title: "加密行情与提醒",
    subtitle: "支持 Gate 现货小币、Binance、OKX；WebSocket 秒级跳动 + 灵动岛到价/异动提醒。",
    saved: "已保存",
    watchlistTitle: "自选币种（支持 Gate 全量现货小币）",
    watchlistHint: "输入代码或名称搜索（如 PRL、PEPE、BTC），也可直接按当前交易所手动添加任意交易对。",
    searchPlaceholder: "搜索币种，例如 PRL / PEPE / BTC…",
    searchBtn: "搜索",
    searching: "搜索中…",
    addManualBtn: "直接添加",
    noSearchResults: "未找到匹配交易对，可点「直接添加」按代码订阅。",
    addedTag: "已自选",
    addBtn: "添加",
    moveUp: "上移",
    moveDown: "下移",
    remove: "移除",
    exchangeAll: "全部交易所",
    exchanges: { gate: "Gate 现货", binance: "Binance", okx: "OKX" },
    appearanceTitle: "外观与计价",
    pageLayout: "页面排版",
    layouts: { split: "左图右表（默认）", grid: "瓷砖网格", table: "终端表格", cards: "极简卡片" },
    colorScheme: "涨跌颜色",
    colors: { "green-up": "绿涨红跌（加密默认）", "red-up": "红涨绿跌（A股习惯）" },
    currency: "显示计价",
    autoFetchRate: "自动获取 USD → CNY 实时汇率",
    fallbackRate: "备用汇率 (USD/CNY)",
    streamTitle: "实时连接与兜底",
    wsEnabled: "启用 WebSocket 秒级实时跳动（Gate / Binance / OKX）",
    wsHint: "WS 断线时自动指数退避重连，同时由 REST 兜底补齐 24h 指标与 K 线。",
    restFallback: "REST 兜底刷新间隔",
    barTitle: "收起条显示",
    barMode: "收起条样式",
    barModes: { rotate: "自选轮流显示", first: "只显示第一只", hidden: "不在收起条显示" },
    barRotateSec: "每只停留秒数",
    barShowPrice: "收起条同时显示现价",
    alertsTitle: "到价与剧烈波动灵动岛提醒",
    alertsMaster: "启用灵动岛弹窗提醒（messages/v1）",
    notifyDuration: "提醒停留时长",
    testAlertBtn: "发送测试提醒",
    volEnabled: "启用短时剧烈波动提醒（监控全部自选）",
    volWindow: "观察窗口",
    volThreshold: "波动阈值 (%)",
    volCooldown: "同币冷却（分钟）",
    priceAlertsTitle: "到价提醒规则",
    priceAlertEmpty: "暂无到价规则，选一个自选币设定涨破/跌破目标价即可。",
    targetPricePlaceholder: "目标价 (USDT)",
    addAlertBtn: "添加提醒",
    repeatLabel: "冷却后重复",
    onceLabel: "触发一次",
    recentAlertsTitle: "最近触发记录",
    clearAlerts: "清空记录",
    statusLine: (wsConnected, wsTotal, clock) =>
      `WS 连接 ${wsConnected}/${wsTotal} · 最近同步 ${clock}`,
  },
};

const EN: Copy = {
  isZh: false,
  title: "Crypto",
  refresh: "Refresh quotes now",
  refreshing: "Refreshing…",
  settingsTip: "Crypto & alert settings",
  openSettings: "Customize watchlist & alerts",
  emptyTitle: "Watchlist is empty",
  emptyDesc: "Search and add Gate, Binance, or OKX spot pairs (including small-cap tokens) in Settings.",
  loadingChart: "Loading chart…",
  noChartData: "No chart data",
  liveWs: "WS Live",
  liveRest: "REST",
  connecting: "Connecting",
  offline: "Reconnecting",
  metricOpen: "24h Open",
  metricHigh: "24h High",
  metricLow: "24h Low",
  metricVol: "24h Vol",
  chartOpenRef: (price) => `24h ref ${price}`,
  ranges: { "1h": "1H", "24h": "24H", "7d": "7D" },
  alertsBadge: (count) => `${count} alerts`,
  alertAbove: "Above",
  alertBelow: "Below",
  alertVolUp: "Spike",
  alertVolDown: "Drop",
  noticePriceTitle: (symbol, dir) => `${symbol} ${dir === "above" ? "crossed above" : "dropped below"} target`,
  noticePriceBody: (exchange, price, target) => `${exchange} now ${price} (target ${target})`,
  noticeVolTitle: (symbol, pct, up) => `${symbol} sharp ${up ? "surge" : "drop"} ${pct}`,
  noticeVolBody: (exchange, windowMin, fromPrice, toPrice) =>
    `${exchange} · ${windowMin}m move ${fromPrice} → ${toPrice}`,
  noticeOpenAction: "View",
  testNoticeTitle: "Crypto island alerts ready",
  testNoticeBody: "Target price and volatility alerts will appear directly on the island.",
  widgetNoCoins: "No coins added",
  widgetAlertsOn: (count) => `${count} alerts`,
  barTooltip: (symbol, exchange, price, pct) => `${symbol} (${exchange}) ${price} · ${pct}`,
  wsLabel: (status) => {
    if (status === "connected") return "WS Live";
    if (status === "connecting" || status === "reconnecting") return "Reconnecting";
    if (status === "disabled") return "REST only";
    return "REST fallback";
  },
  settings: {
    title: "Crypto Quotes & Alerts",
    subtitle: "Gate small-cap spot, Binance & OKX with second-level WebSocket ticks and island alerts.",
    saved: "Saved",
    watchlistTitle: "Watchlist (Gate full spot catalog + Binance + OKX)",
    watchlistHint: "Search by ticker or name (e.g. PRL, PEPE, BTC), or add any spot pair directly.",
    searchPlaceholder: "Search coin, e.g. PRL / PEPE / BTC…",
    searchBtn: "Search",
    searching: "Searching…",
    addManualBtn: "Add pair",
    noSearchResults: "No matches found. Click Add pair to subscribe directly.",
    addedTag: "Added",
    addBtn: "Add",
    moveUp: "Move up",
    moveDown: "Move down",
    remove: "Remove",
    exchangeAll: "All exchanges",
    exchanges: { gate: "Gate Spot", binance: "Binance", okx: "OKX" },
    appearanceTitle: "Appearance & Currency",
    pageLayout: "Page layout",
    layouts: { split: "Split chart (default)", grid: "Tile grid", table: "Data table", cards: "Minimal cards" },
    colorScheme: "Up / down color",
    colors: { "green-up": "Green up, red down (crypto)", "red-up": "Red up, green down" },
    currency: "Display currency",
    autoFetchRate: "Auto-fetch live USD → CNY rate",
    fallbackRate: "Fallback rate (USD/CNY)",
    streamTitle: "Real-time Stream & Fallback",
    wsEnabled: "Enable second-level WebSocket stream (Gate / Binance / OKX)",
    wsHint: "Auto-reconnects with exponential backoff; REST fills 24h metrics & K-lines.",
    restFallback: "REST fallback interval",
    barTitle: "Collapsed Bar",
    barMode: "Bar display",
    barModes: { rotate: "Rotate watchlist", first: "First coin only", hidden: "Hidden" },
    barRotateSec: "Switch interval (sec)",
    barShowPrice: "Show live price on bar",
    alertsTitle: "Price Target & Volatility Island Alerts",
    alertsMaster: "Enable island popup alerts (messages/v1)",
    notifyDuration: "Popup duration",
    testAlertBtn: "Send test alert",
    volEnabled: "Alert on sharp short-term volatility (all watched coins)",
    volWindow: "Window",
    volThreshold: "Threshold (%)",
    volCooldown: "Cooldown (min)",
    priceAlertsTitle: "Price target rules",
    priceAlertEmpty: "No target alerts yet. Pick a watched coin and set an above/below price.",
    targetPricePlaceholder: "Target price (USDT)",
    addAlertBtn: "Add rule",
    repeatLabel: "Repeat",
    onceLabel: "One-shot",
    recentAlertsTitle: "Recent triggered alerts",
    clearAlerts: "Clear",
    statusLine: (wsConnected, wsTotal, clock) =>
      `WS ${wsConnected}/${wsTotal} connected · Synced ${clock}`,
  },
};

export function textFor(locale: Locale): Copy {
  return locale === "en" ? EN : ZH;
}
