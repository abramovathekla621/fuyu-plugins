/// <reference types="node" />
import { existsSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { formatSenderDisplay } from "./format.ts";
import type { MailAccountSummary, MailItem } from "./protocol.ts";

export interface MailReadSnapshot {
  accounts: MailAccountSummary[];
  messages: MailItem[];
  unreadTotal: number;
  changed: boolean;
}

export class MailAccessDeniedError extends Error {
  readonly isFuyuRestricted: boolean;

  constructor(message: string, isFuyuRestricted: boolean) {
    super(message);
    this.name = "MailAccessDeniedError";
    this.isFuyuRestricted = isFuyuRestricted;
  }
}

function classifyAccessError(error: unknown): MailAccessDeniedError | null {
  if (!error || typeof error !== "object") return null;
  const code = String((error as { code?: unknown }).code ?? "");
  const message = error instanceof Error ? error.message : String(error);
  if (code === "ERR_ACCESS_DENIED" || /restricted/i.test(message)) {
    return new MailAccessDeniedError(message, true);
  }
  if (
    code === "EPERM" ||
    code === "EACCES" ||
    /operation not permitted|permission denied|unable to open database/i.test(message)
  ) {
    return new MailAccessDeniedError(message, false);
  }
  return null;
}

function statFingerprint(filePath: string): string | null {
  try {
    const main = statSync(filePath);
    if (!main.isFile()) return null;
    let walSig = "0:0";
    try {
      const wal = statSync(`${filePath}-wal`);
      if (wal.isFile()) walSig = `${Math.trunc(wal.mtimeMs)}:${wal.size}`;
    } catch {
      // No WAL file
    }
    return `${Math.trunc(main.mtimeMs)}:${main.size}|${walSig}`;
  } catch (error) {
    const denied = classifyAccessError(error);
    if (denied) throw denied;
    return null;
  }
}

export function findEnvelopeIndexPath(homeDir?: string): string | null {
  // Reading ~/Library/Mail/V*/MailData/Envelope Index is the read-only source of Apple Mail state.
  const home = homeDir ?? homedir();
  const mailRoot = join(home, "Library", "Mail");
  let entries: string[];
  try {
    if (!existsSync(mailRoot)) return null;
    entries = readdirSync(mailRoot);
  } catch (error) {
    const denied = classifyAccessError(error);
    if (denied) throw denied;
    return null;
  }

  const versions = entries
    .map((name) => {
      const match = /^V(\d+)$/i.exec(name);
      return match ? { name, num: Number(match[1]) } : null;
    })
    .filter((v): v is { name: string; num: number } => v !== null)
    .sort((a, b) => b.num - a.num);

  for (const ver of versions) {
    const candidate = join(mailRoot, ver.name, "MailData", "Envelope Index");
    try {
      if (existsSync(candidate)) return candidate;
    } catch (error) {
      const denied = classifyAccessError(error);
      if (denied) throw denied;
    }
  }
  return null;
}

export function parseMailboxUrl(url: string): {
  protocol: string;
  accountKey: string;
  folderPath: string;
  isInbox: boolean;
} | null {
  const match = /^([a-z0-9+.-]+):\/\/([^/]+)\/(.+)$/i.exec(url.trim());
  if (!match) return null;
  const protocol = match[1].toLowerCase();
  const accountKey = decodeSafe(match[2]).trim();
  const folderPath = decodeSafe(match[3]).replace(/^\/+|\/+$/g, "");
  const segments = folderPath.split("/").map((s) => s.trim().toLowerCase());
  const last = segments[segments.length - 1] ?? "";
  const excluded = segments.some(
    (s) =>
      s.includes("trash") ||
      s.includes("junk") ||
      s.includes("spam") ||
      s.includes("deleted") ||
      s.includes("draft") ||
      s.includes("sent") ||
      s.includes("垃圾") ||
      s.includes("广告") ||
      s.includes("废纸篓") ||
      s.includes("已删除") ||
      s.includes("草稿"),
  );
  const isInbox = !excluded && (last === "inbox" || last === "收件箱");
  return { protocol, accountKey, folderPath, isInbox };
}

function decodeSafe(input: string): string {
  try {
    return decodeURIComponent(input);
  } catch {
    return input;
  }
}

function openReadOnly(dbPath: string): DatabaseSync {
  try {
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      db.exec("PRAGMA busy_timeout = 1500;");
    } catch {
      // Ignore if pragma unsupported on read-only handle
    }
    return db;
  } catch (error) {
    const denied = classifyAccessError(error);
    if (denied) throw denied;
    throw error;
  }
}

