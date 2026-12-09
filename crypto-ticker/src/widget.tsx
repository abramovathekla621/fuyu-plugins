import type { KeyboardEvent } from "react";
import { formatCryptoPrice, formatPercent } from "./format.ts";
import { CryptoIcon, SparklineSvg, TrendChevron } from "./icons.tsx";
import { currentLocale } from "./locale.ts";
import { exchangeShortLabel, type CryptoPluginState } from "./protocol.ts";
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
 * Native-blended custom panel widget (no inner card border since Fuyu provides the cell chrome).
 */
export function CryptoWidget({
  state,
  width,
  height,
  onOpenPage,
  onSelectCoin,
}: {
  state: CryptoPluginState;
  width: number;
  height: number;
  onOpenPage: (() => void) | null;
  onSelectCoin: (id: string) => void;
}) {
  const copy = textFor(currentLocale());
  const { config, quotes, wsStatus, exchangeRate } = state;
  const wide = width >= 200;
  const tall = height >= 190;
  const compactBar = wide && height < 84;
  const colorClass = config.colorScheme === "red-up" ? "is-red-up" : "is-green-up";

  const rootClass = [
    "ct-root",
    "ct-widget",
    colorClass,
    wide ? "is-wide" : "",
    tall ? "is-tall" : "",
    compactBar ? "is-bar" : "",
    onOpenPage ? "is-clickable" : "",
  ]
    .filter(Boolean)
    .join(" ");

  if (config.watchlist.length === 0) {
    return (
      <div
        className={rootClass}
        role={onOpenPage ? "button" : undefined}
        tabIndex={onOpenPage ? 0 : undefined}
        onClick={() => onOpenPage?.()}
        onKeyDown={activateOnKey(onOpenPage)}
      >
        <div className="ct-widget__empty">
          <CryptoIcon size={16} />
          <span>{copy.widgetNoCoins}</span>
        </div>
      </div>
    );
  }

  const anyWsConnected = Object.values(wsStatus).some((s) => s === "connected");
  const primary = config.watchlist[0];
  const primaryQuote = quotes[primary.id];
  const primaryUp = (primaryQuote?.changePercent24h ?? 0) >= 0;

  if (compactBar) {
    const shown = config.watchlist.slice(0, width >= 360 ? 3 : 2);
    return (
      <div
        className={rootClass}
        role={onOpenPage ? "button" : undefined}
        tabIndex={onOpenPage ? 0 : undefined}
        onClick={() => onOpenPage?.()}
        onKeyDown={activateOnKey(onOpenPage)}
      >
        <div className="ct-widget__bar-strip">
          {shown.map((item) => {
            const q = quotes[item.id];
            const up = (q?.changePercent24h ?? 0) >= 0;
            return (
              <button
                key={item.id}
                type="button"
                className="ct-widget__bar-item"
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectCoin(item.id);
                }}
              >
                <span className="ct-widget__bar-sym">{item.base}</span>
                <span className="ct-widget__bar-price">
                  {q
                    ? formatCryptoPrice(q.price, {
                        currency: config.currency,
                        rate: exchangeRate.rate,
                        precision: item.precision,
                        compact: true,
                      })
                    : "—"}
                </span>
                <span className={up ? "ct-widget__bar-pct ct-up" : "ct-widget__bar-pct ct-down"}>
                  {q ? formatPercent(q.changePercent24h) : "—"}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  if (!wide && !tall) {
    return (
      <div
        className={rootClass}
        role={onOpenPage ? "button" : undefined}
        tabIndex={onOpenPage ? 0 : undefined}
        onClick={() => onOpenPage?.()}
        onKeyDown={activateOnKey(onOpenPage)}
      >
        <div className="ct-widget__head">
          <span className="ct-widget__title">
            <span className={anyWsConnected ? "ct-dot is-live" : "ct-dot"} aria-hidden="true" />
            <span>{primary.base}</span>
          </span>
          <span className="ct-ex-badge">{exchangeShortLabel(primary.exchange)}</span>
        </div>
        <div className="ct-widget__small-hero">
          <span className={primaryUp ? "ct-widget__big-price ct-up" : "ct-widget__big-price ct-down"}>
            {primaryQuote
              ? formatCryptoPrice(primaryQuote.price, {
                  currency: config.currency,
                  rate: exchangeRate.rate,
                  precision: primary.precision,
                  compact: true,
                })
              : "—"}
          </span>
          <span className={primaryUp ? "ct-widget__small-pct ct-up" : "ct-widget__small-pct ct-down"}>
            <TrendChevron up={primaryUp} size={10} />
            <span>{primaryQuote ? formatPercent(primaryQuote.changePercent24h) : "—"}</span>
          </span>
        </div>
        <SparklineSvg values={primaryQuote?.sparkline ?? []} up={primaryUp} width={110} height={24} />
      </div>
    );
  }

  const maxRows = tall ? Math.max(4, Math.floor((height - 42) / 34)) : 3;
  const shown = config.watchlist.slice(0, maxRows);

  return (
    <div
      className={rootClass}
      role={onOpenPage ? "button" : undefined}
      tabIndex={onOpenPage ? 0 : undefined}
      onClick={() => onOpenPage?.()}
      onKeyDown={activateOnKey(onOpenPage)}
    >
      <div className="ct-widget__head">
        <span className="ct-widget__title">
          <CryptoIcon size={13} />
          <span>{copy.title}</span>
        </span>
        <span className="ct-widget__aside">
          <span className={anyWsConnected ? "ct-dot is-live" : "ct-dot"} aria-hidden="true" />
          <span>{anyWsConnected ? copy.liveWs : copy.liveRest}</span>
        </span>
      </div>
      <ul className="ct-widget__list">
        {shown.map((item) => {
          const q = quotes[item.id];
          const up = (q?.changePercent24h ?? 0) >= 0;
          return (
            <li key={item.id} className="ct-widget__row">
              <button
                type="button"
                className="ct-widget__row-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectCoin(item.id);
                }}
              >
                <span className="ct-widget__row-left">
                  <span className="ct-widget__row-sym">{item.base}</span>
                  <span className="ct-widget__row-ex">{exchangeShortLabel(item.exchange)}</span>
                </span>
                {wide && <SparklineSvg values={q?.sparkline ?? []} up={up} width={40} height={15} />}
                <span className="ct-widget__row-price">
                  {q
                    ? formatCryptoPrice(q.price, {
                        currency: config.currency,
                        rate: exchangeRate.rate,
                        precision: item.precision,
                        compact: true,
                      })
                    : "—"}
                </span>
                <span className={up ? "ct-widget__row-pct ct-up" : "ct-widget__row-pct ct-down"}>
                  {q ? formatPercent(q.changePercent24h) : "—"}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
