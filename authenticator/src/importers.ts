/// <reference types="node" />
import { encodeBase32, isValidBase32, normalizeBase32 } from "./otp.ts";
import type { OtpAlgorithm, OtpType } from "./protocol.ts";

export interface ImportedAccount {
  issuer: string;
  account: string;
  secret: string;
  type: OtpType;
  algorithm: OtpAlgorithm;
  digits: number;
  period: number;
  counter: number;
  tags?: string[];
  color?: string;
  pinned?: boolean;
}

function normalizeAlgorithm(raw: string | undefined | null): OtpAlgorithm {
  const up = (raw ?? "SHA1").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (up === "SHA256") return "SHA256";
  if (up === "SHA512") return "SHA512";
  return "SHA1";
}

function normalizeDigits(raw: unknown, type: OtpType): number {
  if (type === "steam") return 5;
  const n = Number(raw);
  if (Number.isInteger(n) && n >= 6 && n <= 8) return n;
  return 6;
}

function normalizePeriod(raw: unknown): number {
  const n = Number(raw);
  if (Number.isInteger(n) && n >= 5 && n <= 300) return n;
  return 30;
}

function splitLabel(rawLabel: string, explicitIssuer: string): { issuer: string; account: string } {
  let decoded = rawLabel.replace(/^\/+/, "");
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    // keep raw label on malformed percent-encoding
  }
  const colonIdx = decoded.indexOf(":");
  if (colonIdx > 0) {
    const labelIssuer = decoded.slice(0, colonIdx).trim();
    const account = decoded.slice(colonIdx + 1).trim();
    return {
      issuer: explicitIssuer.trim() || labelIssuer || "Account",
      account: account || labelIssuer,
    };
  }
  const trimmed = decoded.trim();
  if (explicitIssuer.trim()) {
    return { issuer: explicitIssuer.trim(), account: trimmed || explicitIssuer.trim() };
  }
  return { issuer: trimmed || "Account", account: "" };
}

export function parseOtpAuthUri(rawUri: string): ImportedAccount | null {
  const trimmed = rawUri.trim();
  if (!trimmed.toLowerCase().startsWith("otpauth://")) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  let type: OtpType;
  if (host === "hotp") {
    type = "hotp";
  } else if (host === "totp") {
    type = "totp";
  } else {
    return null;
  }

  const secretParam = url.searchParams.get("secret") ?? "";
  const secret = normalizeBase32(secretParam);
  if (!isValidBase32(secret)) return null;

  const issuerParam = url.searchParams.get("issuer") ?? "";
  const { issuer, account } = splitLabel(url.pathname, issuerParam);
  const encoderParam = (url.searchParams.get("encoder") ?? "").toLowerCase();
  const digitsParam = url.searchParams.get("digits");
  if (
    type === "totp" &&
    (encoderParam === "steam" ||
      (issuer.toLowerCase() === "steam" && digitsParam === "5"))
  ) {
    type = "steam";
  }

  const algorithm = normalizeAlgorithm(url.searchParams.get("algorithm"));
  const digits = normalizeDigits(digitsParam, type);
  const period = type === "hotp" ? 0 : normalizePeriod(url.searchParams.get("period"));
  const counterRaw = Number(url.searchParams.get("counter") ?? 0);
  const counter = Number.isFinite(counterRaw) && counterRaw >= 0 ? Math.floor(counterRaw) : 0;

  return {
    issuer,
    account,
    secret,
    type,
    algorithm,
    digits,
    period,
    counter,
  };
}

interface ProtoField {
  fieldNumber: number;
  wireType: number;
  varint?: bigint;
  bytes?: Uint8Array;
}

function readVarint(buf: Uint8Array, start: number): { value: bigint; next: number } {
  let result = 0n;
  let shift = 0n;
  let pos = start;
  while (pos < buf.length && shift <= 63n) {
    const byte = buf[pos++];
    result |= BigInt(byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) {
      return { value: result, next: pos };
    }
    shift += 7n;
  }
  throw new Error("Truncated protobuf varint");
}

function decodeProtoFields(buf: Uint8Array): ProtoField[] {
  const fields: ProtoField[] = [];
  let pos = 0;
  while (pos < buf.length) {
    const tag = readVarint(buf, pos);
    pos = tag.next;
    const wireType = Number(tag.value & 7n);
    const fieldNumber = Number(tag.value >> 3n);
    if (wireType === 0) {
      const val = readVarint(buf, pos);
      pos = val.next;
      fields.push({ fieldNumber, wireType, varint: val.value });
    } else if (wireType === 2) {
      const len = readVarint(buf, pos);
      pos = len.next;
      const size = Number(len.value);
      if (size < 0 || pos + size > buf.length) {
        throw new Error("Truncated protobuf bytes field");
      }
      fields.push({ fieldNumber, wireType, bytes: buf.subarray(pos, pos + size) });
      pos += size;
    } else if (wireType === 1) {
      pos += 8;
    } else if (wireType === 5) {
      pos += 4;
    } else {
      throw new Error(`Unsupported protobuf wire type: ${wireType}`);
    }
  }
  return fields;
}

