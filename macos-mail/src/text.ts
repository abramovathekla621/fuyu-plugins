import type { PluginLocale } from "./locale.ts";
import type { MailActiveBackend, MailBarStyle, MailSourceMode } from "./protocol.ts";

export const PAGE_TITLE = { "zh-CN": "Mac 邮件", en: "Apple Mail" } as const;

export interface Copy {
  isZh: boolean;
  title: string;
  allAccounts: string;
  unreadBadge: (count: number) => string;
  refresh: string;
  refreshing: string;
  openMailApp: string;
  settingsTip: string;
  openMessage: string;
  markRead: string;
  noSubject: string;
  emptyTitle: string;
  emptyDesc: (accountCount: number) => string;
  restrictedTitle: string;
  restrictedDesc: string;
  permissionTitle: string;
  permissionDesc: (needsFda: boolean, needsAutomation: boolean) => string;
  mailNotRunningTitle: string;
  mailNotRunningDesc: string;
  readErrorTitle: string;
  unsupportedTitle: string;
  unsupportedDesc: string;
  openSettings: string;
  backendLabel: (backend: MailActiveBackend) => string;
  footerStatus: (clock: string, accounts: number, ms: number) => string;
  noticeTitle: (sender: string, account: string) => string;
  noticeBatchTitle: (count: number) => string;
  noticeOpenAction: string;
  noticeReadAction: string;
  testNoticeTitle: string;
  testNoticeBody: string;
  widgetNoUnread: string;
  widgetUnreadSub: (accounts: number) => string;
  barTooltip: (count: number) => string;
  settings: {
    title: string;
    subtitle: string;
    pollInterval: string;
    pollHint: string;
    intervalOptions: Array<{ value: number; label: string }>;
    sourceMode: string;
    sourceModes: Record<MailSourceMode, string>;
    sourceModeHint: string;
    barStyle: string;
    barStyles: Record<MailBarStyle, string>;
    notifyNewMail: string;
    notifyDuration: string;
    accountsTitle: string;
    accountsHint: string;
    accountsEmpty: string;
    actionsTitle: string;
    testNoticeBtn: string;
    refreshBtn: string;
    statusLine: (backend: string, accounts: number, unread: number, clock: string) => string;
    saved: string;
  };
}

