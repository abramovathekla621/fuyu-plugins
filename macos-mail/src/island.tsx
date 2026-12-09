import type { Context } from "fuyu-plugin";
import { useState, useSyncExternalStore } from "react";
import { formatClock, formatRelativeTime } from "./format.ts";
import { CheckIcon, ExternalIcon, MailIcon, RefreshIcon, SettingsIcon } from "./icons.tsx";
import { bindLocale, currentLocale, onLocaleChange } from "./locale.ts";
import { PAGE_TITLE, textFor } from "./text.ts";
import { useMail } from "./useMail.ts";
import { MailWidget } from "./widget.tsx";
import "./styles.css";

const PAGE_ID = "macos-mail";

type SettingsOpener = { settings?: { open?: () => unknown } };
type IslandOpener = { island?: { open?: (page?: string) => unknown } };

function getSettingsOpener(ctx: Context): (() => void) | null {
  const holder = (ctx as unknown as SettingsOpener).settings;
  const open = holder?.open;
  return typeof open === "function" ? () => void open.call(holder) : null;
}

function getIslandOpener(ctx: Context): (() => void) | null {
  const holder = (ctx as unknown as IslandOpener).island;
  const open = holder?.open;
  return typeof open === "function" ? () => void open.call(holder, PAGE_ID) : null;
}

