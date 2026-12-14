/// <reference types="node" />
import { randomUUID } from "node:crypto";
import type { Context, SearchSourceItem } from "fuyu-plugin";
import { clipboardV1, defineService, secretsV1, systemContextV1 } from "fuyu-plugin/services";
import { parseAnyImportText, type ImportedAccount } from "./importers.ts";
import { bindLocale, currentLocale, type Locale } from "./locale.ts";
import { computeOtp, normalizeBase32 } from "./otp.ts";
import {
  formatOtpCode,
  METHODS,
  pickColorForLabel,
  TOPICS,
  type AccountMeta,
  type ActionResult,
  type AddAccountInput,
  type AuthConfig,
  type AuthPluginState,
  type ExportBackupResult,
  type ImportBatchResult,
  type LiveAccountView,
  type LockState,
  type PreviewOtpInput,
  type PreviewOtpResult,
  type RestoreBackupResult,
  type UpdateAccountInput,
} from "./protocol.ts";
import { loadStore, normalizeConfig, saveStore, type StoredMetadata } from "./store.ts";
import { textFor } from "./text.ts";
import { decryptBackupBundle, encryptBackupBundle, SecretVault, type SecretsServiceLike } from "./vault.ts";

export const name = "@abramovathekla621/authenticator";
export const inject = {
  clients: null,
  commands: null,
  "secrets/v1": null,
  "biometrics/v1": { required: false },
  "clipboard/v1": { required: false },
  "system-context/v1": { required: false },
  settings: { required: false },
  locale: { required: false },
  island: { required: false },
};

const PAGE_ID = "authenticator";
const SEARCH_SOURCE_ID = "authenticator-codes";
const MAX_FAILED_ATTEMPTS = 5;
const COOLDOWN_MS = 30_000;

interface BiometricsMethods {
  available(): { available: boolean; kind?: string | null; label?: string | null };
  authenticate(params: { reason: string }): { verified: boolean; error?: string | null };
}

const biometricsV1 = defineService<BiometricsMethods>("biometrics/v1", {
  methods: {
    available: true,
    authenticate: { timeoutMs: 60_000 },
  },
});

interface ClipboardActionWire {
  id: string;
  kind: "text" | "image" | "files";
  text?: string;
}

interface ClipboardActionsSeam {
  register(spec: {
    id: string;
    label: { zh: string; en: string };
    icon?: string;
    group?: "paste" | "entry" | "record";
    keywords?: string[];
    order?: number;
    surfaces?: Array<"clipboard" | "selection">;
    kinds?: Array<"text" | "image" | "files">;
    match?: (item: ClipboardActionWire) => boolean;
    run: (context: { item: ClipboardActionWire; locale?: "zh" | "en" }) => unknown;
  }): () => void;
}

interface OptionalHostMembers {
  settings?: {
    open?: () => Promise<void>;
    setup?: (state: { needed: boolean; hint?: { "zh-CN": string; en: string } }) => Promise<void> | void;
  };
  island?: {
    open?: (page?: string) => Promise<void>;
  };
  clipboardActions?: ClipboardActionsSeam;
}

export interface HostTestDeps {
  now?: () => number;
  secrets?: SecretsServiceLike;
  clipboard?: {
    copyText(params: { text: string }): Promise<{ ok: true }> | { ok: true };
    pasteText(params: { text: string; enter?: boolean }): Promise<{ ok: true }> | { ok: true };
  };
  biometrics?: {
    available(): Promise<{ available: boolean; label?: string | null }>;
    authenticate(params: { reason: string }): Promise<{ verified: boolean; error?: string | null }>;
  };
}

function asString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.filter((t): t is string => typeof t === "string" && t.trim().length > 0).map((t) => t.trim()))];
}

function looksLikeOtpPayload(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  return /otpauth(?:-migration)?:\/\//i.test(trimmed);
}