const ZH: Copy = {
  isZh: true,
  title: "Mac 邮件",
  allAccounts: "全部",
  unreadBadge: (count) => `${count} 封未读`,
  refresh: "立即检查",
  refreshing: "检查中…",
  openMailApp: "打开邮件 App",
  settingsTip: "插件设置",
  openMessage: "打开邮件",
  markRead: "标为已读",
  noSubject: "（无主题）",
  emptyTitle: "收件箱全部已读",
  emptyDesc: (n) => (n > 0 ? `正在同步 Apple Mail 中的 ${n} 个邮箱收件箱。` : "已连接 Apple Mail 收件箱。"),
  restrictedTitle: "等待信任以接入 Apple Mail",
  restrictedDesc: "手动安装的 .fuyu 插件默认处于受限模式。请在浮屿「设置 → 插件」中点击信任本插件。",
  permissionTitle: "需要 macOS 权限以读取邮件",
  permissionDesc: (needsFda, needsAutomation) =>
    needsFda && needsAutomation
      ? "请在 macOS「系统设置 → 隐私与安全性」中给 Fuyu 开启「完全磁盘访问权限」（推荐，极速直读），或在「自动化」中允许 Fuyu 控制「邮件」。"
      : needsFda
        ? "请在 macOS「系统设置 → 隐私与安全性 → 完全磁盘访问权限」中勾选 Fuyu 后重启，或切换为 AppleScript 模式。"
        : "请在 macOS「系统设置 → 隐私与安全性 → 自动化」中允许 Fuyu 控制「邮件」。",
  mailNotRunningTitle: "Apple Mail 未运行",
  mailNotRunningDesc: "当前使用 AppleScript 桥接模式，需要保持系统「邮件」应用在后台运行；或授予 Fuyu「完全磁盘访问权限」以启用免开 App 极速直读。",
  readErrorTitle: "读取 Apple Mail 失败",
  unsupportedTitle: "仅支持 macOS",
  unsupportedDesc: "本插件用于桥接 macOS 系统自带的邮件（Mail.app）。",
  openSettings: "打开设置",
  backendLabel: (backend) =>
    backend === "sqlite" ? "SQLite 直读" : backend === "applescript" ? "AppleScript" : "未连接",
  footerStatus: (clock, accounts, ms) => `更新 ${clock} · ${accounts} 个邮箱收件箱 · ${ms}ms`,
  noticeTitle: (sender, account) => (account ? `${sender} · ${account}` : sender),
  noticeBatchTitle: (count) => `收到 ${count} 封新邮件`,
  noticeOpenAction: "打开邮件",
  noticeReadAction: "标为已读",
  testNoticeTitle: "Mac 邮件 · 测试提醒",
  testNoticeBody: "灵动岛新邮件横幅已就绪，点击下方按钮可打开系统邮件。",
  widgetNoUnread: "暂无未读邮件",
  widgetUnreadSub: (accounts) => `${accounts} 个邮箱收件箱`,
  barTooltip: (count) => (count > 0 ? `Mac 邮件：${count} 封未读` : "Mac 邮件：无未读"),
  settings: {
    title: "Mac 邮件（Apple Mail）桥接",
    subtitle: "自动同步系统「邮件」App 中全部已登录邮箱的收件箱未读与新邮件提醒，无需重复添加任何邮箱账号密码。",
    pollInterval: "后台检查间隔",
    pollHint: "SQLite 模式基于文件指纹检测，无新邮件时不到 1ms；有新邮件时立即推送浮屿灵动岛提醒。",
    intervalOptions: [
      { value: 10, label: "每 10 秒" },
      { value: 15, label: "每 15 秒（推荐）" },
      { value: 30, label: "每 30 秒" },
      { value: 60, label: "每 1 分钟" },
      { value: 0, label: "仅手动刷新" },
    ],
    sourceMode: "读取引擎",
    sourceModes: {
      auto: "自动（优先 SQLite 直读，无权限回退 AppleScript）",
      sqlite: "仅 SQLite 直读（需完全磁盘访问权限，最快）",
      applescript: "仅 AppleScript（需自动化控制权限且 Mail 运行中）",
    },
    sourceModeHint: "SQLite 直读毫秒级响应且含正文摘要与精准深链，适合 10+ 多邮箱场景。",
    barStyle: "收起条显示方式",
    barStyles: {
      when_unread: "有未读时显示（推荐）",
      always: "始终显示未读数",
      hidden: "不在收起条显示",
    },
    notifyNewMail: "新邮件到达时弹出浮屿灵动岛提醒横幅",
    notifyDuration: "提醒停留时间（秒）",
    accountsTitle: "监控的邮箱账号",
    accountsHint: "自动从 Apple Mail 发现全部已配置邮箱；取消勾选可静音对应邮箱（不计入未读、不弹窗）。",
    accountsEmpty: "暂未发现邮箱账号，请先点「立即检查」。",
    actionsTitle: "运行状态与测试",
    testNoticeBtn: "发送测试提醒",
    refreshBtn: "立即检查",
    statusLine: (backend, accounts, unread, clock) =>
      `引擎：${backend} · 已发现 ${accounts} 个邮箱 · 当前 ${unread} 封未读 · 上次检查 ${clock}`,
    saved: "已保存",
  },
};

