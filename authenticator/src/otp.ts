/// <reference types="node" />
import { createHmac } from "node:crypto";
import type { OtpAlgorithm, OtpType } from "./protocol.ts";

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const BASE32_LOOKUP = new Map<string, number>(
  BASE32_ALPHABET.split("").map((ch, idx) => [ch, idx]),
);

const STEAM_ALPHABET = "23456789BCDFGHJKMNPQRTVWXY";

export function normalizeBase32(input: string): string {
  return input
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "")
    .replace(/=+$/g, "");
}

export function isValidBase32(input: string): boolean {
  const cleaned = normalizeBase32(input);
  if (cleaned.length < 8) return false;
  for (let i = 0; i < cleaned.length; i += 1) {
    if (!BASE32_LOOKUP.has(cleaned[i])) return false;
  }
  return true;
}

export function decodeBase32(input: string): Buffer {
  const cleaned = normalizeBase32(input);
  if (cleaned.length === 0) {
    throw new Error("Empty Base32 secret");
  }
  const bytes: number[] = [];
  let buffer = 0;
  let bitsLeft = 0;
  for (let i = 0; i < cleaned.length; i += 1) {
    const val = BASE32_LOOKUP.get(cleaned[i]);
    if (val === undefined) {
      throw new Error(`Invalid Base32 character: ${cleaned[i]}`);
    }
    buffer = (buffer << 5) | val;
    bitsLeft += 5;
    if (bitsLeft >= 8) {
      bitsLeft -= 8;
      bytes.push((buffer >>> bitsLeft) & 0xff);
    }
  }
  if (bytes.length === 0) {
    throw new Error("Base32 secret decoded to 0 bytes");
  }
  return Buffer.from(bytes);
}

export function encodeBase32(data: Uint8Array): string {
  let out = "";
  let buffer = 0;
  let bitsLeft = 0;
  for (let i = 0; i < data.length; i += 1) {
    buffer = (buffer << 8) | data[i];
    bitsLeft += 8;
    while (bitsLeft >= 5) {
      bitsLeft -= 5;
      out += BASE32_ALPHABET[(buffer >>> bitsLeft) & 0x1f];
    }
  }
  if (bitsLeft > 0) {
    out += BASE32_ALPHABET[(buffer << (5 - bitsLeft)) & 0x1f];
  }
  return out;
}

function nodeHashName(algorithm: OtpAlgorithm): "sha1" | "sha256" | "sha512" {
  switch (algorithm) {
    case "SHA256":
      return "sha256";
    case "SHA512":
      return "sha512";
    default:
      return "sha1";
  }
}

function counterToBuffer(counter: number): Buffer {
  const buf = Buffer.alloc(8);
  const big = BigInt(Math.max(0, Math.floor(counter)));
  buf.writeBigUInt64BE(big, 0);
  return buf;
}

function dynamicTruncate(digest: Buffer): number {
  const offset = digest[digest.length - 1] & 0x0f;
  return (
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff)
  ) >>> 0;
}

export function generateHotp(
  secretBytes: Buffer,
  counter: number,
  options: { algorithm?: OtpAlgorithm; digits?: number } = {},
): string {
  const algorithm = options.algorithm ?? "SHA1";
  const digits = options.digits && options.digits >= 6 && options.digits <= 8 ? options.digits : 6;
  const hmac = createHmac(nodeHashName(algorithm), secretBytes);
  hmac.update(counterToBuffer(counter));
  const digest = hmac.digest();
  const binary = dynamicTruncate(digest);
  const modulo = 10 ** digits;
  return String(binary % modulo).padStart(digits, "0");
}

export function generateSteamCodeAtStep(secretBytes: Buffer, step: number): string {
  const hmac = createHmac("sha1", secretBytes);
  hmac.update(counterToBuffer(step));
  const digest = hmac.digest();
  let codePoint = dynamicTruncate(digest);
  let out = "";
  for (let i = 0; i < 5; i += 1) {
    out += STEAM_ALPHABET[codePoint % STEAM_ALPHABET.length];
    codePoint = Math.floor(codePoint / STEAM_ALPHABET.length);
  }
  return out;
}

export interface OtpComputation {
  code: string;
  nextCode: string | null;
  remainingSec: number;
  period: number;
  progress: number;
  step: number;
}

export function computeOtp(
  secretBase32: string,
  params: {
    type: OtpType;
    algorithm: OtpAlgorithm;
    digits: number;
    period: number;
    counter: number;
  },
  nowMs = Date.now(),
): OtpComputation {
  const secretBytes = decodeBase32(secretBase32);
  if (params.type === "hotp") {
    const code = generateHotp(secretBytes, params.counter, {
      algorithm: params.algorithm,
      digits: params.digits,
    });
    return {
      code,
      nextCode: null,
      remainingSec: 0,
      period: 0,
      progress: 1,
      step: params.counter,
    };
  }

  const period = params.period >= 5 && params.period <= 300 ? Math.floor(params.period) : 30;
  const nowSec = Math.floor(nowMs / 1000);
  const step = Math.floor(nowSec / period);
  const elapsedSec = ((nowSec % period) + period) % period;
  const remainingSec = period - elapsedSec;
  const progress = Math.max(0, Math.min(1, remainingSec / period));

  if (params.type === "steam") {
    return {
      code: generateSteamCodeAtStep(secretBytes, step),
      nextCode: generateSteamCodeAtStep(secretBytes, step + 1),
      remainingSec,
      period,
      progress,
      step,
    };
  }

  return {
    code: generateHotp(secretBytes, step, {
      algorithm: params.algorithm,
      digits: params.digits,
    }),
    nextCode: generateHotp(secretBytes, step + 1, {
      algorithm: params.algorithm,
      digits: params.digits,
    }),
    remainingSec,
    period,
    progress,
    step,
  };
}