function decodeMigrationOtpParam(buf: Uint8Array): ImportedAccount | null {
  const fields = decodeProtoFields(buf);
  let secretBytes: Uint8Array | null = null;
  let name = "";
  let issuer = "";
  let algEnum = 1;
  let digitsEnum = 1;
  let typeEnum = 2;
  let counter = 0;

  for (const field of fields) {
    if (field.fieldNumber === 1 && field.bytes) secretBytes = field.bytes;
    else if (field.fieldNumber === 2 && field.bytes) name = Buffer.from(field.bytes).toString("utf8");
    else if (field.fieldNumber === 3 && field.bytes) issuer = Buffer.from(field.bytes).toString("utf8");
    else if (field.fieldNumber === 4 && field.varint !== undefined) algEnum = Number(field.varint);
    else if (field.fieldNumber === 5 && field.varint !== undefined) digitsEnum = Number(field.varint);
    else if (field.fieldNumber === 6 && field.varint !== undefined) typeEnum = Number(field.varint);
    else if (field.fieldNumber === 7 && field.varint !== undefined) counter = Number(field.varint);
  }

  if (!secretBytes || secretBytes.length === 0) return null;
  const secret = encodeBase32(secretBytes);
  const parsedLabel = splitLabel(name, issuer);
  const algorithm: OtpAlgorithm = algEnum === 2 ? "SHA256" : algEnum === 3 ? "SHA512" : "SHA1";
  const type: OtpType = typeEnum === 1 ? "hotp" : "totp";
  const digits = digitsEnum === 2 ? 8 : 6;

  return {
    issuer: parsedLabel.issuer,
    account: parsedLabel.account,
    secret,
    type,
    algorithm,
    digits,
    period: type === "hotp" ? 0 : 30,
    counter: Math.max(0, counter),
  };
}

export function parseGoogleMigrationUri(rawUri: string): ImportedAccount[] {
  const trimmed = rawUri.trim();
  if (!trimmed.toLowerCase().startsWith("otpauth-migration://")) return [];
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return [];
  }
  const dataParam = url.searchParams.get("data");
  if (!dataParam) return [];
  const normalizedB64 = dataParam.replace(/ /g, "+").replace(/-/g, "+").replace(/_/g, "/");
  const rawBytes = Buffer.from(normalizedB64, "base64");
  const outerFields = decodeProtoFields(rawBytes);
  const results: ImportedAccount[] = [];
  for (const field of outerFields) {
    if (field.fieldNumber === 1 && field.bytes) {
      const item = decodeMigrationOtpParam(field.bytes);
      if (item) results.push(item);
    }
  }
  return results;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function parseJsonImport(rawText: string): ImportedAccount[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return [];
  }
  const results: ImportedAccount[] = [];

  const pushEntry = (
    issuerRaw: unknown,
    accountRaw: unknown,
    secretRaw: unknown,
    opts: { type?: unknown; algorithm?: unknown; digits?: unknown; period?: unknown; counter?: unknown; tags?: unknown } = {},
  ) => {
    if (typeof secretRaw !== "string") return;
    if (secretRaw.trim().toLowerCase().startsWith("otpauth://")) {
      const fromUri = parseOtpAuthUri(secretRaw);
      if (fromUri) {
        if (typeof issuerRaw === "string" && issuerRaw.trim()) fromUri.issuer = issuerRaw.trim();
        if (typeof accountRaw === "string" && accountRaw.trim() && !fromUri.account) fromUri.account = accountRaw.trim();
        results.push(fromUri);
      }
      return;
    }
    const secret = normalizeBase32(secretRaw);
    if (!isValidBase32(secret)) return;
    const rawType = typeof opts.type === "string" ? opts.type.toLowerCase() : "totp";
    const type: OtpType = rawType === "hotp" ? "hotp" : rawType === "steam" ? "steam" : "totp";
    const issuer = typeof issuerRaw === "string" && issuerRaw.trim() ? issuerRaw.trim() : "Account";
    const account = typeof accountRaw === "string" ? accountRaw.trim() : "";
    const tags = Array.isArray(opts.tags)
      ? opts.tags.filter((t): t is string => typeof t === "string" && t.trim().length > 0).map((t) => t.trim())
      : undefined;
    results.push({
      issuer,
      account,
      secret,
      type,
      algorithm: normalizeAlgorithm(typeof opts.algorithm === "string" ? opts.algorithm : undefined),
      digits: normalizeDigits(opts.digits, type),
      period: type === "hotp" ? 0 : normalizePeriod(opts.period),
      counter: Math.max(0, Math.floor(Number(opts.counter) || 0)),
      tags,
    });
  };

  if (Array.isArray(parsed)) {
    for (const item of parsed) {
      const rec = asRecord(item);
      if (!rec) continue;
      pushEntry(rec.issuer ?? rec.name, rec.account ?? rec.label ?? rec.username, rec.secret ?? rec.uri, rec);
    }
    return results;
  }

  const root = asRecord(parsed);
  if (!root) return results;

  // Aegis format: { db: { entries: [...] } }
  const aegisDb = asRecord(root.db);
  if (aegisDb && Array.isArray(aegisDb.entries)) {
    for (const entry of aegisDb.entries) {
      const rec = asRecord(entry);
      const info = asRecord(rec?.info);
      if (!rec || !info) continue;
      pushEntry(rec.issuer || rec.name, rec.name, info.secret, {
        type: rec.type,
        algorithm: info.algo,
        digits: info.digits,
        period: info.period,
        counter: info.counter,
        tags: rec.groups,
      });
    }
    return results;
  }

  // 2FAS format: { services: [...] }
  if (Array.isArray(root.services)) {
    for (const svc of root.services) {
      const rec = asRecord(svc);
      const otp = asRecord(rec?.otp);
      if (!rec) continue;
      pushEntry(otp?.issuer ?? rec.name, otp?.account ?? otp?.label ?? "", rec.secret, {
        type: otp?.tokenType,
        algorithm: otp?.algorithm,
        digits: otp?.digits,
        period: otp?.period,
        counter: otp?.counter,
      });
    }
    return results;
  }

  // Bitwarden export: { items: [{ name, login: { username, totp } }] }
  if (Array.isArray(root.items)) {
    for (const item of root.items) {
      const rec = asRecord(item);
      const login = asRecord(rec?.login);
      if (!rec || !login || typeof login.totp !== "string" || !login.totp.trim()) continue;
      pushEntry(rec.name, login.username ?? "", login.totp);
    }
    return results;
  }

  // Generic object with accounts array
  if (Array.isArray(root.accounts)) {
    for (const item of root.accounts) {
      const rec = asRecord(item);
      if (!rec) continue;
      pushEntry(rec.issuer ?? rec.name, rec.account ?? rec.username, rec.secret ?? rec.uri, rec);
    }
  }

  return results;
}

