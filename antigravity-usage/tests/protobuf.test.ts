import { assert, test } from "fuyu-plugin/testing";
import {
  decodeGenerationBotId,
  decodeGenerationEvent,
  decodePerformanceSample,
  decodeStepBotId,
  decodeStepGenIdx,
  decodeStepTimestamp,
  isCompletedTextStep,
} from "../src/protobuf.ts";

function encodeVarint(val: bigint | number): number[] {
  let v = typeof val === "bigint" ? val : BigInt(val);
  const out: number[] = [];
  for (;;) {
    const byte = Number(v & 0x7fn);
    v >>= 7n;
    out.push(v === 0n ? byte : byte | 0x80);
    if (v === 0n) return out;
  }
}

function fieldScalar(num: number, val: bigint | number): number[] {
  return [...encodeVarint((BigInt(num) << 3n) | 0n), ...encodeVarint(val)];
}

function fieldBytes(num: number, payload: number[] | string): number[] {
  const bytes = typeof payload === "string" ? [...new TextEncoder().encode(payload)] : payload;
  return [...encodeVarint((BigInt(num) << 3n) | 2n), ...encodeVarint(bytes.length), ...bytes];
}

function makeBlob(opts: {
  sysTokens?: number;
  rawInput?: number;
  output?: number;
  cached?: number;
  thinking?: number;
  bodyTokens?: number;
  firstTextSec?: number;
  firstTextNanos?: number;
  streamSec?: number;
  streamNanos?: number;
  modelId?: string;
  label?: string;
  embeddedTs?: number;
  botId?: string;
}): Uint8Array {
  const usage: number[] = [];
  if (opts.sysTokens !== undefined) usage.push(...fieldScalar(1, opts.sysTokens));
  if (opts.rawInput !== undefined) usage.push(...fieldScalar(2, opts.rawInput));
  if (opts.output !== undefined) usage.push(...fieldScalar(3, opts.output));
  if (opts.cached !== undefined) usage.push(...fieldScalar(5, opts.cached));
  if (opts.botId !== undefined) usage.push(...fieldBytes(7, opts.botId));
  if (opts.thinking !== undefined) usage.push(...fieldScalar(9, opts.thinking));
  if (opts.bodyTokens !== undefined) usage.push(...fieldScalar(10, opts.bodyTokens));

  const wrapped: number[] = [...fieldBytes(4, usage)];
  if (opts.embeddedTs !== undefined) {
    wrapped.push(...fieldBytes(9, fieldBytes(4, fieldScalar(1, opts.embeddedTs))));
  }
  if (opts.firstTextSec !== undefined) {
    wrapped.push(
      ...fieldBytes(11, [
        ...fieldScalar(1, opts.firstTextSec),
        ...fieldScalar(2, opts.firstTextNanos ?? 0),
      ]),
    );
  }
  if (opts.streamSec !== undefined) {
    wrapped.push(
      ...fieldBytes(12, [
        ...fieldScalar(1, opts.streamSec),
        ...fieldScalar(2, opts.streamNanos ?? 0),
      ]),
    );
  }
  if (opts.modelId) wrapped.push(...fieldBytes(19, opts.modelId));
  if (opts.label) wrapped.push(...fieldBytes(21, opts.label));
  return new Uint8Array(fieldBytes(1, wrapped));
}

function makeTextPayload(stopReason: number, withTools: boolean): Uint8Array {
  const inner = [...fieldBytes(1, "hello world"), ...fieldScalar(12, stopReason)];
  if (withTools) inner.push(...fieldBytes(7, ""));
  return new Uint8Array(fieldBytes(20, inner));
}

test("decodes generation token counts without double-counting system prompt, and drops aborted zero-token turns", () => {
  const blob = makeBlob({
    sysTokens: 120,
    rawInput: 380,
    output: 90,
    cached: 1500,
    modelId: "gemini-4-neon",
    label: "Gemini 4 Neon (XHigh)",
    embeddedTs: 1_796_600_000,
    botId: "bot-req-123",
  });
  const ev = decodeGenerationEvent(blob, 1_796_500_000);
  assert.ok(ev);
  assert.equal(ev.model, "Gemini 4 Neon (XHigh)");
  // Field 1 (sysTokens) is already included in rawInput/cachedTokens and must not be added again.
  assert.equal(ev.inputTokens, 380);
  assert.equal(ev.outputTokens, 90);
  assert.equal(ev.cachedTokens, 1500);
  assert.equal(ev.totalTokens, 1970);
  assert.equal(ev.timestampSeconds, 1_796_600_000);
  assert.equal(decodeGenerationBotId(blob), "bot-req-123");

  // Aborted turn with only static system prompt tokens and zero generated tokens must return null.
  const aborted = makeBlob({
    sysTokens: 1427,
    modelId: "gemini-4-carbon",
    label: "Gemini 4 Carbon (High)",
    embeddedTs: 1_796_600_100,
  });
  assert.equal(decodeGenerationEvent(aborted, 1_796_600_100), null);

  // Step metadata: timestamp + gen_idx (including proto3 omitted 0) + botId
  const metaZero = new Uint8Array([
    ...fieldBytes(1, fieldScalar(1, 1_796_512_345)),
    ...fieldBytes(9, fieldBytes(7, "bot-req-0")),
    ...fieldBytes(20, fieldBytes(1, "traj-uuid")),
  ]);
  assert.equal(decodeStepTimestamp(metaZero), 1_796_512_345);
  assert.equal(decodeStepGenIdx(metaZero), 0);
  assert.equal(decodeStepBotId(metaZero), "bot-req-0");

  const metaIdx = new Uint8Array([
    ...fieldBytes(1, fieldScalar(1, 1_796_512_999)),
    ...fieldBytes(20, [...fieldBytes(1, "traj-uuid"), ...fieldScalar(3, 199)]),
  ]);
  assert.equal(decodeStepGenIdx(metaIdx), 199);
});

test("decodes performance sample and rejects tool calls or short streams", () => {
  assert.equal(isCompletedTextStep(3, makeTextPayload(2, false)), true);
  assert.equal(isCompletedTextStep(3, makeTextPayload(2, true)), false);
  assert.equal(isCompletedTextStep(3, makeTextPayload(1, false)), false);
  assert.equal(isCompletedTextStep(1, makeTextPayload(2, false)), false);

  const good = makeBlob({
    output: 1600,
    thinking: 600,
    bodyTokens: 1000,
    firstTextSec: 4,
    firstTextNanos: 250_000_000,
    streamSec: 6,
    streamNanos: 250_000_000,
    modelId: "gemini-test",
  });
  const sample = decodePerformanceSample(good, 1_800_000_000, "antigravity-cli");
  assert.ok(sample);
  assert.equal(sample.firstTextSeconds, 4.25);
  assert.equal(sample.bodyTokensPerSecond, 160);
  assert.equal(sample.model, "gemini-test");

  const tooShort = makeBlob({
    output: 120,
    bodyTokens: 99,
    firstTextSec: 1,
    streamSec: 2,
    modelId: "gemini-test",
  });
  assert.equal(decodePerformanceSample(tooShort, 1_800_000_000, "antigravity"), null);
});
