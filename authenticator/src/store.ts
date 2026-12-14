/// <reference types="node" />
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  DEFAULT_CONFIG,
  LOCK_TIMEOUT_OPTIONS,
  pickColorForLabel,
  type AccountMeta,
  type AuthConfig,
  type OtpAlgorithm,
  type OtpType,
} from "./protocol.ts";

const STORE_FILE = "config.json";

export interface StoredMetadata {
  version: 1;
  config: AuthConfig;
  accounts: AccountMeta[];
}

function normalizeAlgorithm(raw: unknown): OtpAlgorithm {
  if (raw === "SHA256" || raw === "SHA512") return raw;
  return "SHA1";
}

function normalizeType(raw: unknown): OtpType {
  if (raw === "hotp" || raw === "steam") return raw;
  return "totp";
}

export function normalizeConfig(raw: Partial<AuthConfig> | null | undefined): AuthConfig {
  const merged = { ...DEFAULT_CONFIG, ...(raw ?? {}) };
  const timeout = Number(merged.lockTimeoutMin);
  const validTimeout = (LOCK_TIMEOUT_OPTIONS as readonly number[]).includes(timeout)
    ? timeout
    : timeout === 0
      ? 0
      : DEFAULT_CONFIG.lockTimeoutMin;
  const nextSec = Math.max(0, Math.min(15, Math.floor(Number(merged.showNextCodeSec) || 0)));
  return {
    lockEnabled: Boolean(merged.lockEnabled),
    lockTimeoutMin: validTimeout,
    lockSliding: Boolean(merged.lockSliding),
    lockOnSystemLock: Boolean(merged.lockOnSystemLock),
    privacyMask: Boolean(merged.privacyMask),
    clickAction: merged.clickAction === "paste" ? "paste" : "copy",
    collapseAfterAction: Boolean(merged.collapseAfterAction),
    showNextCodeSec: nextSec,
    barEnabled: Boolean(merged.barEnabled),
    barPinnedId: typeof merged.barPinnedId === "string" && merged.barPinnedId.trim() ? merged.barPinnedId : null,
  };
}

export function normalizeAccountMeta(raw: unknown, fallbackOrder: number): AccountMeta | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const id = typeof rec.id === "string" && rec.id.trim() ? rec.id.trim() : "";
  if (!id) return null;
  const issuer = typeof rec.issuer === "string" && rec.issuer.trim() ? rec.issuer.trim() : "Account";
  const account = typeof rec.account === "string" ? rec.account.trim() : "";
  const type = normalizeType(rec.type);
  const digits = type === "steam" ? 5 : Number(rec.digits) >= 6 && Number(rec.digits) <= 8 ? Math.floor(Number(rec.digits)) : 6;
  const period = type === "hotp" ? 0 : Number(rec.period) >= 5 && Number(rec.period) <= 300 ? Math.floor(Number(rec.period)) : 30;
  const counter = Number.isFinite(Number(rec.counter)) && Number(rec.counter) >= 0 ? Math.floor(Number(rec.counter)) : 0;
  const tags = Array.isArray(rec.tags)
    ? [...new Set(rec.tags.filter((t): t is string => typeof t === "string" && t.trim().length > 0).map((t) => t.trim()))]
    : [];
  const color = typeof rec.color === "string" && /^#[0-9a-fA-F]{6}$/.test(rec.color) ? rec.color : pickColorForLabel(issuer);
  const order = Number.isFinite(Number(rec.order)) ? Number(rec.order) : fallbackOrder;
  const createdAt = Number.isFinite(Number(rec.createdAt)) ? Number(rec.createdAt) : Date.now();
  const lastUsedAt = typeof rec.lastUsedAt === "number" && Number.isFinite(rec.lastUsedAt) ? rec.lastUsedAt : null;

  return {
    id,
    issuer,
    account,
    type,
    algorithm: normalizeAlgorithm(rec.algorithm),
    digits,
    period,
    counter,
    pinned: Boolean(rec.pinned),
    tags,
    color,
    order,
    createdAt,
    lastUsedAt,
  };
}

export function loadStore(dataDir: string): StoredMetadata {
  const path = join(dataDir, STORE_FILE);
  if (!existsSync(path)) {
    return { version: 1, config: { ...DEFAULT_CONFIG }, accounts: [] };
  }
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as Partial<StoredMetadata>;
    const config = normalizeConfig(parsed.config);
    const accounts: AccountMeta[] = [];
    const seen = new Set<string>();
    if (Array.isArray(parsed.accounts)) {
      parsed.accounts.forEach((entry, idx) => {
        const meta = normalizeAccountMeta(entry, idx);
        if (meta && !seen.has(meta.id)) {
          seen.add(meta.id);
          accounts.push(meta);
        }
      });
    }
    accounts.sort((a, b) => a.order - b.order);
    return { version: 1, config, accounts };
  } catch {
    return { version: 1, config: { ...DEFAULT_CONFIG }, accounts: [] };
  }
}

export function saveStore(dataDir: string, store: StoredMetadata): void {
  mkdirSync(dataDir, { recursive: true });
  const path = join(dataDir, STORE_FILE);
  const tmpPath = `${path}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmpPath, `${JSON.stringify(store, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  renameSync(tmpPath, path);
}
