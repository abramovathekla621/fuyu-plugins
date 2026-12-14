import type { SampleDemo, ShotsSample } from "fuyu-plugin";
import { DEFAULT_CONFIG, METHODS, TOPICS, type AuthPluginState, type LiveAccountView } from "../src/protocol.ts";

const NOW_MS = Date.parse("2026-12-10T10:24:12Z");

const SAMPLE_ACCOUNTS: LiveAccountView[] = [
  {
    id: "acc-github",
    issuer: "GitHub",
    account: "dev@studio.local",
    type: "totp",
    algorithm: "SHA1",
    digits: 6,
    period: 30,
    counter: 0,
    pinned: true,
    tags: ["Dev"],
    color: "#6366f1",
    order: 0,
    createdAt: NOW_MS - 86_400_000 * 14,
    lastUsedAt: NOW_MS - 120_000,
    code: "482913",
    nextCode: "719405",
    remainingSec: 18,
    progress: 18 / 30,
  },
  {
    id: "acc-cloudflare",
    issuer: "Cloudflare",
    account: "ops@studio.local",
    type: "totp",
    algorithm: "SHA1",
    digits: 6,
    period: 30,
    counter: 0,
    pinned: true,
    tags: ["Cloud"],
    color: "#f97316",
    order: 1,
    createdAt: NOW_MS - 86_400_000 * 12,
    lastUsedAt: NOW_MS - 360_000,
    code: "904127",
    nextCode: "583204",
    remainingSec: 4,
    progress: 4 / 30,
  },
  {
    id: "acc-aws",
    issuer: "AWS IAM",
    account: "prod-admin",
    type: "totp",
    algorithm: "SHA256",
    digits: 6,
    period: 30,
    counter: 0,
    pinned: false,
    tags: ["Cloud"],
    color: "#f59e0b",
    order: 2,
    createdAt: NOW_MS - 86_400_000 * 9,
    lastUsedAt: null,
    code: "317648",
    nextCode: "620194",
    remainingSec: 18,
    progress: 18 / 30,
  },
  {
    id: "acc-steam",
    issuer: "Steam",
    account: "player_one",
    type: "steam",
    algorithm: "SHA1",
    digits: 5,
    period: 30,
    counter: 0,
    pinned: false,
    tags: ["Games"],
    color: "#3b82f6",
    order: 3,
    createdAt: NOW_MS - 86_400_000 * 7,
    lastUsedAt: null,
    code: "K7M4P",
    nextCode: "Q9R2V",
    remainingSec: 18,
    progress: 18 / 30,
  },
  {
    id: "acc-npm",
    issuer: "npm",
    account: "release-bot",
    type: "totp",
    algorithm: "SHA1",
    digits: 6,
    period: 30,
    counter: 0,
    pinned: false,
    tags: ["Dev"],
    color: "#ef4444",
    order: 4,
    createdAt: NOW_MS - 86_400_000 * 5,
    lastUsedAt: null,
    code: "652089",
    nextCode: "148932",
    remainingSec: 18,
    progress: 18 / 30,
  },
  {
    id: "acc-hardware",
    issuer: "YubiKey",
    account: "backup-slot",
    type: "hotp",
    algorithm: "SHA1",
    digits: 6,
    period: 0,
    counter: 14,
    pinned: false,
    tags: ["Hardware"],
    color: "#10b981",
    order: 5,
    createdAt: NOW_MS - 86_400_000 * 3,
    lastUsedAt: null,
    code: "839412",
    nextCode: null,
    remainingSec: 0,
    progress: 1,
  },
];

