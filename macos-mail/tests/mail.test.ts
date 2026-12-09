/// <reference types="node" />
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { assert, test } from "fuyu-plugin/testing";
import { buildMessageDeepLink, parseAppleScriptSender } from "../src/format.ts";
import { readAppleMailViaScript, sanitizeCommandError } from "../src/mailScript.ts";
import { AppleMailSqliteReader, parseMailboxUrl } from "../src/mailSqlite.ts";

test("parses mailbox URLs and filters out junk/spam/ads/sent folders", () => {
  assert.equal(parseMailboxUrl("imap://ACC-UUID-1/INBOX")?.isInbox, true);
  assert.equal(parseMailboxUrl("ews://ACC-UUID-2/%E6%94%B6%E4%BB%B6%E7%AE%B1")?.isInbox, true);
  assert.equal(parseMailboxUrl("imap://ACC-UUID-1/%E5%B9%BF%E5%91%8A%E9%82%AE%E4%BB%B6")?.isInbox, false);
  assert.equal(parseMailboxUrl("imap://ACC-UUID-1/%5BGmail%5D/%E5%9E%83%E5%9C%BE%E9%82%AE%E4%BB%B6")?.isInbox, false);
  assert.equal(parseMailboxUrl("imap://ACC-UUID-1/Sent")?.isInbox, false);
});

test("formats message:// deep links and parses AppleScript sender strings", () => {
  assert.equal(
    buildMessageDeepLink("<abc+123@example.com>"),
    "message://%3Cabc%2B123%40example.com%3E",
  );
  assert.deepEqual(parseAppleScriptSender('"Alice Wang" <alice@example.com>'), {
    senderName: "Alice Wang",
    senderAddress: "alice@example.com",
  });
});

test("reads unread inbox emails from synthetic Envelope Index with fingerprint caching and account muting", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "fuyu-mail-sqlite-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const envPath = join(dir, "Envelope Index");
  const db = new DatabaseSync(envPath);
  db.exec(`
    CREATE TABLE mailboxes (ROWID INTEGER PRIMARY KEY, url TEXT, unread_count INTEGER);
    CREATE TABLE subjects (ROWID INTEGER PRIMARY KEY, subject TEXT);
    CREATE TABLE addresses (ROWID INTEGER PRIMARY KEY, address TEXT, comment TEXT);
    CREATE TABLE summaries (ROWID INTEGER PRIMARY KEY, summary TEXT);
    CREATE TABLE message_global_data (ROWID INTEGER PRIMARY KEY, message_id_header TEXT);
    CREATE TABLE messages (
      ROWID INTEGER PRIMARY KEY,
      mailbox INTEGER,
      global_message_id INTEGER,
      subject INTEGER,
      subject_prefix TEXT,
      sender INTEGER,
      summary INTEGER,
      date_received INTEGER,
      read INTEGER,
      deleted INTEGER,
      flagged INTEGER
    );
  `);

  db.prepare("INSERT INTO mailboxes VALUES (1, ?, 2)").run("imap://work-acc/INBOX");
  db.prepare("INSERT INTO mailboxes VALUES (2, ?, 1)").run("imap://personal-acc/INBOX");
  db.prepare("INSERT INTO mailboxes VALUES (3, ?, 5)").run("imap://work-acc/%E5%B9%BF%E5%91%8A%E9%82%AE%E4%BB%B6");

  db.prepare("INSERT INTO subjects VALUES (10, 'Deploy complete')").run();
  db.prepare("INSERT INTO subjects VALUES (11, 'Weekend plan')").run();
  db.prepare("INSERT INTO subjects VALUES (12, 'Promo ad')").run();

  db.prepare("INSERT INTO addresses VALUES (20, 'ci@work.test', 'CI Bot')").run();
  db.prepare("INSERT INTO addresses VALUES (21, 'bob@home.test', 'Bob')").run();

  db.prepare("INSERT INTO summaries VALUES (30, 'Build #42 succeeded cleanly.')").run();
  db.prepare("INSERT INTO message_global_data VALUES (40, '<build-42@work.test>')").run();

  // Unread inbox email in work-acc
  db.prepare("INSERT INTO messages VALUES (100, 1, 40, 10, 'Re:', 20, 30, 1796690000, 0, 0, 1)").run();
  // Read email in work-acc (must be ignored)
  db.prepare("INSERT INTO messages VALUES (101, 1, NULL, 10, NULL, 20, NULL, 1796680000, 1, 0, 0)").run();
  // Unread inbox email in personal-acc
  db.prepare("INSERT INTO messages VALUES (102, 2, NULL, 11, NULL, 21, NULL, 1796695000, 0, 0, 0)").run();
  // Unread ad folder email (must be ignored)
  db.prepare("INSERT INTO messages VALUES (103, 3, NULL, 12, NULL, 21, NULL, 1796699000, 0, 0, 0)").run();
  db.close();

  const reader = new AppleMailSqliteReader();
  const first = reader.read({
    homeDir: dir,
    envelopePath: envPath,
    maxMessages: 20,
    mutedAccountIds: [],
  });
  assert.equal(first.changed, true);
  assert.equal(first.unreadTotal, 2);
  assert.equal(first.accounts.length, 2);
  assert.equal(first.messages[0].uid, "mail:102");
  assert.equal(first.messages[1].subject, "Re: Deploy complete");
  assert.equal(first.messages[1].messageIdHeader, "build-42@work.test");
  assert.equal(first.messages[1].flagged, true);

  // Second read with no DB modification hits fingerprint cache
  const second = reader.read({
    homeDir: dir,
    envelopePath: envPath,
    maxMessages: 20,
    mutedAccountIds: [],
  });
  assert.equal(second.changed, false);
  assert.equal(second.unreadTotal, 2);

  // Muting personal-acc drops its unread count & message
  const muted = reader.read({
    homeDir: dir,
    envelopePath: envPath,
    maxMessages: 20,
    mutedAccountIds: ["personal-acc"],
  });
  assert.equal(muted.unreadTotal, 1);
  assert.equal(muted.messages.length, 1);
  assert.equal(muted.messages[0].uid, "mail:100");
});

