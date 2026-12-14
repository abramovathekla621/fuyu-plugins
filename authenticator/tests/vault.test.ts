import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { assert, test } from "fuyu-plugin/testing";
import {
  decryptBackupBundle,
  encryptBackupBundle,
  hashPasscode,
  SecretVault,
  verifyPasscode,
  type SecretsServiceLike,
} from "../src/vault.ts";

function createMemorySecrets(): { service: SecretsServiceLike; map: Map<string, string> } {
  const map = new Map<string, string>();
  const service: SecretsServiceLike = {
    list() {
      return { names: [...map.keys()].sort() };
    },
    get({ name }) {
      return { value: map.get(name) ?? null };
    },
    set({ name, value }) {
      if (!map.has(name) && map.size >= 32) {
        throw new Error("too-many");
      }
      map.set(name, value);
      return { names: [...map.keys()].sort() };
    },
    remove({ name }) {
      map.delete(name);
      return { names: [...map.keys()].sort() };
    },
  };
  return { service, map };
}

test("SecretVault uses envelope encryption with a single unified keychain entry for 50 accounts + passcode and zero plaintext on disk", async (t) => {
  const base = join(process.cwd(), "build");
  mkdirSync(base, { recursive: true });
  const dir = mkdtempSync(join(base, "vault-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const { service, map } = createMemorySecrets();
  const vault = new SecretVault(dir, service);
  await vault.init();

  const entries: Array<[string, string]> = [];
  for (let i = 0; i < 50; i += 1) {
    entries.push([`acc-${i}`, `JBSWY3DPEHPK3PX${String.fromCharCode(65 + (i % 26))}`]);
  }
  vault.setSecretsBatch(entries);
  await vault.setUserPasscode("s3cr3t-pin");

  // Single unified keychain entry ("vault-key") holds both masterKey and lockHash -> at most 1 macOS Keychain prompt
  assert.equal(map.size, 1);
  assert.deepEqual([...map.keys()], ["vault-key"]);

  // Disk file must NOT contain any plaintext Base32 secret or passcode
  const rawVaultFile = readFileSync(join(dir, "secrets.vault.json"), "utf8");
  assert.equal(rawVaultFile.includes("JBSWY3DPEHPK3PX"), false);
  assert.equal(rawVaultFile.includes("s3cr3t-pin"), false);

  // Re-initialize from disk & verify all 50 secrets + passcode survive with strictly 1 keychain get()
  let getCalls = 0;
  const origGet = service.get.bind(service);
  service.get = (params) => {
    getCalls += 1;
    return origGet(params);
  };
  const vault2 = new SecretVault(dir, service);
  await vault2.init();
  assert.equal(getCalls, 1);
  assert.equal(vault2.hasPasscode(), true);
  assert.equal(vault2.verifyUserPasscode("s3cr3t-pin"), true);
  assert.equal(vault2.verifyUserPasscode("wrong-pin"), false);
  for (const [id, expected] of entries) {
    assert.equal(vault2.getSecret(id), expected);
  }

  // Clearing passcode keeps the single master key intact
  await vault2.clearUserPasscode();
  assert.equal(vault2.hasPasscode(), false);
  assert.deepEqual([...map.keys()], ["vault-key"]);
});

test("SecretVault seamlessly migrates legacy v0.1.0 split vault-key + lock-hash into unified single-key v2 bundle", async (t) => {
  const { createCipheriv, randomBytes } = await import("node:crypto");
  const { writeFileSync } = await import("node:fs");
  const base = join(process.cwd(), "build");
  mkdirSync(base, { recursive: true });
  const dir = mkdtempSync(join(base, "vault-migrate-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const legacyMasterKey = randomBytes(32);
  const legacyHash = hashPasscode("legacy-9999");

  // Write a v0.1.0 encrypted secrets.vault.json using legacyMasterKey
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", legacyMasterKey, iv);
  const plaintext = JSON.stringify({ version: 1, secrets: { "acc-legacy": "JBSWY3DPEHPK3PXP" } });
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  writeFileSync(
    join(dir, "secrets.vault.json"),
    JSON.stringify({
      version: 1,
      alg: "aes-256-gcm",
      iv: iv.toString("base64"),
      tag: tag.toString("base64"),
      data: encrypted.toString("base64"),
    }),
    "utf8",
  );

  // Seed split v0.1.0 keychain entries
  const { service, map } = createMemorySecrets();
  map.set("vault-key", legacyMasterKey.toString("base64"));
  map.set("lock-hash", legacyHash);
  assert.equal(map.size, 2);

  const migrated = new SecretVault(dir, service);
  await migrated.init();
  assert.equal(migrated.getSecret("acc-legacy"), "JBSWY3DPEHPK3PXP");
  assert.equal(migrated.hasPasscode(), true);
  assert.equal(migrated.verifyUserPasscode("legacy-9999"), true);

  // Legacy "lock-hash" entry is cleaned up, leaving strictly 1 keychain entry
  assert.equal(map.size, 1);
  assert.deepEqual([...map.keys()], ["vault-key"]);
  assert.equal(map.get("vault-key")?.startsWith("{"), true);

  // Subsequent restarts make strictly 1 keychain get() call
  const getNames: string[] = [];
  const origGet = service.get.bind(service);
  service.get = (params) => {
    getNames.push(params.name);
    return origGet(params);
  };
  const restarted = new SecretVault(dir, service);
  await restarted.init();
  assert.deepEqual(getNames, ["vault-key"]);
  assert.equal(restarted.getSecret("acc-legacy"), "JBSWY3DPEHPK3PXP");
  assert.equal(restarted.verifyUserPasscode("legacy-9999"), true);
});

test("hashPasscode / verifyPasscode use unique salts and constant-time comparison", () => {
  const h1 = hashPasscode("123456");
  const h2 = hashPasscode("123456");
  assert.notEqual(h1, h2);
  assert.equal(verifyPasscode("123456", h1), true);
  assert.equal(verifyPasscode("123456", h2), true);
  assert.equal(verifyPasscode("123457", h1), false);
  assert.equal(verifyPasscode("123456", "corrupted"), false);
});

test("encryptBackupBundle / decryptBackupBundle round-trip and reject bad passphrase or tampering", () => {
  const accounts = [
    {
      issuer: "GitHub",
      account: "alice@example.com",
      secret: "JBSWY3DPEHPK3PXP",
      type: "totp" as const,
      algorithm: "SHA1" as const,
      digits: 6,
      period: 30,
      counter: 0,
      tags: ["Dev"],
      pinned: true,
    },
  ];

  const bundle = encryptBackupBundle("backup-pass-99", accounts);
  assert.equal(bundle.includes("JBSWY3DPEHPK3PXP"), false);

  const restored = decryptBackupBundle("backup-pass-99", bundle);
  assert.equal(restored.length, 1);
  assert.equal(restored[0].issuer, "GitHub");
  assert.equal(restored[0].secret, "JBSWY3DPEHPK3PXP");

  assert.throws(() => decryptBackupBundle("wrong-pass", bundle), /Incorrect backup passphrase/);
  assert.throws(() => encryptBackupBundle("123", accounts), /at least 4/);

  const tampered = JSON.parse(bundle) as Record<string, string>;
  tampered.data = tampered.data.slice(0, -2) + "AA";
  assert.throws(() => decryptBackupBundle("backup-pass-99", JSON.stringify(tampered)), /Incorrect backup passphrase/);
});
