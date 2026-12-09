/// <reference types="node" />
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
  type Dirent,
} from "node:fs";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, extname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { formatLocalDate, formatLocalHour } from "./format.ts";
import {
  decodeGenerationBotId,
  decodeGenerationEvent,
  decodePerformanceSample,
  decodeStepBotId,
  decodeStepGenIdx,
  decodeStepTimestamp,
  isCompletedTextStep,
  type GenerationEvent,
  type PerformanceSample,
} from "./protobuf.ts";
import {
  emptyTotals,
  type BucketModelTokens,
  type DailyPoint,
  type HourlyPoint,
  type ModelUsageRow,
  type RecentPerformance,
  type TokenTotals,
  type UsageSummary,
} from "./protocol.ts";

const GEMINI_DIR = ".gemini";
const ANTIGRAVITY_PREFIX = "antigravity";
const TOKEN_ARCHIVE_SUBDIR = "antigravity";
const TOKEN_ARCHIVE_FILE = "token_usage_archive.db";
const MAX_GENERATION_BLOB_BYTES = 64 * 1024 * 1024;
const GENERATION_STEP_TYPE = 15;
const PERF_SAMPLE_LIMIT = 10;
const PERF_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;
const DAY_SECONDS = 24 * 60 * 60;
const SCAN_CACHE_FILE = "scan-cache.json";
const SCAN_CACHE_VERSION = 2;
const COLD_DB_CUTOFF_DAYS = 32;
const AGGREGATE_AFTER_DAYS = 2;

export interface ScanOptions {
  scanDefaultGemini: boolean;
  extraDirs: string[];
  homeDir?: string;
  nowMs?: number;
  forceFull?: boolean;
}

interface ArchivedRowSet {
  fingerprint: string;
  events: GenerationEvent[];
  sourceKeys: Set<string>;
  generationIdsBySource: Map<string, Set<number>>;
  generationsScanned: number;
  skippedLargeRecords: number;
}

interface CachedGenerationEntry {
  idx: number;
  oversized: boolean;
  event: GenerationEvent | null;
  perfSample: PerformanceSample | null;
}

interface CachedAggregatedBucket {
  dayStart: number;
  model: string;
  requestCount: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  totalTokens: number;
}

interface CachedDbScan {
  fingerprint: string;
  latestMtimeMs: number;
  sourceKey: string;
  aggregated?: boolean;
  generations: CachedGenerationEntry[];
  buckets?: CachedAggregatedBucket[];
  perfSamples?: PerformanceSample[];
  oversizedCount?: number;
  lastActivity?: number | null;
}

interface StepRecord {
  timestamp: number | null;
  textComplete: boolean;
}

const EMPTY_STEP: StepRecord = { timestamp: null, textComplete: false };

export class RestrictedAccessError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RestrictedAccessError";
  }
}

function isAccessDeniedError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = (error as { code?: unknown }).code;
  if (code === "ERR_ACCESS_DENIED" || code === "EACCES" || code === "EPERM") return true;
  const msg = (error as { message?: unknown }).message;
  return typeof msg === "string" && /access denied|permission denied|restricted/i.test(msg);
}

function fileFingerprint(filePath: string): { fingerprint: string; latestMtimeMs: number } | null {
  try {
    const main = statSync(filePath);
    if (!main.isFile()) return null;
    let walSig = "0:0";
    let latestMtimeMs = main.mtimeMs;
    try {
      const wal = statSync(`${filePath}-wal`);
      if (wal.isFile()) {
        walSig = `${Math.trunc(wal.mtimeMs)}:${wal.size}`;
        if (wal.mtimeMs > latestMtimeMs) latestMtimeMs = wal.mtimeMs;
      }
    } catch {
      // WAL file does not exist
    }
    return {
      fingerprint: `${Math.trunc(main.mtimeMs)}:${main.size}|${walSig}`,
      latestMtimeMs,
    };
  } catch (error) {
    if (isAccessDeniedError(error)) {
      throw new RestrictedAccessError(error instanceof Error ? error.message : String(error));
    }
    return null;
  }
}

function canonicalPath(p: string): string {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
}

function expandHomePath(raw: string, home: string): string {
  const trimmed = raw.trim();
  if (trimmed === "~") return home;
  if (trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
    return join(home, trimmed.slice(2));
  }
  return resolve(trimmed);
}

function collectConversationDbsInDir(conversationsDir: string, out: Set<string>): void {
  let entries: Dirent[];
  try {
    entries = readdirSync(conversationsDir, { withFileTypes: true });
  } catch (error) {
    if (isAccessDeniedError(error)) {
      throw new RestrictedAccessError(error instanceof Error ? error.message : String(error));
    }
    return;
  }
  for (const entry of entries) {
    if (!entry.isFile() && !entry.isSymbolicLink()) continue;
    if (extname(entry.name).toLowerCase() !== ".db") continue;
    const full = join(conversationsDir, entry.name);
    out.add(canonicalPath(full));
  }
}

function collectDbsFromRoot(
  rootDir: string,
  outDbs: Set<string>,
  outArchives: Set<string>,
  depth = 0,
  visited = new Set<string>(),
): void {
  if (!existsSync(rootDir)) return;
  const canon = canonicalPath(rootDir);
  if (visited.has(canon)) return;
  visited.add(canon);

  const directArchive = join(rootDir, TOKEN_ARCHIVE_FILE);
  if (existsSync(directArchive)) outArchives.add(canonicalPath(directArchive));

  const directConv = join(rootDir, "conversations");
  if (existsSync(directConv)) collectConversationDbsInDir(directConv, outDbs);

  // If the user pointed directly to a conversations folder containing *.db files
  if (basename(rootDir).toLowerCase() === "conversations") {
    collectConversationDbsInDir(rootDir, outDbs);
    return;
  }

  // Recurse up to 2 levels so both ~/.agy-profiles/account1 and ~/.agy-profiles work seamlessly.
  if (depth >= 2) return;

  let entries: Dirent[];
  try {
    entries = readdirSync(rootDir, { withFileTypes: true });
  } catch (error) {
    if (isAccessDeniedError(error)) {
      throw new RestrictedAccessError(error instanceof Error ? error.message : String(error));
    }
    return;
  }

  for (const entry of entries) {
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
    if (entry.name.startsWith(".") || entry.name === "conversations" || entry.name === "node_modules") {
      continue;
    }
    const child = join(rootDir, entry.name);
    try {
      if (!statSync(child).isDirectory()) continue;
    } catch {
      continue;
    }
    collectDbsFromRoot(child, outDbs, outArchives, depth + 1, visited);
  }
}