export default function apply(ctx: Context) {
  bindLocale(ctx);
  const openSettings = getSettingsOpener(ctx);
  const openPage = getIslandOpener(ctx);

  function MailPage() {
    useSyncExternalStore(onLocaleChange, currentLocale);
    const copy = textFor(currentLocale());
    const { state, error, refresh, openMessage, openMailApp, markRead } = useMail(ctx);
    const { config, backend, unreadTotal, accounts, messages, loading, problem, checkedAt, checkDurationMs } = state;

    const [selectedAccount, setSelectedAccount] = useState<string>("all");
    const mutedSet = new Set(config.mutedAccountIds);
    const visibleAccounts = accounts.filter((a) => !mutedSet.has(a.id) && a.unreadCount > 0);
    const filteredMessages =
      selectedAccount === "all"
        ? messages
        : messages.filter((item) => item.accountId === selectedAccount);

    const activeAccountStillPresent =
      selectedAccount === "all" || visibleAccounts.some((a) => a.id === selectedAccount);
    const shownMessages = activeAccountStillPresent ? filteredMessages : messages;

    return (
      <div className="mm-page">
        <header className="mm-head">
          <div className="mm-head__left">
            <span className="mm-head__icon">
              <MailIcon size={15} />
            </span>
            <h3 className="mm-head__title">{copy.title}</h3>
            {unreadTotal > 0 && <span className="mm-pill mm-pill--accent">{copy.unreadBadge(unreadTotal)}</span>}
            {backend !== "none" && <span className="mm-pill">{copy.backendLabel(backend)}</span>}
          </div>
          <div className="mm-head__actions">
            <button
              type="button"
              className="mm-icon-btn"
              onClick={openMailApp}
              title={copy.openMailApp}
              aria-label={copy.openMailApp}
            >
              <ExternalIcon size={13} />
            </button>
            <button
              type="button"
              className="mm-icon-btn"
              disabled={loading}
              onClick={refresh}
              title={loading ? copy.refreshing : copy.refresh}
              aria-label={copy.refresh}
            >
              <RefreshIcon size={13} spinning={loading} />
            </button>
            {openSettings && (
              <button
                type="button"
                className="mm-icon-btn"
                onClick={openSettings}
                title={copy.settingsTip}
                aria-label={copy.settingsTip}
              >
                <SettingsIcon size={13} />
              </button>
            )}
          </div>
        </header>

        {problem ? (
          <div className="mm-empty">
            <span className="mm-empty__icon">
              <MailIcon size={20} />
            </span>
            <p className="mm-empty__title">
              {problem.kind === "restricted"
                ? copy.restrictedTitle
                : problem.kind === "permission_needed"
                  ? copy.permissionTitle
                  : problem.kind === "mail_not_running"
                    ? copy.mailNotRunningTitle
                    : problem.kind === "unsupported_os"
                      ? copy.unsupportedTitle
                      : copy.readErrorTitle}
            </p>
            <p className="mm-empty__desc">
              {problem.kind === "restricted"
                ? copy.restrictedDesc
                : problem.kind === "permission_needed"
                  ? copy.permissionDesc(problem.needsFda, problem.needsAutomation)
                  : problem.kind === "mail_not_running"
                    ? copy.mailNotRunningDesc
                    : problem.kind === "unsupported_os"
                      ? copy.unsupportedDesc
                      : problem.message}
            </p>
            <div className="mm-empty__actions">
              {problem.kind === "mail_not_running" && (
                <button type="button" className="mm-btn mm-btn--primary" onClick={openMailApp}>
                  {copy.openMailApp}
                </button>
              )}
              {openSettings && (
                <button type="button" className="mm-btn" onClick={openSettings}>
                  {copy.openSettings}
                </button>
              )}
            </div>
          </div>
        ) : (
          <>
            {visibleAccounts.length > 1 && (
              <div className="mm-tabs" role="tablist" aria-label={copy.title}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={selectedAccount === "all" || !activeAccountStillPresent}
                  className={
                    selectedAccount === "all" || !activeAccountStillPresent
                      ? "mm-tab is-active"
                      : "mm-tab"
                  }
                  onClick={() => setSelectedAccount("all")}
                >
                  {`${copy.allAccounts} (${unreadTotal})`}
                </button>
                {visibleAccounts.map((acc) => {
                  const active = activeAccountStillPresent && selectedAccount === acc.id;
                  return (
                    <button
                      key={acc.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      className={active ? "mm-tab is-active" : "mm-tab"}
                      title={acc.name}
                      onClick={() => setSelectedAccount(acc.id)}
                    >
                      {`${acc.name} (${acc.unreadCount})`}
                    </button>
                  );
                })}
              </div>
            )}

            {shownMessages.length === 0 ? (
              <div className="mm-empty">
                <span className="mm-empty__icon">
                  <MailIcon size={20} />
                </span>
                <p className="mm-empty__title">{copy.emptyTitle}</p>
                <p className="mm-empty__desc">{copy.emptyDesc(accounts.length)}</p>
              </div>
            ) : (
              <ul className="mm-list">
                {shownMessages.map((item) => (
                  <li key={item.uid} className="mm-row">
                    <button
                      type="button"
                      className="mm-row__main"
                      onClick={() => openMessage(item.uid)}
                      title={copy.openMessage}
                    >
                      <div className="mm-row__top">
                        <span className="mm-row__sender">{item.senderName}</span>
                        <span className="mm-row__account" title={item.accountName}>
                          {item.accountName}
                        </span>
                        <span className="mm-row__time">
                          {formatRelativeTime(item.receivedAt, copy.isZh)}
                        </span>
                      </div>
                      <div className="mm-row__subject">{item.subject || copy.noSubject}</div>
                      {item.summary && <div className="mm-row__summary">{item.summary}</div>}
                    </button>
                    <button
                      type="button"
                      className="mm-row__read-btn"
                      onClick={() => markRead(item.uid)}
                      title={copy.markRead}
                      aria-label={copy.markRead}
                    >
                      <CheckIcon size={12} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}

        {error && <p className="mm-error">{error}</p>}

        {checkedAt && (
          <footer className="mm-footer">
            <span>{copy.footerStatus(formatClock(checkedAt), accounts.length, checkDurationMs)}</span>
          </footer>
        )}
      </div>
    );
  }

  function MailCollapsedBar() {
    useSyncExternalStore(onLocaleChange, currentLocale);
    const copy = textFor(currentLocale());
    const { state } = useMail(ctx);
    const { config, unreadTotal, problem } = state;

    if (config.barStyle === "hidden") return null;
    if (problem?.kind === "restricted" || problem?.kind === "permission_needed") {
      return (
        <span className="mm-chip is-warn" title={copy.permissionTitle}>
          <MailIcon size={12} />
          <span className="mm-chip__count">!</span>
        </span>
      );
    }
    if (config.barStyle === "when_unread" && unreadTotal <= 0) return null;

    return (
      <span className={unreadTotal > 0 ? "mm-chip is-unread" : "mm-chip"} title={copy.barTooltip(unreadTotal)}>
        <span className="mm-chip__icon">
          <MailIcon size={12} />
        </span>
        <span className="mm-chip__count">{unreadTotal}</span>
      </span>
    );
  }

  function MailWidgetSlot({ width, height }: { width: number; height: number }) {
    useSyncExternalStore(onLocaleChange, currentLocale);
    const { state, openMessage } = useMail(ctx);
    return (
      <MailWidget
        state={state}
        width={width}
        height={height}
        onOpenPage={openPage}
        onOpenMessage={openMessage}
      />
    );
  }

  ctx.slots.add("island.page/v1", {
    id: PAGE_ID,
    title: PAGE_TITLE,
    component: MailPage,
    icon: MailIcon,
  });

  ctx.slots.add("island.collapsed/v1", {
    id: PAGE_ID,
    opens: PAGE_ID,
    label: PAGE_TITLE,
    component: MailCollapsedBar,
    hideable: true,
  });

  try {
    ctx.slots.add("island.widget/v1", {
      id: PAGE_ID,
      label: PAGE_TITLE,
      sizes: ["bar", "s", "m", "l", "w"],
      icon: MailIcon,
      component: MailWidgetSlot,
    });
  } catch {
    // Older Fuyu versions without third-party widgets still keep the page and bar slots working.
  }
}
