import type { Context } from "fuyu-plugin";
import { useCallback, useEffect, useState } from "react";
import {
  DEFAULT_CONFIG,
  METHODS,
  TOPICS,
  type PluginConfig,
  type UsagePluginState,
} from "./protocol.ts";

const INITIAL_STATE: UsagePluginState = {
  config: DEFAULT_CONFIG,
  usage: null,
  pricing: {
    parserRevision: 5,
    prices: [],
    fetchedAt: 0,
    stale: true,
    source: "builtin",
    warning: null,
  },
  exchangeRate: {
    rate: 7.25,
    fetchedAt: 0,
    stale: true,
    source: "fallback",
    warning: null,
  },
  scanning: true,
  pricingRefreshing: false,
  problem: null,
  updatedAt: 0,
};

function errorText(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}

export function useUsage(ctx: Context) {
  const [state, setState] = useState<UsagePluginState>(INITIAL_STATE);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const accept = (next: UsagePluginState | undefined) => {
      if (!next || typeof next !== "object") return;
      setState((curr) => (next.updatedAt >= curr.updatedAt ? next : curr));
    };
    const off = ctx.host.on(TOPICS.state, (payload) => accept(payload as UsagePluginState));
    ctx.host
      .call<UsagePluginState>(METHODS.getState)
      .then(accept, (reason: unknown) => setError(errorText(reason)));
    return () => {
      void off();
    };
  }, [ctx]);

  const refreshUsage = useCallback(
    (forceFull = false) => {
      setError(null);
      void ctx.host
        .call<UsagePluginState>(METHODS.refreshUsage, { forceFull })
        .then((next) => {
          if (next) setState((curr) => (next.updatedAt >= curr.updatedAt ? next : curr));
        })
        .catch((reason: unknown) => setError(errorText(reason)));
    },
    [ctx],
  );

  const refreshPricing = useCallback(() => {
    setError(null);
    void ctx.host
      .call<UsagePluginState>(METHODS.refreshPricing)
      .then((next) => {
        if (next) setState((curr) => (next.updatedAt >= curr.updatedAt ? next : curr));
      })
      .catch((reason: unknown) => setError(errorText(reason)));
  }, [ctx]);

  const updateConfig = useCallback(
    (patch: Partial<PluginConfig>) => {
      setError(null);
      return ctx.host
        .call<UsagePluginState>(METHODS.updateConfig, patch)
        .then((next) => {
          if (next) setState((curr) => (next.updatedAt >= curr.updatedAt ? next : curr));
          return next;
        })
        .catch((reason: unknown) => {
          setError(errorText(reason));
          return undefined;
        });
    },
    [ctx],
  );

  return { state, error, refreshUsage, refreshPricing, updateConfig };
}