test("sanitizes timed-out osascript errors without leaking raw inline script source", async () => {
  const killedErr = Object.assign(
    new Error("Command failed: /usr/bin/osascript -l JavaScript -e function run(argv) { var huge = 1; }"),
    { killed: true, signal: "SIGTERM" as const },
  );
  const sanitized = sanitizeCommandError(killedErr, "", 25_000);
  assert.equal(sanitized.code, "ETIMEDOUT");
  assert.match(sanitized.message, /timed out \(25s\)/i);
  assert.ok(!sanitized.message.includes("function run"), "must never leak inline JXA code");

  const snap = await readAppleMailViaScript({
    maxMessages: 20,
    mutedAccountIds: ["acc-muted"],
    exec: async () => ({
      stdout: JSON.stringify({
        accounts: [
          { id: "acc-1", name: "Work", unreadCount: 2 },
          { id: "acc-muted", name: "Spam", unreadCount: 5 },
        ],
        items: [
          {
            rowId: 42,
            messageIdHeader: "<m42@work.test>",
            accountId: "acc-1",
            accountName: "Work",
            rawSender: '"Bob" <bob@work.test>',
            subject: "Alert",
            receivedAt: 1796725000,
            flagged: false,
          },
          {
            rowId: 43,
            messageIdHeader: null,
            accountId: "acc-muted",
            accountName: "Spam",
            rawSender: "promo@ads.test",
            subject: "Sale",
            receivedAt: 1796725100,
            flagged: false,
          },
        ],
      }),
      stderr: "",
    }),
  });
  assert.equal(snap.unreadTotal, 2);
  assert.equal(snap.messages.length, 1);
  assert.equal(snap.messages[0].uid, "mail:42");
  assert.equal(snap.messages[0].senderName, "Bob");
});
