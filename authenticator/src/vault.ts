/// <reference types="node" />
import { createCipheriv, createDecipheriv, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ImportedAccount } from "./importers.ts";

export interface SecretsServiceLike {
  list(): Promise<{ names: string[] }> | { names: string[] };
  get(params: { name: string }): Promise<{ value: string | null }> | { value: string | null };
  set(params: { name: string; value: string }): Promise<{ names: string[] }> | { names: string[] };
  remove(params: { name: string }): Promise<{ names: string[] }> | { names: string[] };
}

const VAULT_KEY_NAME = "vault-key";
const LEGACY_LOCK_HASH_NAME = "lock-hash";
const VAULT_FILE = "secrets.vault.json";
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 } as const;

interface KeychainBundleV2 {
  v: 2;
  key: string;
  lockHash: string | null;
}

function serializeVaultKeyRecord(masterKey: Buffer, lockHash: string | null): string {
  const bundle: KeychainBundleV2 = {
    v: 2,
    key: masterKey.toString("base64"),
    lockHash,
  };
  return JSON.stringify(bundle);
}

function parseVaultKeyRecord(raw: string): { masterKey: Buffer; lockHash: string | null; isV2: boolean } {
  const trimmed = raw.trim();
  if (trimmed.startsWith("{")) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new Error("Stored keychain vault bundle is corrupted");
    }
    const obj = parsed as Partial<KeychainBundleV2>;
    if (!obj || obj.v !== 2 || typeof obj.key !== "string") {
      throw new Error("Unsupported keychain vault bundle version");
    }
    const decoded = Buffer.from(obj.key, "base64");
    if (decoded.length !== 32) {
      throw new Error("Stored keychain vault key has unexpected length");
    }
    const lockHash = typeof obj.lockHash === "string" && obj.lockHash.length > 0 ? obj.lockHash : null;
    return { masterKey: decoded, lockHash, isV2: true };
  }

  const decoded = Buffer.from(trimmed, "base64");
  if (decoded.length !== 32) {
    throw new Error("Stored keychain vault key has unexpected length");
  }
  return { masterKey: decoded, lockHash: null, isV2: false };
}

interface EncryptedEnvelope {
  version: 1;
  alg: "aes-256-gcm";
  iv: string;
  tag: string;
  data: string;
}

interface VaultPayload {
  version: 1;
  secrets: Record<string, string>;
}

interface EncryptedBackupEnvelope {
  format: "fuyu-2fa-backup";
  version: 1;
  kdf: "scrypt";
  salt: string;
  iv: string;
  tag: string;
  data: string;
}

function atomicWriteJson(filePath: string, data: unknown): void {
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  renameSync(tmpPath, filePath);
}

function encryptAesGcm(key: Buffer, plaintext: string): EncryptedEnvelope {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    version: 1,
    alg: "aes-256-gcm",
    iv: iv.toString("base64"),
    tag: tag.toString("base64"),
    data: encrypted.toString("base64"),
  };
}

function decryptAesGcm(key: Buffer, envelope: EncryptedEnvelope): string {
  const iv = Buffer.from(envelope.iv, "base64");
  const tag = Buffer.from(envelope.tag, "base64");
  const data = Buffer.from(envelope.data, "base64");
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
  return decrypted.toString("utf8");
}

export function hashPasscode(passcode: string): string {
  const salt = randomBytes(16);
  const derived = scryptSync(passcode, salt, 32, SCRYPT_PARAMS);
  return `v1$${salt.toString("base64")}$${derived.toString("base64")}`;
}