export function loadAccountNameMap(homeDir?: string): Map<string, string> {
  const map = new Map<string, string>();
  const home = homeDir ?? homedir();
  const accountsDb = join(home, "Library", "Accounts", "Accounts4.sqlite");
  let db: DatabaseSync;
  try {
    if (!existsSync(accountsDb)) return map;
    db = openReadOnly(accountsDb);
  } catch {
    return map;
  }

  try {
    const rows = db
      .prepare(
        `SELECT Z_PK, ZIDENTIFIER, ZACCOUNTDESCRIPTION, ZUSERNAME, ZPARENTACCOUNT
         FROM ZACCOUNT`,
      )
      .all() as Array<{
      Z_PK?: unknown;
      ZIDENTIFIER?: unknown;
      ZACCOUNTDESCRIPTION?: unknown;
      ZUSERNAME?: unknown;
      ZPARENTACCOUNT?: unknown;
    }>;

    const byPk = new Map<
      number,
      { id: string; desc: string; user: string; parentPk: number | null }
    >();
    for (const row of rows) {
      const pk = Number(row.Z_PK);
      if (!Number.isFinite(pk)) continue;
      byPk.set(pk, {
        id: typeof row.ZIDENTIFIER === "string" ? row.ZIDENTIFIER.trim() : "",
        desc: typeof row.ZACCOUNTDESCRIPTION === "string" ? row.ZACCOUNTDESCRIPTION.trim() : "",
        user: typeof row.ZUSERNAME === "string" ? row.ZUSERNAME.trim() : "",
        parentPk:
          typeof row.ZPARENTACCOUNT === "number" && Number.isFinite(row.ZPARENTACCOUNT)
            ? row.ZPARENTACCOUNT
            : null,
      });
    }

    for (const entry of byPk.values()) {
      if (!entry.id) continue;
      const parent = entry.parentPk !== null ? byPk.get(entry.parentPk) : undefined;
      const label =
        entry.desc || parent?.desc || entry.user || parent?.user || "";
      if (label) {
        map.set(entry.id.toLowerCase(), label);
      }
    }
  } catch {
    // Non-fatal: fallback to account UUID / address label
  } finally {
    db.close();
  }
  return map;
}

function cleanSubject(prefix: unknown, body: unknown): string {
  const p = typeof prefix === "string" ? prefix.trim() : "";
  const b = typeof body === "string" ? body.trim() : "";
  if (p && b) return b.toLowerCase().startsWith(p.toLowerCase()) ? b : `${p} ${b}`;
  return b || p || "";
}

function cleanSummary(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/\s+/g, " ").trim().slice(0, 180);
}

function cleanMessageIdHeader(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.trim().replace(/^<+|>+$/g, "");
  return cleaned.length > 0 ? cleaned : null;
}

export class AppleMailSqliteReader {
  private lastFingerprint = "";
  private lastCacheKey = "";
  private lastResult: MailReadSnapshot | null = null;
  private accountNames = new Map<string, string>();
  private accountNamesLoadedAt = 0;

  clearCache(): void {
    this.lastFingerprint = "";
    this.lastCacheKey = "";
    this.lastResult = null;
  }

