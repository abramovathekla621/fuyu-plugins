/**
 * Minimal zero-dependency protobuf wire decoder for Antigravity local SQLite blobs.
 * Extracts token usage events and completed-text response performance samples.
 */

export interface GenerationEvent {
  model: string;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  totalTokens: number;
  timestampSeconds: number;
}

export interface PerformanceSample {
  model: string;
  source: string;
  timestamp: number;
  firstTextSeconds: number;
  bodyTokensPerSecond: number;
}

const MAX_INT64 = (1n << 63n) - 1n;
const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);
const utf8Decoder = new TextDecoder("utf-8", { fatal: true });

type WireValue =
  | { kind: "varint"; value: bigint }
  | { kind: "bytes"; value: Uint8Array };

function decodeVarint(bytes: Uint8Array, offset: number): [bigint, number] | null {
  if (offset >= bytes.length) return null;
  let value = 0n;
  for (let i = 0; i < 10; i += 1) {
    const pos = offset + i;
    if (pos >= bytes.length) return null;
    const byte = bytes[pos];
    const payload = BigInt(byte & 0x7f);
    if (i === 9 && payload > 1n) return null;
    value |= payload << BigInt(i * 7);
    if ((byte & 0x80) === 0) {
      return [value, pos + 1];
    }
  }
  return null;
}

function readField(requested: number, bytes: Uint8Array): WireValue | null {
  let offset = 0;
  while (offset < bytes.length) {
    const decodedTag = decodeVarint(bytes, offset);
    if (!decodedTag) return null;
    const [tag, tagEnd] = decodedTag;
    const fieldNumber = Number(tag >> 3n);
    const wireType = Number(tag & 0x7n);
    if (!Number.isSafeInteger(fieldNumber) || fieldNumber <= 0) return null;

    if (wireType === 0) {
      const decodedVal = decodeVarint(bytes, tagEnd);
      if (!decodedVal) return null;
      const [val, valEnd] = decodedVal;
      if (fieldNumber === requested) return { kind: "varint", value: val };
      offset = valEnd;
    } else if (wireType === 1 || wireType === 5) {
      const width = wireType === 1 ? 8 : 4;
      offset = tagEnd + width;
      if (offset > bytes.length) return null;
    } else if (wireType === 2) {
      const decodedLen = decodeVarint(bytes, tagEnd);
      if (!decodedLen) return null;
      const [lenBig, lenEnd] = decodedLen;
      if (lenBig > MAX_SAFE_BIGINT) return null;
      const length = Number(lenBig);
      const end = lenEnd + length;
      if (end > bytes.length) return null;
      if (fieldNumber === requested) {
        return { kind: "bytes", value: bytes.subarray(lenEnd, end) };
      }
      offset = end;
    } else {
      return null;
    }
  }
  return null;
}

export function bytesField(fieldNumber: number, bytes: Uint8Array): Uint8Array | null {
  const result = readField(fieldNumber, bytes);
  return result?.kind === "bytes" ? result.value : null;
}

export function varintFieldBig(fieldNumber: number, bytes: Uint8Array): bigint | null {
  const result = readField(fieldNumber, bytes);
  return result?.kind === "varint" ? result.value : null;
}

export function varintField(fieldNumber: number, bytes: Uint8Array): number | null {
  const val = varintFieldBig(fieldNumber, bytes);
  if (val === null || val > MAX_SAFE_BIGINT) return null;
  return Number(val);
}

export function stringField(fieldNumber: number, bytes: Uint8Array): string | null {
  const raw = bytesField(fieldNumber, bytes);
  if (!raw) return null;
  try {
    const text = utf8Decoder.decode(raw).trim();
    return text.length > 0 ? text : null;
  } catch {
    return null;
  }
}

export function decodeTimestampSeconds(message: Uint8Array): number | null {
  const secsBig = varintFieldBig(1, message);
  if (secsBig === null || secsBig <= 0n || secsBig > MAX_INT64 || secsBig > MAX_SAFE_BIGINT) {
    return null;
  }
  return Number(secsBig);
}

export function decodeStepTimestamp(stepMetadata: Uint8Array): number | null {
  const ts = bytesField(1, stepMetadata);
  return ts ? decodeTimestampSeconds(ts) : null;
}

/**
 * Extract the exact gen_metadata.idx referenced by steps.metadata (field 20 -> field 3).
 * Proto3 omits field 3 when its value is 0, so a present field 20 without field 3 maps to idx 0.
 */
