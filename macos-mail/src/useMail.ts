import type { Context } from "fuyu-plugin";
import { useCallback, useEffect, useState } from "react";
import {
  DEFAULT_CONFIG,
  METHODS,
  TOPICS,
  type MailPluginConfig,
  type MailPluginState,
} from "./protocol.ts";

const INITIAL_STATE: MailPluginState = {
  config: DEFAULT_CONFIG,
  backend: "none",
  mailRunning: false,
  unreadTotal: 0,
  accounts: [],
  messages: [],
  loading: true,
  problem: null,
  checkedAt: null,
  checkDurationMs: 0,
  updatedAt: 0,
};

function errorText(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}

export function useMail(ctx: Context) {
  const [state, setState] = useState<MailPluginState>(INITIAL_STATE);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const accept = (next: MailPluginState | undefined) => {
      if (!next || typeof next !== "object") return;
      setState((curr) => (next.updatedAt >= curr.updatedAt ? next : curr));
    };
    const off = ctx.host.on(TOPICS.state, (payload) => accept(payload as MailPluginState));
    ctx.host
      .call<MailPluginState>(METHODS.getState)
      .then(accept, (reason: unknown) => setError(errorText(reason)));
    return () => {
      void off();
    };
  }, [ctx]);

  const refresh = useCallback(() => {
    setError(null);
    void ctx.host
      .call<MailPluginState>(METHODS.refresh)
      .then((next) => {
        if (next) setState((curr) => (next.updatedAt >= curr.updatedAt ? next : curr));
      })
      .catch((reason: unknown) => setError(errorText(reason)));
  }, [ctx]);

  const openMessage = useCallback(
    (uid: string) => {
      setError(null);
      void ctx.host.call(METHODS.openMessage, { uid }).catch((reason: unknown) => setError(errorText(reason)));
    },
    [ctx],
  );

  const openMailApp = useCallback(() => {
    setError(null);
    void ctx.host.call(METHODS.openMailApp).catch((reason: unknown) => setError(errorText(reason)));
  }, [ctx]);

  const markRead = useCallback(
    (uid: string) => {
      setError(null);
      void ctx.host
        .call<MailPluginState>(METHODS.markRead, { uid })
        .then((next) => {
          if (next) setState((curr) => (next.updatedAt >= curr.updatedAt ? next : curr));
        })
        .catch((reason: unknown) => setError(errorText(reason)));
    },
    [ctx],
  );

  const sendTestNotice = useCallback(() => {
    setError(null);
    return ctx.host
      .call<{ shown: boolean }>(METHODS.sendTestNotice)
      .catch((reason: unknown) => {
        setError(errorText(reason));
        return { shown: false };
      });
  }, [ctx]);

  const updateConfig = useCallback(
    (patch: Partial<MailPluginConfig>) => {
      setError(null);
      return ctx.host
        .call<MailPluginState>(METHODS.updateConfig, patch)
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

  return {
    state,
    error,
    refresh,
    openMessage,
    openMailApp,
    markRead,
    sendTestNotice,
    updateConfig,
  };
}
