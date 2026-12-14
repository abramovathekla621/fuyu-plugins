import type { Context } from "fuyu-plugin";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import {
  DEFAULT_CONFIG,
  METHODS,
  TOPICS,
  type ActionResult,
  type AddAccountInput,
  type AuthConfig,
  type AuthPluginState,
  type ExportBackupResult,
  type ImportBatchResult,
  type PreviewOtpInput,
  type PreviewOtpResult,
  type RestoreBackupResult,
  type UpdateAccountInput,
} from "./protocol.ts";

const INITIAL_STATE: AuthPluginState = {
  config: DEFAULT_CONFIG,
  lock: {
    hasPasscode: false,
    lockEnabled: false,
    locked: false,
    unlockedUntil: null,
    remainingLockSec: null,
    biometricAvailable: false,
    biometricLabel: null,
    failedAttempts: 0,
    cooldownUntil: null,
  },
  accounts: [],
  nowMs: 0,
  vaultError: null,
};

interface HostBridge {
  host?: {
    call?: <T = unknown>(method: string, params?: unknown) => Promise<T>;
    on?: (topic: string, handler: (data: unknown) => void) => () => void;
  };
}

function getHost(ctx: Context) {
  return (ctx as unknown as HostBridge).host;
}

interface SharedStore {
  state: AuthPluginState;
  error: string | null;
  listeners: Set<() => void>;
  started: boolean;
  offState?: () => void;
}

const stores = new WeakMap<object, SharedStore>();

function getStore(ctx: Context): SharedStore {
  const key = ctx as unknown as object;
  let store = stores.get(key);
  if (!store) {
    store = {
      state: INITIAL_STATE,
      error: null,
      listeners: new Set(),
      started: false,
    };
    stores.set(key, store);
  }
  return store;
}

function notifyStore(store: SharedStore): void {
  for (const fn of store.listeners) fn();
}

function isAuthState(payload: unknown): payload is AuthPluginState {
  return (
    Boolean(payload) &&
    typeof payload === "object" &&
    "config" in (payload as Record<string, unknown>) &&
    "lock" in (payload as Record<string, unknown>) &&
    "accounts" in (payload as Record<string, unknown>)
  );
}

function acceptState(store: SharedStore, payload: unknown): void {
  if (!isAuthState(payload)) return;
  store.state = payload;
  store.error = null;
  notifyStore(store);
}

function ensureStoreSubscribed(ctx: Context, store: SharedStore): void {
  if (store.started) return;
  const host = getHost(ctx);
  if (!host) return;
  store.started = true;

  store.offState = host.on?.(TOPICS.state, (payload) => {
    acceptState(store, payload);
  });

  if (host.call) {
    void host
      .call<AuthPluginState>(METHODS.getState)
      .then((res) => acceptState(store, res))
      .catch((err) => {
        store.error = err instanceof Error ? err.message : String(err);
        notifyStore(store);
      });
  }
}

function releaseStoreIfIdle(store: SharedStore): void {
  if (store.listeners.size > 0 || !store.started) return;
  store.started = false;
  store.offState?.();
  store.offState = undefined;
}

/**
 * Lightweight primitive selector hook for the always-mounted collapsed bar.
 * Only triggers a re-render when the selected primitive value changes.
 */
export function useAuthSelected<T>(ctx: Context, selector: (state: AuthPluginState) => T): T {
  const store = getStore(ctx);
  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      store.listeners.add(onStoreChange);
      ensureStoreSubscribed(ctx, store);
      return () => {
        store.listeners.delete(onStoreChange);
        releaseStoreIfIdle(store);
      };
    },
    [ctx, store],
  );
  const getSnapshot = useCallback(() => selector(store.state), [store, selector]);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export interface UnlockResult {
  ok: boolean;
  error?: string;
  state?: AuthPluginState;
}

/**
 * Window-scoped shared subscription hook.
 * Always depends on stable `ctx` (never on `ctx.host`, which may return a new wrapper on each access).
 */
