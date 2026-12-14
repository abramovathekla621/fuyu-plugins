import { readFileSync } from "node:fs";
import { join } from "node:path";
import { clipboardV1, systemContextV1 } from "fuyu-plugin/services";
import { assert, createTestHost, test } from "fuyu-plugin/testing";
import {
  METHODS,
  TOPICS,
  type ActionResult,
  type AuthPluginState,
  type ExportBackupResult,
  type ImportBatchResult,
  type RestoreBackupResult,
} from "../src/protocol.ts";

test("host enforces lock gate, timeout expiry, system lock auto-lock, clipboard copy/paste, HOTP and encrypted backup", async (t) => {
  const copied: string[] = [];
  const pasted: string[] = [];

  const host = await createTestHost({
    services: [
      [
        clipboardV1,
        {
          history: () => ({ items: [] }),
          copyText: ({ text }: { text: string }) => {
            copied.push(text);
            return { ok: true as const };
          },
          pasteText: ({ text }: { text: string }) => {
            pasted.push(text);
            return { ok: true as const };
          },
        },
      ],
    ],
  });
  t.after(() => host.stop());

  const sysContext = host.provide(systemContextV1, {
    snapshot: () => ({
      app: null,
      idle: { idle: false, seconds: 0 },
      locked: false,
      power: { onBattery: null, percent: null, saver: null },
      network: { online: true, kind: "wifi" as const, metered: null },
      displays: { count: 1, primary: null },
    }),
  });

  await host.idle();
  host.expectStatus("running");

  // 1. Add TOTP & HOTP accounts
  const afterTotp = (await host.call(METHODS.addAccount, {
    issuer: "GitHub",
    account: "alice@example.com",
    secret: "JBSWY3DPEHPK3PXP",
    type: "totp",
    tags: ["Dev"],
    pinned: true,
  })) as AuthPluginState;
  assert.equal(afterTotp.accounts.length, 1);
  assert.equal(afterTotp.accounts[0].code?.length, 6);

  const afterHotp = (await host.call(METHODS.addAccount, {
    issuer: "YubiKey",
    account: "slot-1",
    secret: "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ",
    type: "hotp",
    counter: 0,
  })) as AuthPluginState;
  assert.equal(afterHotp.accounts.length, 2);
  const hotpId = afterHotp.accounts[1].id;
  assert.equal(afterHotp.accounts[1].code, "755224");

  // Step HOTP counter -> code advances from counter 0 to counter 1 (RFC 4226)
  const stepped = (await host.call(METHODS.stepHotp, { id: hotpId })) as AuthPluginState;
  assert.equal(stepped.accounts.find((a) => a.id === hotpId)?.code, "287082");

  // Verify config.json never contains raw secrets
  const configText = readFileSync(join(host.dataDir, "config.json"), "utf8");
  assert.equal(configText.includes("JBSWY3DPEHPK3PXP"), false);
  assert.equal(configText.includes("GEZDGNBVGY3TQOJQ"), false);

  // 2. Copy & paste actions route through clipboard/v1
  const githubId = afterTotp.accounts[0].id;
  const copyRes = (await host.call(METHODS.copyCode, { id: githubId })) as ActionResult;
  assert.equal(copyRes.ok, true);
  assert.equal(copied.length, 1);
  assert.equal(copied[0], copyRes.code);

  const pasteRes = (await host.call(METHODS.pasteCode, { id: githubId })) as ActionResult;
  assert.equal(pasteRes.ok, true);
  assert.equal(pasted.length, 1);
  assert.equal(pasted[0], pasteRes.code);

  // 3. Set passcode -> lock enabled & unlocked for 15 min, only 1 unified keychain key stored
  const withLock = (await host.call(METHODS.setPasscode, { newPasscode: "my-pass-2026" })) as AuthPluginState;
  assert.equal(withLock.lock.hasPasscode, true);
  assert.equal(withLock.lock.lockEnabled, true);
  assert.equal(withLock.lock.locked, false);
  assert.deepEqual(Object.keys(host.secrets()).sort(), ["vault-key"]);

  // 4. Manual lock -> hard host-side lock gate hides ALL codes and blocks mutations/copy
  const lockedState = (await host.call(METHODS.lockNow)) as AuthPluginState;
  assert.equal(lockedState.lock.locked, true);
  assert.equal(lockedState.accounts[0].code, null);
  assert.equal(lockedState.accounts[0].nextCode, null);

  await assert.rejects(() => host.call(METHODS.copyCode, { id: githubId }), /Vault is locked/);
  await assert.rejects(
    () => host.call(METHODS.importText, { text: "otpauth://totp/Test:a?secret=JBSWY3DPEHPK3PXP" }),
    /Vault is locked/,
  );

  // 5. Wrong passcode 5 times triggers 30s cooldown
  for (let i = 0; i < 5; i += 1) {
    const bad = (await host.call(METHODS.unlock, { passcode: "wrong" })) as { ok: boolean; error?: string };
    assert.equal(bad.ok, false);
  }
  const duringCooldown = (await host.call(METHODS.unlock, { passcode: "my-pass-2026" })) as {
    ok: boolean;
    error?: string;
  };
  assert.equal(duringCooldown.ok, false);
  assert.match(duringCooldown.error ?? "", /^cooldown:/);

  // After 31s cooldown expires, right passcode unlocks
  await host.clock.advance(31_000);
  await host.idle();
  const unlocked = (await host.call(METHODS.unlock, { passcode: "my-pass-2026" })) as {
    ok: boolean;
    state: AuthPluginState;
  };
  assert.equal(unlocked.ok, true);
  assert.equal(unlocked.state.lock.locked, false);
  assert.equal(unlocked.state.accounts[0].code?.length, 6);

  // 6. Timeout expiration (15 min) automatically locks the vault
  await host.clock.advance(15 * 60_000 + 2_000);
  await host.idle();
  const afterTimeout = (await host.call(METHODS.getState)) as AuthPluginState;
  assert.equal(afterTimeout.lock.locked, true);
  assert.equal(afterTimeout.accounts[0].code, null);

  // 7. System screen lock & sleep events via system-context/v1 immediately lock the vault
  await host.call(METHODS.unlock, { passcode: "my-pass-2026" });
  const beforeSysLock = (await host.call(METHODS.getState)) as AuthPluginState;
  assert.equal(beforeSysLock.lock.locked, false);

  sysContext.emit("lock", { locked: true });
  await host.idle();
  const afterSysLock = (await host.call(METHODS.getState)) as AuthPluginState;
  assert.equal(afterSysLock.lock.locked, true);
  assert.equal(afterSysLock.accounts[0].code, null);

  await host.call(METHODS.unlock, { passcode: "my-pass-2026" });
  sysContext.emit("sleep", { asleep: false, since: Date.now() - 60_000 });
  await host.idle();
  const afterSleep = (await host.call(METHODS.getState)) as AuthPluginState;
  assert.equal(afterSleep.lock.locked, true);

  // 8. Command "lock" immediately locks vault
  await host.call(METHODS.unlock, { passcode: "my-pass-2026" });
  await host.command("lock");
  await host.idle();
  const afterCmd = (await host.call(METHODS.getState)) as AuthPluginState;
  assert.equal(afterCmd.lock.locked, true);

  // 9. Export encrypted backup, delete accounts, and restore from encrypted backup
  await host.call(METHODS.unlock, { passcode: "my-pass-2026" });
  const exported = (await host.call(METHODS.exportBackup, { passphrase: "vault-backup-key" })) as ExportBackupResult;
  assert.equal(exported.ok, true);
  assert.equal(exported.count, 2);
  assert.ok(exported.bundle);

  await host.call(METHODS.deleteAccount, { id: githubId });
  await host.call(METHODS.deleteAccount, { id: hotpId });
  const emptyState = (await host.call(METHODS.getState)) as AuthPluginState;
  assert.equal(emptyState.accounts.length, 0);

  const restored = (await host.call(METHODS.restoreBackup, {
    passphrase: "vault-backup-key",
    bundle: exported.bundle,
  })) as RestoreBackupResult;
  assert.equal(restored.ok, true);
  assert.equal(restored.added, 2);

  // Batch import skips duplicates
  const dupImport = (await host.call(METHODS.importText, {
    text: "otpauth://totp/GitHub:alice%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=GitHub",
  })) as ImportBatchResult;
  assert.equal(dupImport.added, 0);
  assert.equal(dupImport.skipped, 1);

  // Batch import with optional issuer/account decorates bare Base32 secrets
  const bareImport = (await host.call(METHODS.importText, {
    text: "ONSWG4TFOQONSWG4TF",
    issuer: "Cloudflare",
    account: "ops-note",
  })) as ImportBatchResult;
  assert.equal(bareImport.added, 1);
  const afterBare = (await host.call(METHODS.getState)) as AuthPluginState;
  const cfAcc = afterBare.accounts.find((a) => a.issuer === "Cloudflare");
  assert.ok(cfAcc);
  assert.equal(cfAcc.account, "ops-note");

  // Update remark/issuer/tags works cleanly
  const afterRename = (await host.call(METHODS.updateAccount, {
    id: cfAcc.id,
    issuer: "Cloudflare Prod",
    account: "ops-updated",
    tags: ["Ops"],
    pinned: true,
  })) as AuthPluginState;
  const renamed = afterRename.accounts.find((a) => a.id === cfAcc.id);
  assert.equal(renamed?.issuer, "Cloudflare Prod");
  assert.equal(renamed?.account, "ops-updated");
  assert.deepEqual(renamed?.tags, ["Ops"]);
  assert.equal(renamed?.pinned, true);

  assert.ok(host.published.some((msg) => msg.topic === TOPICS.state));

  // Disabling leaves zero dangling timers
  await host.disable();
  assert.equal(host.clock.pending(), 0);
});