export function discoverDatabaseTargets(
  options: Pick<ScanOptions, "scanDefaultGemini" | "extraDirs" | "homeDir">,
): { dbPaths: string[]; archivePaths: string[]; geminiHome: string } {
  // Reading ~/.gemini is the core purpose of this local Antigravity usage dashboard.
  const home = options.homeDir ?? homedir();
  const geminiHome = join(home, GEMINI_DIR);
  const dbSet = new Set<string>();
  const archiveSet = new Set<string>();

  if (options.scanDefaultGemini) {
    let exists = false;
    try {
      exists = existsSync(geminiHome);
    } catch (error) {
      if (isAccessDeniedError(error)) {
        throw new RestrictedAccessError(error instanceof Error ? error.message : String(error));
      }
    }
    if (exists) {
      const defaultArchive = join(geminiHome, TOKEN_ARCHIVE_SUBDIR, TOKEN_ARCHIVE_FILE);
      try {
        if (existsSync(defaultArchive)) archiveSet.add(canonicalPath(defaultArchive));
      } catch (error) {
        if (isAccessDeniedError(error)) {
          throw new RestrictedAccessError(error instanceof Error ? error.message : String(error));
        }
      }

      let entries: Dirent[] = [];
      try {
        entries = readdirSync(geminiHome, { withFileTypes: true });
      } catch (error) {
        if (isAccessDeniedError(error)) {
          throw new RestrictedAccessError(error instanceof Error ? error.message : String(error));
        }
        entries = [];
      }
      for (const entry of entries) {
        if (!entry.name.startsWith(ANTIGRAVITY_PREFIX)) continue;
        const fullDir = join(geminiHome, entry.name);
        try {
          if (!statSync(fullDir).isDirectory()) continue;
        } catch {
          continue;
        }
        collectConversationDbsInDir(join(fullDir, "conversations"), dbSet);
      }
    }
  }

  for (const rawDir of options.extraDirs) {
    if (!rawDir || !rawDir.trim()) continue;
    const expanded = expandHomePath(rawDir, home);
    collectDbsFromRoot(expanded, dbSet, archiveSet);
  }

  return {
    dbPaths: [...dbSet].sort(),
    archivePaths: [...archiveSet].sort(),
    geminiHome: canonicalPath(geminiHome),
  };
}

function sourceKeyForDatabase(dbPath: string, canonicalGeminiHome: string): string {
  const normalizedDb = dbPath.replace(/\\/g, "/");
  const normalizedHome = canonicalGeminiHome.replace(/\\/g, "/").replace(/\/+$/, "");
  if (normalizedDb.startsWith(`${normalizedHome}/`)) {
    return normalizedDb.slice(normalizedHome.length + 1);
  }
  return normalizedDb;
}

function asUint8Array(value: unknown): Uint8Array | null {
  if (value instanceof Uint8Array) return value;
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  return null;
}

function parseNonNegInt(value: unknown): number | null {
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return value;
  if (typeof value === "bigint" && value >= 0n && value <= BigInt(Number.MAX_SAFE_INTEGER)) {
    return Number(value);
  }
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    const parsed = Number(value.trim());
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
  }
  return null;
}

function openReadOnlySqlite(dbPath: string): DatabaseSync {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    db.exec("PRAGMA busy_timeout = 2000;");
  } catch {
    // Ignore if pragma fails on read-only handles in older builds
  }
  return db;
}

function scanArchiveDb(archivePath: string, fingerprint: string): ArchivedRowSet {
  const db = openReadOnlySqlite(archivePath);
  const events: GenerationEvent[] = [];
  const sourceKeys = new Set<string>();
  const generationIdsBySource = new Map<string, Set<number>>();
  let generationsScanned = 0;
  let skippedLargeRecords = 0;

  try {
    try {
      const srcStmt = db.prepare("SELECT source_key FROM archived_sources");
      for (const row of srcStmt.iterate() as Iterable<{ source_key?: unknown }>) {
        if (typeof row.source_key === "string" && row.source_key.length > 0) {
          sourceKeys.add(row.source_key);
        }
      }
    } catch {
      // Table may not exist in older/empty archives
    }

    const rowStmt = db.prepare(
      `SELECT source_key, generation_idx, model, input_tokens, output_tokens,
              cached_tokens, total_tokens, timestamp_seconds, valid, oversized
       FROM archived_generations
       ORDER BY source_key, generation_idx`,
    );

    for (const row of rowStmt.iterate() as Iterable<Record<string, unknown>>) {
      const sourceKey = typeof row.source_key === "string" ? row.source_key : "";
      const genIdx = parseNonNegInt(row.generation_idx);
      if (sourceKey) {
        sourceKeys.add(sourceKey);
        if (genIdx !== null) {
          let ids = generationIdsBySource.get(sourceKey);
          if (!ids) {
            ids = new Set<number>();
            generationIdsBySource.set(sourceKey, ids);
          }
          ids.add(genIdx);
        }
      }
      generationsScanned += 1;

      const valid = Number(row.valid ?? 0);
      if (valid !== 1) {
        if (Number(row.oversized ?? 0) === 1) skippedLargeRecords += 1;
        continue;
      }

      const model = typeof row.model === "string" && row.model.trim() ? row.model.trim() : null;
      const inputTokens = parseNonNegInt(row.input_tokens);
      const outputTokens = parseNonNegInt(row.output_tokens);
      const cachedTokens = parseNonNegInt(row.cached_tokens);
      const totalTokens = parseNonNegInt(row.total_tokens);
      const timestampSeconds = parseNonNegInt(row.timestamp_seconds);
      if (
        !model ||
        inputTokens === null ||
        outputTokens === null ||
        cachedTokens === null ||
        totalTokens === null ||
        timestampSeconds === null
      ) {
        continue;
      }

      events.push({
        model,
        inputTokens,
        outputTokens,
        cachedTokens,
        totalTokens,
        timestampSeconds,
      });
    }
  } finally {
    db.close();
  }

  return {
    fingerprint,
    events,
    sourceKeys,
    generationIdsBySource,
    generationsScanned,
    skippedLargeRecords,
  };
}