export function apply(ctx: Context, deps: HostTestDeps = {}) {
  bindLocale(ctx);
  const opt = ctx as unknown as OptionalHostMembers;
  const nowFn = deps.now ?? (() => Date.now());

  const secretsClient: SecretsServiceLike = deps.secrets ?? (ctx.services.get(secretsV1) as unknown as SecretsServiceLike);
  const vault = new SecretVault(ctx.dataDir, secretsClient);

  let store: StoredMetadata = loadStore(ctx.dataDir);
  let vaultReady = false;
  let vaultError: string | null = null;
  let initInFlight: Promise<void> | null = null;
  let initAttempted = false;

  let unlockedUntil: number | null = null;
  let failedAttempts = 0;
  let cooldownUntil: number | null = null;
  let stopLockTimer: (() => Promise<void>) | null = null;
  let stopCooldownTimer: (() => Promise<void>) | null = null;
  let biometricAvailable = false;
  let biometricLabel: string | null = null;
  let lastLockedSnapshot = true;

  const clearLockTimer = () => {
    if (stopLockTimer) {
      void stopLockTimer();
      stopLockTimer = null;
    }
  };

  const clearCooldownTimer = () => {
    if (stopCooldownTimer) {
      void stopCooldownTimer();
      stopCooldownTimer = null;
    }
  };

  const getClipboard = () => {
    if (deps.clipboard) return deps.clipboard;
    try {
      return ctx.services.get(clipboardV1);
    } catch {
      return null;
    }
  };

  const getBiometrics = () => {
    if (deps.biometrics) return deps.biometrics;
    try {
      return ctx.services.get(biometricsV1);
    } catch {
      return null;
    }
  };

  const isLocked = (nowMs = nowFn()): boolean => {
    if (!vaultReady || vaultError) return true;
    if (!store.config.lockEnabled || !vault.hasPasscode()) return false;
    if (unlockedUntil === null) return true;
    return nowMs >= unlockedUntil;
  };

  const getLockState = (nowMs = nowFn()): LockState => {
    const hasPasscode = vaultReady && vault.hasPasscode();
    const lockEnabled = store.config.lockEnabled && hasPasscode;
    const locked = isLocked(nowMs);
    const remainingLockSec =
      !locked && lockEnabled && unlockedUntil !== null ? Math.max(0, Math.ceil((unlockedUntil - nowMs) / 1000)) : null;
    const activeCooldown = cooldownUntil !== null && nowMs < cooldownUntil ? cooldownUntil : null;
    return {
      hasPasscode,
      lockEnabled,
      locked,
      unlockedUntil: !locked && lockEnabled ? unlockedUntil : null,
      remainingLockSec,
      biometricAvailable,
      biometricLabel,
      failedAttempts,
      cooldownUntil: activeCooldown,
    };
  };

  const scheduleLockExpiry = (timeoutMs: number): void => {
    clearLockTimer();
    stopLockTimer = ctx.setTimeout(() => {
      stopLockTimer = null;
      unlockedUntil = null;
      publishState();
    }, timeoutMs);
  };

  const scheduleCooldownClear = (waitMs: number): void => {
    clearCooldownTimer();
    stopCooldownTimer = ctx.setTimeout(() => {
      stopCooldownTimer = null;
      cooldownUntil = null;
      publishState();
    }, waitMs);
  };

  const touchSession = (nowMs = nowFn()): void => {
    if (!store.config.lockEnabled || !vault.hasPasscode()) return;
    if (!store.config.lockSliding) return;
    if (unlockedUntil === null || nowMs >= unlockedUntil) return;
    const timeoutMs = Math.max(1, store.config.lockTimeoutMin || 15) * 60_000;
    unlockedUntil = nowMs + timeoutMs;
    scheduleLockExpiry(timeoutMs);
  };

  const unlockSession = (nowMs = nowFn()): void => {
    const timeoutMs = Math.max(1, store.config.lockTimeoutMin || 15) * 60_000;
    unlockedUntil = nowMs + timeoutMs;
    failedAttempts = 0;
    cooldownUntil = null;
    clearCooldownTimer();
    scheduleLockExpiry(timeoutMs);
  };

  const lockNow = (): void => {
    clearLockTimer();
    unlockedUntil = null;
    publishState();
  };

  const assertUnlocked = (nowMs = nowFn()): void => {
    if (vaultError) throw new Error(vaultError);
    if (isLocked(nowMs)) throw new Error("Vault is locked");
  };

  const computeLiveAccount = (meta: AccountMeta, locked: boolean, nowMs: number): LiveAccountView => {
    let remainingSec = 0;
    let progress = 0;
    if (meta.type !== "hotp") {
      const period = meta.period || 30;
      const periodMs = period * 1000;
      const elapsedMs = nowMs % periodMs;
      remainingSec = Math.max(1, Math.ceil((periodMs - elapsedMs) / 1000));
      progress = Math.min(1, Math.max(0, (periodMs - elapsedMs) / periodMs));
    }

    if (locked) {
      return {
        ...meta,
        code: null,
        nextCode: null,
        remainingSec,
        progress,
      };
    }

    const secret = vault.getSecret(meta.id);
    if (!secret) {
      return {
        ...meta,
        code: null,
        nextCode: null,
        remainingSec,
        progress,
      };
    }

    try {
      const current = computeOtp(
        secret,
        {
          type: meta.type,
          algorithm: meta.algorithm,
          digits: meta.digits,
          period: meta.period,
          counter: meta.counter,
        },
        nowMs,
      );
      return {
        ...meta,
        code: current.code,
        nextCode: current.nextCode,
        remainingSec: current.remainingSec,
        progress: current.progress,
      };
    } catch {
      return {
        ...meta,
        code: null,
        nextCode: null,
        remainingSec,
        progress,
      };
    }
  };

  const buildState = (nowMs = nowFn()): AuthPluginState => {
    const lock = getLockState(nowMs);
    const accounts = store.accounts.map((acc) => computeLiveAccount(acc, lock.locked, nowMs));
    return {
      config: store.config,
      lock,
      accounts,
      nowMs,
      vaultError,
    };
  };

  const reportSetup = (): void => {
    try {
      void opt.settings?.setup?.({
        needed: store.accounts.length === 0,
        hint: {
          "zh-CN": textFor("zh-CN").setupHint,
          en: textFor("en").setupHint,
        },
      });
    } catch {
      // Optional on older Fuyu versions
    }
  };

  const persistStore = (): void => {
    if (store.config.barPinnedId && !store.accounts.some((a) => a.id === store.config.barPinnedId)) {
      store = {
        ...store,
        config: { ...store.config, barPinnedId: null },
      };
    }
    saveStore(ctx.dataDir, store);
    reportSetup();
  };

  const publishState = (): AuthPluginState => {
    const state = buildState();
    lastLockedSnapshot = state.lock.locked;
    ctx.clients.publish(TOPICS.state, state);
    return state;
  };

  const isDuplicateAccount = (candidate: ImportedAccount): boolean => {
    const normSecret = normalizeBase32(candidate.secret);
    const candIssuer = candidate.issuer.trim().toLowerCase();
    const candAccount = candidate.account.trim().toLowerCase();
    return store.accounts.some((existing) => {
      const existingSecret = vault.getSecret(existing.id);
      return (
        existingSecret === normSecret &&
        existing.issuer.trim().toLowerCase() === candIssuer &&
        existing.account.trim().toLowerCase() === candAccount
      );
    });
  };

  const addImportedBatch = (items: ImportedAccount[]): { added: number; skipped: number } => {
    const toStoreSecrets: Array<[string, string]> = [];
    const newMetas: AccountMeta[] = [];
    let skipped = 0;
    const nowMs = nowFn();
    let nextOrder = store.accounts.reduce((max, acc) => Math.max(max, acc.order), -1) + 1;

    for (const item of items) {
      let cleanSecret: string;
      try {
        cleanSecret = normalizeBase32(item.secret);
      } catch {
        skipped += 1;
        continue;
      }
      const normalizedItem: ImportedAccount = { ...item, secret: cleanSecret };
      if (isDuplicateAccount(normalizedItem)) {
        skipped += 1;
        continue;
      }
      const id = randomUUID();
      const issuer = item.issuer.trim() || "Account";
      const meta: AccountMeta = {
        id,
        issuer,
        account: item.account.trim(),
        type: item.type,
        algorithm: item.algorithm,
        digits: item.type === "steam" ? 5 : item.digits,
        period: item.type === "hotp" ? 0 : item.period || 30,
        counter: item.counter ?? 0,
        pinned: Boolean(item.pinned),
        tags: normalizeTags(item.tags),
        color: item.color && /^#[0-9a-fA-F]{6}$/.test(item.color) ? item.color : pickColorForLabel(issuer),
        order: nextOrder,
        createdAt: nowMs,
        lastUsedAt: null,
      };
      nextOrder += 1;
      newMetas.push(meta);
      toStoreSecrets.push([id, cleanSecret]);
    }

    if (newMetas.length > 0) {
      vault.setSecretsBatch(toStoreSecrets);
      store = { ...store, accounts: [...store.accounts, ...newMetas] };
      persistStore();
    }
    return { added: newMetas.length, skipped };
  };

  const performCodeAction = async (
    id: string,
    mode: "copy" | "paste",
    options: { next?: boolean; enter?: boolean } = {},
  ): Promise<ActionResult> => {
    const nowMs = nowFn();
    assertUnlocked(nowMs);
    const meta = store.accounts.find((a) => a.id === id);
    if (!meta) return { ok: false, error: "Account not found" };
    const secret = vault.getSecret(meta.id);
    if (!secret) return { ok: false, error: "Secret missing from vault" };

    const targetMs = options.next && meta.type !== "hotp" ? nowMs + (meta.period || 30) * 1000 : nowMs;
    const computed = computeOtp(
      secret,
      {
        type: meta.type,
        algorithm: meta.algorithm,
        digits: meta.digits,
        period: meta.period,
        counter: meta.counter,
      },
      targetMs,
    );

    const clipboard = getClipboard();
    let usedAction: "copy" | "paste" = mode;
    if (clipboard) {
      if (mode === "paste") {
        try {
          await clipboard.pasteText({ text: computed.code, enter: Boolean(options.enter) });
        } catch {
          await clipboard.copyText({ text: computed.code });
          usedAction = "copy";
        }
      } else {
        await clipboard.copyText({ text: computed.code });
      }
    }

    store = {
      ...store,
      accounts: store.accounts.map((acc) => (acc.id === id ? { ...acc, lastUsedAt: nowMs } : acc)),
    };
    persistStore();
    touchSession(nowMs);
    publishState();
    return { ok: true, code: computed.code, action: usedAction };
  };

  const probeBiometrics = async (): Promise<void> => {
    const bio = getBiometrics();
    if (!bio) return;
    try {
      const res = await bio.available();
      biometricAvailable = Boolean(res?.available);
      biometricLabel = res?.label ?? (biometricAvailable ? "Touch ID" : null);
    } catch {
      biometricAvailable = false;
      biometricLabel = null;
    }
  };

  const ensureVaultReady = (manualRetry = false): Promise<void> => {
    if (vaultReady) return Promise.resolve();
    if (initInFlight) return initInFlight;
    if (initAttempted && !manualRetry) {
      return Promise.resolve();
    }
    initAttempted = true;
    const attempt = (async () => {
      try {
        await vault.init();
        vaultReady = true;
        vaultError = null;
        if (store.config.lockEnabled && !vault.hasPasscode()) {
          store = { ...store, config: { ...store.config, lockEnabled: false } };
          persistStore();
        }
        await probeBiometrics();
      } catch (err) {
        vaultReady = false;
        vaultError = err instanceof Error ? err.message : String(err);
      } finally {
        initInFlight = null;
        reportSetup();
        publishState();
      }
    })();
    initInFlight = attempt;
    return attempt;
  };

  const readyPromise = ensureVaultReady(false);

  // System lock & sleep auto-lock via optional system-context/v1.
  // Never re-query OS Keychain automatically on wake/unlock after a failed attempt,
  // avoiding stacked macOS SecurityAgent password prompts.
  try {
    const sys = ctx.services.get(systemContextV1);
    sys.on("lock", (event) => {
      if (event?.locked) {
        if (store.config.lockOnSystemLock && store.config.lockEnabled && vault.hasPasscode()) {
          lockNow();
        }
      }
    });
    sys.on("sleep", () => {
      if (store.config.lockOnSystemLock && store.config.lockEnabled && vault.hasPasscode()) {
        lockNow();
      }
    });
  } catch {
    // Graceful fallback on older Fuyu versions without system-context/v1
  }

  // 1-second tick: enforce lock timeout and stream fresh countdowns while unlocked
  ctx.setInterval(() => {
    if (!vaultReady) return;
    const nowMs = nowFn();
    if (unlockedUntil !== null && nowMs >= unlockedUntil) {
      unlockedUntil = null;
      publishState();
      return;
    }
    if (cooldownUntil !== null && nowMs >= cooldownUntil) {
      cooldownUntil = null;
      publishState();
      return;
    }
    const currentlyLocked = isLocked(nowMs);
    if (currentlyLocked !== lastLockedSnapshot) {
      publishState();
      return;
    }
    if (!currentlyLocked && store.accounts.length > 0) {
      publishState();
    }
  }, 1000);

  // RPC handlers
  ctx.clients.handle(METHODS.getState, async () => {
    await ensureVaultReady(false);
    return buildState();
  });

  ctx.clients.handle(METHODS.retryVault, async () => {
    await ensureVaultReady(true);
    return buildState();
  });

  ctx.clients.handle(METHODS.updateConfig, async (rawPatch: Partial<AuthConfig>) => {
    await ensureVaultReady(false);
    const nowMs = nowFn();
    assertUnlocked(nowMs);
    const nextConfig = normalizeConfig({ ...store.config, ...(rawPatch ?? {}) });
    if (nextConfig.lockEnabled && !vault.hasPasscode()) {
      nextConfig.lockEnabled = false;
    }
    store = { ...store, config: nextConfig };
    persistStore();
    if (nextConfig.lockEnabled && unlockedUntil !== null) {
      const timeoutMs = Math.max(1, nextConfig.lockTimeoutMin || 15) * 60_000;
      unlockedUntil = nowMs + timeoutMs;
      scheduleLockExpiry(timeoutMs);
    }
    return publishState();
  });

  ctx.clients.handle(METHODS.addAccount, async (input: AddAccountInput) => {
    await ensureVaultReady(false);
    const nowMs = nowFn();
    assertUnlocked(nowMs);
    const secret = normalizeBase32(asString(input?.secret));
    const issuer = asString(input?.issuer) || "Account";
    const account = asString(input?.account);
    const type = input?.type === "hotp" || input?.type === "steam" ? input.type : "totp";
    const algorithm = input?.algorithm === "SHA256" || input?.algorithm === "SHA512" ? input.algorithm : "SHA1";
    const digits = type === "steam" ? 5 : Number(input?.digits) >= 6 && Number(input?.digits) <= 8 ? Math.floor(Number(input.digits)) : 6;
    const period = type === "hotp" ? 0 : Number(input?.period) >= 5 && Number(input?.period) <= 300 ? Math.floor(Number(input.period)) : 30;
    const counter = Number.isFinite(Number(input?.counter)) && Number(input?.counter) >= 0 ? Math.floor(Number(input.counter)) : 0;

    // Validate code generation succeeds before persisting
    computeOtp(secret, { type, algorithm, digits, period, counter }, nowMs);

    const id = randomUUID();
    const nextOrder = store.accounts.reduce((max, acc) => Math.max(max, acc.order), -1) + 1;
    const meta: AccountMeta = {
      id,
      issuer,
      account,
      type,
      algorithm,
      digits,
      period,
      counter,
      pinned: Boolean(input?.pinned),
      tags: normalizeTags(input?.tags),
      color: input?.color && /^#[0-9a-fA-F]{6}$/.test(input.color) ? input.color : pickColorForLabel(issuer),
      order: nextOrder,
      createdAt: nowMs,
      lastUsedAt: null,
    };

    vault.setSecret(id, secret);
    store = { ...store, accounts: [...store.accounts, meta] };
    persistStore();
    touchSession(nowMs);
    return publishState();
  });

  ctx.clients.handle(
    METHODS.importText,
    async (params: { text?: string; issuer?: string; account?: string }): Promise<ImportBatchResult> => {
      await ensureVaultReady(false);
      const nowMs = nowFn();
      assertUnlocked(nowMs);
      const rawText = typeof params?.text === "string" ? params.text : "";
      const fallbackIssuer = asString(params?.issuer);
      const fallbackAccount = asString(params?.account);
      const parsed = parseAnyImportText(rawText);
      const decorated = parsed.accounts.map((item) => ({
        ...item,
        issuer: item.issuer === "Account" && fallbackIssuer ? fallbackIssuer : item.issuer,
        account: !item.account && fallbackAccount ? fallbackAccount : item.account,
      }));
      const { added, skipped } = addImportedBatch(decorated);
      touchSession(nowMs);
      publishState();
      return { added, skipped, errors: parsed.errors };
    },
  );

  ctx.clients.handle(METHODS.updateAccount, async (input: UpdateAccountInput) => {
    await ensureVaultReady(false);
    const nowMs = nowFn();
    assertUnlocked(nowMs);
    const id = asString(input?.id);
    if (!id) throw new Error("Account id is required");
    const exists = store.accounts.some((acc) => acc.id === id);
    if (!exists) throw new Error("Account not found");

    store = {
      ...store,
      accounts: store.accounts.map((acc) => {
        if (acc.id !== id) return acc;
        return {
          ...acc,
          issuer: input.issuer !== undefined ? asString(input.issuer) || acc.issuer : acc.issuer,
          account: input.account !== undefined ? asString(input.account) : acc.account,
          tags: input.tags !== undefined ? normalizeTags(input.tags) : acc.tags,
          color: input.color && /^#[0-9a-fA-F]{6}$/.test(input.color) ? input.color : acc.color,
          pinned: input.pinned !== undefined ? Boolean(input.pinned) : acc.pinned,
        };
      }),
    };
    persistStore();
    touchSession(nowMs);
    return publishState();
  });

  ctx.clients.handle(METHODS.deleteAccount, async (params: { id?: string }) => {
    await ensureVaultReady(false);
    const nowMs = nowFn();
    assertUnlocked(nowMs);
    const id = asString(params?.id);
    if (!id) throw new Error("Account id is required");
    vault.deleteSecret(id);
    store = {
      ...store,
      accounts: store.accounts.filter((acc) => acc.id !== id).map((acc, idx) => ({ ...acc, order: idx })),
    };
    persistStore();
    touchSession(nowMs);
    return publishState();
  });

  ctx.clients.handle(METHODS.reorderAccounts, async (params: { ids?: string[] }) => {
    await ensureVaultReady(false);
    const nowMs = nowFn();
    assertUnlocked(nowMs);
    const ids = Array.isArray(params?.ids) ? params.ids.filter((x): x is string => typeof x === "string") : [];
    const byId = new Map(store.accounts.map((acc) => [acc.id, acc]));
    const reordered: AccountMeta[] = [];
    for (const id of ids) {
      const found = byId.get(id);
      if (found) {
        reordered.push(found);
        byId.delete(id);
      }
    }
    for (const rest of byId.values()) reordered.push(rest);
    store = {
      ...store,
      accounts: reordered.map((acc, idx) => ({ ...acc, order: idx })),
    };
    persistStore();
    touchSession(nowMs);
    return publishState();
  });

  ctx.clients.handle(METHODS.previewOtp, async (input: PreviewOtpInput): Promise<PreviewOtpResult> => {
    await ensureVaultReady(false);
    try {
      const secret = normalizeBase32(asString(input?.secret));
      const type = input?.type === "hotp" || input?.type === "steam" ? input.type : "totp";
      const algorithm = input?.algorithm === "SHA256" || input?.algorithm === "SHA512" ? input.algorithm : "SHA1";
      const digits = type === "steam" ? 5 : Number(input?.digits) >= 6 && Number(input?.digits) <= 8 ? Math.floor(Number(input.digits)) : 6;
      const period = type === "hotp" ? 0 : Number(input?.period) >= 5 && Number(input?.period) <= 300 ? Math.floor(Number(input.period)) : 30;
      const counter = Number.isFinite(Number(input?.counter)) && Number(input?.counter) >= 0 ? Math.floor(Number(input.counter)) : 0;
      const result = computeOtp(secret, { type, algorithm, digits, period, counter }, nowFn());
      return { valid: true, code: result.code, remainingSec: result.remainingSec };
    } catch (err) {
      return {
        valid: false,
        code: null,
        remainingSec: 0,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  });

  ctx.clients.handle(METHODS.copyCode, async (params: { id?: string; next?: boolean }) => {
    await ensureVaultReady(false);
    return performCodeAction(asString(params?.id), "copy", { next: Boolean(params?.next) });
  });

  ctx.clients.handle(METHODS.pasteCode, async (params: { id?: string; next?: boolean; enter?: boolean }) => {
    await ensureVaultReady(false);
    return performCodeAction(asString(params?.id), "paste", {
      next: Boolean(params?.next),
      enter: Boolean(params?.enter),
    });
  });

  ctx.clients.handle(METHODS.stepHotp, async (params: { id?: string }) => {
    await ensureVaultReady(false);
    const nowMs = nowFn();
    assertUnlocked(nowMs);
    const id = asString(params?.id);
    store = {
      ...store,
      accounts: store.accounts.map((acc) =>
        acc.id === id && acc.type === "hotp" ? { ...acc, counter: acc.counter + 1 } : acc,
      ),
    };
    persistStore();
    touchSession(nowMs);
    return publishState();
  });

  ctx.clients.handle(
    METHODS.setPasscode,
    async (params: { currentPasscode?: string; newPasscode?: string }) => {
      await ensureVaultReady(false);
      const nowMs = nowFn();
      if (vaultError) throw new Error(vaultError);
      const nextPass = typeof params?.newPasscode === "string" ? params.newPasscode : "";
      if (nextPass.length < 4) throw new Error("Passcode must be at least 4 characters");

      if (vault.hasPasscode()) {
        const currentPass = typeof params?.currentPasscode === "string" ? params.currentPasscode : "";
        if (!vault.verifyUserPasscode(currentPass)) {
          throw new Error("Current passcode is incorrect");
        }
      }

      await vault.setUserPasscode(nextPass);
      store = { ...store, config: { ...store.config, lockEnabled: true } };
      persistStore();
      unlockSession(nowMs);
      return publishState();
    },
  );

  ctx.clients.handle(METHODS.removePasscode, async (params: { currentPasscode?: string }) => {
    await ensureVaultReady(false);
    if (vaultError) throw new Error(vaultError);
    if (vault.hasPasscode()) {
      const currentPass = typeof params?.currentPasscode === "string" ? params.currentPasscode : "";
      if (!vault.verifyUserPasscode(currentPass)) {
        throw new Error("Current passcode is incorrect");
      }
    }
    await vault.clearUserPasscode();
    clearLockTimer();
    clearCooldownTimer();
    unlockedUntil = null;
    failedAttempts = 0;
    cooldownUntil = null;
    store = { ...store, config: { ...store.config, lockEnabled: false } };
    persistStore();
    return publishState();
  });

  ctx.clients.handle(METHODS.unlock, async (params: { passcode?: string }) => {
    await ensureVaultReady(false);
    const nowMs = nowFn();
    if (vaultError) throw new Error(vaultError);
    if (cooldownUntil !== null && nowMs < cooldownUntil) {
      const waitSec = Math.ceil((cooldownUntil - nowMs) / 1000);
      return { ok: false, error: `cooldown:${waitSec}`, state: buildState(nowMs) };
    }

    const passcode = typeof params?.passcode === "string" ? params.passcode : "";
    if (!vault.hasPasscode() || vault.verifyUserPasscode(passcode)) {
      unlockSession(nowMs);
      return { ok: true, state: publishState() };
    }

    failedAttempts += 1;
    if (failedAttempts >= MAX_FAILED_ATTEMPTS) {
      cooldownUntil = nowMs + COOLDOWN_MS;
      failedAttempts = 0;
      scheduleCooldownClear(COOLDOWN_MS);
    }
    return { ok: false, error: "invalid-passcode", state: publishState() };
  });

  ctx.clients.handle(METHODS.unlockBiometric, async () => {
    await ensureVaultReady(false);
    const nowMs = nowFn();
    if (vaultError) throw new Error(vaultError);
    const bio = getBiometrics();
    if (!bio || !biometricAvailable) {
      return { ok: false, error: "biometric-unavailable", state: buildState(nowMs) };
    }
    const reason =
      currentLocale() === "en" ? "Unlock 2FA Authenticator codes" : "验证身份以查看 2FA 验证码";
    const res = await bio.authenticate({ reason });
    if (res?.verified) {
      unlockSession(nowMs);
      return { ok: true, state: publishState() };
    }
    return { ok: false, error: res?.error ?? "biometric-denied", state: buildState(nowMs) };
  });

  ctx.clients.handle(METHODS.lockNow, async () => {
    await ensureVaultReady(false);
    lockNow();
    return buildState();
  });

  ctx.clients.handle(
    METHODS.exportBackup,
    async (params: { passphrase?: string }): Promise<ExportBackupResult> => {
      await ensureVaultReady(false);
      const nowMs = nowFn();
      assertUnlocked(nowMs);
      const passphrase = typeof params?.passphrase === "string" ? params.passphrase : "";
      if (passphrase.length < 4) {
        return { ok: false, error: "Passphrase must be at least 4 characters" };
      }
      const items: ImportedAccount[] = [];
      for (const acc of store.accounts) {
        const secret = vault.getSecret(acc.id);
        if (!secret) continue;
        items.push({
          issuer: acc.issuer,
          account: acc.account,
          secret,
          type: acc.type,
          algorithm: acc.algorithm,
          digits: acc.digits,
          period: acc.period,
          counter: acc.counter,
          tags: acc.tags,
          color: acc.color,
          pinned: acc.pinned,
        });
      }
      const bundle = encryptBackupBundle(passphrase, items);
      touchSession(nowMs);
      return { ok: true, bundle, count: items.length };
    },
  );

  ctx.clients.handle(
    METHODS.restoreBackup,
    async (params: { passphrase?: string; bundle?: string }): Promise<RestoreBackupResult> => {
      await ensureVaultReady(false);
      const nowMs = nowFn();
      assertUnlocked(nowMs);
      try {
        const passphrase = typeof params?.passphrase === "string" ? params.passphrase : "";
        const raw = typeof params?.bundle === "string" ? params.bundle : "";
        const accounts = decryptBackupBundle(passphrase, raw);
        const { added, skipped } = addImportedBatch(accounts);
        touchSession(nowMs);
        publishState();
        return { ok: true, added, skipped };
      } catch (err) {
        return {
          ok: false,
          added: 0,
          skipped: 0,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    },
  );

  ctx.clients.handle(METHODS.openSettings, async () => {
    await opt.settings?.open?.();
    return { ok: true };
  });

  ctx.clients.handle(METHODS.openIslandPage, async () => {
    await opt.island?.open?.(PAGE_ID);
    return { ok: true };
  });

  // Command: Lock vault immediately
  ctx.commands.register("lock", async () => {
    await ensureVaultReady(false);
    lockNow();
    return { locked: true };
  });

  // Optional seam: Unified Search (`search.sources`)
  ctx.inject(["search.sources"], (inner) => {
    inner.searchSources.register({
      id: SEARCH_SOURCE_ID,
      label: { "zh-CN": "2FA 验证码", en: "2FA Authenticator" },
      icon: "zap",
      keyword: "2fa",
      minLength: 1,
      cacheMs: 0,
      timeoutMs: 500,
      async search({ text, locale }, { limit }): Promise<SearchSourceItem[]> {
        await ensureVaultReady(false);
        const nowMs = nowFn();
        const loc: Locale = locale === "en" ? "en" : "zh-CN";
        const copy = textFor(loc).search;
        const q = text.trim().toLowerCase();
        if (!q) return [];

        const isGeneralTrigger =
          q === "2fa" || q === "otp" || q === "totp" || q === "mfa" || q === "auth" || q.includes("验证");

        const matched = store.accounts.filter((acc) => {
          if (isGeneralTrigger) return true;
          const hay = `${acc.issuer} ${acc.account} ${acc.tags.join(" ")}`.toLowerCase();
          return hay.includes(q);
        });

        if (isLocked(nowMs)) {
          if (!isGeneralTrigger && matched.length === 0) return [];
          return [
            {
              id: "__locked__",
              title: copy.lockedTitle,
              subtitle: copy.lockedSubtitle,
              icon: "emoji:🔒",
              keywords: ["2fa", "unlock"],
            },
          ];
        }

        const out: SearchSourceItem[] = matched.slice(0, Math.max(1, limit)).map((acc) => {
          const live = computeLiveAccount(acc, false, nowMs);
          const formatted = formatOtpCode(live.code, acc.type);
          const timing = acc.type === "hotp" ? copy.hotpTag : `${live.remainingSec}s`;
          return {
            id: acc.id,
            title: acc.account ? `${acc.issuer} · ${acc.account}` : acc.issuer,
            subtitle: `${formatted}  ·  ${timing}`,
            icon: "emoji:🔑",
            keywords: [acc.issuer, acc.account, ...acc.tags],
          };
        });
        return out;
      },
      async run(item, { locale }) {
        await ensureVaultReady(false);
        const loc: Locale = locale === "en" ? "en" : "zh-CN";
        const copy = textFor(loc).search;
        if (item.id === "__locked__" || isLocked()) {
          return { page: PAGE_ID };
        }
        const meta = store.accounts.find((a) => a.id === item.id);
        if (!meta) return { page: PAGE_ID };
        const result = await performCodeAction(meta.id, store.config.clickAction);
        if (!result.ok || !result.code) {
          return { page: PAGE_ID };
        }
        const formatted = formatOtpCode(result.code, meta.type);
        return {
          message:
            result.action === "paste"
              ? copy.pastedMsg(meta.issuer, formatted)
              : copy.copiedMsg(meta.issuer, formatted),
        };
      },
    });
  });

  // Optional seam: Clipboard Actions (`clipboard.actions`)
  ctx.inject(["clipboard.actions"], (inner) => {
    const actions = (inner as unknown as OptionalHostMembers).clipboardActions;
    if (!actions?.register) return;
    actions.register({
      id: "authenticator-import-uri",
      label: textFor("zh-CN").clipboard.importLabel,
      icon: "key",
      group: "entry",
      keywords: ["2fa", "otp", "totp", "otpauth", "authenticator", "验证码"],
      surfaces: ["clipboard"],
      kinds: ["text"],
      match(item) {
        return typeof item?.text === "string" && looksLikeOtpPayload(item.text);
      },
      async run(context) {
        await ensureVaultReady(false);
        const loc: Locale = context.locale === "en" ? "en" : "zh-CN";
        const copy = textFor(loc).clipboard;
        if (isLocked()) {
          void opt.island?.open?.(PAGE_ID);
          return { text: copy.lockedMsg };
        }
        const parsed = parseAnyImportText(context.item.text ?? "");
        const { added, skipped } = addImportedBatch(parsed.accounts);
        if (added === 0 && skipped === 0) {
          return { text: copy.nothingFound };
        }
        touchSession();
        publishState();
        return { text: copy.importedMsg(added, skipped) };
      },
    });
  });

  return { readyPromise };
}
