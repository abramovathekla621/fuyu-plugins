/// <reference types="node" />
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { assert, createTestHost, test } from "fuyu-plugin/testing";
import { METHODS, TOPICS, type UsagePluginState } from "../src/protocol.ts";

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

test("host starts, syncs pricing, incrementally refreshes in background, and handles config updates", async (t) => {
  const fixtureDir = mkdtempSync(join(tmpdir(), "fuyu-agy-host-"));
  t.after(() => rmSync(fixtureDir, { recursive: true, force: true }));

  const convDir = join(fixtureDir, "conversations");
  mkdirSync(convDir, { recursive: true });
  const nowMs = Date.now();
  const nowSec = Math.floor(nowMs / 1000);
  const dbPath = join(convDir, "session-a.db");

  const db = new DatabaseSync(dbPath);
  db.exec(`
    CREATE TABLE steps (idx INTEGER PRIMARY KEY, step_type INTEGER, status INTEGER, metadata BLOB, step_payload BLOB);
    CREATE TABLE gen_metadata (idx INTEGER PRIMARY KEY, data BLOB);
  `);
  db.prepare("INSERT INTO gen_metadata (idx, data) VALUES (?, ?)").run(
    1,
    makeGenBlob("Gemini 4 Neon (XHigh)", 1000, 200, 3000, nowSec - 120),
  );
  db.close();

  const geminiMd = `
## Gemini 4 Neon {% id="gemini-4-neon" %}
{% tabs %}
  {% tab title="Standard" %}
  {% table %}
  * Input price
  * Free
  * $3.00
  ---
  * Output price
  * Free
  * $15.00
  ---
  * Context caching price
  * Free
  * $0.15
  {% /table %}
  {% /tab %}
{% /tabs %}
`;
  const claudeMd = `
| Model | Base Input Tokens | 5m Cache Writes | 1h Cache Writes | Cache Hits & Refreshes | Output Tokens |
| --- | --- | --- | --- | --- | --- |
| **Claude Opus 4.6** | $5 / MTok | $6.25 / MTok | $10 / MTok | $0.50 / MTok | $25 / MTok |
`;

  let geminiFetchCount = 0;
  let rateFetchCount = 0;
  const host = await createTestHost({
    data: {
      "config.json": {
        refreshIntervalSec: 30,
        defaultRange: "today",
        barStyle: "both",
        currency: "USD",
        autoFetchRate: true,
        fallbackRate: 7.25,
        scanDefaultGemini: false,
        extraDirs: [fixtureDir],
      },
    },
    fetch: (req) => {
      const url = typeof req === "string" ? req : req.url;
      if (url.includes("aistudio.google.com")) {
        geminiFetchCount += 1;
        return new Response(geminiMd, { status: 200 });
      }
      if (url.includes("platform.claude.com")) return new Response(claudeMd, { status: 200 });
      if (url.includes("open.er-api.com")) {
        rateFetchCount += 1;
        return new Response(JSON.stringify({ rates: { CNY: 7.21 } }), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    },
  });
  t.after(() => host.stop());

  // Lazy activation via window:island wakes the host on the first island call
  await host.call(METHODS.getState);
  await host.idle();
  host.expectStatus("running");

  const initial = (await host.call(METHODS.getState)) as UsagePluginState;
  assert.equal(initial.usage?.today.totalTokens, 4200);
  assert.equal(initial.usage?.today.requestCount, 1);
  assert.equal(initial.pricing.source, "official");
  assert.equal(initial.exchangeRate.rate, 7.21);
  assert.ok(host.published.some((msg) => msg.topic === TOPICS.state));

  // Append a second generation to the SQLite DB, then advance virtual clock by 30s
  const db2 = new DatabaseSync(dbPath);
  db2.prepare("INSERT INTO gen_metadata (idx, data) VALUES (?, ?)").run(
    2,
    makeGenBlob("Claude Opus 4.6", 500, 100, 1000, nowSec - 60),
  );
  db2.close();

  const beforeCount = host.published.length;
  await host.clock.advance(30_000);
  await host.idle();

  // Background incremental poll picked up the new record and broadcast it automatically
  const after = (await host.call(METHODS.getState)) as UsagePluginState;
  assert.equal(after.usage?.today.requestCount, 2);
  assert.equal(after.usage?.today.totalTokens, 5800);
  assert.ok(host.published.length > beforeCount, "background tick should publish updated state");

  // Updating config persists and reflects immediately
  const updated = (await host.call(METHODS.updateConfig, {
    currency: "CNY",
    barStyle: "cost",
  })) as UsagePluginState;
  assert.equal(updated.config.currency, "CNY");
  assert.equal(updated.config.barStyle, "cost");

  // Registered refresh command works cleanly
  await host.command("refresh");
  await host.idle();
  assert.equal(geminiFetchCount, 1);
  assert.equal(rateFetchCount, 1);
  host.expectStatus("running");

  // Disabling the plugin disposes cleanly and leaves no dangling timers
  await host.disable();
  assert.equal(host.clock.pending(), 0);
});