export function parseAnyImportText(rawText: string): { accounts: ImportedAccount[]; errors: string[] } {
  const trimmed = rawText.trim();
  if (!trimmed) return { accounts: [], errors: ["Empty import input"] };

  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    const fromJson = parseJsonImport(trimmed);
    if (fromJson.length > 0) return { accounts: fromJson, errors: [] };
    return { accounts: [], errors: ["JSON parsed with no valid TOTP/HOTP entries"] };
  }

  const lines = trimmed
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"));

  const accounts: ImportedAccount[] = [];
  const errors: string[] = [];

  for (const line of lines) {
    if (line.toLowerCase().startsWith("otpauth-migration://")) {
      try {
        const migrated = parseGoogleMigrationUri(line);
        if (migrated.length > 0) accounts.push(...migrated);
        else errors.push("Google Authenticator migration URI contained no valid accounts");
      } catch (err) {
        errors.push(`Invalid migration URI: ${err instanceof Error ? err.message : String(err)}`);
      }
      continue;
    }

    if (line.toLowerCase().startsWith("otpauth://")) {
      const parsed = parseOtpAuthUri(line);
      if (parsed) accounts.push(parsed);
      else errors.push(`Invalid otpauth URI: ${line.slice(0, 48)}`);
      continue;
    }

    const normalizedLine = normalizeBase32(line);
    const looksLikeStandaloneSecret =
      isValidBase32(line) &&
      normalizedLine.length >= 16 &&
      (/[2-7]/.test(normalizedLine) || line === line.toUpperCase());
    if (looksLikeStandaloneSecret) {
      accounts.push({
        issuer: "Account",
        account: "",
        secret: normalizedLine,
        type: "totp",
        algorithm: "SHA1",
        digits: 6,
        period: 30,
        counter: 0,
      });
      continue;
    }

    errors.push(`Unrecognized line: ${line.slice(0, 48)}`);
  }

  return { accounts, errors };
}

export function formatOtpAuthUri(item: ImportedAccount): string {
  const kind = item.type === "hotp" ? "hotp" : "totp";
  const label = item.account
    ? `${encodeURIComponent(item.issuer)}:${encodeURIComponent(item.account)}`
    : encodeURIComponent(item.issuer);
  const params = new URLSearchParams();
  params.set("secret", normalizeBase32(item.secret));
  if (item.issuer) params.set("issuer", item.issuer);
  if (item.algorithm !== "SHA1") params.set("algorithm", item.algorithm);
  if (item.type === "steam") {
    params.set("digits", "5");
    params.set("encoder", "steam");
  } else if (item.digits !== 6) {
    params.set("digits", String(item.digits));
  }
  if (kind === "totp" && item.period && item.period !== 30) {
    params.set("period", String(item.period));
  }
  if (kind === "hotp") {
    params.set("counter", String(Math.max(0, item.counter)));
  }
  return `otpauth://${kind}/${label}?${params.toString()}`;
}