export function decodeStepGenIdx(stepMetadata: Uint8Array): number | null {
  const ref = bytesField(20, stepMetadata);
  if (!ref) return null;
  return varintField(3, ref) ?? 0;
}

/** Extract the unique generation request ID ("bot-...") stored in steps.metadata (field 9 -> field 7). */
export function decodeStepBotId(stepMetadata: Uint8Array): string | null {
  const usage = bytesField(9, stepMetadata);
  return usage ? stringField(7, usage) : null;
}

/** Extract the unique generation request ID ("bot-...") stored in gen_metadata.data (field 1 -> 4 -> 7). */
export function decodeGenerationBotId(blob: Uint8Array): string | null {
  const wrapped = bytesField(1, blob);
  if (!wrapped) return null;
  const usage = bytesField(4, wrapped);
  return usage ? stringField(7, usage) : null;
}

function decodeDurationSeconds(message: Uint8Array): number | null {
  const secsBig = varintFieldBig(1, message) ?? 0n;
  const nanosBig = varintFieldBig(2, message) ?? 0n;
  if (secsBig > MAX_INT64 || nanosBig >= 1_000_000_000n) return null;
  const value = Number(secsBig) + Number(nanosBig) / 1_000_000_000;
  return value > 0 && Number.isFinite(value) ? value : null;
}

/**
 * Only DONE (status=3), STOP_PATTERN (stop_reason=2) pure text replies qualify
 * for body streaming speed; tool calls can arrive buffered and distort TPS.
 */
export function isCompletedTextStep(status: number | null, payload: Uint8Array | null): boolean {
  if (status !== 3 || !payload) return false;
  const response = bytesField(20, payload);
  if (!response) return false;
  return (
    varintField(12, response) === 2 &&
    stringField(1, response) !== null &&
    bytesField(7, response) === null
  );
}

export function decodePerformanceSample(
  blob: Uint8Array,
  stepTimestamp: number | null,
  source: string,
): PerformanceSample | null {
  if (stepTimestamp === null) return null;
  const wrapped = bytesField(1, blob);
  if (!wrapped) return null;
  const usage = bytesField(4, wrapped);
  if (!usage) return null;
  const bodyTokens = varintField(10, usage);
  if (bodyTokens === null || bodyTokens < 100) return null;

  const firstTextMsg = bytesField(11, wrapped);
  const streamingMsg = bytesField(12, wrapped);
  if (!firstTextMsg || !streamingMsg) return null;

  const firstTextSeconds = decodeDurationSeconds(firstTextMsg);
  const streamingSeconds = decodeDurationSeconds(streamingMsg);
  if (firstTextSeconds === null || streamingSeconds === null || streamingSeconds < 1.0) {
    return null;
  }

  const model = stringField(21, wrapped) ?? stringField(19, wrapped);
  if (!model) return null;

  return {
    model,
    source,
    timestamp: stepTimestamp,
    firstTextSeconds,
    bodyTokensPerSecond: bodyTokens / streamingSeconds,
  };
}

export function decodeGenerationEvent(
  blob: Uint8Array,
  stepTimestamp: number | null,
): GenerationEvent | null {
  const wrapped = bytesField(1, blob);
  if (!wrapped) return null;

  const modelId = stringField(19, wrapped);
  const label = stringField(21, wrapped);
  const usage = bytesField(4, wrapped);
  if (!usage) return null;

  // Field 1 is static systemPromptTokens metadata already included in rawInputTokens/cachedTokens;
  // adding it again double-counts ~1.4K uncached tokens per turn and counts aborted zero-token turns.
  const inputTokens = varintField(2, usage) ?? 0;
  const outputTokens = varintField(3, usage) ?? 0;
  const cachedTokens = varintField(5, usage) ?? 0;

  if (!Number.isSafeInteger(inputTokens)) return null;

  const generated = inputTokens !== 0 || outputTokens !== 0 || cachedTokens !== 0;
  if (!generated) {
    return null;
  }

  const timing = bytesField(9, wrapped);
  const embeddedTs = timing ? bytesField(4, timing) : null;
  const timestampSeconds = (embeddedTs ? decodeTimestampSeconds(embeddedTs) : null) ?? stepTimestamp;
  if (timestampSeconds === null) return null;

  const totalTokens = inputTokens + cachedTokens + outputTokens;
  if (!Number.isSafeInteger(totalTokens)) return null;

  return {
    model: label ?? modelId ?? "Unknown Model",
    inputTokens,
    outputTokens,
    cachedTokens,
    totalTokens,
    timestampSeconds,
  };
}