function scanConversationDb(
  dbPath: string,
  sourceKey: string,
  fingerprint: string,
  latestMtimeMs: number,
): CachedDbScan {
  const db = openReadOnlySqlite(dbPath);
  const generations: CachedGenerationEntry[] = [];
  let lastActivity: number | null = null;

  try {
    const tableInfo = db.prepare("PRAGMA table_info('steps')").all() as Array<{ name?: unknown }>;
    const stepColumns = new Set<string>();
    for (const col of tableInfo) {
      if (typeof col.name === "string") stepColumns.add(col.name);
    }

    const stepByBotId = new Map<string, StepRecord>();
    const stepByGenIdx = new Map<number, StepRecord>();
    const stepRecords: StepRecord[] = [];

    if (stepColumns.has("metadata") && stepColumns.has("step_type")) {
      const statusCol = stepColumns.has("status") ? "status" : "NULL AS status";
      const payloadCol = stepColumns.has("step_payload")
        ? "CASE WHEN length(step_payload) <= 1048576 THEN step_payload ELSE NULL END AS step_payload"
        : "NULL AS step_payload";
      const stepStmt = db.prepare(
        `SELECT CASE WHEN length(metadata) <= 65536 THEN metadata ELSE NULL END AS metadata,
                ${statusCol}, ${payloadCol}
         FROM steps
         WHERE step_type = ?
         ORDER BY idx`,
      );

      // Stream rows via .iterate() so large step_payload blobs are never held simultaneously in RAM.
      for (const row of stepStmt.iterate(GENERATION_STEP_TYPE) as Iterable<Record<string, unknown>>) {
        const meta = asUint8Array(row.metadata);
        const status = typeof row.status === "number" ? row.status : null;
        const payload = asUint8Array(row.step_payload);
        const rec: StepRecord = {
          timestamp: meta ? decodeStepTimestamp(meta) : null,
          textComplete: isCompletedTextStep(status, payload),
        };
        stepRecords.push(rec);

        if (meta) {
          const botId = decodeStepBotId(meta);
          if (botId && !stepByBotId.has(botId)) {
            stepByBotId.set(botId, rec);
          }
          const genIdx = decodeStepGenIdx(meta);
          if (genIdx !== null && !stepByGenIdx.has(genIdx)) {
            stepByGenIdx.set(genIdx, rec);
          }
        }
      }
    }

    const hasStructuredLinks = stepByBotId.size > 0 || stepByGenIdx.size > 0;
    const sourceName = basename(dirname(dirname(dbPath))) || ANTIGRAVITY_PREFIX;
    const genStmt = db.prepare(
      `SELECT idx,
              CASE WHEN length(data) <= ? THEN data ELSE NULL END AS data,
              length(data) AS blob_size
       FROM gen_metadata
       WHERE data IS NOT NULL
       ORDER BY idx`,
    );

    let ordinal = 0;
    for (const row of genStmt.iterate(MAX_GENERATION_BLOB_BYTES) as Iterable<Record<string, unknown>>) {
      const idx = Number(row.idx ?? ordinal);
      const blobSize = Number(row.blob_size ?? 0);
      const currentOrdinal = ordinal;
      ordinal += 1;

      if (blobSize > MAX_GENERATION_BLOB_BYTES) {
        generations.push({ idx, oversized: true, event: null, perfSample: null });
        continue;
      }
      const blob = asUint8Array(row.data);
      if (!blob) continue;

      const botId = decodeGenerationBotId(blob);
      const step =
        (botId ? stepByBotId.get(botId) : undefined) ??
        stepByGenIdx.get(idx) ??
        (hasStructuredLinks ? undefined : stepRecords[currentOrdinal]) ??
        EMPTY_STEP;

      const perfSample = step.textComplete
        ? decodePerformanceSample(blob, step.timestamp, sourceName)
        : null;
      const event = decodeGenerationEvent(blob, step.timestamp);
      if (!event && !perfSample) continue;
      if (event && (lastActivity === null || event.timestampSeconds > lastActivity)) {
        lastActivity = event.timestampSeconds;
      }
      generations.push({ idx, oversized: false, event, perfSample });
    }
  } finally {
    db.close();
  }

  return { fingerprint, latestMtimeMs, sourceKey, generations, lastActivity };
}

function addEventToTotals(totals: TokenTotals, event: GenerationEvent): void {
  totals.inputTokens += event.inputTokens;
  totals.outputTokens += event.outputTokens;
  totals.cachedTokens += event.cachedTokens;
  totals.totalTokens += event.totalTokens;
  totals.requestCount += 1;
}

function addBucketToTotals(totals: TokenTotals, bucket: CachedAggregatedBucket): void {
  totals.inputTokens += bucket.inputTokens;
  totals.outputTokens += bucket.outputTokens;
  totals.cachedTokens += bucket.cachedTokens;
  totals.totalTokens += bucket.totalTokens;
  totals.requestCount += bucket.requestCount;
}

function getOrCreateTotals(map: Map<string, TokenTotals>, key: string): TokenTotals {
  let item = map.get(key);
  if (!item) {
    item = emptyTotals();
    map.set(key, item);
  }
  return item;
}

function addModelTokensToBucket(
  outer: Map<string, Map<string, BucketModelTokens>>,
  bucketKey: string,
  model: string,
  inputTokens: number,
  outputTokens: number,
  cachedTokens: number,
): void {
  let inner = outer.get(bucketKey);
  if (!inner) {
    inner = new Map<string, BucketModelTokens>();
    outer.set(bucketKey, inner);
  }
  let row = inner.get(model);
  if (!row) {
    row = { model, inputTokens: 0, outputTokens: 0, cachedTokens: 0 };
    inner.set(model, row);
  }
  row.inputTokens += inputTokens;
  row.outputTokens += outputTokens;
  row.cachedTokens += cachedTokens;
}

