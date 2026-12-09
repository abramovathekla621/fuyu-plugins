/// <reference types="node" />
// eslint-disable-next-line fuyu/review-sensitive -- invokes macOS osascript/open to bridge Apple Mail
import { execFile } from "node:child_process";
import { buildMessageDeepLink, parseAppleScriptSender } from "./format.ts";
import type { MailAccountSummary, MailItem } from "./protocol.ts";
import type { MailReadSnapshot } from "./mailSqlite.ts";

export interface CommandOutput {
  stdout: string;
  stderr: string;
}

export type ExecFileLike = (
  file: string,
  args: string[],
  timeoutMs: number,
) => Promise<CommandOutput>;

export function sanitizeCommandError(
  err: Error & { code?: string | number; killed?: boolean; signal?: NodeJS.Signals | null },
  stderr: string | undefined,
  timeoutMs: number,
): Error & { code?: string | number } {
  const cleanStderr = stderr?.trim();
  let msg: string;
  if (cleanStderr) {
    msg = cleanStderr;
  } else if (err.killed || err.signal === "SIGTERM" || err.signal === "SIGKILL") {
    msg = `Apple Mail script timed out (${Math.round(timeoutMs / 1000)}s). Mail.app may be busy syncing or awaiting Automation permission.`;
  } else {
    const raw = err.message || String(err);
    // Never dump full inline JXA script bodies from Node's "Command failed: /usr/bin/osascript -e ..."
    msg = /^Command failed:/i.test(raw)
      ? raw.split(/\r?\n/)[0].slice(0, 140)
      : raw;
  }
  const wrapped = new Error(msg) as Error & { code?: string | number };
  wrapped.code = err.killed ? "ETIMEDOUT" : err.code;
  return wrapped;
}

export function defaultExecFile(file: string, args: string[], timeoutMs: number): Promise<CommandOutput> {
  return new Promise((resolve, reject) => {
    execFile(file, args, { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        reject(
          sanitizeCommandError(
            err as Error & { code?: string | number; killed?: boolean; signal?: NodeJS.Signals | null },
            stderr,
            timeoutMs,
          ),
        );
        return;
      }
      resolve({ stdout: stdout ?? "", stderr: stderr ?? "" });
    });
  });
}

export async function isMailAppRunning(exec: ExecFileLike = defaultExecFile): Promise<boolean> {
  try {
    await exec("/usr/bin/pgrep", ["-x", "Mail"], 2000);
    return true;
  } catch {
    return false;
  }
}

const READ_UNREAD_JXA = `
function run(argv) {
  var maxTotal = parseInt(argv[0] || "30", 10);
  var mail = Application("Mail");
  var accIds = mail.accounts.id();
  var accNames = mail.accounts.name();
  var accEnabled = mail.accounts.enabled();
  var accountSummaries = [];
  var accountsById = {};
  var enabledIndexes = [];

  for (var i = 0; i < accIds.length; i++) {
    if (!accEnabled[i]) continue;
    var accId = String(accIds[i]).toLowerCase();
    var accName = String(accNames[i] || accId);
    var summary = { id: accId, name: accName, unreadCount: 0 };
    accountSummaries.push(summary);
    accountsById[accId] = summary;
    enabledIndexes.push(i);
  }

  // Fast path: when unified inbox has 0 unread, return in ~0.2s without scanning any mailbox.
  var totalUnread = Number(mail.inbox.unreadCount() || 0);
  if (totalUnread <= 0) {
    return JSON.stringify({ accounts: accountSummaries, items: [] });
  }

  // Fetch exact per-account inbox unread counts via batch property access (no message scans).
  var accounts = mail.accounts();
  var accountedUnread = 0;
  for (var eIdx = 0; eIdx < enabledIndexes.length; eIdx++) {
    var acc = accounts[enabledIndexes[eIdx]];
    try {
      var idKey = String(accIds[enabledIndexes[eIdx]]).toLowerCase();
      var boxNames = acc.mailboxes.name();
      var boxUnreads = acc.mailboxes.unreadCount();
      for (var b = 0; b < boxNames.length; b++) {
        var bName = String(boxNames[b] || "").toLowerCase();
        if (bName === "inbox" || bName === "收件箱") {
          var u = Number(boxUnreads[b] || 0);
          if (accountsById[idKey]) {
            accountsById[idKey].unreadCount += u;
            accountedUnread += u;
          }
          break;
        }
      }
    } catch (e) {
      // Skip inaccessible account
    }
  }

  // Single materialized whose() query on unified Mail inbox (avoids 6x full-mailbox scans).
  var items = [];
  var msgs = mail.inbox.messages.whose({ readStatus: false })();
  var count = msgs.length;
  if (count > 0) {
    var pool = [];
    if (count <= 80) {
      for (var k = 0; k < count; k++) {
        var d = msgs[k].dateReceived();
        pool.push({ msg: msgs[k], ts: d ? Math.floor(d.getTime() / 1000) : 0 });
      }
      pool.sort(function(a, b) { return b.ts - a.ts; });
    } else {
      var d0 = msgs[0].dateReceived();
      var d1 = msgs[count - 1].dateReceived();
      var newestFirst = (d0 ? d0.getTime() : 0) >= (d1 ? d1.getTime() : 0);
      var scanLimit = Math.min(count, maxTotal * 2);
      for (var t = 0; t < scanLimit; t++) {
        var m = newestFirst ? msgs[t] : msgs[count - 1 - t];
        var md = m.dateReceived();
        pool.push({ msg: m, ts: md ? Math.floor(md.getTime() / 1000) : 0 });
      }
      pool.sort(function(a, b) { return b.ts - a.ts; });
    }

    var take = Math.min(pool.length, maxTotal);
    for (var j = 0; j < take; j++) {
      var mObj = pool[j].msg;
      var mAccId = "";
      var mAccName = "";
      try {
        var mAcc = mObj.mailbox().account();
        mAccId = String(mAcc.id()).toLowerCase();
        mAccName = String(mAcc.name() || mAccId);
      } catch (e) {
        // Fallback to empty account metadata
      }
      if (accountedUnread === 0 && mAccId && accountsById[mAccId]) {
        accountsById[mAccId].unreadCount += 1;
      }
      items.push({
        rowId: Number(mObj.id() || 0),
        messageIdHeader: mObj.messageId() ? String(mObj.messageId()) : null,
        accountId: mAccId,
        accountName: mAccName,
        rawSender: mObj.sender() ? String(mObj.sender()) : "",
        subject: mObj.subject() ? String(mObj.subject()) : "",
        receivedAt: pool[j].ts,
        flagged: Boolean(mObj.flaggedStatus())
      });
    }
  }

  return JSON.stringify({ accounts: accountSummaries, items: items });
}
`;

