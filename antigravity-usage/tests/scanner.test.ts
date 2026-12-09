/// <reference types="node" />
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { assert, test } from "fuyu-plugin/testing";
import { IncrementalUsageScanner } from "../src/scanner.ts";

function vi(val: number): number[] {
  let v = BigInt(val);
  const out: number[] = [];
  for (;;) {
    const b = Number(v & 0x7fn);
    v >>= 7n;
    out.push(v === 0n ? b : b | 0x80);
    if (v === 0n) return out;
  }
}

function scalar(n: number, v: number): number[] {
  return [...vi(n << 3), ...vi(v)];
}

function bytes(n: number, data: number[] | string): number[] {
  const b = typeof data === "string" ? [...new TextEncoder().encode(data)] : data;
  return [...vi((n << 3) | 2), ...vi(b.length), ...b];
}

function makeGenBlob(model: string, input: number, output: number, cached: number, ts: number): Uint8Array {
  const usage = [...scalar(2, input), ...scalar(3, output), ...scalar(5, cached)];
  const wrapped = [
    ...bytes(4, usage),
    ...bytes(9, bytes(4, scalar(1, ts))),
    ...bytes(21, model),
  ];
  return new Uint8Array(bytes(1, wrapped));
}

test("incrementally scans local sqlite databases and deduplicates archived generations", (t) => {
  const root = mkdtempSync(join(tmpdir(), "fuyu-agy-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const convDir = join(root, ".gemini", "antigravity-cli", "conversations");
  const archiveDir = join(root, ".gemini", "antigravity");
  mkdirSync(convDir, { recursive: true });
  mkdirSync(archiveDir, { recursive: true });

  const nowMs = new Date("2026-12-07T15:00:00+08:00").getTime();
  const nowSec = Math.floor(nowMs / 1000);

  const dbPath = join(convDir, "conv-1.db");
  const db = new DatabaseSync(dbPath);
  db.exec(`
    CREATE TABLE steps (idx INTEGER PRIMARY KEY, step_type INTEGER, status INTEGER, metadata BLOB, step_payload BLOB);
    CREATE TABLE gen_metadata (idx INTEGER PRIMARY KEY, data BLOB);
  `);
  const insertGen = db.prepare("INSERT INTO gen_metadata (idx, data) VALUES (?, ?)");
  insertGen.run(1, makeGenBlob("Gemini 4 Neon (XHigh)", 1000, 200, 3000, nowSec - 600));
  insertGen.run(2, makeGenBlob("Claude Opus 4.6", 500, 100, 1000, nowSec - 300));
  db.close();

  // Archive duplicates generation idx=1 for the same source key
  const archivePath = join(archiveDir, "token_usage_archive.db");
  const archive = new DatabaseSync(archivePath);
  archive.exec(`
    CREATE TABLE archived_sources (source_key TEXT PRIMARY KEY, archived_at INTEGER NOT NULL, status TEXT);
    CREATE TABLE archived_generations (
      source_key TEXT NOT NULL,
      generation_idx INTEGER NOT NULL,
      model TEXT,
      input_tokens TEXT,
      output_tokens TEXT,
      cached_tokens TEXT,
      total_tokens TEXT,
      timestamp_seconds INTEGER,
      valid INTEGER NOT NULL,
      oversized INTEGER NOT NULL
    );
  `);
  archive
    .prepare("INSERT INTO archived_sources VALUES (?, ?, ?)")
    .run("antigravity-cli/conversations/conv-1.db", nowSec, "ok");
  archive
    .prepare("INSERT INTO archived_generations VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .run(
      "antigravity-cli/conversations/conv-1.db",
      1,
      "Gemini 4 Neon (XHigh)",
      "1000",
      "200",
      "3000",
      "4200",
      nowSec - 600,
      1,
      0,
    );
  archive.close();

  const scanner = new IncrementalUsageScanner();
  const first = scanner.scan({
    scanDefaultGemini: true,
    extraDirs: [],
    homeDir: root,
    nowMs,
  });

  // Generation 1 counted once (from archive), generation 2 counted once (from live db)
  assert.equal(first.today.requestCount, 2);
  assert.equal(first.today.inputTokens, 1500);
  assert.equal(first.today.outputTokens, 300);
  assert.equal(first.today.cachedTokens, 4000);
  assert.equal(first.today.totalTokens, 5800);
  assert.equal(first.databasesChanged, 2);

  // Second scan with no file modifications should hit cache with 0 changed databases
  const second = scanner.scan({
    scanDefaultGemini: true,
    extraDirs: [],
    homeDir: root,
    nowMs: nowMs + 1000,
  });
  assert.equal(second.databasesChanged, 0);
  assert.equal(second.today.totalTokens, 5800);
  assert.ok(second.hourly.length > 0 && (second.hourly[0].byModel?.length ?? 0) === 2);
});

function makeStepMeta(ts: number, genIdx: number, botId?: string): Uint8Array {
  const parts: number[] = [...bytes(1, scalar(1, ts))];
  if (botId) parts.push(...bytes(9, bytes(7, botId)));
  const ref = genIdx === 0 ? bytes(1, "traj-id") : [...bytes(1, "traj-id"), ...scalar(3, genIdx)];
  parts.push(...bytes(20, ref));
  return new Uint8Array(parts);
}

function makeBlobWithoutEmbeddedTs(
  model: string,
  input: number,
  output: number,
  cached: number,
  botId?: string,
  sysTokens = 1400,
): Uint8Array {
  const usage: number[] = [
    ...scalar(1, sysTokens),
    ...(input > 0 ? scalar(2, input) : []),
    ...(output > 0 ? scalar(3, output) : []),
    ...(cached > 0 ? scalar(5, cached) : []),
    ...(botId ? bytes(7, botId) : []),
  ];
  const wrapped = [...bytes(4, usage), ...bytes(21, model)];
  return new Uint8Array(bytes(1, wrapped));
}

test("aligns gen_metadata to steps by gen_idx and bot_id when retried step_type=17 rows exist, and round-trips v2 cache", (t) => {
  const root = mkdtempSync(join(tmpdir(), "fuyu-agy-align-"));
  const cacheDir = mkdtempSync(join(tmpdir(), "fuyu-agy-cache-"));
  t.after(() => {
    rmSync(root, { recursive: true, force: true });
    rmSync(cacheDir, { recursive: true, force: true });
  });

  // Two-level nested extraDirs profile layout: <root>/profiles/account1/antigravity-cli/conversations
  const profilesRoot = join(root, "profiles");
  const convDir = join(profilesRoot, "account1", "antigravity-cli", "conversations");
  mkdirSync(convDir, { recursive: true });

  const nowMs = new Date("2026-12-08T17:30:00+08:00").getTime();
  const tsHour10 = Math.floor(new Date("2026-12-08T10:15:00+08:00").getTime() / 1000);
  const tsHour16 = Math.floor(new Date("2026-12-08T16:45:00+08:00").getTime() / 1000);

  const dbPath = join(convDir, "misaligned.db");
  const db = new DatabaseSync(dbPath);
  db.exec(`
    CREATE TABLE steps (idx INTEGER PRIMARY KEY, step_type INTEGER, status INTEGER, metadata BLOB, step_payload BLOB);
    CREATE TABLE gen_metadata (idx INTEGER PRIMARY KEY, data BLOB);
  `);
  // Two step_type=15 rows pointing to gen_idx 0 and gen_idx 2, with a failed step_type=17 at gen_idx 1
  const insStep = db.prepare("INSERT INTO steps (idx, step_type, status, metadata) VALUES (?, ?, ?, ?)");
  insStep.run(1, 15, 3, makeStepMeta(tsHour10, 0, "bot-0"));
  insStep.run(2, 17, 3, makeStepMeta(tsHour10 + 30, 1));
  insStep.run(3, 15, 3, makeStepMeta(tsHour16, 2, "bot-2"));

  const insGen = db.prepare("INSERT INTO gen_metadata (idx, data) VALUES (?, ?)");
  insGen.run(0, makeBlobWithoutEmbeddedTs("Gemini 4 Neon (XHigh)", 1000, 200, 4000, "bot-0"));
  // Empty/aborted retry row with only systemPromptTokens
  insGen.run(1, makeBlobWithoutEmbeddedTs("Gemini 4 Neon (XHigh)", 0, 0, 0));
  insGen.run(2, makeBlobWithoutEmbeddedTs("Gemini 4 Carbon (High)", 2000, 500, 8000, "bot-2"));
  db.close();

  const scanner = new IncrementalUsageScanner();
  const first = scanner.scan({
    scanDefaultGemini: false,
    extraDirs: [profilesRoot],
    homeDir: root,
    nowMs,
  });

  // Both real generations recovered, aborted row ignored, timestamps accurately mapped to 10:00 & 16:00
  assert.equal(first.today.requestCount, 2);
  assert.equal(first.today.inputTokens, 3000);
  assert.equal(first.today.outputTokens, 700);
  assert.equal(first.today.cachedTokens, 12000);
  assert.equal(first.hourly.length, 2);
  assert.equal(first.hourly[0].hour, "2026-12-08 10:00");
  assert.equal(first.hourly[0].totalTokens, 5200);
  assert.equal(first.hourly[1].hour, "2026-12-08 16:00");
  assert.equal(first.hourly[1].totalTokens, 10500);

  // Persist compact v2 cache and restore in a fresh scanner instance
  scanner.savePersistentCache(cacheDir, nowMs);
  const restored = new IncrementalUsageScanner();
  restored.loadPersistentCache(cacheDir, nowMs);
  const second = restored.scan({
    scanDefaultGemini: false,
    extraDirs: [profilesRoot],
    homeDir: root,
    nowMs: nowMs + 1000,
  });
  assert.equal(second.databasesChanged, 0);
  assert.equal(second.today.requestCount, 2);
  assert.equal(second.today.totalTokens, 15700);
  assert.equal(second.hourly.length, 2);
});