function mapToSortedModelRows(map: Map<string, TokenTotals>): ModelUsageRow[] {
  return [...map.entries()]
    .map(([model, totals]) => ({ model, ...totals }))
    .sort((a, b) => b.totalTokens - a.totalTokens || a.model.localeCompare(b.model));
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) return (sorted[mid - 1] + sorted[mid]) / 2;
  return sorted[mid];
}

export function summarizePerformance(
  samples: PerformanceSample[],
  nowSeconds: number,
): RecentPerformance | null {
  const valid = samples
    .filter((s) => s.timestamp >= nowSeconds - PERF_MAX_AGE_SECONDS && s.timestamp <= nowSeconds)
    .sort(
      (a, b) =>
        b.timestamp - a.timestamp || a.source.localeCompare(b.source) || a.model.localeCompare(b.model),
    );
  if (valid.length === 0) return null;
  const recent = valid.slice(0, PERF_SAMPLE_LIMIT);
  const models = new Set(recent.map((s) => s.model));
  const sources = new Set(recent.map((s) => s.source));
  return {
    modelCount: models.size,
    sourceCount: sources.size,
    sampleCount: recent.length,
    firstTextSeconds: median(recent.map((s) => s.firstTextSeconds)),
    bodyTokensPerSecond: median(recent.map((s) => s.bodyTokensPerSecond)),
    lastActivity: recent[0].timestamp,
  };
}

function startOfLocalDaySeconds(date: Date): number {
  return Math.floor(new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime() / 1000);
}

/**
 * Compact serialized cache v2:
 * - Shared string tables for models & sources avoid repeating long model labels 30k+ times.
 * - Immutable DBs older than 48h (when no archive DB exists) are persisted as per-day/model buckets,
 *   reducing cache size from ~6.7 MB to ~100 KB while preserving exact 30-day & per-model totals.
 */
type CompactEventTuple = [
  idx: number,
  modelIdx: number,
  inputTokens: number,
  outputTokens: number,
  cachedTokens: number,
  timestampSeconds: number,
];

type CompactBucketTuple = [
  dayStart: number,
  modelIdx: number,
  requestCount: number,
  inputTokens: number,
  outputTokens: number,
  cachedTokens: number,
];

type CompactPerfTuple = [
  modelIdx: number,
  sourceIdx: number,
  timestamp: number,
  firstTextSeconds: number,
  bodyTokensPerSecond: number,
];

interface CompactCachedDbV2 {
  f: string;
  m: number;
  k: string;
  a?: 1;
  e?: CompactEventTuple[];
  b?: CompactBucketTuple[];
  p?: CompactPerfTuple[];
  oi?: number[];
  o?: number;
  la?: number;
}

interface SerializedScanCacheV2 {
  version: 2;
  tzOffsetMin: number;
  models: string[];
  sources: string[];
  dbs: Record<string, CompactCachedDbV2>;
}

function parseSerializedCacheV2(raw: string, currentTzOffsetMin: number): Map<string, CachedDbScan> | null {
  const parsed = JSON.parse(raw) as Partial<SerializedScanCacheV2>;
  if (
    parsed.version !== SCAN_CACHE_VERSION ||
    !Array.isArray(parsed.models) ||
    !Array.isArray(parsed.sources) ||
    !parsed.dbs ||
    typeof parsed.dbs !== "object"
  ) {
    return null;
  }

  const models = parsed.models;
  const sources = parsed.sources;
  const tzMatches = parsed.tzOffsetMin === currentTzOffsetMin;
  const restored = new Map<string, CachedDbScan>();

  for (const [dbPath, entry] of Object.entries(parsed.dbs)) {
    if (!entry || typeof entry.f !== "string" || typeof entry.k !== "string") continue;
    // Aggregated buckets depend on local midnight; invalidate only those if timezone changed.
    if (entry.a === 1 && !tzMatches) continue;

    const perfSamples: PerformanceSample[] = [];
    if (Array.isArray(entry.p)) {
      for (const tup of entry.p) {
        if (!Array.isArray(tup) || tup.length < 5) continue;
        const model = models[tup[0]];
        const source = sources[tup[1]];
        if (typeof model !== "string" || typeof source !== "string") continue;
        perfSamples.push({
          model,
          source,
          timestamp: Number(tup[2]),
          firstTextSeconds: Number(tup[3]),
          bodyTokensPerSecond: Number(tup[4]),
        });
      }
    }

    if (entry.a === 1) {
      const buckets: CachedAggregatedBucket[] = [];
      if (Array.isArray(entry.b)) {
        for (const tup of entry.b) {
          if (!Array.isArray(tup) || tup.length < 6) continue;
          const model = models[tup[1]];
          if (typeof model !== "string") continue;
          const inputTokens = Number(tup[3]);
          const outputTokens = Number(tup[4]);
          const cachedTokens = Number(tup[5]);
          buckets.push({
            dayStart: Number(tup[0]),
            model,
            requestCount: Number(tup[2]),
            inputTokens,
            outputTokens,
            cachedTokens,
            totalTokens: inputTokens + outputTokens + cachedTokens,
          });
        }
      }
      restored.set(dbPath, {
        fingerprint: entry.f,
        latestMtimeMs: typeof entry.m === "number" ? entry.m : 0,
        sourceKey: entry.k,
        aggregated: true,
        generations: [],
        buckets,
        perfSamples,
        oversizedCount: typeof entry.o === "number" ? entry.o : 0,
        lastActivity: typeof entry.la === "number" ? entry.la : null,
      });
      continue;
    }

    const generations: CachedGenerationEntry[] = [];
    if (Array.isArray(entry.e)) {
      for (const tup of entry.e) {
        if (!Array.isArray(tup) || tup.length < 6) continue;
        const model = models[tup[1]];
        if (typeof model !== "string") continue;
        const inputTokens = Number(tup[2]);
        const outputTokens = Number(tup[3]);
        const cachedTokens = Number(tup[4]);
        generations.push({
          idx: Number(tup[0]),
          oversized: false,
          event: {
            model,
            inputTokens,
            outputTokens,
            cachedTokens,
            totalTokens: inputTokens + outputTokens + cachedTokens,
            timestampSeconds: Number(tup[5]),
          },
          perfSample: null,
        });
      }
    }
    if (Array.isArray(entry.oi)) {
      for (const idx of entry.oi) {
        generations.push({ idx: Number(idx), oversized: true, event: null, perfSample: null });
      }
    }
    restored.set(dbPath, {
      fingerprint: entry.f,
      latestMtimeMs: typeof entry.m === "number" ? entry.m : 0,
      sourceKey: entry.k,
      generations,
      perfSamples,
      lastActivity: typeof entry.la === "number" ? entry.la : null,
    });
  }

  return restored;
}

