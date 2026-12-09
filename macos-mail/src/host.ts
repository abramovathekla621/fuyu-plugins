/// <reference types="node" />
import type { Context } from "fuyu-plugin";
import { messagesV1 } from "fuyu-plugin/services";
import { bindLocale, currentLocale } from "./locale.ts";
import {
  isAutomationDenied,
  isMailAppRunning,
  markMailReadViaScript,
  openMailApp,
  openMailMessage,
  readAppleMailViaScript,
  type ExecFileLike,
} from "./mailScript.ts";
import {
  AppleMailSqliteReader,
  MailAccessDeniedError,
  type MailReadSnapshot,
} from "./mailSqlite.ts";
import {
  METHODS,
  TOPICS,
  type MailAccountSummary,
  type MailActiveBackend,
  type MailItem,
  type MailPluginConfig,
  type MailPluginState,
  type MailProblem,
} from "./protocol.ts";
import { loadConfig, normalizeConfig, saveConfig } from "./store.ts";
import { textFor } from "./text.ts";

export const name = "@abramovathekla621/macos-mail";
export const inject = {
  clients: null,
  commands: null,
  "messages/v1": null,
  locale: { required: false },
  mcp: { required: false },
};

interface OptionalMembers {
  mcp?: {
    tool?: (
      toolName: string,
      meta: {
        title?: { "zh-CN": string; en: string };
        description: string;
        inputSchema?: Record<string, unknown> & { type: "object" };
        readOnly?: boolean;
      },
      handler: (args: Record<string, unknown>) => unknown,
    ) => () => void;
  };
}

export interface HostTestDeps {
  platform?: string;
  exec?: ExecFileLike;
  homeDir?: string;
  envelopePath?: string;
}

function stateSignature(
  backend: MailActiveBackend,
  unreadTotal: number,
  accounts: readonly MailAccountSummary[],
  messages: readonly MailItem[],
  problem: MailProblem | null,
): string {
  return [
    backend,
    unreadTotal,
    accounts.map((a) => `${a.id}:${a.unreadCount}`).join(","),
    messages.map((m) => `${m.uid}:${m.receivedAt}:${m.flagged ? 1 : 0}`).join(","),
    problem ? `${problem.kind}:${problem.message}` : "ok",
  ].join("|");
}

