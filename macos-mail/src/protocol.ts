export type MailSourceMode = "auto" | "sqlite" | "applescript";
export type MailBarStyle = "when_unread" | "always" | "hidden";
export type MailActiveBackend = "sqlite" | "applescript" | "none";

export interface MailPluginConfig {
  /** Background polling interval in seconds; 0 disables auto polling. */
  pollIntervalSec: number;
  /** Data source preference: auto (SQLite first, AppleScript fallback), sqlite, or applescript. */
  sourceMode: MailSourceMode;
  /** Push Fuyu island arrival banners when new unread messages arrive. */
  notifyNewMail: boolean;
  /** Notification banner duration in seconds. */
  notifyDurationSec: number;
  /** Collapsed island bar display behavior. */
  barStyle: MailBarStyle;
  /** Max unread messages to keep in the dashboard list. */
  maxMessages: number;
  /** Account IDs muted from unread counts and notifications. */
  mutedAccountIds: string[];
}

export const DEFAULT_CONFIG: MailPluginConfig = {
  pollIntervalSec: 15,
  sourceMode: "auto",
  notifyNewMail: true,
  notifyDurationSec: 10,
  barStyle: "when_unread",
  maxMessages: 30,
  mutedAccountIds: [],
};

export interface MailAccountSummary {
  id: string;
  name: string;
  unreadCount: number;
}

export interface MailItem {
  /** Stable key across polls (e.g. "sqlite:150654" or "as:150654"). */
  uid: string;
  /** Apple Mail numeric message id / Envelope Index ROWID. */
  rowId: number;
  /** RFC822 Message-ID header without angle brackets, used for message:// deep links. */
  messageIdHeader: string | null;
  accountId: string;
  accountName: string;
  senderName: string;
  senderAddress: string;
  subject: string;
  summary: string;
  /** Unix epoch seconds. */
  receivedAt: number;
  flagged: boolean;
}

export type MailProblem =
  | { kind: "unsupported_os"; message: string }
  | { kind: "restricted"; message: string }
  | { kind: "permission_needed"; message: string; needsFda: boolean; needsAutomation: boolean }
  | { kind: "mail_not_running"; message: string }
  | { kind: "read_error"; message: string };

export interface MailPluginState {
  config: MailPluginConfig;
  backend: MailActiveBackend;
  mailRunning: boolean;
  unreadTotal: number;
  accounts: MailAccountSummary[];
  messages: MailItem[];
  loading: boolean;
  problem: MailProblem | null;
  checkedAt: number | null;
  checkDurationMs: number;
  updatedAt: number;
}

export const METHODS = {
  getState: "getState",
  refresh: "refresh",
  openMessage: "openMessage",
  openMailApp: "openMailApp",
  markRead: "markRead",
  sendTestNotice: "sendTestNotice",
  updateConfig: "updateConfig",
} as const;

export const TOPICS = {
  state: "mail:state",
} as const;