export function verifyPasscode(passcode: string, stored: string): boolean {
  const parts = stored.split("$");
  if (parts.length !== 3 || parts[0] !== "v1") return false;
  try {
    const salt = Buffer.from(parts[1], "base64");
    const expected = Buffer.from(parts[2], "base64");
    if (salt.length < 8 || expected.length !== 32) return false;
    const derived = scryptSync(passcode, salt, 32, SCRYPT_PARAMS);
    return timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function encryptBackupBundle(passphrase: string, accounts: ImportedAccount[]): string {
  if (passphrase.length < 4) {
    throw new Error("Backup passphrase must be at least 4 characters");
  }
  const salt = randomBytes(16);
  const key = scryptSync(passphrase, salt, 32, SCRYPT_PARAMS);
  const inner = encryptAesGcm(key, JSON.stringify({ accounts }));
  const bundle: EncryptedBackupEnvelope = {
    format: "fuyu-2fa-backup",
    version: 1,
    kdf: "scrypt",
    salt: salt.toString("base64"),
    iv: inner.iv,
    tag: inner.tag,
    data: inner.data,
  };
  return JSON.stringify(bundle, null, 2);
}

export function decryptBackupBundle(passphrase: string, rawJson: string): ImportedAccount[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error("Invalid backup JSON file");
  }
  const env = parsed as Partial<EncryptedBackupEnvelope>;
  if (
    !env ||
    env.format !== "fuyu-2fa-backup" ||
    env.version !== 1 ||
    typeof env.salt !== "string" ||
    typeof env.iv !== "string" ||
    typeof env.tag !== "string" ||
    typeof env.data !== "string"
  ) {
    throw new Error("Unsupported backup file format");
  }
  const salt = Buffer.from(env.salt, "base64");
  const key = scryptSync(passphrase, salt, 32, SCRYPT_PARAMS);
  let plaintext: string;
  try {
    plaintext = decryptAesGcm(key, {
      version: 1,
      alg: "aes-256-gcm",
      iv: env.iv,
      tag: env.tag,
      data: env.data,
    });
  } catch {
    throw new Error("Incorrect backup passphrase or corrupted backup file");
  }
  const payload = JSON.parse(plaintext) as { accounts?: unknown };
  if (!Array.isArray(payload.accounts)) {
    throw new Error("Backup payload missing accounts list");
  }
  return payload.accounts as ImportedAccount[];
}

export class SecretVault {
  private readonly dataDir: string;
  private readonly secretsService: SecretsServiceLike;
  private masterKey: Buffer | null = null;
  private cache = new Map<string, string>();
  private lockHash: string | null = null;

  constructor(dataDir: string, secretsService: SecretsServiceLike) {
    this.dataDir = dataDir;
    this.secretsService = secretsService;
  }

  private vaultPath(): string {
    return join(this.dataDir, VAULT_FILE);
  }

  async init(): Promise<void> {
    mkdirSync(this.dataDir, { recursive: true });

    let knownNames: Set<string> | null = null;
    if (typeof this.secretsService.list === "function") {
      try {
        const listed = await this.secretsService.list();
        if (Array.isArray(listed?.names)) {
          knownNames = new Set(listed.names);
        }
      } catch {
        knownNames = null;
      }
    }

    const vaultFileOnDisk = existsSync(this.vaultPath());
    if (knownNames !== null && !knownNames.has(VAULT_KEY_NAME) && !vaultFileOnDisk) {
      const generated = randomBytes(32);
      await this.secretsService.set({
        name: VAULT_KEY_NAME,
        value: serializeVaultKeyRecord(generated, null),
      });
      this.masterKey = generated;
      this.lockHash = null;
      this.loadEncryptedVault();
      return;
    }

    const existingKey = await this.secretsService.get({ name: VAULT_KEY_NAME });
    if (existingKey?.value) {
      const parsed = parseVaultKeyRecord(existingKey.value);
      this.masterKey = parsed.masterKey;
      if (parsed.isV2) {
        this.lockHash = parsed.lockHash;
        if (knownNames?.has(LEGACY_LOCK_HASH_NAME)) {
          try {
            await this.secretsService.remove({ name: LEGACY_LOCK_HASH_NAME });
          } catch {
            // Non-fatal best-effort cleanup of migrated v0.1.0 entry
          }
        }
      } else {
        const hasLegacyHash = knownNames === null || knownNames.has(LEGACY_LOCK_HASH_NAME);
        if (hasLegacyHash) {
          const existingHash = await this.secretsService.get({ name: LEGACY_LOCK_HASH_NAME });
          this.lockHash = existingHash?.value ?? null;
        } else {
          this.lockHash = null;
        }
        try {
          await this.secretsService.set({
            name: VAULT_KEY_NAME,
            value: serializeVaultKeyRecord(this.masterKey, this.lockHash),
          });
          if (hasLegacyHash) {
            await this.secretsService.remove({ name: LEGACY_LOCK_HASH_NAME });
          }
        } catch {
          // Non-fatal: keep loaded masterKey & lockHash in memory for this session
        }
      }
    } else if (vaultFileOnDisk) {
      throw new Error("Vault file exists on disk, but the master key was not found in the OS keychain");
    } else {
      const generated = randomBytes(32);
      await this.secretsService.set({
        name: VAULT_KEY_NAME,
        value: serializeVaultKeyRecord(generated, null),
      });
      this.masterKey = generated;
      this.lockHash = null;
    }

    this.loadEncryptedVault();
  }

  private loadEncryptedVault(): void {
    this.cache.clear();
    const path = this.vaultPath();
    if (!existsSync(path)) return;
    if (!this.masterKey) throw new Error("Vault master key not initialized");
    const raw = readFileSync(path, "utf8");
    const envelope = JSON.parse(raw) as EncryptedEnvelope;
    const plaintext = decryptAesGcm(this.masterKey, envelope);
    const payload = JSON.parse(plaintext) as VaultPayload;
    if (payload && payload.secrets && typeof payload.secrets === "object") {
      for (const [id, secret] of Object.entries(payload.secrets)) {
        if (typeof secret === "string" && secret.length > 0) {
          this.cache.set(id, secret);
        }
      }
    }
  }

  private persistEncryptedVault(): void {
    if (!this.masterKey) throw new Error("Vault master key not initialized");
    mkdirSync(this.dataDir, { recursive: true });
    const payload: VaultPayload = {
      version: 1,
      secrets: Object.fromEntries(this.cache.entries()),
    };
    const envelope = encryptAesGcm(this.masterKey, JSON.stringify(payload));
    atomicWriteJson(this.vaultPath(), envelope);
  }

  getSecret(accountId: string): string | null {
    return this.cache.get(accountId) ?? null;
  }

  setSecret(accountId: string, secretBase32: string): void {
    this.cache.set(accountId, secretBase32);
    this.persistEncryptedVault();
  }

  setSecretsBatch(entries: Array<[string, string]>): void {
    for (const [id, secret] of entries) {
      this.cache.set(id, secret);
    }
    this.persistEncryptedVault();
  }

  deleteSecret(accountId: string): void {
    if (!this.cache.has(accountId)) return;
    this.cache.delete(accountId);
    this.persistEncryptedVault();
  }

  hasPasscode(): boolean {
    return Boolean(this.lockHash);
  }

  verifyUserPasscode(passcode: string): boolean {
    if (!this.lockHash) return false;
    return verifyPasscode(passcode, this.lockHash);
  }

  async setUserPasscode(passcode: string): Promise<void> {
    if (!this.masterKey) throw new Error("Vault master key not initialized");
    const hash = hashPasscode(passcode);
    await this.secretsService.set({
      name: VAULT_KEY_NAME,
      value: serializeVaultKeyRecord(this.masterKey, hash),
    });
    this.lockHash = hash;
  }

  async clearUserPasscode(): Promise<void> {
    if (!this.masterKey) throw new Error("Vault master key not initialized");
    await this.secretsService.set({
      name: VAULT_KEY_NAME,
      value: serializeVaultKeyRecord(this.masterKey, null),
    });
    this.lockHash = null;
  }
}
