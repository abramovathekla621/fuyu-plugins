import type { Context } from "fuyu-plugin";
import { useState, useSyncExternalStore } from "react";
import { formatClock } from "./format.ts";
import { bindLocale, currentLocale, onLocaleChange } from "./locale.ts";
import type { MailBarStyle, MailSourceMode } from "./protocol.ts";
import { textFor } from "./text.ts";
import { useMail } from "./useMail.ts";
import "./styles.css";

const SOURCE_MODES: MailSourceMode[] = ["auto", "sqlite", "applescript"];
const BAR_STYLES: MailBarStyle[] = ["when_unread", "always", "hidden"];

export default function apply(ctx: Context) {
  bindLocale(ctx);

  function SettingsSection() {
    useSyncExternalStore(onLocaleChange, currentLocale);
    const copy = textFor(currentLocale());
    const s = copy.settings;
    const { state, error, refresh, sendTestNotice, updateConfig } = useMail(ctx);
    const { config, backend, accounts, unreadTotal, loading, problem, checkedAt } = state;

    const [savedHint, setSavedHint] = useState(false);

    const save = (patch: Parameters<typeof updateConfig>[0]) => {
      setSavedHint(false);
      void updateConfig(patch).then((res) => {
        if (res) setSavedHint(true);
      });
    };

    const toggleAccountMute = (accountId: string, enabled: boolean) => {
      const next = enabled
        ? config.mutedAccountIds.filter((id) => id !== accountId)
        : [...config.mutedAccountIds, accountId];
      save({ mutedAccountIds: next });
    };

    const mutedSet = new Set(config.mutedAccountIds);

    return (
      <section className="mm-settings">
        <div className="mm-settings__head">
          <div>
            <h3 className="mm-settings__title">{s.title}</h3>
            <p className="mm-settings__subtitle">{s.subtitle}</p>
          </div>
          {savedHint && <span className="mm-settings__saved">{s.saved}</span>}
        </div>

        {problem && (
          <div className="mm-settings__alert">
            <strong>
              {problem.kind === "restricted"
                ? copy.restrictedTitle
                : problem.kind === "permission_needed"
                  ? copy.permissionTitle
                  : problem.kind === "mail_not_running"
                    ? copy.mailNotRunningTitle
                    : problem.kind === "unsupported_os"
                      ? copy.unsupportedTitle
                      : copy.readErrorTitle}
            </strong>
            <p>
              {problem.kind === "restricted"
                ? copy.restrictedDesc
                : problem.kind === "permission_needed"
                  ? copy.permissionDesc(problem.needsFda, problem.needsAutomation)
                  : problem.kind === "mail_not_running"
                    ? copy.mailNotRunningDesc
                    : problem.message}
            </p>
          </div>
        )}

        <div className="mm-settings__group">
          <div className="mm-field-grid">
            <div className="mm-field">
              <label className="mm-field__label" htmlFor="mm-poll-interval">
                {s.pollInterval}
              </label>
              <select
                id="mm-poll-interval"
                className="mm-select"
                value={String(config.pollIntervalSec)}
                onChange={(e) => save({ pollIntervalSec: Number(e.target.value) })}
              >
                {s.intervalOptions.map((opt) => (
                  <option key={opt.value} value={String(opt.value)}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="mm-field">
              <label className="mm-field__label" htmlFor="mm-bar-style">
                {s.barStyle}
              </label>
              <select
                id="mm-bar-style"
                className="mm-select"
                value={config.barStyle}
                onChange={(e) => save({ barStyle: e.target.value as MailBarStyle })}
              >
                {BAR_STYLES.map((style) => (
                  <option key={style} value={style}>
                    {s.barStyles[style]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <p className="mm-field__hint">{s.pollHint}</p>

          <div className="mm-field">
            <label className="mm-field__label" htmlFor="mm-source-mode">
              {s.sourceMode}
            </label>
            <select
              id="mm-source-mode"
              className="mm-select"
              value={config.sourceMode}
              onChange={(e) => save({ sourceMode: e.target.value as MailSourceMode })}
            >
              {SOURCE_MODES.map((mode) => (
                <option key={mode} value={mode}>
                  {s.sourceModes[mode]}
                </option>
              ))}
            </select>
            <p className="mm-field__hint">{s.sourceModeHint}</p>
          </div>

          <label className="mm-check">
            <input
              type="checkbox"
              checked={config.notifyNewMail}
              onChange={(e) => save({ notifyNewMail: e.target.checked })}
            />
            <span>{s.notifyNewMail}</span>
          </label>

          {config.notifyNewMail && (
            <div className="mm-field mm-field--inline">
              <label className="mm-field__label" htmlFor="mm-notify-duration">
                {s.notifyDuration}
              </label>
              <select
                id="mm-notify-duration"
                className="mm-select mm-select--sm"
                value={String(config.notifyDurationSec)}
                onChange={(e) => save({ notifyDurationSec: Number(e.target.value) })}
              >
                <option value="5">5s</option>
                <option value="10">10s</option>
                <option value="15">15s</option>
                <option value="20">20s</option>
              </select>
            </div>
          )}
        </div>

        <div className="mm-settings__group">
          <span className="mm-field__label">{s.accountsTitle}</span>
          <p className="mm-field__hint">{s.accountsHint}</p>
          {accounts.length === 0 ? (
            <p className="mm-field__hint">{s.accountsEmpty}</p>
          ) : (
            <ul className="mm-account-list">
              {accounts.map((acc) => {
                const enabled = !mutedSet.has(acc.id);
                return (
                  <li key={acc.id} className="mm-account-row">
                    <label className="mm-check">
                      <input
                        type="checkbox"
                        checked={enabled}
                        onChange={(e) => toggleAccountMute(acc.id, e.target.checked)}
                      />
                      <span className="mm-account-row__name" title={acc.name}>
                        {acc.name}
                      </span>
                    </label>
                    <span className="mm-account-row__count">{acc.unreadCount}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="mm-settings__group">
          <div className="mm-settings__card-head">
            <span className="mm-field__label">{s.actionsTitle}</span>
            <div className="mm-btn-row">
              <button type="button" className="mm-btn" onClick={() => void sendTestNotice()}>
                {s.testNoticeBtn}
              </button>
              <button type="button" className="mm-btn" disabled={loading} onClick={refresh}>
                {loading ? copy.refreshing : s.refreshBtn}
              </button>
            </div>
          </div>
          <p className="mm-field__hint">
            {s.statusLine(copy.backendLabel(backend), accounts.length, unreadTotal, formatClock(checkedAt))}
          </p>
        </div>

        {error && <p className="mm-error">{error}</p>}
      </section>
    );
  }

  ctx.slots.add("settings.section/v1", {
    id: "macos-mail",
    category: "pluginsV3",
    component: SettingsSection,
  });
}