let currentState: AuthPluginState = {
  config: {
    ...DEFAULT_CONFIG,
    lockEnabled: true,
    lockTimeoutMin: 15,
    barEnabled: true,
    barPinnedId: "acc-github",
  },
  lock: {
    hasPasscode: true,
    lockEnabled: true,
    locked: false,
    unlockedUntil: NOW_MS + 15 * 60_000,
    remainingLockSec: 15 * 60,
    biometricAvailable: false,
    biometricLabel: null,
    failedAttempts: 0,
    cooldownUntil: null,
  },
  accounts: SAMPLE_ACCOUNTS,
  nowMs: NOW_MS,
  vaultError: null,
};

function lockedView(state: AuthPluginState): AuthPluginState {
  if (!state.lock.locked) return state;
  return {
    ...state,
    accounts: state.accounts.map((acc) => ({ ...acc, code: null, nextCode: null })),
  };
}

export default {
  now: NOW_MS,
  host: {
    calls: {
      [METHODS.getState]: () => lockedView(currentState),
      [METHODS.copyCode]: (params: { id?: string }) => {
        const acc = currentState.accounts.find((a) => a.id === params?.id);
        return { ok: Boolean(acc), code: acc?.code ?? undefined, action: "copy" };
      },
      [METHODS.pasteCode]: (params: { id?: string }) => {
        const acc = currentState.accounts.find((a) => a.id === params?.id);
        return { ok: Boolean(acc), code: acc?.code ?? undefined, action: "paste" };
      },
      [METHODS.lockNow]: (_params: unknown, demo: SampleDemo) => {
        currentState = {
          ...currentState,
          lock: { ...currentState.lock, locked: true, unlockedUntil: null, remainingLockSec: null },
        };
        const out = lockedView(currentState);
        demo.publish(TOPICS.state, out);
        return out;
      },
      [METHODS.unlock]: (_params: unknown, demo: SampleDemo) => {
        currentState = {
          ...currentState,
          lock: {
            ...currentState.lock,
            locked: false,
            unlockedUntil: Date.now() + 15 * 60_000,
            remainingLockSec: 15 * 60,
          },
        };
        demo.publish(TOPICS.state, currentState);
        return { ok: true, state: currentState };
      },
      [METHODS.updateConfig]: (patch: Partial<AuthPluginState["config"]>, demo: SampleDemo) => {
        currentState = { ...currentState, config: { ...currentState.config, ...(patch ?? {}) } };
        demo.publish(TOPICS.state, currentState);
        return currentState;
      },
      [METHODS.stepHotp]: (params: { id?: string }, demo: SampleDemo) => {
        currentState = {
          ...currentState,
          accounts: currentState.accounts.map((acc) =>
            acc.id === params?.id ? { ...acc, counter: acc.counter + 1, code: "294751" } : acc,
          ),
        };
        demo.publish(TOPICS.state, currentState);
        return currentState;
      },
      [METHODS.retryVault]: () => currentState,
      [METHODS.updateAccount]: (params: { id?: string; issuer?: string; account?: string; pinned?: boolean; tags?: string[]; color?: string }, demo: SampleDemo) => {
        currentState = {
          ...currentState,
          accounts: currentState.accounts.map((acc) =>
            acc.id === params?.id
              ? {
                  ...acc,
                  issuer: params.issuer ?? acc.issuer,
                  account: params.account ?? acc.account,
                  pinned: params.pinned ?? acc.pinned,
                  tags: params.tags ?? acc.tags,
                  color: params.color ?? acc.color,
                }
              : acc,
          ),
        };
        demo.publish(TOPICS.state, currentState);
        return currentState;
      },
      [METHODS.deleteAccount]: (params: { id?: string }, demo: SampleDemo) => {
        currentState = {
          ...currentState,
          accounts: currentState.accounts.filter((acc) => acc.id !== params?.id),
        };
        demo.publish(TOPICS.state, currentState);
        return currentState;
      },
    },
    events: [{ topic: TOPICS.state, data: currentState }],
  },
  shots: [
    { slot: "island.page/v1", file: "page.png" },
    { slot: "island.collapsed/v1", file: "bar.png" },
  ],
} satisfies ShotsSample;
