import type { Context } from "fuyu-plugin";
import type { WheelEvent as ReactWheelEvent } from "react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  CheckIcon,
  CopyIcon,
  CountdownRingSvg,
  EditIcon,
  EyeIcon,
  EyeOffIcon,
  FingerprintIcon,
  LockIcon,
  PasteIcon,
  PinIcon,
  PlusIcon,
  RefreshIcon,
  SearchIcon,
  SettingsIcon,
  ShieldKeyIcon,
  UnlockIcon,
} from "./icons.tsx";
import { bindLocale, currentLocale, onLocaleChange } from "./locale.ts";
import {
  ACCENT_PALETTE,
  formatOtpCode,
  formatRemainingDuration,
  maskOtpCode,
  type LiveAccountView,
} from "./protocol.ts";
import { PAGE_TITLE, textFor, WIDGET_LABEL } from "./text.ts";
import { useAuth, useAuthSelected } from "./useAuth.ts";
import "./styles.css";

const PAGE_ID = "authenticator";
const WIDGET_DOUBLE_CLICK_MS = 300;

// Fuyu can prewarm a page and keep it mounted while the island is collapsed.
function useIslandPageVisibility() {
  const pageRef = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const panel = pageRef.current?.closest("#island-panel");
    if (!panel) return;
    const sync = () => setVisible(!panel.hasAttribute("inert") && panel.getAttribute("aria-hidden") !== "true");
    const observer = new MutationObserver(sync);
    observer.observe(panel, { attributes: true, attributeFilter: ["inert", "aria-hidden"] });
    sync();
    return () => observer.disconnect();
  }, []);
  return { pageRef, visible };
}

type SettingsOpener = { settings?: { open?: () => unknown } };
type IslandController = {
  island?: {
    open?: (page?: string) => unknown;
    collapse?: () => Promise<boolean>;
  };
};

function getSettingsOpener(ctx: Context): (() => void) | null {
  const holder = (ctx as unknown as SettingsOpener).settings;
  const open = holder?.open;
  return typeof open === "function" ? () => void open.call(holder) : null;
}

function getIslandOpener(ctx: Context): (() => void) | null {
  const holder = (ctx as unknown as IslandController).island;
  const open = holder?.open;
  return typeof open === "function" ? () => void open.call(holder, PAGE_ID) : null;
}

function collapseIsland(ctx: Context): void {
  const holder = (ctx as unknown as IslandController).island;
  if (typeof holder?.collapse === "function") {
    void holder.collapse();
  }
}

function issuerInitials(issuer: string): string {
  const cleaned = issuer.trim();
  if (!cleaned) return "2F";
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return cleaned.slice(0, 2).toUpperCase();
}

function sortAccounts(accounts: LiveAccountView[]): LiveAccountView[] {
  return [...accounts].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return a.order - b.order;
  });
}