  read(options: {
    homeDir?: string;
    envelopePath?: string;
    maxMessages: number;
    mutedAccountIds: readonly string[];
    force?: boolean;
  }): MailReadSnapshot {
    const dbPath = options.envelopePath ?? findEnvelopeIndexPath(options.homeDir);
    if (!dbPath) {
      return { accounts: [], messages: [], unreadTotal: 0, changed: false };
    }

    const fp = statFingerprint(dbPath);
    if (!fp) {
      return { accounts: [], messages: [], unreadTotal: 0, changed: false };
    }

    const mutedKey = [...options.mutedAccountIds].sort().join(",");
    const cacheKey = `${dbPath}|${options.maxMessages}|${mutedKey}`;
    if (!options.force && this.lastResult && this.lastFingerprint === fp && this.lastCacheKey === cacheKey) {
      return { ...this.lastResult, changed: false };
    }

    if (Date.now() - this.accountNamesLoadedAt > 5 * 60_000 || this.accountNames.size === 0) {
      this.accountNames = loadAccountNameMap(options.homeDir);
      this.accountNamesLoadedAt = Date.now();
    }

    const mutedSet = new Set(options.mutedAccountIds);
    const db = openReadOnly(dbPath);

    try {
      const mailboxRows = db
        .prepare("SELECT ROWID, url, unread_count FROM mailboxes")
        .all() as Array<{ ROWID?: unknown; url?: unknown; unread_count?: unknown }>;

      const inboxById = new Map<number, { accountId: string; accountName: string }>();
      const accountMap = new Map<string, MailAccountSummary>();

      for (const row of mailboxRows) {
        const mbId = Number(row.ROWID);
        const url = typeof row.url === "string" ? row.url : "";
        if (!Number.isFinite(mbId) || !url) continue;
        const parsed = parseMailboxUrl(url);
        if (!parsed || !parsed.isInbox) continue;

        const accountId = parsed.accountKey.toLowerCase();
        const friendly =
          this.accountNames.get(accountId) ??
          (parsed.accountKey.includes("@")
            ? parsed.accountKey
            : `${parsed.protocol.toUpperCase()} ${parsed.accountKey.slice(0, 8)}`);

        inboxById.set(mbId, { accountId, accountName: friendly });
        if (!accountMap.has(accountId)) {
          accountMap.set(accountId, { id: accountId, name: friendly, unreadCount: 0 });
        }
      }

      if (inboxById.size === 0) {
        const empty: MailReadSnapshot = { accounts: [], messages: [], unreadTotal: 0, changed: true };
        this.lastFingerprint = fp;
        this.lastCacheKey = cacheKey;
        this.lastResult = empty;
        return empty;
      }

      const inboxIds = [...inboxById.keys()];
      const placeholders = inboxIds.map(() => "?").join(",");

      // Exact per-mailbox unread counts directly from messages table (read = 0 AND deleted = 0).
      const countRows = db
        .prepare(
          `SELECT mailbox, COUNT(*) AS cnt
           FROM messages
           WHERE read = 0 AND deleted = 0 AND mailbox IN (${placeholders})
           GROUP BY mailbox`,
        )
        .all(...inboxIds) as Array<{ mailbox?: unknown; cnt?: unknown }>;

      let unreadTotal = 0;
      for (const row of countRows) {
        const mbId = Number(row.mailbox);
        const cnt = Number(row.cnt ?? 0);
        const info = inboxById.get(mbId);
        if (!info || !Number.isFinite(cnt) || cnt <= 0) continue;
        const acc = accountMap.get(info.accountId);
        if (acc) acc.unreadCount += cnt;
        if (!mutedSet.has(info.accountId)) {
          unreadTotal += cnt;
        }
      }

      const activeInboxIds = inboxIds.filter((id) => {
        const info = inboxById.get(id);
        return info ? !mutedSet.has(info.accountId) : false;
      });

      const messages: MailItem[] = [];
      if (activeInboxIds.length > 0 && unreadTotal > 0) {
        const activePlaceholders = activeInboxIds.map(() => "?").join(",");
        const tableInfo = db
          .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
          .all() as Array<{ name?: unknown }>;
        const tableNames = new Set(
          tableInfo.map((r) => (typeof r.name === "string" ? r.name : "")),
        );
        const hasGlobalData = tableNames.has("message_global_data");
        const hasSummaries = tableNames.has("summaries");

        const query = `
          SELECT m.ROWID AS row_id,
                 m.mailbox AS mailbox_id,
                 m.date_received AS date_received,
                 m.flagged AS flagged,
                 m.subject_prefix AS subject_prefix,
                 s.subject AS subject_text,
                 a.address AS sender_address,
                 a.comment AS sender_name,
                 ${hasSummaries ? "sm.summary" : "NULL"} AS summary_text,
                 ${hasGlobalData ? "mgd.message_id_header" : "NULL"} AS message_id_header
          FROM messages m
          LEFT JOIN subjects s ON m.subject = s.ROWID
          LEFT JOIN addresses a ON m.sender = a.ROWID
          ${hasSummaries ? "LEFT JOIN summaries sm ON m.summary = sm.ROWID" : ""}
          ${hasGlobalData ? "LEFT JOIN message_global_data mgd ON m.global_message_id = mgd.ROWID" : ""}
          WHERE m.read = 0 AND m.deleted = 0 AND m.mailbox IN (${activePlaceholders})
          ORDER BY m.date_received DESC, m.ROWID DESC
          LIMIT ?
        `;

        const msgRows = db
          .prepare(query)
          .all(...activeInboxIds, options.maxMessages) as Array<Record<string, unknown>>;

        for (const row of msgRows) {
          const rowId = Number(row.row_id);
          const mbId = Number(row.mailbox_id);
          const info = inboxById.get(mbId);
          if (!Number.isFinite(rowId) || !info) continue;

          const senderAddress = typeof row.sender_address === "string" ? row.sender_address.trim() : "";
          const senderName = formatSenderDisplay(
            typeof row.sender_name === "string" ? row.sender_name : "",
            senderAddress,
          );
          const receivedAt = Number(row.date_received ?? 0);

          messages.push({
            uid: `mail:${rowId}`,
            rowId,
            messageIdHeader: cleanMessageIdHeader(row.message_id_header),
            accountId: info.accountId,
            accountName: info.accountName,
            senderName,
            senderAddress,
            subject: cleanSubject(row.subject_prefix, row.subject_text),
            summary: cleanSummary(row.summary_text),
            receivedAt: Number.isFinite(receivedAt) ? Math.floor(receivedAt) : 0,
            flagged: Number(row.flagged ?? 0) === 1,
          });
        }
      }

      const accounts = [...accountMap.values()].sort(
        (a, b) => b.unreadCount - a.unreadCount || a.name.localeCompare(b.name),
      );

      const snapshot: MailReadSnapshot = {
        accounts,
        messages,
        unreadTotal,
        changed: true,
      };
      this.lastFingerprint = fp;
      this.lastCacheKey = cacheKey;
      this.lastResult = snapshot;
      return snapshot;
    } finally {
      db.close();
    }
  }
}
