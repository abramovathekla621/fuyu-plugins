import type { KeyboardEvent } from "react";
import { formatRelativeTime } from "./format.ts";
import { ExternalIcon, MailIcon } from "./icons.tsx";
import { currentLocale } from "./locale.ts";
import type { MailPluginState } from "./protocol.ts";
import { textFor } from "./text.ts";

function activateOnKey(action: (() => void) | null) {
  return (event: KeyboardEvent) => {
    if (!action) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      action();
    }
  };
}

/**
 * Native-blended custom panel widget (no inner border/background since Fuyu's
 * custom-panel__cell already provides the frosted card container & padding).
 */
export function MailWidget({
  state,
  width,
  height,
  onOpenPage,
  onOpenMessage,
}: {
  state: MailPluginState;
  width: number;
  height: number;
  onOpenPage: (() => void) | null;
  onOpenMessage: (uid: string) => void;
}) {
  const copy = textFor(currentLocale());
  const { unreadTotal, accounts, messages, problem } = state;
  const wide = width >= 200;
  const tall = height >= 190;
  const maxList = tall ? Math.max(3, Math.floor((height - 44) / 36)) : wide ? 2 : 0;

  return (
    <div
      className={`mm-widget${wide ? " is-wide" : ""}${tall ? " is-tall" : ""}${onOpenPage ? " is-clickable" : ""}`}
      role={onOpenPage ? "button" : undefined}
      tabIndex={onOpenPage ? 0 : undefined}
      onClick={() => onOpenPage?.()}
      onKeyDown={activateOnKey(onOpenPage)}
    >
      <div className="mm-widget__head">
        <span className="mm-widget__title">
          <MailIcon size={13} />
          <span>{copy.title}</span>
        </span>
        <span className="mm-widget__aside">
          {unreadTotal > 0 ? copy.unreadBadge(unreadTotal) : null}
          {onOpenPage && <ExternalIcon size={11} />}
        </span>
      </div>

      {problem ? (
        <div className="mm-widget__empty">
          <span>
            {problem.kind === "restricted"
              ? copy.restrictedTitle
              : problem.kind === "permission_needed"
                ? copy.permissionTitle
                : problem.kind === "mail_not_running"
                  ? copy.mailNotRunningTitle
                  : problem.message}
          </span>
        </div>
      ) : unreadTotal === 0 ? (
        <div className="mm-widget__empty">
          <span>{copy.widgetNoUnread}</span>
          {accounts.length > 0 && <small>{copy.widgetUnreadSub(accounts.length)}</small>}
        </div>
      ) : maxList === 0 ? (
        <div className="mm-widget__compact">
          <span className="mm-widget__big-num">{unreadTotal}</span>
          <span className="mm-widget__latest">
            {messages[0]?.senderName ?? copy.widgetUnreadSub(accounts.length)}
          </span>
        </div>
      ) : (
        <ul className="mm-widget__list">
          {messages.slice(0, maxList).map((item) => (
            <li key={item.uid} className="mm-widget__row">
              <button
                type="button"
                className="mm-widget__item-btn"
                title={`${item.senderName} · ${item.subject || copy.noSubject}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenMessage(item.uid);
                }}
              >
                <span className="mm-widget__dot" aria-hidden="true" />
                <span className="mm-widget__row-main">
                  <span className="mm-widget__row-subject">{item.subject || copy.noSubject}</span>
                  <span className="mm-widget__row-meta">
                    {`${item.senderName} · ${formatRelativeTime(item.receivedAt, copy.isZh)}`}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