export default function apply(ctx: Context) {
  bindLocale(ctx);
  const openSettings = getSettingsOpener(ctx);
  const openPage = getIslandOpener(ctx);
  let biometricInFlight = false;

  function AuthenticatorPage() {
    const locale = useSyncExternalStore(onLocaleChange, currentLocale);
    const copy = textFor(locale);
    const p = copy.page;
    const {
      state,
      copyCode,
      pasteCode,
      stepHotp,
      unlock,
      unlockBiometric,
      lockNow,
      importText,
      updateAccount,
      deleteAccount,
      retryVault,
    } = useAuth(ctx);

    const { config, lock, accounts, vaultError } = state;
    const { pageRef, visible } = useIslandPageVisibility();
    const autoUnlockHandled = useRef(false);

    const [query, setQuery] = useState("");
    const [filter, setFilter] = useState<string>("all");
    const [tempRevealAll, setTempRevealAll] = useState(false);
    const [hoveredId, setHoveredId] = useState<string | null>(null);
    const [copiedBanner, setCopiedBanner] = useState<{ id: string; until: number } | null>(null);
    const [toast, setToast] = useState<{ text: string; isError?: boolean; until: number } | null>(null);

    // Lock screen inputs
    const [passcode, setPasscode] = useState("");
    const [unlockError, setUnlockError] = useState<string | null>(null);
    const [unlockBusy, setUnlockBusy] = useState(false);
    const [retryBusy, setRetryBusy] = useState(false);

    // Quick import drawer
    const [showImport, setShowImport] = useState(false);
    const [importIssuer, setImportIssuer] = useState("");
    const [importAccount, setImportAccount] = useState("");
    const [importRaw, setImportRaw] = useState("");
    const [importBusy, setImportBusy] = useState(false);

    // Inline account edit drawer
    const [editingId, setEditingId] = useState<string | null>(null);
    const [editIssuer, setEditIssuer] = useState("");
    const [editAccount, setEditAccount] = useState("");
    const [editTags, setEditTags] = useState("");
    const [editPinned, setEditPinned] = useState(false);
    const [editColor, setEditColor] = useState<string>(ACCENT_PALETTE[0]);
    const [confirmDelete, setConfirmDelete] = useState(false);

    const activeToast = toast && (state.nowMs === 0 || state.nowMs <= toast.until) ? toast : null;
    const copiedId =
      copiedBanner && (state.nowMs === 0 || state.nowMs <= copiedBanner.until)
        ? copiedBanner.id
        : null;

    useEffect(() => {
      if (lock.locked) {
        setTempRevealAll(false);
        setShowImport(false);
        setEditingId(null);
      }
    }, [lock.locked]);

    const allTags = useMemo(() => {
      const set = new Set<string>();
      for (const acc of accounts) {
        for (const tag of acc.tags) set.add(tag);
      }
      return [...set].sort();
    }, [accounts]);

    const filteredAccounts = useMemo(() => {
      const sorted = sortAccounts(accounts);
      const q = query.trim().toLowerCase();
      return sorted.filter((acc) => {
        if (filter === "pinned" && !acc.pinned) return false;
        if (filter !== "all" && filter !== "pinned" && !acc.tags.includes(filter)) return false;
        if (!q) return true;
        const hay = `${acc.issuer} ${acc.account} ${acc.tags.join(" ")}`.toLowerCase();
        return hay.includes(q);
      });
    }, [accounts, filter, query]);

    const showNotice = (text: string, isError = false) => {
      const base = state.nowMs || Date.now();
      setToast({ text, isError, until: base + 2500 });
    };

    const handleCodeAction = async (
      acc: LiveAccountView,
      mode: "copy" | "paste",
      next = false,
    ) => {
      const res = mode === "paste" ? await pasteCode(acc.id, next) : await copyCode(acc.id, next);
      if (res?.ok) {
        const base = state.nowMs || Date.now();
        setCopiedBanner({ id: acc.id, until: base + 2000 });
        showNotice(res.action === "paste" ? p.pasted(acc.issuer) : p.copied(acc.issuer));
        if (config.collapseAfterAction) {
          collapseIsland(ctx);
        }
      } else if (res?.error) {
        showNotice(res.error, true);
      }
    };

    const handleUnlockSubmit = async (e: React.FormEvent) => {
      e.preventDefault();
      if (!passcode || unlockBusy) return;
      setUnlockBusy(true);
      setUnlockError(null);
      try {
        const res = await unlock(passcode);
        if (res?.ok) {
          setPasscode("");
          setUnlockError(null);
        } else if (res?.error?.startsWith("cooldown:")) {
          const sec = Number(res.error.split(":")[1] || 30);
          setUnlockError(p.cooldownHint(sec));
        } else {
          setUnlockError(p.wrongPasscode);
        }
      } finally {
        setUnlockBusy(false);
      }
    };

    const handleBiometricUnlock = useCallback(async () => {
      autoUnlockHandled.current = true;
      if (unlockBusy || biometricInFlight) return;
      biometricInFlight = true;
      setUnlockBusy(true);
      setUnlockError(null);
      try {
        const res = await unlockBiometric();
        if (!res?.ok && res?.error !== "cancelled") {
          setUnlockError(p.biometricFailed);
        }
      } finally {
        biometricInFlight = false;
        setUnlockBusy(false);
      }
    }, [unlockBiometric, unlockBusy, p.biometricFailed]);

    const hasSnapshot = state.nowMs > 0;
    useEffect(() => {
      if (!visible) {
        autoUnlockHandled.current = false;
        return;
      }
      if (!hasSnapshot || autoUnlockHandled.current || vaultError) return;
      // Entering unlocked or typing a passcode consumes this visit too.
      if (!lock.locked || passcode || unlockBusy) {
        autoUnlockHandled.current = true;
        return;
      }
      if (lock.lockEnabled && lock.biometricAvailable) void handleBiometricUnlock();
    }, [visible, hasSnapshot, vaultError, lock.locked, lock.lockEnabled, lock.biometricAvailable,
      passcode, unlockBusy, handleBiometricUnlock]);

    const handleQuickImport = async () => {
      if (!importRaw.trim() || importBusy) return;
      setImportBusy(true);
      try {
        const res = await importText(importRaw, {
          issuer: importIssuer.trim() || undefined,
          account: importAccount.trim() || undefined,
        });
        if (res.added > 0 || res.skipped > 0) {
          showNotice(p.importedSummary(res.added, res.skipped));
          setImportRaw("");
          setImportIssuer("");
          setImportAccount("");
          setShowImport(false);
        } else {
          showNotice(res.errors[0] ?? copy.clipboard.nothingFound, true);
        }
      } catch (err) {
        showNotice(err instanceof Error ? err.message : String(err), true);
      } finally {
        setImportBusy(false);
      }
    };

    const startInlineEdit = (acc: LiveAccountView) => {
      setShowImport(false);
      setEditingId(acc.id);
      setEditIssuer(acc.issuer);
      setEditAccount(acc.account);
      setEditTags(acc.tags.join(", "));
      setEditPinned(acc.pinned);
      setEditColor(acc.color);
      setConfirmDelete(false);
    };

    const handleSaveInlineEdit = async (e: React.FormEvent) => {
      e.preventDefault();
      if (!editingId) return;
      const tags = editTags
        .split(/[,，]/)
        .map((t) => t.trim())
        .filter(Boolean);
      const res = await updateAccount({
        id: editingId,
        issuer: editIssuer.trim() || "Account",
        account: editAccount.trim(),
        tags,
        pinned: editPinned,
        color: editColor,
      });
      if (res) {
        setEditingId(null);
        showNotice(p.editSaved);
      }
    };

    const handleDeleteInlineEdit = async () => {
      if (!editingId) return;
      if (!confirmDelete) {
        setConfirmDelete(true);
        return;
      }
      const res = await deleteAccount(editingId);
      if (res) {
        setEditingId(null);
        setConfirmDelete(false);
        showNotice(p.editDeleted);
      }
    };

    const handleRetryVault = async () => {
      if (retryBusy) return;
      setRetryBusy(true);
      try {
        await retryVault();
      } finally {
        setRetryBusy(false);
      }
    };

    if (vaultError) {
      return (
        <div ref={pageRef} className="fa-root fa-page">
          <div className="fa-center-box">
            <div className="fa-lock-badge">
              <LockIcon size={20} />
            </div>
            <div className="fa-center-title">{p.vaultErrorTitle}</div>
            <div className="fa-center-desc">{p.vaultErrorHint}</div>
            <div className="fa-muted" style={{ fontSize: 10.5, maxWidth: 380, wordBreak: "break-word" }}>
              {vaultError}
            </div>
            <button
              type="button"
              className="fa-btn fa-btn-primary"
              onClick={() => void handleRetryVault()}
              disabled={retryBusy}
            >
              <RefreshIcon size={13} />
              {retryBusy ? p.retryingVaultBtn : p.retryVaultBtn}
            </button>
          </div>
        </div>
      );
    }

    if (lock.locked) {
      const cooldownSec =
        lock.cooldownUntil && lock.cooldownUntil > state.nowMs
          ? Math.ceil((lock.cooldownUntil - state.nowMs) / 1000)
          : 0;
      return (
        <div ref={pageRef} className="fa-root fa-page">
          <div className="fa-center-box">
            <div className="fa-lock-badge">
              <LockIcon size={20} />
            </div>
            <div className="fa-center-title">{p.lockedTitle}</div>
            <div className="fa-center-desc">{p.lockedDesc}</div>
            <form className="fa-unlock-form" onSubmit={(e) => void handleUnlockSubmit(e)}>
              <input
                type="password"
                className="fa-input"
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                placeholder={p.passcodePlaceholder}
                autoFocus
                disabled={cooldownSec > 0 || unlockBusy}
              />
              <button
                type="submit"
                className="fa-btn fa-btn-primary"
                disabled={!passcode || cooldownSec > 0 || unlockBusy}
              >
                <UnlockIcon size={13} />
                {p.unlockBtn}
              </button>
            </form>
            {lock.biometricAvailable && (
              <button
                type="button"
                className="fa-btn"
                onClick={() => void handleBiometricUnlock()}
                disabled={unlockBusy}
              >
                <FingerprintIcon size={14} />
                {p.biometricBtn(lock.biometricLabel ?? "Touch ID")}
              </button>
            )}
            {cooldownSec > 0 ? (
              <div className="fa-toast is-error">{p.cooldownHint(cooldownSec)}</div>
            ) : unlockError ? (
              <div className="fa-toast is-error">{unlockError}</div>
            ) : null}
          </div>
        </div>
      );
    }

    const durText = formatRemainingDuration(lock.remainingLockSec, locale);
    const isMasked = config.privacyMask && !tempRevealAll;

    return (
      <div ref={pageRef} className="fa-root fa-page">
        <div className="fa-toolbar">
          <div className="fa-search-box">
            <SearchIcon size={13} className="fa-search-icon" />
            <input
              type="search"
              className="fa-search-input"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={p.searchPlaceholder}
            />
          </div>

          <div className="fa-toolbar-actions">
            {lock.lockEnabled && (
              <button
                type="button"
                className="fa-lock-pill"
                onClick={() => void lockNow()}
                title={p.lockNow}
              >
                <LockIcon size={11} />
                <span className="fa-lock-pill-text fa-num">
                  {durText ? p.unlockedFor(durText) : p.lockNow}
                </span>
              </button>
            )}

            {config.privacyMask && (
              <button
                type="button"
                className={`fa-icon-btn ${tempRevealAll ? "is-active" : ""}`}
                onClick={() => setTempRevealAll((v) => !v)}
                title={tempRevealAll ? p.maskedToggleOn : p.maskedToggleOff}
                aria-label={tempRevealAll ? p.maskedToggleOn : p.maskedToggleOff}
              >
                {tempRevealAll ? <EyeOffIcon size={13} /> : <EyeIcon size={13} />}
              </button>
            )}

            <button
              type="button"
              className={`fa-icon-btn ${showImport ? "is-active" : ""}`}
              onClick={() => {
                setEditingId(null);
                setShowImport((v) => !v);
              }}
              title={p.addAccount}
              aria-label={p.addAccount}
            >
              <PlusIcon size={13} />
            </button>

            {openSettings && (
              <button
                type="button"
                className="fa-icon-btn"
                onClick={openSettings}
                title={p.settings}
                aria-label={p.settings}
              >
                <SettingsIcon size={13} />
              </button>
            )}
          </div>
        </div>

        {(accounts.some((a) => a.pinned) || allTags.length > 0) && !showImport && !editingId && (
          <div className="fa-filters">
            <button
              type="button"
              className={`fa-chip ${filter === "all" ? "is-active" : ""}`}
              onClick={() => setFilter("all")}
            >
              {p.filterAll} ({accounts.length})
            </button>
            {accounts.some((a) => a.pinned) && (
              <button
                type="button"
                className={`fa-chip ${filter === "pinned" ? "is-active" : ""}`}
                onClick={() => setFilter("pinned")}
              >
                {p.filterPinned}
              </button>
            )}
            {allTags.map((tag) => (
              <button
                key={tag}
                type="button"
                className={`fa-chip ${filter === tag ? "is-active" : ""}`}
                onClick={() => setFilter(tag)}
              >
                {tag}
              </button>
            ))}
          </div>
        )}

        {activeToast && (
          <div className={`fa-toast ${activeToast.isError ? "is-error" : ""}`}>
            {!activeToast.isError && <CheckIcon size={12} />}
            <span>{activeToast.text}</span>
          </div>
        )}

        {editingId ? (
          <form className="fa-import-box" onSubmit={(e) => void handleSaveInlineEdit(e)}>
            <div className="fa-import-head">
              <span>{p.editAccountTitle}</span>
              <button
                type="button"
                className={`fa-icon-btn ${editPinned ? "is-active" : ""}`}
                onClick={() => setEditPinned((v) => !v)}
                title={editPinned ? copy.settings.unpin : copy.settings.pin}
              >
                <PinIcon size={12} />
                <span>{editPinned ? copy.settings.unpin : copy.settings.pin}</span>
              </button>
            </div>
            <div className="fa-form-grid">
              <input
                className="fa-input"
                value={editIssuer}
                onChange={(e) => setEditIssuer(e.target.value)}
                placeholder={copy.settings.issuerPlaceholder}
                autoFocus
              />
              <input
                className="fa-input"
                value={editAccount}
                onChange={(e) => setEditAccount(e.target.value)}
                placeholder={copy.settings.accountPlaceholder}
              />
              <input
                className="fa-input fa-field-full"
                value={editTags}
                onChange={(e) => setEditTags(e.target.value)}
                placeholder={copy.settings.tagsPlaceholder}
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
                  aria-label={hex}
                />
              ))}
            </div>
            <div className="fa-import-footer">
              <button
                type="button"
                className="fa-btn fa-btn-danger"
                onClick={() => void handleDeleteInlineEdit()}
              >
                {confirmDelete ? copy.settings.confirmDelete : copy.settings.delete}
              </button>
              <div className="fa-toolbar-actions">
                <button type="button" className="fa-btn" onClick={() => setEditingId(null)}>
                  {p.cancel}
                </button>
                <button type="submit" className="fa-btn fa-btn-primary">
                  {copy.settings.save}
                </button>
              </div>
            </div>
          </form>
        ) : showImport ? (
          <div className="fa-import-box">
            <div className="fa-import-head">
              <span>{p.quickImportTitle}</span>
            </div>
            <div className="fa-form-grid">
              <input
                className="fa-input"
                value={importIssuer}
                onChange={(e) => setImportIssuer(e.target.value)}
                placeholder={p.quickImportIssuerPlaceholder}
              />
              <input
                className="fa-input"
                value={importAccount}
                onChange={(e) => setImportAccount(e.target.value)}
                placeholder={p.quickImportAccountPlaceholder}
              />
            </div>
            <textarea
              className="fa-textarea"
              value={importRaw}
              onChange={(e) => setImportRaw(e.target.value)}
              placeholder={p.quickImportPlaceholder}
              autoFocus
            />
            <div className="fa-import-footer">
              <span className="fa-muted" style={{ fontSize: 11 }}>
                {p.quickImportHint}
              </span>
              <div className="fa-toolbar-actions">
                <button
                  type="button"
                  className="fa-btn"
                  onClick={() => setShowImport(false)}
                >
                  {p.cancel}
                </button>
                <button
                  type="button"
                  className="fa-btn fa-btn-primary"
                  onClick={() => void handleQuickImport()}
                  disabled={!importRaw.trim() || importBusy}
                >
                  {p.importSubmit}
                </button>
              </div>
            </div>
          </div>
        ) : accounts.length === 0 ? (
          <div className="fa-center-box">
            <div className="fa-lock-badge">
              <ShieldKeyIcon size={20} />
            </div>
            <div className="fa-center-title">{p.emptyTitle}</div>
            <div className="fa-center-desc">{p.emptyDesc}</div>
            <div className="fa-toolbar-actions">
              <button
                type="button"
                className="fa-btn fa-btn-primary"
                onClick={() => setShowImport(true)}
              >
                <PlusIcon size={13} />
                {p.emptyAction}
              </button>
              {openSettings && (
                <button type="button" className="fa-btn" onClick={openSettings}>
                  <SettingsIcon size={13} />
                  {p.settings}
                </button>
              )}
            </div>
          </div>
        ) : filteredAccounts.length === 0 ? (
          <div className="fa-center-box">
            <div className="fa-center-desc">{p.noMatches}</div>
          </div>
        ) : (
          <div className="fa-grid">
            {filteredAccounts.map((acc) => {
              const showCode = !isMasked || hoveredId === acc.id;
              const displayCode = showCode
                ? formatOtpCode(acc.code, acc.type)
                : maskOtpCode(acc.digits, acc.type);
              const isUrgent = acc.type !== "hotp" && acc.remainingSec <= 5;
              const showNext =
                showCode &&
                acc.type !== "hotp" &&
                Boolean(acc.nextCode) &&
                config.showNextCodeSec > 0 &&
                acc.remainingSec <= config.showNextCodeSec;
              const justCopied = copiedId === acc.id;

              return (
                <div
                  key={acc.id}
                  role="button"
                  tabIndex={0}
                  className={`fa-card ${justCopied ? "is-copied" : ""}`}
                  onClick={() => void handleCodeAction(acc, config.clickAction)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      void handleCodeAction(acc, config.clickAction);
                    }
                  }}
                  onMouseEnter={() => setHoveredId(acc.id)}
                  onMouseLeave={() => setHoveredId((prev) => (prev === acc.id ? null : prev))}
                >
                  <div className="fa-card-head">
                    <span className="fa-avatar" style={{ background: acc.color }}>
                      {issuerInitials(acc.issuer)}
                    </span>
                    <div className="fa-meta">
                      <div className="fa-issuer-row">
                        <span className="fa-issuer">{acc.issuer}</span>
                        {acc.pinned && <PinIcon size={11} className="fa-pin-dot" />}
                      </div>
                      {acc.account && <span className="fa-account">{acc.account}</span>}
                    </div>
                    {acc.type === "hotp" ? (
                      <span className="fa-hotp-tag fa-num">{p.hotpCounter(acc.counter)}</span>
                    ) : (
                      <CountdownRingSvg
                        remainingSec={acc.remainingSec}
                        progress={acc.progress}
                        size={26}
                      />
                    )}
                  </div>

                  <div className="fa-card-body">
                    <div className="fa-code-block">
                      <span
                        className={`fa-code fa-mono ${isUrgent ? "is-urgent" : ""} ${!showCode ? "is-masked" : ""}`}
                      >
                        {displayCode}
                      </span>
                      {showNext && acc.nextCode && (
                        <button
                          type="button"
                          className="fa-next-pill fa-mono"
                          title={p.nextCodeTitle}
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleCodeAction(acc, config.clickAction, true);
                          }}
                        >
                          {p.nextCode(formatOtpCode(acc.nextCode, acc.type))}
                        </button>
                      )}
                    </div>

                    <div className="fa-card-actions">
                      {acc.type === "hotp" && (
                        <button
                          type="button"
                          className="fa-mini-btn"
                          onClick={(e) => {
                            e.stopPropagation();
                            void stepHotp(acc.id);
                          }}
                        >
                          {p.stepHotp}
                        </button>
                      )}
                      <button
                        type="button"
                        className="fa-mini-btn"
                        title={p.editBtn}
                        aria-label={p.editBtn}
                        onClick={(e) => {
                          e.stopPropagation();
                          startInlineEdit(acc);
                        }}
                      >
                        <EditIcon size={11} />
                      </button>
                      <button
                        type="button"
                        className="fa-mini-btn"
                        title={p.copyBtn}
                        aria-label={p.copyBtn}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleCodeAction(acc, "copy");
                        }}
                      >
                        {justCopied ? <CheckIcon size={12} /> : <CopyIcon size={12} />}
                      </button>
                      <button
                        type="button"
                        className="fa-mini-btn"
                        title={p.pasteBtn}
                        aria-label={p.pasteBtn}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleCodeAction(acc, "paste");
                        }}
                      >
                        <PasteIcon size={12} />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  function AuthenticatorBar() {
    const locale = useSyncExternalStore(onLocaleChange, currentLocale);
    const copy = textFor(locale);
    const key = useAuthSelected(ctx, (s) => {
      if (!s.config.barEnabled) return "off";
      if (s.lock.locked) return "locked";
      const sorted = sortAccounts(s.accounts);
      const target =
        (s.config.barPinnedId ? s.accounts.find((a) => a.id === s.config.barPinnedId) : null) ??
        sorted[0];
      if (!target) return "empty";
      const display = s.config.privacyMask
        ? maskOtpCode(target.digits, target.type)
        : formatOtpCode(target.code, target.type);
      const sec = target.type === "hotp" ? "" : String(target.remainingSec);
      return `ok|${target.color}|${target.issuer}|${display}|${sec}`;
    });

    if (key === "off") return null;

    if (key === "locked") {
      return (
        <span className="fa-root fa-bar">
          <LockIcon size={12} />
          <span>{copy.bar.locked}</span>
        </span>
      );
    }

    if (key === "empty") {
      return (
        <span className="fa-root fa-bar">
          <ShieldKeyIcon size={13} />
          <span>{copy.bar.empty}</span>
        </span>
      );
    }

    const [, color, issuer, code, secStr] = key.split("|");
    const sec = Number(secStr);
    const urgent = secStr !== "" && sec <= 5;

    return (
      <span className="fa-root fa-bar">
        <span className="fa-bar-dot" style={{ background: color }} />
        <span className="fa-bar-issuer">{issuer}</span>
        <span className="fa-bar-code fa-mono">{code}</span>
        {secStr !== "" && (
          <span className={`fa-bar-sec fa-num ${urgent ? "is-urgent" : ""}`}>{secStr}s</span>
        )}
      </span>
    );
  }

  function AuthenticatorWidget({
    size,
    width = 248,
    height = 120,
    surface = "island",
  }: {
    size?: string;
    width?: number;
    height?: number;
    surface?: "island" | "desktop";
  }) {
    const locale = useSyncExternalStore(onLocaleChange, currentLocale);
    const copy = textFor(locale);
    const p = copy.page;
    const w = copy.widget;
    const { state, copyCode, pasteCode } = useAuth(ctx);
    const [copiedBanner, setCopiedBanner] = useState<{ id: string; until: number } | null>(null);
    const [switchState, setSwitchState] = useState<{
      index: number;
      prevIndex: number | null;
      dir: 1 | -1;
      seq: number;
    }>({ index: 0, prevIndex: null, dir: 1, seq: 0 });
    const [hoveredId, setHoveredId] = useState<string | null>(null);
    const [widgetHovered, setWidgetHovered] = useState(false);
    const pendingClick = useRef<{ id: string; cancel: () => void } | null>(null);
    const cancelClick = useCallback(() => {
      if (!pendingClick.current) return;
      pendingClick.current.cancel();
      pendingClick.current = null;
    }, []);
    useEffect(() => cancelClick, [cancelClick, state.lock.locked, switchState.seq]);
    const wheelStateRef = useRef({
      accum: 0,
      lastEventAt: Number.NEGATIVE_INFINITY,
      lastStepAt: Number.NEGATIVE_INFINITY,
    });

    const copiedId =
      copiedBanner && (state.nowMs === 0 || state.nowMs <= copiedBanner.until)
        ? copiedBanner.id
        : null;

    const sorted = useMemo(() => sortAccounts(state.accounts), [state.accounts]);

    let cols: number;
    let rows: number;
    if (size === "s" || size === "m") {
      cols = 1;
      rows = 1;
    } else if (size === "l") {
      cols = 1;
      rows = 2;
    } else if (size === "w") {
      cols = 2;
      rows = 1;
    } else {
      cols = width >= 360 ? 2 : 1;
      rows = height >= 180 ? 2 : 1;
    }
    const maxItems = cols * rows;
    const canScroll = sorted.length > maxItems;
    const isCompact = size === "s" || width < 150;
    const isSingle = maxItems === 1;

    const handleWheelCapture = (event: ReactWheelEvent<HTMLDivElement>) => {
      if (sorted.length <= maxItems) return;
      if (Math.abs(event.deltaY) < Math.abs(event.deltaX) || event.deltaY === 0) return;

      event.stopPropagation();
      event.nativeEvent.stopPropagation();

      const scale = event.deltaMode === 1 ? 24 : event.deltaMode === 2 ? 120 : 1;
      const dy = event.deltaY * scale;
      const now = performance.now();
      const ws = wheelStateRef.current;

      if (now - ws.lastEventAt > 180) ws.accum = 0;
      ws.lastEventAt = now;
      if (now - ws.lastStepAt < 200) return;

      ws.accum += dy;
      if (Math.abs(ws.accum) < 20) return;

      const dir: 1 | -1 = ws.accum > 0 ? 1 : -1;
      ws.accum = 0;
      ws.lastStepAt = now;
      const len = sorted.length;
      setSwitchState((prev) => {
        const cur = ((prev.index % len) + len) % len;
        const next = (((cur + dir) % len) + len) % len;
        return { index: next, prevIndex: cur, dir, seq: prev.seq + 1 };
      });
    };

    if (state.lock.locked) {
      return (
        <div
          className="fa-root fa-widget"
          role="button"
          tabIndex={0}
          onClick={() => openPage?.()}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") openPage?.();
          }}
        >
          <div className="fa-center-box" style={{ padding: 4, gap: 5 }}>
            <LockIcon size={18} />
            <div style={{ fontSize: 12.5, fontWeight: 600 }}>{w.lockedTitle}</div>
            <div className="fa-muted" style={{ fontSize: 10.5 }}>
              {w.lockedHint}
            </div>
          </div>
        </div>
      );
    }

    if (sorted.length === 0) {
      return (
        <div
          className="fa-root fa-widget"
          role="button"
          tabIndex={0}
          onClick={() => openPage?.()}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") openPage?.();
          }}
        >
          <div className="fa-center-box" style={{ padding: 4, gap: 4 }}>
            <ShieldKeyIcon size={18} />
            <div style={{ fontSize: 12, fontWeight: 600 }}>{w.emptyTitle}</div>
            <div className="fa-muted" style={{ fontSize: 10.5 }}>
              {w.emptyHint}
            </div>
          </div>
        </div>
      );
    }

    const total = sorted.length;
    const safeIndex = ((switchState.index % total) + total) % total;
    const count = Math.min(maxItems, total);
    const sliceFrom = (start: number): LiveAccountView[] => {
      const list: LiveAccountView[] = [];
      for (let i = 0; i < count; i++) {
        list.push(sorted[(start + i) % total]);
      }
      return list;
    };
    const visible = sliceFrom(safeIndex);
    const safePrevIndex =
      switchState.prevIndex !== null ? ((switchState.prevIndex % total) + total) % total : null;
    const leavingVisible =
      safePrevIndex !== null && safePrevIndex !== safeIndex ? sliceFrom(safePrevIndex) : null;

    const gridStyle = {
      gridTemplateColumns: `repeat(${Math.min(cols, visible.length)}, minmax(0, 1fr))`,
      gridTemplateRows: `repeat(${Math.min(rows, Math.ceil(visible.length / Math.min(cols, visible.length)))}, minmax(0, 1fr))`,
    };

    const triggerWidgetAction = (id: string, useNext = false) => {
      const fn = surface === "desktop" && state.config.clickAction === "paste" ? pasteCode : copyCode;
      void fn(id, useNext).then((res) => {
        if (res?.ok) {
          setCopiedBanner({ id, until: Date.now() + 1800 });
          if (state.config.collapseAfterAction) {
            collapseIsland(ctx);
          }
        }
      });
    };

    const handleWidgetClick = ({ id, period }: LiveAccountView, useNext = false) => {
      if (surface === "desktop" || !openPage) {
        triggerWidgetAction(id, useNext);
        return;
      }
      const doubleClick = pendingClick.current?.id === id;
      cancelClick();
      if (doubleClick) {
        openPage();
        return;
      }

      // Defer the clipboard write and collapse until the second click is ruled out.
      const periodMs = (period || 30) * 1000;
      const nextStartsAt = state.nowMs - (state.nowMs % periodMs) + periodMs;
      let cancelled = false;
      let stopTimer: (() => unknown) | null = null;
      const cancel = () => {
        cancelled = true;
        if (stopTimer) void stopTimer();
      };
      pendingClick.current = { id, cancel };
      stopTimer = ctx.setTimeout(() => {
        if (cancelled || pendingClick.current?.cancel !== cancel) return;
        pendingClick.current = null;
        triggerWidgetAction(id, useNext && Date.now() < nextStartsAt);
      }, WIDGET_DOUBLE_CLICK_MS);
    };

    const renderWidgetCard = (
      acc: LiveAccountView,
      idx: number,
      pageIndex: number,
      isLeaving: boolean,
    ) => {
      const showCode =
        !state.config.privacyMask || (isSingle ? widgetHovered : hoveredId === acc.id);
      const display = showCode
        ? formatOtpCode(acc.code, acc.type)
        : maskOtpCode(acc.digits, acc.type);
      const isUrgent = acc.type !== "hotp" && acc.remainingSec <= 5;
      const showNext =
        showCode &&
        acc.type !== "hotp" &&
        Boolean(acc.nextCode) &&
        state.config.showNextCodeSec > 0 &&
        acc.remainingSec <= state.config.showNextCodeSec;
      const justCopied = !isLeaving && copiedId === acc.id;
      const showPager = canScroll && idx === 0;
      const nextFormatted = acc.nextCode ? formatOtpCode(acc.nextCode, acc.type) : "";
      const nextLabel = isCompact ? `→ ${nextFormatted}` : p.nextCode(nextFormatted);
      const inner = (
        <>
          <div className="fa-widget-head">
            <div className="fa-widget-top">
              <span className="fa-widget-title-group">
                <span className="fa-widget-dot" style={{ background: acc.color }} />
                <span className="fa-widget-issuer" title={acc.issuer}>
                  {acc.issuer}
                </span>
              </span>
              <span className="fa-widget-meta-right">
                <span className={`fa-muted fa-num fa-widget-sec ${isUrgent ? "is-urgent" : ""}`}>
                  {justCopied
                    ? w.copiedShort
                    : acc.type === "hotp"
                      ? `#${acc.counter}`
                      : `${acc.remainingSec}s`}
                </span>
                {showPager && (
                  <span className="fa-widget-pager fa-num" title={w.scrollHint}>
                    {pageIndex + 1}/{total}
                  </span>
                )}
              </span>
            </div>
            {acc.account && (
              <div className="fa-widget-account" title={acc.account}>
                {acc.account}
              </div>
            )}
          </div>
          <div className={`fa-widget-code-row ${showNext ? "has-next" : ""}`}>
            <span
              className={`fa-widget-code fa-mono ${isUrgent ? "is-urgent" : ""} ${!showCode ? "is-masked" : ""}`}
            >
              {display}
            </span>
            {showNext &&
              acc.nextCode &&
              (isLeaving ? (
                <span className="fa-widget-next-pill fa-mono">{nextLabel}</span>
              ) : (
                <button
                  type="button"
                  className="fa-widget-next-pill fa-mono"
                  title={p.nextCodeTitle}
                  onClick={(e) => {
                    e.stopPropagation();
                    handleWidgetClick(acc, true);
                  }}
                >
                  {nextLabel}
                </button>
              ))}
          </div>
          {acc.type !== "hotp" && (
            <div className="fa-widget-bar-track">
              <div
                className={`fa-widget-bar-fill ${isUrgent ? "is-urgent" : ""}`}
                style={{ width: `${Math.round(acc.progress * 100)}%` }}
              />
            </div>
          )}
        </>
      );

      if (isLeaving) {
        return (
          <div key={acc.id} className="fa-widget-item">
            {inner}
          </div>
        );
      }

      return (
        <div
          key={acc.id}
          role="button"
          tabIndex={0}
          className="fa-widget-item"
          onMouseEnter={() => setHoveredId(acc.id)}
          onMouseLeave={() => setHoveredId((prev) => (prev === acc.id ? null : prev))}
          onClick={() => handleWidgetClick(acc)}
          onKeyDown={(e) => {
            if (e.target !== e.currentTarget) return;
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              cancelClick();
              triggerWidgetAction(acc.id);
            }
          }}
        >
          {inner}
        </div>
      );
    };

    const enterClass =
      switchState.seq > 0 ? (switchState.dir > 0 ? "is-enter-next" : "is-enter-prev") : "";
    const leaveClass = switchState.dir > 0 ? "is-leave-next" : "is-leave-prev";

    return (
      <div
        className={`fa-root fa-widget ${isCompact ? "is-compact" : ""} ${isSingle ? "is-single" : ""}`}
        title={[surface === "island" && openPage && w.actionHint, canScroll && w.scrollHint].filter(Boolean).join(" · ")}
        onWheelCapture={handleWheelCapture}
        onMouseEnter={() => setWidgetHovered(true)}
        onMouseLeave={() => {
          setWidgetHovered(false);
          setHoveredId(null);
        }}
      >
        <div className="fa-widget-stage">
          {leavingVisible && safePrevIndex !== null && (
            <div
              key={`leave-${switchState.seq}`}
              className={`fa-widget-list fa-widget-layer-leave ${leaveClass}`}
              style={gridStyle}
              aria-hidden="true"
              onAnimationEnd={(e) => {
                if (e.target !== e.currentTarget) return;
                const doneSeq = switchState.seq;
                setSwitchState((prev) =>
                  prev.seq === doneSeq ? { ...prev, prevIndex: null } : prev,
                );
              }}
            >
              {leavingVisible.map((acc, idx) => renderWidgetCard(acc, idx, safePrevIndex, true))}
            </div>
          )}
          <div
            key={`enter-${switchState.seq}`}
            className={`fa-widget-list fa-widget-layer-enter ${enterClass}`}
            style={gridStyle}
          >
            {visible.map((acc, idx) => renderWidgetCard(acc, idx, safeIndex, false))}
          </div>
        </div>
      </div>
    );
  }

  ctx.slots.add("island.page/v1", {
    id: PAGE_ID,
    title: PAGE_TITLE,
    icon: ShieldKeyIcon,
    component: AuthenticatorPage,
  });

  ctx.slots.add("island.collapsed/v1", {
    id: "authenticator-bar",
    opens: PAGE_ID,
    component: AuthenticatorBar,
  });

  try {
    ctx.slots.add("island.widget/v1", {
      id: "authenticator-widget",
      label: WIDGET_LABEL,
      icon: ShieldKeyIcon,
      sizes: ["s", "m", "l", "w"],
      component: AuthenticatorWidget,
    });
  } catch {
    // Older Fuyu builds reject third-party island.widget/v1
  }
}