/**
 * Stateful incremental SQLite scanner.
 * Keeps per-file (mtime, size, wal) fingerprints in memory and persists a compact v2 cache under
 * ctx.dataDir so restarts and background ticks only re-open the 1-2 active databases that changed.
 */
export class IncrementalUsageScanner {
  private readonly dbCache = new Map<string, CachedDbScan>();
  private readonly archiveCache = new Map<string, ArchivedRowSet>();
  private hasArchivesInLastScan = false;

  clearCache(): void {
    this.dbCache.clear();
    this.archiveCache.clear();
  }

  loadPersistentCache(dataDir: string, nowMs = Date.now()): void {
    try {
      const raw = readFileSync(join(dataDir, SCAN_CACHE_FILE), "utf8");
      this.applyLoadedCache(raw, nowMs);
    } catch {
      // Missing or corrupt cache is safely ignored and rebuilt on scan.
    }
  }

  async loadPersistentCacheAsync(dataDir: string, nowMs = Date.now()): Promise<void> {
    try {
      const raw = await readFile(join(dataDir, SCAN_CACHE_FILE), "utf8");
      this.applyLoadedCache(raw, nowMs);
    } catch {
      // Missing or corrupt cache is safely ignored and rebuilt on scan.
    }
  }

  private applyLoadedCache(raw: string, nowMs: number): void {
    try {
      const restored = parseSerializedCacheV2(raw, new Date(nowMs).getTimezoneOffset());
      if (!restored) return;
      for (const [dbPath, entry] of restored.entries()) {
        if (!this.dbCache.has(dbPath)) {
          this.dbCache.set(dbPath, entry);
        }
      }
    } catch {
      // Corrupt cache is ignored and rebuilt cleanly.
    }
  }