const EN: Copy = {
  isZh: false,
  title: "Apple Mail",
  allAccounts: "All",
  unreadBadge: (count) => `${count} unread`,
  refresh: "Check now",
  refreshing: "Checking…",
  openMailApp: "Open Mail.app",
  settingsTip: "Plugin settings",
  openMessage: "Open",
  markRead: "Mark read",
  noSubject: "(No subject)",
  emptyTitle: "All caught up",
  emptyDesc: (n) => (n > 0 ? `Watching ${n} Apple Mail inboxes.` : "Connected to Apple Mail inboxes."),
  restrictedTitle: "Trust plugin to read Apple Mail",
  restrictedDesc:
    "Manually installed .fuyu packages run in restricted mode. Trust this plugin in Fuyu Settings → Plugins.",
  permissionTitle: "macOS permission required",
  permissionDesc: (needsFda, needsAutomation) =>
    needsFda && needsAutomation
      ? "Grant Full Disk Access to Fuyu in macOS System Settings → Privacy & Security (fastest), or allow Automation control of Mail."
      : needsFda
        ? "Grant Full Disk Access to Fuyu in System Settings → Privacy & Security and restart, or switch to AppleScript mode."
        : "Allow Fuyu to control Mail in System Settings → Privacy & Security → Automation.",
  mailNotRunningTitle: "Apple Mail is not running",
  mailNotRunningDesc:
    "AppleScript mode requires Mail.app to stay open in the background, or grant Full Disk Access to read Mail's index directly.",
  readErrorTitle: "Failed to read Apple Mail",
  unsupportedTitle: "macOS only",
  unsupportedDesc: "This plugin bridges Apple Mail (Mail.app) on macOS.",
  openSettings: "Open settings",
  backendLabel: (backend) =>
    backend === "sqlite" ? "SQLite Direct" : backend === "applescript" ? "AppleScript" : "Disconnected",
  footerStatus: (clock, accounts, ms) => `Checked ${clock} · ${accounts} inboxes · ${ms}ms`,
  noticeTitle: (sender, account) => (account ? `${sender} · ${account}` : sender),
  noticeBatchTitle: (count) => `${count} new emails`,
  noticeOpenAction: "Open",
  noticeReadAction: "Mark read",
  testNoticeTitle: "Apple Mail · Test Alert",
  testNoticeBody: "Island mail notifications are ready. Click below to open Mail.app.",
  widgetNoUnread: "No unread mail",
  widgetUnreadSub: (accounts) => `${accounts} inboxes`,
  barTooltip: (count) => (count > 0 ? `Apple Mail: ${count} unread` : "Apple Mail: no unread"),
  settings: {
    title: "Apple Mail Bridge",
    subtitle:
      "Automatically syncs unread inbox emails and alerts across all accounts signed into macOS Mail.app—zero credentials needed.",
    pollInterval: "Background check interval",
    pollHint:
      "SQLite mode uses file fingerprints (<1ms when idle) and pushes Fuyu island notifications immediately on arrival.",
    intervalOptions: [
      { value: 10, label: "Every 10 seconds" },
      { value: 15, label: "Every 15 seconds (recommended)" },
      { value: 30, label: "Every 30 seconds" },
      { value: 60, label: "Every 1 minute" },
      { value: 0, label: "Manual only" },
    ],
    sourceMode: "Reader backend",
    sourceModes: {
      auto: "Auto (SQLite first, AppleScript fallback)",
      sqlite: "SQLite direct only (fastest, requires Full Disk Access)",
      applescript: "AppleScript only (requires Automation + Mail running)",
    },
    sourceModeHint:
      "SQLite direct mode is millisecond-fast with body snippets and deep links—ideal for 10+ accounts.",
    barStyle: "Collapsed bar display",
    barStyles: {
      when_unread: "Show when unread (recommended)",
      always: "Always show count",
      hidden: "Hidden on bar",
    },
    notifyNewMail: "Show Fuyu island banner when new mail arrives",
    notifyDuration: "Banner duration (seconds)",
    accountsTitle: "Monitored accounts",
    accountsHint:
      "Discovered automatically from Apple Mail. Uncheck any account to mute its unread count and alerts.",
    accountsEmpty: "No accounts discovered yet. Click Check now.",
    actionsTitle: "Status & test",
    testNoticeBtn: "Send test alert",
    refreshBtn: "Check now",
    statusLine: (backend, accounts, unread, clock) =>
      `Backend: ${backend} · ${accounts} accounts · ${unread} unread · Checked ${clock}`,
    saved: "Saved",
  },
};

export function textFor(locale: PluginLocale): Copy {
  return locale === "zh-CN" ? ZH : EN;
}
