import type { Context } from "fuyu-plugin";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import {
  DEFAULT_CONFIG,
  METHODS,
  TOPICS,
  type ChartRange,
  type CryptoPluginConfig,
  type CryptoPluginState,
  type CryptoTickUpdate,
  type ExchangeId,
  type PairSearchResult,
} from "./protocol.ts";

const INITIAL_STATE: CryptoPluginState = {
  config: DEFAULT_CONFIG,
  quotes: {},
  selectedId: DEFAULT_CONFIG.watchlist[0]?.id ?? null,
  chartRange: "24h",
  chart: null,
  chartLoading: false,
  wsStatus: { gate: "disabled", binance: "disabled", okx: "disabled" },
  exchangeRate: { rate: 7.25, source: "fallback", fetchedAt: 0 },
  recentAlerts: [],
  barIndex: 0,
  refreshing: false,
  lastSyncAt: null,
  error: null,
  updatedAt: 0,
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

function applyTickUpdate(prev: CryptoPluginState, tick: CryptoTickUpdate): CryptoPluginState {
  if (tick.updatedAt < prev.updatedAt) return prev;
  let nextChart = prev.chart;
  if (nextChart && nextChart.points.length > 0) {
    const activeQ = tick.quotes[nextChart.id];
    if (activeQ) {
      const tail = nextChart.points[nextChart.points.length - 1];
      if (tail.close !== activeQ.price) {
        const points = nextChart.points.slice();
        points[points.length - 1] = {
          ...tail,
          close: activeQ.price,
          high: Math.max(tail.high, activeQ.price),
          low: Math.min(tail.low, activeQ.price),
        };
        nextChart = { ...nextChart, points };
      }
    }
  }
  return {
    ...prev,
    quotes: tick.quotes,
    barIndex: tick.barIndex,
    wsStatus: tick.wsStatus,
    lastSyncAt: tick.lastSyncAt,
    error: tick.error,
    chart: nextChart,
    updatedAt: tick.updatedAt,
  };
}

interface SharedStore {
  state: CryptoPluginState;
  error: string | null;
  listeners: Set<() => void>;
  started: boolean;
  offState?: () => void;
  offTicks?: () => void;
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

function acceptFullState(store: SharedStore, payload: unknown): void {
  if (!payload || typeof payload !== "object") return;
  const next = payload as CryptoPluginState;
  if (next.updatedAt < store.state.updatedAt && store.state.updatedAt > 0) return;
  store.state = next;
  store.error = null;
  notifyStore(store);
}

function ensureStoreSubscribed(ctx: Context, store: SharedStore): void {
  if (store.started) return;
  const host = getHost(ctx);
  if (!host) return;
  store.started = true;

  store.offState = host.on?.(TOPICS.state, (payload) => {
    acceptFullState(store, payload);
  });
  store.offTicks = host.on?.(TOPICS.ticks, (payload) => {
    if (!payload || typeof payload !== "object") return;
    const next = applyTickUpdate(store.state, payload as CryptoTickUpdate);
    if (next !== store.state) {
      store.state = next;
      notifyStore(store);
    }
  });

  if (host.call) {
    void host
      .call<CryptoPluginState>(METHODS.getState)
      .then((res) => acceptFullState(store, res))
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
  store.offTicks?.();
  store.offState = undefined;
  store.offTicks = undefined;
}

/**
 * Lightweight primitive selector hook (e.g. for the always-mounted collapsed bar).
 * Only triggers a React re-render when the selected primitive string actually changes.
 */
export function useCryptoSelected<T>(ctx: Context, selector: (state: CryptoPluginState) => T): T {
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

/**
 * Shared window-scoped subscription hook.
 * Always keys effects on stable `ctx` (never on `ctx.host`, which is a getter
 * that may return a fresh frozen wrapper on each access in Fuyu).
 */
export function useCrypto(ctx: Context) {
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
    async <T = CryptoPluginState,>(method: string, params?: unknown): Promise<T | null> => {
      const host = getHost(ctx);
      if (!host?.call) return null;
      try {
        const res = await host.call<T>(method, params);
        store.error = null;
        if (
          res &&
          typeof res === "object" &&
          "config" in (res as Record<string, unknown>) &&
          "quotes" in (res as Record<string, unknown>)
        ) {
          acceptFullState(store, res);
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

  const refresh = useCallback(() => {
    void invoke(METHODS.refresh);
  }, [invoke]);

  const selectCoin = useCallback(
    (id: string) => {
      void invoke(METHODS.selectCoin, { id });
    },
    [invoke],
  );

  const setChartRange = useCallback(
    (range: ChartRange) => {
      void invoke(METHODS.setChartRange, { range });
    },
    [invoke],
  );

  const updateConfig = useCallback(
    (patch: Partial<CryptoPluginConfig>) => invoke<CryptoPluginState>(METHODS.updateConfig, patch),
    [invoke],
  );

  const searchPairs = useCallback(
    async (query: string, exchange: ExchangeId | "all"): Promise<PairSearchResult[]> => {
      const res = await invoke<PairSearchResult[]>(METHODS.searchPairs, { query, exchange });
      return Array.isArray(res) ? res : [];
    },
    [invoke],
  );

  const sendTestAlert = useCallback(
    () => invoke<{ shown: boolean }>(METHODS.sendTestAlert),
    [invoke],
  );

  const clearRecentAlerts = useCallback(() => {
    void invoke(METHODS.clearRecentAlerts);
  }, [invoke]);

  return {
    state: store.state,
    error: store.error,
    refresh,
    selectCoin,
    setChartRange,
    updateConfig,
    searchPairs,
    sendTestAlert,
    clearRecentAlerts,
  };
}