  private buildSerializedCache(nowMs: number): SerializedScanCacheV2 {
    const nowDate = new Date(nowMs);
    const todayStart = startOfLocalDaySeconds(nowDate);
    const cutoffSec = todayStart - COLD_DB_CUTOFF_DAYS * DAY_SECONDS;
    const perfCutoffSec = Math.floor(nowMs / 1000) - PERF_MAX_AGE_SECONDS;
    const aggregateCutoffSec = todayStart - AGGREGATE_AFTER_DAYS * DAY_SECONDS;
    const canAggregate = !this.hasArchivesInLastScan;

    const modelIndex = new Map<string, number>();
    const models: string[] = [];
    const internModel = (name: string): number => {
      let idx = modelIndex.get(name);
      if (idx === undefined) {
        idx = models.length;
        models.push(name);
        modelIndex.set(name, idx);
      }
      return idx;
    };

    const sourceIndex = new Map<string, number>();
    const sources: string[] = [];
    const internSource = (name: string): number => {
      let idx = sourceIndex.get(name);
      if (idx === undefined) {
        idx = sources.length;
        sources.push(name);
        sourceIndex.set(name, idx);
      }
      return idx;
    };

    const dbs: Record<string, CompactCachedDbV2> = {};

    for (const [dbPath, entry] of this.dbCache.entries()) {
      const perfTuples: CompactPerfTuple[] = [];
      const seenPerf = new Set<string>();
      const pushPerf = (s: PerformanceSample | null) => {
        if (!s || s.timestamp < perfCutoffSec) return;
        const key = `${s.timestamp}|${s.model}|${s.source}`;
        if (seenPerf.has(key)) return;
        seenPerf.add(key);
        perfTuples.push([
          internModel(s.model),
          internSource(s.source),
          s.timestamp,
          Math.round(s.firstTextSeconds * 1000) / 1000,
          Math.round(s.bodyTokensPerSecond * 100) / 100,
        ]);
      };

      if (entry.perfSamples) {
        for (const s of entry.perfSamples) pushPerf(s);
      }
      for (const g of entry.generations) {
        if (g.perfSample) pushPerf(g.perfSample);
      }

      if (entry.aggregated && entry.buckets) {
        const activeBuckets = entry.buckets.filter((b) => b.dayStart >= cutoffSec);
        entry.buckets = activeBuckets;
        entry.perfSamples = entry.perfSamples?.filter((s) => s.timestamp >= perfCutoffSec);
        const compact: CompactCachedDbV2 = {
          f: entry.fingerprint,
          m: Math.trunc(entry.latestMtimeMs),
          k: entry.sourceKey,
          a: 1,
        };
        if (activeBuckets.length > 0) {
          compact.b = activeBuckets.map((b) => [
            b.dayStart,
            internModel(b.model),
            b.requestCount,
            b.inputTokens,
            b.outputTokens,
            b.cachedTokens,
          ]);
        }
        if (perfTuples.length > 0) compact.p = perfTuples;
        if ((entry.oversizedCount ?? 0) > 0) compact.o = entry.oversizedCount;
        if (entry.lastActivity != null && entry.lastActivity >= cutoffSec) compact.la = entry.lastActivity;
        dbs[dbPath] = compact;
        continue;
      }

      // Prune stale >32d generations in memory too so V8 heap stays bounded.
      const keptGenerations = entry.generations.filter(
        (g) =>
          (g.event !== null && g.event.timestampSeconds >= cutoffSec) ||
          (g.perfSample !== null && g.perfSample.timestamp >= perfCutoffSec) ||
          g.oversized,
      );
      entry.generations = keptGenerations;

      // Compact DBs whose latest actual generation is older than 48h (even if file mtime was touched)
      // into per-day/model buckets when no archive DB exists.
      let latestEventSec = entry.lastActivity ?? 0;
      for (const g of keptGenerations) {
        if (g.event && g.event.timestampSeconds > latestEventSec) {
          latestEventSec = g.event.timestampSeconds;
        }
      }
      if (canAggregate && latestEventSec < aggregateCutoffSec) {
        const aggMap = new Map<string, CachedAggregatedBucket>();
        let oversizedCount = entry.oversizedCount ?? 0;
        let maxTs = entry.lastActivity ?? null;
        const keptPerf: PerformanceSample[] = [];
        for (const g of keptGenerations) {
          if (g.perfSample && g.perfSample.timestamp >= perfCutoffSec) keptPerf.push(g.perfSample);
          if (g.oversized) {
            oversizedCount += 1;
            continue;
          }
          if (!g.event || g.event.timestampSeconds < cutoffSec) continue;
          const ev = g.event;
          if (maxTs === null || ev.timestampSeconds > maxTs) maxTs = ev.timestampSeconds;
          const dayStart = startOfLocalDaySeconds(new Date(ev.timestampSeconds * 1000));
          const key = `${dayStart}|${ev.model}`;
          let b = aggMap.get(key);
          if (!b) {
            b = {
              dayStart,
              model: ev.model,
              requestCount: 0,
              inputTokens: 0,
              outputTokens: 0,
              cachedTokens: 0,
              totalTokens: 0,
            };
            aggMap.set(key, b);
          }
          b.requestCount += 1;
          b.inputTokens += ev.inputTokens;
          b.outputTokens += ev.outputTokens;
          b.cachedTokens += ev.cachedTokens;
          b.totalTokens += ev.totalTokens;
        }
        const buckets = [...aggMap.values()];
        // Compact in-memory representation too!
        this.dbCache.set(dbPath, {
          fingerprint: entry.fingerprint,
          latestMtimeMs: entry.latestMtimeMs,
          sourceKey: entry.sourceKey,
          aggregated: true,
          generations: [],
          buckets,
          perfSamples: keptPerf,
          oversizedCount,
          lastActivity: maxTs,
        });

        const compact: CompactCachedDbV2 = {
          f: entry.fingerprint,
          m: Math.trunc(entry.latestMtimeMs),
          k: entry.sourceKey,
          a: 1,
        };
        if (buckets.length > 0) {
          compact.b = buckets.map((b) => [
            b.dayStart,
            internModel(b.model),
            b.requestCount,
            b.inputTokens,
            b.outputTokens,
            b.cachedTokens,
          ]);
        }
        if (perfTuples.length > 0) compact.p = perfTuples;
        if (oversizedCount > 0) compact.o = oversizedCount;
        if (maxTs !== null && maxTs >= cutoffSec) compact.la = maxTs;
        dbs[dbPath] = compact;
        continue;
      }

      const eventTuples: CompactEventTuple[] = [];
      const oversizedIdxs: number[] = [];
      let maxTs = entry.lastActivity ?? null;
      for (const g of keptGenerations) {
        if (g.oversized) {
          oversizedIdxs.push(g.idx);
          continue;
        }
        if (g.event && g.event.timestampSeconds >= cutoffSec) {
          const ev = g.event;
          if (maxTs === null || ev.timestampSeconds > maxTs) maxTs = ev.timestampSeconds;
          eventTuples.push([
            g.idx,
            internModel(ev.model),
            ev.inputTokens,
            ev.outputTokens,
            ev.cachedTokens,
            ev.timestampSeconds,
          ]);
        }
      }

      const compact: CompactCachedDbV2 = {
        f: entry.fingerprint,
        m: Math.trunc(entry.latestMtimeMs),
        k: entry.sourceKey,
      };
      if (eventTuples.length > 0) compact.e = eventTuples;
      if (perfTuples.length > 0) compact.p = perfTuples;
      if (oversizedIdxs.length > 0) compact.oi = oversizedIdxs;
      if (maxTs !== null && maxTs >= cutoffSec) compact.la = maxTs;
      dbs[dbPath] = compact;
    }

    return {
      version: SCAN_CACHE_VERSION,
      tzOffsetMin: nowDate.getTimezoneOffset(),
      models,
      sources,
      dbs,
    };
  }

  savePersistentCache(dataDir: string, nowMs = Date.now()): void {
    const payload = this.buildSerializedCache(nowMs);
    const filePath = join(dataDir, SCAN_CACHE_FILE);
    const tmpPath = `${filePath}.tmp.${process.pid}`;
    try {
      mkdirSync(dirname(filePath), { recursive: true });
      writeFileSync(tmpPath, JSON.stringify(payload), "utf8");
      renameSync(tmpPath, filePath);
    } catch {
      try {
        unlinkSync(tmpPath);
      } catch {
        // Ignore cleanup failure
      }
    }
  }

