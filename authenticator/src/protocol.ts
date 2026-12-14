export type OtpType = "totp" | "hotp" | "steam";
export type OtpAlgorithm = "SHA1" | "SHA256" | "SHA512";
export type ClickAction = "copy" | "paste";

export interface AccountMeta {
  id: string;
  issuer: string;
  account: string;
  type: OtpType;
  algorithm: OtpAlgorithm;
  digits: number;
  period: number;
  counter: number;
  pinned: boolean;
  tags: string[];
  color: string;
  order: number;
  createdAt: number;
  lastUsedAt: number | null;
}

export interface LiveAccountView extends AccountMeta {
  code: string | null;
  nextCode: string | null;
  remainingSec: number;
  progress: number;
}

export interface AuthConfig {
  lockEnabled: boolean;
  lockTimeoutMin: number;
  lockSliding: boolean;
  lockOnSystemLock: boolean;
  privacyMask: boolean;
  clickAction: ClickAction;
  collapseAfterAction: boolean;
  showNextCodeSec: number;
  barEnabled: boolean;
  barPinnedId: string | null;
}

export interface LockState {
  hasPasscode: boolean;
  lockEnabled: boolean;
  locked: boolean;
  unlockedUntil: number | null;
  remainingLockSec: number | null;
  biometricAvailable: boolean;
  biometricLabel: string | null;
  failedAttempts: number;
  cooldownUntil: number | null;
}

export interface AuthPluginState {
  config: AuthConfig;
  lock: LockState;
  accounts: LiveAccountView[];
  nowMs: number;
  vaultError: string | null;
}

export interface AddAccountInput {
  issuer: string;
  account: string;
  secret: string;
  type?: OtpType;
  algorithm?: OtpAlgorithm;
  digits?: number;
  period?: number;
  counter?: number;
  tags?: string[];
  color?: string;
  pinned?: boolean;
}

export interface UpdateAccountInput {
  id: string;
  issuer?: string;
  account?: string;
  tags?: string[];
  color?: string;
  pinned?: boolean;
}

export interface ImportBatchResult {
  added: number;
  skipped: number;
  errors: string[];
}

export interface PreviewOtpInput {
  secret: string;
  type?: OtpType;
  algorithm?: OtpAlgorithm;
  digits?: number;
  period?: number;
  counter?: number;
}

export interface PreviewOtpResult {
  valid: boolean;
  code: string | null;
  remainingSec: number;
  error?: string;
}

export interface ExportBackupResult {
  ok: boolean;
  bundle?: string;
  count?: number;
  error?: string;
}

export interface RestoreBackupResult {
  ok: boolean;
  added: number;
  skipped: number;
  error?: string;
}

export interface ActionResult {
  ok: boolean;
  code?: string;
  action?: ClickAction;
  error?: string;
}

export const METHODS = {
  getState: "getState",
  updateConfig: "updateConfig",
  addAccount: "addAccount",
  importText: "importText",
  updateAccount: "updateAccount",
  deleteAccount: "deleteAccount",
  reorderAccounts: "reorderAccounts",
  previewOtp: "previewOtp",
  copyCode: "copyCode",
  pasteCode: "pasteCode",
  stepHotp: "stepHotp",
  setPasscode: "setPasscode",
  removePasscode: "removePasscode",
  unlock: "unlock",
  unlockBiometric: "unlockBiometric",
  lockNow: "lockNow",
  exportBackup: "exportBackup",
  restoreBackup: "restoreBackup",
  retryVault: "retryVault",
  openSettings: "openSettings",
  openIslandPage: "openIslandPage",
} as const;

export const TOPICS = {
  state: "state",
} as const;

export const LOCK_TIMEOUT_OPTIONS = [1, 5, 15, 30, 60] as const;

export const ACCENT_PALETTE = [
  "#3b82f6",
  "#10b981",
  "#f59e0b",
  "#8b5cf6",
  "#ec4899",
  "#06b6d4",
  "#ef4444",
  "#14b8a6",
  "#6366f1",
  "#f97316",
] as const;

export const DEFAULT_CONFIG: AuthConfig = {
  lockEnabled: false,
  lockTimeoutMin: 15,
  lockSliding: true,
  lockOnSystemLock: true,
  privacyMask: false,
  clickAction: "copy",
  collapseAfterAction: false,
  showNextCodeSec: 5,
  barEnabled: false,
  barPinnedId: null,
};

export function pickColorForLabel(label: string): string {
  let hash = 0;
  for (let i = 0; i < label.length; i += 1) {
    hash = (hash * 31 + label.charCodeAt(i)) >>> 0;
  }
  return ACCENT_PALETTE[hash % ACCENT_PALETTE.length];
}

export function formatOtpCode(code: string | null, type: OtpType): string {
  if (!code) return type === "steam" ? "•••••" : "••• •••";
  if (type === "steam") return code;
  if (code.length === 6) return `${code.slice(0, 3)} ${code.slice(3)}`;
  if (code.length === 8) return `${code.slice(0, 4)} ${code.slice(4)}`;
  if (code.length === 7) return `${code.slice(0, 3)} ${code.slice(3)}`;
  return code;
}

export function maskOtpCode(digits: number, type: OtpType): string {
  if (type === "steam") return "•••••";
  if (digits === 8) return "•••• ••••";
  if (digits === 7) return "••• ••••";
  return "••• •••";
}

export function formatRemainingDuration(sec: number | null, locale: "zh-CN" | "en"): string {
  if (sec === null || sec <= 0) return "";
  if (sec >= 60) {
    const min = Math.ceil(sec / 60);
    return locale === "en" ? `${min}m` : `${min}分`;
  }
  return locale === "en" ? `${sec}s` : `${sec}秒`;
}