export async function readAppleMailViaScript(options: {
  maxMessages: number;
  mutedAccountIds: readonly string[];
  exec?: ExecFileLike;
}): Promise<MailReadSnapshot> {
  const exec = options.exec ?? defaultExecFile;
  const { stdout } = await exec(
    "/usr/bin/osascript",
    ["-l", "JavaScript", "-e", READ_UNREAD_JXA, "--", String(options.maxMessages)],
    25_000,
  );

  const parsed = JSON.parse(stdout.trim() || "{}") as {
    accounts?: Array<{ id?: string; name?: string; unreadCount?: number }>;
    items?: Array<{
      rowId?: number;
      messageIdHeader?: string | null;
      accountId?: string;
      accountName?: string;
      rawSender?: string;
      subject?: string;
      receivedAt?: number;
      flagged?: boolean;
    }>;
  };

  const mutedSet = new Set(options.mutedAccountIds);
  const accounts: MailAccountSummary[] = (parsed.accounts ?? [])
    .filter((a) => typeof a.id === "string" && a.id.length > 0)
    .map((a) => ({
      id: a.id!.toLowerCase(),
      name: a.name || a.id!,
      unreadCount: Number(a.unreadCount ?? 0),
    }))
    .sort((a, b) => b.unreadCount - a.unreadCount || a.name.localeCompare(b.name));

  let unreadTotal = 0;
  for (const acc of accounts) {
    if (!mutedSet.has(acc.id)) unreadTotal += acc.unreadCount;
  }

  const messages: MailItem[] = (parsed.items ?? [])
    .filter((item) => item.accountId && !mutedSet.has(item.accountId.toLowerCase()))
    .map((item) => {
      const { senderName, senderAddress } = parseAppleScriptSender(item.rawSender ?? "");
      const rowId = Number(item.rowId ?? 0);
      return {
        uid: `mail:${rowId}`,
        rowId,
        messageIdHeader: item.messageIdHeader ? item.messageIdHeader.replace(/^<+|>+$/g, "") : null,
        accountId: (item.accountId ?? "").toLowerCase(),
        accountName: item.accountName ?? "",
        senderName: senderName || senderAddress || "Unknown",
        senderAddress,
        subject: (item.subject ?? "").trim(),
        summary: "",
        receivedAt: Number(item.receivedAt ?? 0),
        flagged: Boolean(item.flagged),
      };
    })
    .sort((a, b) => b.receivedAt - a.receivedAt || b.rowId - a.rowId)
    .slice(0, options.maxMessages);

  return { accounts, messages, unreadTotal, changed: true };
}

export async function openMailMessage(
  messageIdHeader: string | null,
  exec: ExecFileLike = defaultExecFile,
): Promise<void> {
  const link = buildMessageDeepLink(messageIdHeader);
  if (link) {
    await exec("/usr/bin/open", [link], 4000);
    return;
  }
  await exec("/usr/bin/open", ["-a", "Mail"], 4000);
}

export async function openMailApp(exec: ExecFileLike = defaultExecFile): Promise<void> {
  await exec("/usr/bin/open", ["-a", "Mail"], 4000);
}

const MARK_READ_JXA = `
function run(argv) {
  var targetRowId = parseInt(argv[0] || "0", 10);
  var targetMsgId = String(argv[1] || "").replace(/^<+|>+$/g, "");
  var mail = Application("Mail");
  if (Number(mail.inbox.unreadCount() || 0) <= 0) return "not_found";
  var unreadMsgs = mail.inbox.messages.whose({ readStatus: false })();
  for (var m = 0; m < unreadMsgs.length; m++) {
    var msg = unreadMsgs[m];
    var idMatch = targetRowId > 0 && Number(msg.id()) === targetRowId;
    var hdr = String(msg.messageId() || "").replace(/^<+|>+$/g, "");
    var hdrMatch = targetMsgId.length > 0 && hdr === targetMsgId;
    if (idMatch || hdrMatch) {
      msg.readStatus = true;
      return "ok";
    }
  }
  return "not_found";
}
`;

export async function markMailReadViaScript(
  rowId: number,
  messageIdHeader: string | null,
  exec: ExecFileLike = defaultExecFile,
): Promise<boolean> {
  const { stdout } = await exec(
    "/usr/bin/osascript",
    ["-l", "JavaScript", "-e", MARK_READ_JXA, "--", String(rowId), messageIdHeader ?? ""],
    15_000,
  );
  return stdout.trim() === "ok";
}

export function isAutomationDenied(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error);
  return /-1743|not authorized to send apple events|not permitted/i.test(msg);
}