  async savePersistentCacheAsync(dataDir: string, nowMs = Date.now()): Promise<void> {
    const payload = this.buildSerializedCache(nowMs);
    const filePath = join(dataDir, SCAN_CACHE_FILE);
    const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}`;
    try {
      await mkdir(dirname(filePath), { recursive: true });
      await writeFile(tmpPath, JSON.stringify(payload), "utf8");
      await rename(tmpPath, filePath);
    } catch {
      try {
        await unlink(tmpPath);
      } catch {
        // Ignore cleanup failure
      }
    }
  }

  scan(options: ScanOptions): UsageSummary {
    const startedMs = Date.now();
    const nowMs = options.nowMs ?? startedMs;
    const state = this.prepareScan(options, nowMs);
    this.processArchives(state);
    for (const dbPath of state.dbPaths) {
      this.processOneDb(state, dbPath);
    }
    return this.finalizeScan(state, startedMs, nowMs);
  }

  async scanAsync(options: ScanOptions, yieldTurn: () => Promise<void>): Promise<UsageSummary> {
    const startedMs = Date.now();
    const nowMs = options.nowMs ?? startedMs;
    const state = this.prepareScan(options, nowMs);
    this.processArchives(state);
    let openedSinceYield = 0;
    for (const dbPath of state.dbPaths) {
      const opened = this.processOneDb(state, dbPath);
      if (opened) {
        openedSinceYield += 1;
        if (openedSinceYield >= 12) {
          openedSinceYield = 0;
          await yieldTurn();
        }
      }
    }
    return this.finalizeScan(state, startedMs, nowMs);
  }

  private prepareScan(options: ScanOptions, nowMs: number) {
    const nowDate = new Date(nowMs);
    const todayStart = startOfLocalDaySeconds(nowDate);
    const yesterdayStart = todayStart - DAY_SECONDS;
    const last30Start = todayStart - 29 * DAY_SECONDS;
    const coldCutoffMs = (todayStart - COLD_DB_CUTOFF_DAYS * DAY_SECONDS) * 1000;

    if (options.forceFull) {
      this.clearCache();
    }

    const { dbPaths, archivePaths, geminiHome } = discoverDatabaseTargets(options);
    this.hasArchivesInLastScan = archivePaths.length > 0;
    const activeDbSet = new Set(dbPaths);
    const activeArchiveSet = new Set(archivePaths);

    for (const cachedKey of this.dbCache.keys()) {
      if (!activeDbSet.has(cachedKey)) this.dbCache.delete(cachedKey);
    }
    for (const cachedKey of this.archiveCache.keys()) {
      if (!activeArchiveSet.has(cachedKey)) this.archiveCache.delete(cachedKey);
    }

    return {
      dbPaths,
      archivePaths,
      geminiHome,
      todayStart,
      yesterdayStart,
      last30Start,
      coldCutoffMs,
      databasesChanged: 0,
      unreadableDatabases: 0,
      generationsScanned: 0,
      skippedLargeRecords: 0,
      scannedSources: new Set<string>(),
      archivedIdsBySource: new Map<string, Set<number>>(),
      allEvents: [] as GenerationEvent[],
      allBuckets: [] as CachedAggregatedBucket[],
      bucketLastActivity: null as number | null,
      perfSamples: [] as PerformanceSample[],
    };
  }

  private processArchives(state: ReturnType<IncrementalUsageScanner["prepareScan"]>): void {
    for (const archivePath of state.archivePaths) {
      const meta = fileFingerprint(archivePath);
      if (!meta) continue;
      let archived = this.archiveCache.get(archivePath);
      if (!archived || archived.fingerprint !== meta.fingerprint) {
        try {
          archived = scanArchiveDb(archivePath, meta.fingerprint);
          this.archiveCache.set(archivePath, archived);
          state.databasesChanged += 1;
        } catch (error) {
          if (isAccessDeniedError(error)) {
            throw new RestrictedAccessError(error instanceof Error ? error.message : String(error));
          }
          state.unreadableDatabases += 1;
          continue;
        }
      }
      for (const src of archived.sourceKeys) state.scannedSources.add(src);
      for (const [src, ids] of archived.generationIdsBySource.entries()) {
        let target = state.archivedIdsBySource.get(src);
        if (!target) {
          target = new Set<number>();
          state.archivedIdsBySource.set(src, target);
        }
        for (const id of ids) target.add(id);
      }
      state.generationsScanned += archived.generationsScanned;
      state.skippedLargeRecords += archived.skippedLargeRecords;
      for (const ev of archived.events) {
        if (ev.timestampSeconds >= state.last30Start) state.allEvents.push(ev);
      }
    }
  }

  private processOneDb(
    state: ReturnType<IncrementalUsageScanner["prepareScan"]>,
    dbPath: string,
  ): boolean {
    const meta = fileFingerprint(dbPath);
    if (!meta) return false;
    const sourceKey = sourceKeyForDatabase(dbPath, state.geminiHome);
    state.scannedSources.add(sourceKey);

    let openedSqlite = false;
    let scanned = this.dbCache.get(dbPath);

    // If an archive DB appeared or an aggregated cache overlaps the hourly window, re-scan live DB.
    const aggregatedInvalid =
      Boolean(scanned?.aggregated) &&
      (state.archivePaths.length > 0 ||
        Boolean(scanned?.buckets?.some((b) => b.dayStart >= state.yesterdayStart)));

    if (!scanned || scanned.fingerprint !== meta.fingerprint || aggregatedInvalid) {
      if (meta.latestMtimeMs < state.coldCutoffMs) {
        // Unmodified for >32 days: cannot contain generations within the 30-day window.
        scanned = {
          fingerprint: meta.fingerprint,
          latestMtimeMs: meta.latestMtimeMs,
          sourceKey,
          generations: [],
          lastActivity: null,
        };
        this.dbCache.set(dbPath, scanned);
      } else {
        openedSqlite = true;
        try {
          scanned = scanConversationDb(dbPath, sourceKey, meta.fingerprint, meta.latestMtimeMs);
          this.dbCache.set(dbPath, scanned);
          state.databasesChanged += 1;
        } catch (error) {
          if (isAccessDeniedError(error)) {
            throw new RestrictedAccessError(error instanceof Error ? error.message : String(error));
          }
          state.unreadableDatabases += 1;
          return true;
        }
      }
    }

    if (scanned.perfSamples) {
      for (const s of scanned.perfSamples) state.perfSamples.push(s);
    }

    if (scanned.aggregated && scanned.buckets) {
      state.skippedLargeRecords += scanned.oversizedCount ?? 0;
      state.generationsScanned += scanned.oversizedCount ?? 0;
      for (const b of scanned.buckets) {
        state.generationsScanned += b.requestCount;
        if (b.dayStart >= state.last30Start) {
          state.allBuckets.push(b);
        }
      }
      if (
        scanned.lastActivity != null &&
        scanned.lastActivity >= state.last30Start &&
        (state.bucketLastActivity === null || scanned.lastActivity > state.bucketLastActivity)
      ) {
        state.bucketLastActivity = scanned.lastActivity;
      }
      return openedSqlite;
    }

    const archivedIds = state.archivedIdsBySource.get(sourceKey);
    for (const item of scanned.generations) {
      const isArchived = archivedIds?.has(item.idx) ?? false;
      if (item.perfSample) state.perfSamples.push(item.perfSample);
      if (isArchived) continue;
      state.generationsScanned += 1;
      if (item.oversized) {
        state.skippedLargeRecords += 1;
        continue;
      }
      if (item.event && item.event.timestampSeconds >= state.last30Start) {
        state.allEvents.push(item.event);
      }
    }
    return openedSqlite;
  }

  private finalizeScan(
    state: ReturnType<IncrementalUsageScanner["prepareScan"]>,
    startedMs: number,
    nowMs: number,
  ): UsageSummary {
    const nowSeconds = Math.floor(nowMs / 1000);
    const { todayStart, yesterdayStart } = state;
    const last3Start = todayStart - 2 * DAY_SECONDS;
    const last7Start = todayStart - 6 * DAY_SECONDS;

    state.allEvents.sort((a, b) => a.timestampSeconds - b.timestampSeconds);

    const todayTotals = emptyTotals();
    const yesterdayTotals = emptyTotals();
    const last3Totals = emptyTotals();
    const last7Totals = emptyTotals();
    const last30Totals = emptyTotals();
    const dailyMap = new Map<string, TokenTotals>();
    const hourlyMap = new Map<string, TokenTotals>();
    const dailyModelMap = new Map<string, Map<string, BucketModelTokens>>();
    const hourlyModelMap = new Map<string, Map<string, BucketModelTokens>>();
    const byModelToday = new Map<string, TokenTotals>();
    const byModelYesterday = new Map<string, TokenTotals>();
    const byModel3 = new Map<string, TokenTotals>();
    const byModel7 = new Map<string, TokenTotals>();
    const byModel30 = new Map<string, TokenTotals>();
    let lastActivity: number | null = state.bucketLastActivity;

    // 1. Fold compact aggregated buckets from historical (>48h) DBs
    for (const b of state.allBuckets) {
      const dayKey = formatLocalDate(new Date(b.dayStart * 1000));
      addBucketToTotals(last30Totals, b);
      addBucketToTotals(getOrCreateTotals(dailyMap, dayKey), b);
      addModelTokensToBucket(dailyModelMap, dayKey, b.model, b.inputTokens, b.outputTokens, b.cachedTokens);
      addBucketToTotals(getOrCreateTotals(byModel30, b.model), b);

      if (b.dayStart >= last3Start && b.dayStart < todayStart + DAY_SECONDS) {
        addBucketToTotals(last3Totals, b);
        addBucketToTotals(getOrCreateTotals(byModel3, b.model), b);
      }
      if (b.dayStart >= last7Start && b.dayStart < todayStart + DAY_SECONDS) {
        addBucketToTotals(last7Totals, b);
        addBucketToTotals(getOrCreateTotals(byModel7, b.model), b);
      }
    }

    // 2. Fold live/recent events
    for (const ev of state.allEvents) {
      const ts = ev.timestampSeconds;
      const d = new Date(ts * 1000);
      const dayKey = formatLocalDate(d);
      const hourKey = formatLocalHour(d);

      addEventToTotals(last30Totals, ev);
      addEventToTotals(getOrCreateTotals(dailyMap, dayKey), ev);
      addModelTokensToBucket(dailyModelMap, dayKey, ev.model, ev.inputTokens, ev.outputTokens, ev.cachedTokens);
      if (ts >= yesterdayStart) {
        addEventToTotals(getOrCreateTotals(hourlyMap, hourKey), ev);
        addModelTokensToBucket(hourlyModelMap, hourKey, ev.model, ev.inputTokens, ev.outputTokens, ev.cachedTokens);
      }
      addEventToTotals(getOrCreateTotals(byModel30, ev.model), ev);

      if (ts >= todayStart && ts < todayStart + DAY_SECONDS) {
        addEventToTotals(todayTotals, ev);
        addEventToTotals(getOrCreateTotals(byModelToday, ev.model), ev);
      } else if (ts >= yesterdayStart && ts < todayStart) {
        addEventToTotals(yesterdayTotals, ev);
        addEventToTotals(getOrCreateTotals(byModelYesterday, ev.model), ev);
      }
      if (ts >= last3Start && ts < todayStart + DAY_SECONDS) {
        addEventToTotals(last3Totals, ev);
        addEventToTotals(getOrCreateTotals(byModel3, ev.model), ev);
      }
      if (ts >= last7Start && ts < todayStart + DAY_SECONDS) {
        addEventToTotals(last7Totals, ev);
        addEventToTotals(getOrCreateTotals(byModel7, ev.model), ev);
      }
      if (lastActivity === null || ts > lastActivity) {
        lastActivity = ts;
      }
    }

    const daily: DailyPoint[] = [...dailyMap.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, totals]) => ({
        date,
        ...totals,
        byModel: [...(dailyModelMap.get(date)?.values() ?? [])],
      }));

    const hourly: HourlyPoint[] = [...hourlyMap.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([hour, totals]) => ({
        hour,
        ...totals,
        byModel: [...(hourlyModelMap.get(hour)?.values() ?? [])],
      }));

    return {
      today: todayTotals,
      yesterday: yesterdayTotals,
      last3Days: last3Totals,
      last7Days: last7Totals,
      last30Days: last30Totals,
      daily,
      hourly,
      byModelToday: mapToSortedModelRows(byModelToday),
      byModelYesterday: mapToSortedModelRows(byModelYesterday),
      byModel3Days: mapToSortedModelRows(byModel3),
      byModel7Days: mapToSortedModelRows(byModel7),
      byModel30Days: mapToSortedModelRows(byModel30),
      recentPerformance: summarizePerformance(state.perfSamples, nowSeconds),
      databasesScanned: state.scannedSources.size,
      databasesChanged: state.databasesChanged,
      generationsScanned: state.generationsScanned,
      skippedLargeRecords: state.skippedLargeRecords,
      unreadableDatabases: state.unreadableDatabases,
      lastActivity,
      scannedAt: nowSeconds,
      scanDurationMs: Math.max(0, Date.now() - startedMs),
    };
  }
}