export function apply(ctx: Context, deps: HostTestDeps = {}) {
  bindLocale(ctx);
  const opt = ctx as unknown as OptionalMembers;
  const messagesService = ctx.services.get(messagesV1);
  const platform = deps.platform ?? process.platform;
  const sqliteReader = new AppleMailSqliteReader();

  let config: MailPluginConfig = loadConfig(ctx.dataDir);
  let backend: MailActiveBackend = "none";
  let mailRunning = false;
  let unreadTotal = 0;
  let accounts: MailAccountSummary[] = [];
  let messages: MailItem[] = [];
  let loading = false;
  let pendingPoll: { force: boolean; alwaysPublish: boolean } | null = null;
  let problem: MailProblem | null = null;
  let checkedAt: number | null = null;
  let checkDurationMs = 0;
  let disposed = false;
  let baselineReady = false;
  let lastSig = "";
  let lastNotifiedItem: MailItem | null = null;
  const seenUids = new Set<string>();
  let stopTimer: (() => Promise<void>) | null = null;

  const snapshot = (): MailPluginState => ({
    config,
    backend,
    mailRunning,
    unreadTotal,
    accounts,
    messages,
    loading,
    problem,
    checkedAt,
    checkDurationMs,
    updatedAt: Date.now(),
  });

  const publish = () => {
    if (disposed) return;
    try {
      ctx.clients.publish(TOPICS.state, snapshot());
    } catch {
      // Ignore while shutting down
    }
  };

  function rememberSeen(items: readonly MailItem[]): void {
    for (const item of items) seenUids.add(item.uid);
    if (seenUids.size > 600) {
      const active = new Set(items.map((item) => item.uid));
      for (const uid of [...seenUids]) {
        if (!active.has(uid)) seenUids.delete(uid);
        if (seenUids.size <= 300) break;
      }
    }
  }

  async function notifyArrivals(newItems: readonly MailItem[]): Promise<void> {
    if (!config.notifyNewMail || newItems.length === 0) return;
    const copy = textFor(currentLocale());
    const latest = newItems[0];
    lastNotifiedItem = latest;
    const durationMs = config.notifyDurationSec * 1000;

    try {
      if (newItems.length === 1) {
        const subject = latest.subject || copy.noSubject;
        const body = latest.summary ? `${subject} — ${latest.summary}` : subject;
        await messagesService.notify({
          source: name,
          pluginId: name,
          title: copy.noticeTitle(latest.senderName, latest.accountName),
          body,
          receivedAt: latest.receivedAt ? latest.receivedAt * 1000 : Date.now(),
          durationMs,
          actions: [copy.noticeOpenAction, copy.noticeReadAction],
        });
      } else {
        const subject = latest.subject || copy.noSubject;
        await messagesService.notify({
          source: name,
          pluginId: name,
          title: copy.noticeBatchTitle(newItems.length),
          body: `${latest.senderName}: ${subject}`,
          receivedAt: Date.now(),
          durationMs,
          actions: [copy.noticeOpenAction],
        });
      }
    } catch {
      // Notification refusal or island closed is non-fatal
    }
  }

  async function pollOnce(force = false, alwaysPublish = false): Promise<MailPluginState> {
    if (disposed) return snapshot();
    if (loading) {
      if (force || alwaysPublish) {
        pendingPoll = {
          force: Boolean(pendingPoll?.force || force),
          alwaysPublish: Boolean(pendingPoll?.alwaysPublish || alwaysPublish),
        };
      }
      return snapshot();
    }
    if (platform !== "darwin") {
      problem = { kind: "unsupported_os", message: textFor(currentLocale()).unsupportedDesc };
      backend = "none";
      publish();
      return snapshot();
    }

    loading = true;
    if (alwaysPublish) publish();
    const startedMs = Date.now();

    let result: MailReadSnapshot | null = null;
    let nextBackend: MailActiveBackend = "none";
    let nextProblem: MailProblem | null = null;
    let fdaDenied = false;

    try {
      const trySqlite = config.sourceMode === "auto" || config.sourceMode === "sqlite";
      const tryScript = config.sourceMode === "auto" || config.sourceMode === "applescript";

      if (trySqlite) {
        try {
          result = sqliteReader.read({
            homeDir: deps.homeDir,
            envelopePath: deps.envelopePath,
            maxMessages: config.maxMessages,
            mutedAccountIds: config.mutedAccountIds,
            force,
          });
          nextBackend = "sqlite";
        } catch (error) {
          if (error instanceof MailAccessDeniedError) {
            if (error.isFuyuRestricted) {
              nextProblem = { kind: "restricted", message: error.message };
            } else {
              fdaDenied = true;
              if (!tryScript) {
                nextProblem = {
                  kind: "permission_needed",
                  message: error.message,
                  needsFda: true,
                  needsAutomation: false,
                };
              }
            }
          } else if (!tryScript) {
            nextProblem = {
              kind: "read_error",
              message: error instanceof Error ? error.message : String(error),
            };
          }
        }
      }

      if (!result && !nextProblem && tryScript) {
        mailRunning = await isMailAppRunning(deps.exec);
        if (!mailRunning) {
          nextProblem = {
            kind: "mail_not_running",
            message: textFor(currentLocale()).mailNotRunningDesc,
          };
        } else {
          try {
            result = await readAppleMailViaScript({
              maxMessages: config.maxMessages,
              mutedAccountIds: config.mutedAccountIds,
              exec: deps.exec,
            });
            nextBackend = "applescript";
          } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            if (/ERR_ACCESS_DENIED|restricted/i.test(msg)) {
              nextProblem = { kind: "restricted", message: msg };
            } else if (isAutomationDenied(error)) {
              nextProblem = {
                kind: "permission_needed",
                message: msg,
                needsFda: fdaDenied,
                needsAutomation: true,
              };
            } else {
              const hint = fdaDenied
                ? currentLocale() === "zh-CN"
                  ? "（建议在系统设置 → 完全磁盘访问权限中勾选 Fuyu 启用毫秒级 SQLite 直读）"
                  : " (Tip: grant Fuyu Full Disk Access for instant SQLite reading.)"
                : "";
              nextProblem = { kind: "read_error", message: `${msg}${hint}` };
            }
          }
        }
      }

      checkedAt = Math.floor(Date.now() / 1000);
      checkDurationMs = Math.max(0, Date.now() - startedMs);

      if (result) {
        const newlyArrived = baselineReady
          ? result.messages.filter((item) => !seenUids.has(item.uid))
          : [];
        rememberSeen(result.messages);
        baselineReady = true;

        backend = nextBackend;
        accounts = result.accounts;
        messages = result.messages;
        unreadTotal = result.unreadTotal;
        problem = null;

        const sig = stateSignature(backend, unreadTotal, accounts, messages, problem);
        const changed = sig !== lastSig;
        lastSig = sig;
        loading = false;
        if (alwaysPublish || changed) publish();
        if (newlyArrived.length > 0) {
          await notifyArrivals(newlyArrived);
        }
      } else {
        backend = "none";
        problem = nextProblem;
        const sig = stateSignature(backend, unreadTotal, accounts, messages, problem);
        const changed = sig !== lastSig;
        lastSig = sig;
        loading = false;
        if (alwaysPublish || changed) publish();
      }
    } finally {
      loading = false;
    }

    if (pendingPoll && !disposed) {
      const queued = pendingPoll;
      pendingPoll = null;
      return pollOnce(queued.force, queued.alwaysPublish);
    }

    return snapshot();
  }

  function syncSchedule(): void {
    if (stopTimer) {
      void stopTimer();
      stopTimer = null;
    }
    if (config.pollIntervalSec <= 0) return;
    stopTimer = ctx.setInterval(() => {
      void pollOnce(false, false);
    }, config.pollIntervalSec * 1000);
  }

  async function handleMarkRead(uid: string | undefined): Promise<MailPluginState> {
    const target = messages.find((item) => item.uid === uid) ?? lastNotifiedItem;
    if (!target) return snapshot();
    try {
      await markMailReadViaScript(target.rowId, target.messageIdHeader, deps.exec);
      // Optimistically remove from current unread list immediately, then verify via poll.
      messages = messages.filter((item) => item.uid !== target.uid);
      unreadTotal = Math.max(0, unreadTotal - 1);
      accounts = accounts.map((acc) =>
        acc.id === target.accountId
          ? { ...acc, unreadCount: Math.max(0, acc.unreadCount - 1) }
          : acc,
      );
      lastSig = stateSignature(backend, unreadTotal, accounts, messages, problem);
      publish();
      sqliteReader.clearCache();
      ctx.setTimeout(() => {
        void pollOnce(true, false);
      }, 1500);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (isAutomationDenied(error)) {
        problem = { kind: "permission_needed", message: msg, needsFda: false, needsAutomation: true };
        publish();
      }
    }
    return snapshot();
  }

  async function handleOpenMessage(uid: string | undefined): Promise<{ ok: boolean }> {
    const target = messages.find((item) => item.uid === uid) ?? lastNotifiedItem;
    try {
      await openMailMessage(target?.messageIdHeader ?? null, deps.exec);
      return { ok: true };
    } catch {
      return { ok: false };
    }
  }

  async function handleUpdateConfig(rawPatch: unknown): Promise<MailPluginState> {
    const prev = config;
    config = normalizeConfig(rawPatch, config);
    saveConfig(ctx.dataDir, config);

    if (config.pollIntervalSec !== prev.pollIntervalSec) {
      syncSchedule();
    }

    const queryChanged =
      config.sourceMode !== prev.sourceMode ||
      config.maxMessages !== prev.maxMessages ||
      JSON.stringify(config.mutedAccountIds) !== JSON.stringify(prev.mutedAccountIds);

    if (queryChanged) {
      sqliteReader.clearCache();
      return pollOnce(true, true);
    }

    publish();
    return snapshot();
  }

  async function handleSendTestNotice(): Promise<{ shown: boolean }> {
    const copy = textFor(currentLocale());
    try {
      const res = await messagesService.notify({
        source: name,
        pluginId: name,
        title: copy.testNoticeTitle,
        body: copy.testNoticeBody,
        durationMs: config.notifyDurationSec * 1000,
        actions: [copy.noticeOpenAction],
      });
      return { shown: Boolean(res?.shown) };
    } catch {
      return { shown: false };
    }
  }

  const offAction = messagesService.on("action", (event) => {
    if (event.pluginId !== name && event.source !== name) return;
    const copy = textFor(currentLocale());
    if (event.action === copy.noticeOpenAction || event.action === "Open" || event.action === "打开邮件") {
      void handleOpenMessage(lastNotifiedItem?.uid);
    } else if (
      event.action === copy.noticeReadAction ||
      event.action === "Mark read" ||
      event.action === "标为已读"
    ) {
      void handleMarkRead(lastNotifiedItem?.uid);
    }
  });

  ctx.effect(() => () => {
    disposed = true;
    offAction();
  });

  ctx.clients.handle(METHODS.getState, () => snapshot());
  ctx.clients.handle(METHODS.refresh, () => pollOnce(true, true));
  ctx.clients.handle(METHODS.openMessage, (params: unknown) => {
    const uid =
      params && typeof params === "object" && typeof (params as { uid?: unknown }).uid === "string"
        ? (params as { uid: string }).uid
        : undefined;
    return handleOpenMessage(uid);
  });
  ctx.clients.handle(METHODS.openMailApp, async () => {
    await openMailApp(deps.exec);
    return { ok: true };
  });
  ctx.clients.handle(METHODS.markRead, (params: unknown) => {
    const uid =
      params && typeof params === "object" && typeof (params as { uid?: unknown }).uid === "string"
        ? (params as { uid: string }).uid
        : undefined;
    return handleMarkRead(uid);
  });
  ctx.clients.handle(METHODS.sendTestNotice, () => handleSendTestNotice());
  ctx.clients.handle(METHODS.updateConfig, (params: unknown) => handleUpdateConfig(params));

  ctx.commands.register("refresh", () => pollOnce(true, true));
  ctx.commands.register("openMail", () => openMailApp(deps.exec));

  try {
    opt.mcp?.tool?.(
      "unread_mail",
      {
        title: { "zh-CN": "Apple Mail 未读邮件摘要", en: "Apple Mail unread summary" },
        description:
          "Read unread inbox count and latest unread email headers across all accounts in macOS Apple Mail.",
        inputSchema: {
          type: "object",
          properties: {
            limit: { type: "number", description: "Max unread items to return (default 10)." },
            refresh: { type: "boolean", description: "Check Mail index before answering (default true)." },
          },
        },
        readOnly: true,
      },
      async (args) => {
        if (args?.refresh !== false) await pollOnce(false, false);
        const limit =
          typeof args?.limit === "number" && Number.isFinite(args.limit)
            ? Math.min(50, Math.max(1, Math.round(args.limit)))
            : 10;
        return {
          backend,
          unreadTotal,
          accounts,
          messages: messages.slice(0, limit),
          checkedAt,
          problem,
        };
      },
    );
  } catch {
    // Restricted mode or Fuyu without MCP support
  }

  syncSchedule();
  void pollOnce(true, true);
}