export function useAuth(ctx: Context) {
  const store = getStore(ctx);
  const [, setVersion] = useState(0);

  useEffect(() => {
    const onChange = () => setVersion((v) => v + 1);
    store.listeners.add(onChange);
    ensureStoreSubscribed(ctx, store);
    return () => {
      store.listeners.delete(onChange);
      releaseStoreIfIdle(store);
    };
  }, [ctx, store]);

  const invoke = useCallback(
    async <T = AuthPluginState,>(method: string, params?: unknown): Promise<T | null> => {
      const host = getHost(ctx);
      if (!host?.call) return null;
      try {
        const res = await host.call<T>(method, params);
        store.error = null;
        if (isAuthState(res)) {
          acceptState(store, res);
        } else if (res && typeof res === "object" && "state" in (res as Record<string, unknown>)) {
          acceptState(store, (res as { state?: unknown }).state);
        }
        return res;
      } catch (err) {
        store.error = err instanceof Error ? err.message : String(err);
        notifyStore(store);
        return null;
      }
    },
    [ctx, store],
  );

  const invokeThrowing = useCallback(
    async <T,>(method: string, params?: unknown): Promise<T> => {
      const host = getHost(ctx);
      if (!host?.call) throw new Error("Host unavailable");
      const res = await host.call<T>(method, params);
      store.error = null;
      if (isAuthState(res)) {
        acceptState(store, res);
      } else if (res && typeof res === "object" && "state" in (res as Record<string, unknown>)) {
        acceptState(store, (res as { state?: unknown }).state);
      }
      return res;
    },
    [ctx, store],
  );

  const updateConfig = useCallback(
    (patch: Partial<AuthConfig>) => invoke<AuthPluginState>(METHODS.updateConfig, patch),
    [invoke],
  );

  const addAccount = useCallback(
    (input: AddAccountInput) => invokeThrowing<AuthPluginState>(METHODS.addAccount, input),
    [invokeThrowing],
  );

  const importText = useCallback(
    (text: string, defaults?: { issuer?: string; account?: string }) =>
      invokeThrowing<ImportBatchResult>(METHODS.importText, {
        text,
        issuer: defaults?.issuer,
        account: defaults?.account,
      }),
    [invokeThrowing],
  );

  const updateAccount = useCallback(
    (input: UpdateAccountInput) => invoke<AuthPluginState>(METHODS.updateAccount, input),
    [invoke],
  );

  const deleteAccount = useCallback(
    (id: string) => invoke<AuthPluginState>(METHODS.deleteAccount, { id }),
    [invoke],
  );

  const reorderAccounts = useCallback(
    (ids: string[]) => invoke<AuthPluginState>(METHODS.reorderAccounts, { ids }),
    [invoke],
  );

  const previewOtp = useCallback(
    (input: PreviewOtpInput) => invoke<PreviewOtpResult>(METHODS.previewOtp, input),
    [invoke],
  );

  const copyCode = useCallback(
    (id: string, next = false) => invoke<ActionResult>(METHODS.copyCode, { id, next }),
    [invoke],
  );

  const pasteCode = useCallback(
    (id: string, next = false) => invoke<ActionResult>(METHODS.pasteCode, { id, next }),
    [invoke],
  );

  const stepHotp = useCallback(
    (id: string) => invoke<AuthPluginState>(METHODS.stepHotp, { id }),
    [invoke],
  );

  const setPasscode = useCallback(
    (newPasscode: string, currentPasscode?: string) =>
      invokeThrowing<AuthPluginState>(METHODS.setPasscode, { newPasscode, currentPasscode }),
    [invokeThrowing],
  );

  const removePasscode = useCallback(
    (currentPasscode?: string) => invokeThrowing<AuthPluginState>(METHODS.removePasscode, { currentPasscode }),
    [invokeThrowing],
  );

  const unlock = useCallback(
    (passcode: string) => invoke<UnlockResult>(METHODS.unlock, { passcode }),
    [invoke],
  );

  const unlockBiometric = useCallback(
    () => invoke<UnlockResult>(METHODS.unlockBiometric),
    [invoke],
  );

  const lockNow = useCallback(() => invoke<AuthPluginState>(METHODS.lockNow), [invoke]);

  const exportBackup = useCallback(
    (passphrase: string) => invoke<ExportBackupResult>(METHODS.exportBackup, { passphrase }),
    [invoke],
  );

  const restoreBackup = useCallback(
    (passphrase: string, bundle: string) => invoke<RestoreBackupResult>(METHODS.restoreBackup, { passphrase, bundle }),
    [invoke],
  );

  const retryVault = useCallback(() => invoke<AuthPluginState>(METHODS.retryVault), [invoke]);

  return {
    state: store.state,
    error: store.error,
    updateConfig,
    addAccount,
    importText,
    updateAccount,
    deleteAccount,
    reorderAccounts,
    previewOtp,
    copyCode,
    pasteCode,
    stepHotp,
    setPasscode,
    removePasscode,
    unlock,
    unlockBiometric,
    lockNow,
    exportBackup,
    restoreBackup,
    retryVault,
  };
}
