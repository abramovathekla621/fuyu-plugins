import type { Context } from "fuyu-plugin";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  CheckIcon,
  FingerprintIcon,
  LockIcon,
  PinIcon,
  RefreshIcon,
  ShieldKeyIcon,
  UnlockIcon,
} from "./icons.tsx";
import { bindLocale, currentLocale, onLocaleChange } from "./locale.ts";
import {
  ACCENT_PALETTE,
  formatOtpCode,
  LOCK_TIMEOUT_OPTIONS,
  type AccountMeta,
  type OtpAlgorithm,
  type OtpType,
  type PreviewOtpResult,
} from "./protocol.ts";
import { PAGE_TITLE, textFor } from "./text.ts";
import { useAuth } from "./useAuth.ts";
import "./styles.css";

interface BarcodeDetectorLike {
  detect(source: ImageBitmapSource): Promise<Array<{ rawValue?: string }>>;
}

interface BarcodeDetectorCtor {
  new (options?: { formats?: string[] }): BarcodeDetectorLike;
}

function getBarcodeDetectorCtor(): BarcodeDetectorCtor | null {
  const g = globalThis as unknown as { BarcodeDetector?: BarcodeDetectorCtor };
  return typeof g.BarcodeDetector === "function" ? g.BarcodeDetector : null;
}