test("host asks keychain at most once on startup failure (no background retry storm) and recovers on explicit retryVault", async (t) => {
  const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = await import("node:fs");
  const { apply } = await import("../src/host.ts");
  const base = join(process.cwd(), "build");
  mkdirSync(base, { recursive: true });
  const dataDir = mkdtempSync(join(base, "host-retry-"));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));

  // Simulate an existing vault whose master key is in OS Keychain
  const secretMap = new Map<string, string>();
  const { randomBytes } = await import("node:crypto");
  secretMap.set("vault-key", JSON.stringify({ v: 2, key: randomBytes(32).toString("base64"), lockHash: null }));
  writeFileSync(join(dataDir, "config.json"), JSON.stringify({ version: 1, config: {}, accounts: [] }), "utf8");

  let failOnce = true;
  let getCalls = 0;
  const handlers = new Map<string, (params?: unknown) => Promise<unknown>>();
  const timers: Array<{ fn: () => void; ms: number; cancelled: boolean }> = [];
  const sysListeners = new Map<string, (event?: unknown) => void>();

  const fakeCtx = {
    dataDir,
    clients: {
      handle: (method: string, fn: (params?: unknown) => Promise<unknown>) => {
        handlers.set(method, fn);
        return async () => {};
      },
      publish: () => {},
    },
    commands: { register: () => async () => {} },
    services: {
      list: () => [],
      get: () => ({
        on: (ev: string, cb: (event?: unknown) => void) => {
          sysListeners.set(ev, cb);
          return async () => {};
        },
      }),
    },
    inject: () => {},
    effect: () => {},
    setInterval: () => async () => {},
    setTimeout: (fn: () => void, ms = 0) => {
      const entry = { fn, ms, cancelled: false };
      timers.push(entry);
      return async () => {
        entry.cancelled = true;
      };
    },
  };

  const { readyPromise } = apply(fakeCtx as never, {
    secrets: {
      list: () => ({ names: [...secretMap.keys()].sort() }),
      get: ({ name }: { name: string }) => {
        getCalls += 1;
        if (failOnce) {
          failOnce = false;
          throw new Error("the Rust handler for pluginKernel.secretGet did not finish in 30000 ms");
        }
        return { value: secretMap.get(name) ?? null };
      },
      set: ({ name, value }: { name: string; value: string }) => {
        secretMap.set(name, value);
        return { names: [...secretMap.keys()].sort() };
      },
      remove: ({ name }: { name: string }) => {
        secretMap.delete(name);
        return { names: [...secretMap.keys()].sort() };
      },
    },
  });

  await readyPromise;
  assert.equal(getCalls, 1, "startup asks OS keychain only once");
  assert.equal(timers.length, 0, "no background startup retry timers scheduled");

  const getState = handlers.get(METHODS.getState);
  const retryVault = handlers.get(METHODS.retryVault);
  const addAccount = handlers.get(METHODS.addAccount);
  const lockNow = handlers.get(METHODS.lockNow);
  assert.ok(getState && retryVault && addAccount && lockNow);

  // Passive polls, wake/unlock events, and blocked mutations must NOT re-prompt OS Keychain
  const failedState = (await getState()) as AuthPluginState;
  assert.match(failedState.vaultError ?? "", /30000 ms/);
  assert.equal(failedState.lock.locked, true);

  await getState();
  await lockNow();
  sysListeners.get("lock")?.({ locked: false });
  sysListeners.get("sleep")?.({ asleep: false });
  await assert.rejects(() => addAccount({ issuer: "X", secret: "JBSWY3DPEHPK3PXP" }), /30000 ms/);
  assert.equal(getCalls, 1, "no passive or wake retries re-trigger keychain dialogs");

  // Explicit user click on retryVault immediately recovers with 1 single keychain read
  const recovered = (await retryVault()) as AuthPluginState;
  assert.equal(getCalls, 2);
  assert.equal(recovered.vaultError, null);
  assert.equal(recovered.lock.locked, false);

  const added = (await addAccount({
    issuer: "Recovered",
    account: "ok",
    secret: "JBSWY3DPEHPK3PXP",
  })) as AuthPluginState;
  assert.equal(added.accounts.length, 1);
  assert.equal(added.accounts[0].code?.length, 6);
});

test("settings entrypoint registers settings.section/v1 with required pluginsV3 category", async () => {
  const { readFileSync: readSource } = await import("node:fs");
  const src = readSource(join(process.cwd(), "src", "settings.tsx"), "utf8");
  assert.match(src, /ctx\.slots\.add\(\s*"settings\.section\/v1"[\s\S]*category:\s*"pluginsV3"/);
});