export default function apply(ctx: Context) {
  bindLocale(ctx);

  function SettingsSection() {
    const locale = useSyncExternalStore(onLocaleChange, currentLocale);
    const copy = textFor(locale);
    const s = copy.settings;
    const {
      state,
      updateConfig,
      addAccount,
      importText,
      updateAccount,
      deleteAccount,
      reorderAccounts,
      previewOtp,
      setPasscode,
      removePasscode,
      unlock,
      unlockBiometric,
      lockNow,
      exportBackup,
      restoreBackup,
      retryVault,
    } = useAuth(ctx);

    const { config, lock, accounts, vaultError } = state;

    // Inline unlock inside Settings if vault is locked
    const [unlockInput, setUnlockInput] = useState("");
    const [unlockMsg, setUnlockMsg] = useState<string | null>(null);

    // Security passcode form
    const [currentPass, setCurrentPass] = useState("");
    const [newPass, setNewPass] = useState("");
    const [confirmPass, setConfirmPass] = useState("");
    const [passMsg, setPassMsg] = useState<{ text: string; isError?: boolean } | null>(null);

    // Add / Import tabs
    const [addTab, setAddTab] = useState<"manual" | "import">("manual");
    const [issuer, setIssuer] = useState("");
    const [accountName, setAccountName] = useState("");
    const [secret, setSecret] = useState("");
    const [otpType, setOtpType] = useState<OtpType>("totp");
    const [algorithm, setAlgorithm] = useState<OtpAlgorithm>("SHA1");
    const [digits, setDigits] = useState(6);
    const [period, setPeriod] = useState(30);
    const [tagsInput, setTagsInput] = useState("");
    const [color, setColor] = useState<string>(ACCENT_PALETTE[0]);
    const [preview, setPreview] = useState<PreviewOtpResult | null>(null);
    const [addMsg, setAddMsg] = useState<{ text: string; isError?: boolean } | null>(null);

    const [importRaw, setImportRaw] = useState("");
    const [importMsg, setImportMsg] = useState<{ text: string; isError?: boolean } | null>(null);
    const qrFileRef = useRef<HTMLInputElement | null>(null);

    // Account edit / delete confirm
    const [editingId, setEditingId] = useState<string | null>(null);
    const [editIssuer, setEditIssuer] = useState("");
    const [editAccount, setEditAccount] = useState("");
    const [editTags, setEditTags] = useState("");
    const [editColor, setEditColor] = useState<string>(ACCENT_PALETTE[0]);
    const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

    // Encrypted backup & restore
    const [backupPass, setBackupPass] = useState("");
    const [backupMsg, setBackupMsg] = useState<{ text: string; isError?: boolean } | null>(null);
    const [restoreRaw, setRestoreRaw] = useState("");
    const [restorePass, setRestorePass] = useState("");
    const [restoreMsg, setRestoreMsg] = useState<{ text: string; isError?: boolean } | null>(null);
    const restoreFileRef = useRef<HTMLInputElement | null>(null);
    const downloadUrlRef = useRef<string | null>(null);

    useEffect(() => {
      return () => {
        if (downloadUrlRef.current) {
          URL.revokeObjectURL(downloadUrlRef.current);
          downloadUrlRef.current = null;
        }
      };
    }, []);

    // Live OTP preview while typing a manual secret
    useEffect(() => {
      if (!secret.trim()) {
        setPreview(null);
        return;
      }
      let cancelled = false;
      void previewOtp({
        secret,
        type: otpType,
        algorithm,
        digits: otpType === "steam" ? 5 : digits,
        period: otpType === "hotp" ? 0 : period,
        counter: 0,
      }).then((res) => {
        if (!cancelled && res) setPreview(res);
      });
      return () => {
        cancelled = true;
      };
    }, [secret, otpType, algorithm, digits, period, previewOtp]);

    const handleInlineUnlock = async (e: React.FormEvent) => {
      e.preventDefault();
      if (!unlockInput) return;
      const res = await unlock(unlockInput);
      if (res?.ok) {
        setUnlockInput("");
        setUnlockMsg(null);
      } else {
        setUnlockMsg(copy.page.wrongPasscode);
      }
    };

    const handleSavePasscode = async () => {
      setPassMsg(null);
      if (newPass.length < 4) {
        setPassMsg({ text: s.passcodeTooShort, isError: true });
        return;
      }
      if (newPass !== confirmPass) {
        setPassMsg({ text: s.passcodeMismatch, isError: true });
        return;
      }
      try {
        await setPasscode(newPass, lock.hasPasscode ? currentPass : undefined);
        setCurrentPass("");
        setNewPass("");
        setConfirmPass("");
        setPassMsg({ text: s.passcodeSaved });
      } catch (err) {
        setPassMsg({ text: err instanceof Error ? err.message : String(err), isError: true });
      }
    };

    const handleRemovePasscode = async () => {
      setPassMsg(null);
      try {
        await removePasscode(currentPass);
        setCurrentPass("");
        setNewPass("");
        setConfirmPass("");
        setPassMsg({ text: s.passcodeRemoved });
      } catch (err) {
        setPassMsg({ text: err instanceof Error ? err.message : String(err), isError: true });
      }
    };

    const handleAddManual = async (e: React.FormEvent) => {
      e.preventDefault();
      setAddMsg(null);
      const tags = tagsInput
        .split(/[,，]/)
        .map((t) => t.trim())
        .filter(Boolean);
      try {
        await addAccount({
          issuer: issuer.trim() || "Account",
          account: accountName.trim(),
          secret: secret.trim(),
          type: otpType,
          algorithm,
          digits: otpType === "steam" ? 5 : digits,
          period: otpType === "hotp" ? 0 : period,
          tags,
          color,
        });
        setIssuer("");
        setAccountName("");
        setSecret("");
        setTagsInput("");
        setPreview(null);
        setAddMsg({ text: s.addedOk });
      } catch (err) {
        setAddMsg({ text: err instanceof Error ? err.message : String(err), isError: true });
      }
    };

    const handleBatchImport = async () => {
      setImportMsg(null);
      if (!importRaw.trim()) return;
      try {
        const res = await importText(importRaw);
        if (res.added > 0 || res.skipped > 0) {
          setImportMsg({ text: copy.page.importedSummary(res.added, res.skipped) });
          setImportRaw("");
        } else {
          setImportMsg({ text: res.errors[0] ?? copy.clipboard.nothingFound, isError: true });
        }
      } catch (err) {
        setImportMsg({ text: err instanceof Error ? err.message : String(err), isError: true });
      }
    };

    const handleQrFileSelected = async (file: File | undefined) => {
      if (!file) return;
      setImportMsg(null);
      const Detector = getBarcodeDetectorCtor();
      if (!Detector) {
        setImportMsg({ text: s.qrUnsupported, isError: true });
        return;
      }
      try {
        const bitmap = await createImageBitmap(file);
        const detector = new Detector({ formats: ["qr_code"] });
        const detected = await detector.detect(bitmap);
        bitmap.close?.();
        const values = detected.map((d) => d.rawValue?.trim() ?? "").filter(Boolean);
        if (values.length === 0) {
          setImportMsg({ text: s.qrNoCode, isError: true });
          return;
        }
        setImportRaw((prev) => (prev.trim() ? `${prev.trim()}\n${values.join("\n")}` : values.join("\n")));
        setImportMsg({ text: s.qrFound(values.length) });
      } catch (err) {
        setImportMsg({ text: err instanceof Error ? err.message : s.qrNoCode, isError: true });
      }
    };

    const startEdit = (acc: AccountMeta) => {
      setEditingId(acc.id);
      setEditIssuer(acc.issuer);
      setEditAccount(acc.account);
      setEditTags(acc.tags.join(", "));
      setEditColor(acc.color);
    };

    const commitEdit = async () => {
      if (!editingId) return;
      const tags = editTags
        .split(/[,，]/)
        .map((t) => t.trim())
        .filter(Boolean);
      await updateAccount({
        id: editingId,
        issuer: editIssuer.trim(),
        account: editAccount.trim(),
        tags,
        color: editColor,
      });
      setEditingId(null);
    };

    const moveAccount = (index: number, delta: -1 | 1) => {
      const target = index + delta;
      if (target < 0 || target >= accounts.length) return;
      const ids = accounts.map((a) => a.id);
      const [moved] = ids.splice(index, 1);
      ids.splice(target, 0, moved);
      void reorderAccounts(ids);
    };

    const handleExportBackup = async (mode: "copy" | "download") => {
      setBackupMsg(null);
      const res = await exportBackup(backupPass);
      if (!res?.ok || !res.bundle) {
        setBackupMsg({ text: res?.error ?? s.passcodeTooShort, isError: true });
        return;
      }
      if (mode === "copy") {
        try {
          await navigator.clipboard.writeText(res.bundle);
          setBackupMsg({ text: s.exportSuccess(res.count ?? 0) });
        } catch (err) {
          setBackupMsg({ text: err instanceof Error ? err.message : String(err), isError: true });
        }
        return;
      }
      if (downloadUrlRef.current) {
        URL.revokeObjectURL(downloadUrlRef.current);
      }
      const blob = new Blob([res.bundle], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      downloadUrlRef.current = url;
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `fuyu-2fa-backup-${new Date().toISOString().slice(0, 10)}.fuyu-2fa.json`;
      anchor.click();
      setBackupMsg({ text: s.exportSuccess(res.count ?? 0) });
    };

    const handleRestoreBackup = async () => {
      setRestoreMsg(null);
      const res = await restoreBackup(restorePass, restoreRaw);
      if (!res?.ok) {
        setRestoreMsg({ text: res?.error ?? "Restore failed", isError: true });
        return;
      }
      setRestoreRaw("");
      setRestorePass("");
      setRestoreMsg({ text: s.restoreSuccess(res.added, res.skipped) });
    };

    const qrSupported = Boolean(getBarcodeDetectorCtor());

    return (
      <div className="fa-root fa-settings">
        {/* Vault Error Recovery Banner */}
        {vaultError && (
          <div className="fa-section">
            <div className="fa-section-head">
              <span className="fa-section-title">{copy.page.vaultErrorTitle}</span>
              <button
                type="button"
                className="fa-btn fa-btn-primary"
                onClick={() => void retryVault()}
              >
                <RefreshIcon size={13} />
                {copy.page.retryVaultBtn}
              </button>
            </div>
            <div className="fa-section-desc">{copy.page.vaultErrorHint}</div>
            <div className="fa-toast is-error">{vaultError}</div>
          </div>
        )}

        {/* Locked Gate Banner */}
        {!vaultError && lock.locked && (
          <div className="fa-section">
            <div className="fa-section-head">
              <span className="fa-section-title">{copy.page.lockedTitle}</span>
              <LockIcon size={15} />
            </div>
            <div className="fa-section-desc">{s.unlockRequiredFirst}</div>
            <form className="fa-unlock-form" style={{ maxWidth: 360 }} onSubmit={(e) => void handleInlineUnlock(e)}>
              <input
                type="password"
                className="fa-input"
                value={unlockInput}
                onChange={(e) => setUnlockInput(e.target.value)}
                placeholder={copy.page.passcodePlaceholder}
              />
              <button type="submit" className="fa-btn fa-btn-primary" disabled={!unlockInput}>
                <UnlockIcon size={13} />
                {copy.page.unlockBtn}
              </button>
              {lock.biometricAvailable && (
                <button
                  type="button"
                  className="fa-btn"
                  onClick={() => void unlockBiometric()}
                >
                  <FingerprintIcon size={14} />
                  {lock.biometricLabel ?? "Touch ID"}
                </button>
              )}
            </form>
            {unlockMsg && <div className="fa-toast is-error">{unlockMsg}</div>}
          </div>
        )}

        {/* Section 1: Security & Access Lock */}
        <div className="fa-section">
          <div className="fa-section-head">
            <span className="fa-section-title">{s.securityTitle}</span>
            {lock.lockEnabled && !lock.locked && (
              <button type="button" className="fa-btn" onClick={() => void lockNow()}>
                <LockIcon size={12} />
                {copy.page.lockNow}
              </button>
            )}
          </div>
          <div className="fa-section-desc">{s.securityDesc}</div>

          <div className="fa-row">
            <div className="fa-row-info">
              <span className="fa-row-label">{s.lockEnabled}</span>
              <span className="fa-row-sub">
                {lock.hasPasscode ? s.passcodeSetStatus : s.passcodeUnsetStatus}
              </span>
            </div>
            <input
              type="checkbox"
              checked={config.lockEnabled && lock.hasPasscode}
              disabled={!lock.hasPasscode || lock.locked}
              onChange={(e) => void updateConfig({ lockEnabled: e.target.checked })}
            />
          </div>

          <div className="fa-form-grid">
            {lock.hasPasscode && (
              <div className="fa-field fa-field-full">
                <label>{s.currentPasscode}</label>
                <input
                  type="password"
                  className="fa-input"
                  value={currentPass}
                  onChange={(e) => setCurrentPass(e.target.value)}
                />
              </div>
            )}
            <div className="fa-field">
              <label>{s.newPasscode}</label>
              <input
                type="password"
                className="fa-input"
                value={newPass}
                onChange={(e) => setNewPass(e.target.value)}
              />
            </div>
            <div className="fa-field">
              <label>{s.confirmPasscode}</label>
              <input
                type="password"
                className="fa-input"
                value={confirmPass}
                onChange={(e) => setConfirmPass(e.target.value)}
              />
            </div>
          </div>

          <div className="fa-toolbar-actions" style={{ flexWrap: "wrap", gap: 6 }}>
            <button
              type="button"
              className="fa-btn fa-btn-primary"
              onClick={() => void handleSavePasscode()}
              disabled={!newPass}
            >
              {lock.hasPasscode ? s.changePasscodeBtn : s.setPasscodeBtn}
            </button>
            {lock.hasPasscode && (
              <button
                type="button"
                className="fa-btn fa-btn-danger"
                onClick={() => void handleRemovePasscode()}
                disabled={!currentPass}
              >
                {s.removePasscodeBtn}
              </button>
            )}
          </div>
          {passMsg && (
            <div className={`fa-toast ${passMsg.isError ? "is-error" : ""}`}>{passMsg.text}</div>
          )}

          {!lock.locked && (
            <>
              <div className="fa-row">
                <div className="fa-row-info">
                  <span className="fa-row-label">{s.timeoutLabel}</span>
                </div>
                <select
                  className="fa-select"
                  value={config.lockTimeoutMin}
                  onChange={(e) => void updateConfig({ lockTimeoutMin: Number(e.target.value) })}
                >
                  {LOCK_TIMEOUT_OPTIONS.map((min) => (
                    <option key={min} value={min}>
                      {s.timeoutOption(min)}
                    </option>
                  ))}
                </select>
              </div>

              <div className="fa-row">
                <div className="fa-row-info">
                  <span className="fa-row-label">{s.lockSliding}</span>
                  <span className="fa-row-sub">{s.lockSlidingDesc}</span>
                </div>
                <input
                  type="checkbox"
                  checked={config.lockSliding}
                  onChange={(e) => void updateConfig({ lockSliding: e.target.checked })}
                />
              </div>

              <div className="fa-row">
                <div className="fa-row-info">
                  <span className="fa-row-label">{s.lockOnSystemLock}</span>
                  <span className="fa-row-sub">{s.lockOnSystemLockDesc}</span>
                </div>
                <input
                  type="checkbox"
                  checked={config.lockOnSystemLock}
                  onChange={(e) => void updateConfig({ lockOnSystemLock: e.target.checked })}
                />
              </div>
            </>
          )}
        </div>

        {/* Remaining sections require unlocked vault */}
        {!lock.locked && (
          <>
            {/* Section 2: Display & Interaction */}
            <div className="fa-section">
              <div className="fa-section-title">{s.displayTitle}</div>

              <div className="fa-row">
                <div className="fa-row-info">
                  <span className="fa-row-label">{s.privacyMask}</span>
                  <span className="fa-row-sub">{s.privacyMaskDesc}</span>
                </div>
                <input
                  type="checkbox"
                  checked={config.privacyMask}
                  onChange={(e) => void updateConfig({ privacyMask: e.target.checked })}
                />
              </div>

              <div className="fa-row">
                <div className="fa-row-info">
                  <span className="fa-row-label">{s.clickAction}</span>
                </div>
                <select
                  className="fa-select"
                  value={config.clickAction}
                  onChange={(e) =>
                    void updateConfig({ clickAction: e.target.value === "paste" ? "paste" : "copy" })
                  }
                >
                  <option value="copy">{s.clickCopy}</option>
                  <option value="paste">{s.clickPaste}</option>
                </select>
              </div>

              <div className="fa-row">
                <div className="fa-row-info">
                  <span className="fa-row-label">{s.collapseAfterAction}</span>
                  <span className="fa-row-sub">{s.collapseAfterActionDesc}</span>
                </div>
                <input
                  type="checkbox"
                  checked={config.collapseAfterAction}
                  onChange={(e) => void updateConfig({ collapseAfterAction: e.target.checked })}
                />
              </div>

              <div className="fa-row">
                <div className="fa-row-info">
                  <span className="fa-row-label">{s.showNextCodeSec}</span>
                </div>
                <select
                  className="fa-select"
                  value={config.showNextCodeSec}
                  onChange={(e) => void updateConfig({ showNextCodeSec: Number(e.target.value) })}
                >
                  <option value={0}>0</option>
                  <option value={5}>5</option>
                  <option value={8}>8</option>
                  <option value={10}>10</option>
                </select>
              </div>

              <div className="fa-row">
                <div className="fa-row-info">
                  <span className="fa-row-label">{s.barEnabled}</span>
                  <span className="fa-row-sub">{s.barEnabledDesc}</span>
                </div>
                <input
                  type="checkbox"
                  checked={config.barEnabled}
                  onChange={(e) => void updateConfig({ barEnabled: e.target.checked })}
                />
              </div>

              {config.barEnabled && accounts.length > 0 && (
                <div className="fa-row">
                  <div className="fa-row-info">
                    <span className="fa-row-label">{s.barPinned}</span>
                  </div>
                  <select
                    className="fa-select"
                    value={config.barPinnedId ?? ""}
                    onChange={(e) =>
                      void updateConfig({ barPinnedId: e.target.value || null })
                    }
                  >
                    <option value="">{s.barPinnedAuto}</option>
                    {accounts.map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.issuer}
                        {acc.account ? ` (${acc.account})` : ""}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {/* Section 3: Add & Import Accounts */}
            <div className="fa-section">
              <div className="fa-section-head">
                <span className="fa-section-title">{s.addTitle}</span>
                <div className="fa-tabs">
                  <button
                    type="button"
                    className={`fa-tab ${addTab === "manual" ? "is-active" : ""}`}
                    onClick={() => setAddTab("manual")}
                  >
                    {s.tabManual}
                  </button>
                  <button
                    type="button"
                    className={`fa-tab ${addTab === "import" ? "is-active" : ""}`}
                    onClick={() => setAddTab("import")}
                  >
                    {s.tabImport}
                  </button>
                </div>
              </div>

              {addTab === "manual" ? (
                <form onSubmit={(e) => void handleAddManual(e)} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  <div className="fa-form-grid">
                    <div className="fa-field">
                      <label>{s.issuerLabel}</label>
                      <input
                        className="fa-input"
                        value={issuer}
                        onChange={(e) => setIssuer(e.target.value)}
                        placeholder={s.issuerPlaceholder}
                        required
                      />
                    </div>
                    <div className="fa-field">
                      <label>{s.accountLabel}</label>
                      <input
                        className="fa-input"
                        value={accountName}
                        onChange={(e) => setAccountName(e.target.value)}
                        placeholder={s.accountPlaceholder}
                      />
                    </div>
                    <div className="fa-field fa-field-full">
                      <label>{s.secretLabel}</label>
                      <input
                        className="fa-input fa-mono"
                        value={secret}
                        onChange={(e) => setSecret(e.target.value)}
                        placeholder={s.secretPlaceholder}
                        required
                      />
                    </div>
                    <div className="fa-field">
                      <label>{s.typeLabel}</label>
                      <select
                        className="fa-select"
                        value={otpType}
                        onChange={(e) => setOtpType(e.target.value as OtpType)}
                      >
                        <option value="totp">TOTP</option>
                        <option value="hotp">HOTP</option>
                        <option value="steam">Steam Guard</option>
                      </select>
                    </div>
                    <div className="fa-field">
                      <label>{s.algorithmLabel}</label>
                      <select
                        className="fa-select"
                        value={algorithm}
                        disabled={otpType === "steam"}
                        onChange={(e) => setAlgorithm(e.target.value as OtpAlgorithm)}
                      >
                        <option value="SHA1">SHA1</option>
                        <option value="SHA256">SHA256</option>
                        <option value="SHA512">SHA512</option>
                      </select>
                    </div>
                    {otpType !== "steam" && (
                      <div className="fa-field">
                        <label>{s.digitsLabel}</label>
                        <select
                          className="fa-select"
                          value={digits}
                          onChange={(e) => setDigits(Number(e.target.value))}
                        >
                          <option value={6}>6</option>
                          <option value={7}>7</option>
                          <option value={8}>8</option>
                        </select>
                      </div>
                    )}
                    {otpType !== "hotp" && (
                      <div className="fa-field">
                        <label>{s.periodLabel}</label>
                        <input
                          type="number"
                          className="fa-input"
                          min={5}
                          max={300}
                          value={period}
                          onChange={(e) => setPeriod(Number(e.target.value) || 30)}
                        />
                      </div>
                    )}
                    <div className="fa-field fa-field-full">
                      <label>{s.tagsLabel}</label>
                      <input
                        className="fa-input"
                        value={tagsInput}
                        onChange={(e) => setTagsInput(e.target.value)}
                        placeholder={s.tagsPlaceholder}
                      />
                    </div>
                  </div>

                  <div className="fa-swatch-row">
                    {ACCENT_PALETTE.map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        className={`fa-swatch ${color === hex ? "is-selected" : ""}`}
                        style={{ background: hex }}
                        onClick={() => setColor(hex)}
                        aria-label={hex}
                      />
                    ))}
                  </div>

                  {preview && (
                    <div className="fa-preview-bar">
                      <span className="fa-muted">{s.livePreview}</span>
                      {preview.valid && preview.code ? (
                        <span className="fa-mono" style={{ fontWeight: 700, fontSize: 15 }}>
                          {formatOtpCode(preview.code, otpType)}
                          {otpType !== "hotp" ? ` (${preview.remainingSec}s)` : ""}
                        </span>
                      ) : (
                        <span style={{ color: "var(--fa-danger)", fontSize: 11.5 }}>
                          {s.invalidSecret}
                        </span>
                      )}
                    </div>
                  )}

                  <div className="fa-toolbar-actions">
                    <button
                      type="submit"
                      className="fa-btn fa-btn-primary"
                      disabled={!secret.trim() || preview?.valid === false}
                    >
                      {s.addBtn}
                    </button>
                  </div>
                  {addMsg && (
                    <div className={`fa-toast ${addMsg.isError ? "is-error" : ""}`}>
                      {!addMsg.isError && <CheckIcon size={12} />}
                      <span>{addMsg.text}</span>
                    </div>
                  )}
                </form>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  <textarea
                    className="fa-textarea"
                    value={importRaw}
                    onChange={(e) => setImportRaw(e.target.value)}
                    placeholder={s.importPlaceholder}
                  />
                  <div className="fa-section-desc">{s.importFormatsHint}</div>
                  <div className="fa-toolbar-actions" style={{ flexWrap: "wrap", gap: 6 }}>
                    <button
                      type="button"
                      className="fa-btn fa-btn-primary"
                      onClick={() => void handleBatchImport()}
                      disabled={!importRaw.trim()}
                    >
                      {s.importBtn}
                    </button>
                    {qrSupported && (
                      <>
                        <input
                          ref={qrFileRef}
                          type="file"
                          accept="image/*"
                          style={{ display: "none" }}
                          onChange={(e) => {
                            void handleQrFileSelected(e.target.files?.[0]);
                            e.target.value = "";
                          }}
                        />
                        <button
                          type="button"
                          className="fa-btn"
                          onClick={() => qrFileRef.current?.click()}
                        >
                          {s.qrDropBtn}
                        </button>
                      </>
                    )}
                  </div>
                  {importMsg && (
                    <div className={`fa-toast ${importMsg.isError ? "is-error" : ""}`}>
                      {importMsg.text}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Section 4: Saved Accounts */}
            <div className="fa-section">
              <div className="fa-section-title">{s.accountsTitle(accounts.length)}</div>
              {accounts.length === 0 ? (
                <div className="fa-section-desc">{s.noAccounts}</div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  {accounts.map((acc, idx) => (
                    <div key={acc.id} className="fa-account-row">
                      {editingId === acc.id ? (
                        <div style={{ width: "100%", display: "flex", flexDirection: "column", gap: 6 }}>
                          <div className="fa-form-grid">
                            <input
                              className="fa-input"
                              value={editIssuer}
                              onChange={(e) => setEditIssuer(e.target.value)}
                              placeholder={s.issuerLabel}
                            />
                            <input
                              className="fa-input"
                              value={editAccount}
                              onChange={(e) => setEditAccount(e.target.value)}
                              placeholder={s.accountLabel}
                            />
                            <input
                              className="fa-input fa-field-full"
                              value={editTags}
                              onChange={(e) => setEditTags(e.target.value)}
                              placeholder={s.tagsPlaceholder}
                            />
                          </div>
                          <div className="fa-swatch-row">
                            {ACCENT_PALETTE.map((hex) => (
                              <button
                                key={hex}
                                type="button"
                                className={`fa-swatch ${editColor === hex ? "is-selected" : ""}`}
                                style={{ background: hex }}
                                onClick={() => setEditColor(hex)}
                              />
                            ))}
                          </div>
                          <div className="fa-toolbar-actions">
                            <button
                              type="button"
                              className="fa-btn fa-btn-primary"
                              onClick={() => void commitEdit()}
                            >
                              {s.save}
                            </button>
                            <button
                              type="button"
                              className="fa-btn"
                              onClick={() => setEditingId(null)}
                            >
                              {s.cancel}
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <div className="fa-account-row-main">
                            <span className="fa-avatar" style={{ background: acc.color }}>
                              {acc.issuer.slice(0, 2).toUpperCase()}
                            </span>
                            <div className="fa-meta">
                              <div className="fa-issuer-row">
                                <span className="fa-issuer">{acc.issuer}</span>
                                <span className="fa-muted" style={{ fontSize: 10 }}>
                                  {acc.type.toUpperCase()}
                                </span>
                                {acc.tags.map((tag) => (
                                  <span key={tag} className="fa-tag-pill">
                                    {tag}
                                  </span>
                                ))}
                              </div>
                              {acc.account && <span className="fa-account">{acc.account}</span>}
                            </div>
                          </div>

                          <div className="fa-account-row-actions">
                            <button
                              type="button"
                              className={`fa-icon-btn ${acc.pinned ? "is-active" : ""}`}
                              title={acc.pinned ? s.unpin : s.pin}
                              onClick={() => void updateAccount({ id: acc.id, pinned: !acc.pinned })}
                            >
                              <PinIcon size={12} />
                            </button>
                            <button
                              type="button"
                              className="fa-icon-btn"
                              disabled={idx === 0}
                              onClick={() => moveAccount(idx, -1)}
                              title={s.moveUp}
                            >
                              ↑
                            </button>
                            <button
                              type="button"
                              className="fa-icon-btn"
                              disabled={idx === accounts.length - 1}
                              onClick={() => moveAccount(idx, 1)}
                              title={s.moveDown}
                            >
                              ↓
                            </button>
                            <button
                              type="button"
                              className="fa-icon-btn"
                              onClick={() => startEdit(acc)}
                            >
                              {s.edit}
                            </button>
                            {confirmDeleteId === acc.id ? (
                              <button
                                type="button"
                                className="fa-icon-btn fa-btn-danger"
                                onClick={() => {
                                  void deleteAccount(acc.id);
                                  setConfirmDeleteId(null);
                                }}
                              >
                                {s.confirmDelete}
                              </button>
                            ) : (
                              <button
                                type="button"
                                className="fa-icon-btn"
                                onClick={() => setConfirmDeleteId(acc.id)}
                              >
                                {s.delete}
                              </button>
                            )}
                          </div>
                        </>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Section 5: Encrypted Backup & Restore */}
            <div className="fa-section">
              <div className="fa-section-title">{s.backupTitle}</div>
              <div className="fa-section-desc">{s.backupDesc}</div>

              <div className="fa-form-grid">
                <div className="fa-field fa-field-full">
                  <label>{s.backupPassphrase}</label>
                  <input
                    type="password"
                    className="fa-input"
                    value={backupPass}
                    onChange={(e) => setBackupPass(e.target.value)}
                  />
                </div>
              </div>
              <div className="fa-toolbar-actions" style={{ flexWrap: "wrap", gap: 6 }}>
                <button
                  type="button"
                  className="fa-btn fa-btn-primary"
                  disabled={backupPass.length < 4 || accounts.length === 0}
                  onClick={() => void handleExportBackup("download")}
                >
                  {s.exportDownloadBtn}
                </button>
                <button
                  type="button"
                  className="fa-btn"
                  disabled={backupPass.length < 4 || accounts.length === 0}
                  onClick={() => void handleExportBackup("copy")}
                >
                  {s.exportCopyBtn}
                </button>
              </div>
              {backupMsg && (
                <div className={`fa-toast ${backupMsg.isError ? "is-error" : ""}`}>
                  {backupMsg.text}
                </div>
              )}

              <textarea
                className="fa-textarea"
                value={restoreRaw}
                onChange={(e) => setRestoreRaw(e.target.value)}
                placeholder={s.restorePlaceholder}
              />
              <div className="fa-form-grid">
                <div className="fa-field fa-field-full">
                  <label>{s.backupPassphrase}</label>
                  <input
                    type="password"
                    className="fa-input"
                    value={restorePass}
                    onChange={(e) => setRestorePass(e.target.value)}
                  />
                </div>
              </div>
              <div className="fa-toolbar-actions" style={{ flexWrap: "wrap", gap: 6 }}>
                <input
                  ref={restoreFileRef}
                  type="file"
                  accept=".json,.fuyu-2fa.json,application/json"
                  style={{ display: "none" }}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) {
                      void file.text().then((txt) => setRestoreRaw(txt));
                    }
                    e.target.value = "";
                  }}
                />
                <button
                  type="button"
                  className="fa-btn"
                  onClick={() => restoreFileRef.current?.click()}
                >
                  {s.restoreFileBtn}
                </button>
                <button
                  type="button"
                  className="fa-btn fa-btn-primary"
                  disabled={!restoreRaw.trim() || restorePass.length < 4}
                  onClick={() => void handleRestoreBackup()}
                >
                  {s.restoreBtn}
                </button>
              </div>
              {restoreMsg && (
                <div className={`fa-toast ${restoreMsg.isError ? "is-error" : ""}`}>
                  {restoreMsg.text}
                </div>
              )}
            </div>
          </>
        )}

        <div className="fa-privacy-note">
          <ShieldKeyIcon size={13} />
          <span>{s.privacyNote}</span>
        </div>
      </div>
    );
  }

  ctx.slots.add("settings.section/v1", {
    id: "authenticator-settings",
    category: "pluginsV3",
    title: PAGE_TITLE,
    component: SettingsSection,
  });
}
