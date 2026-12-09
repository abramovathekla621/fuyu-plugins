import type { Context } from "fuyu-plugin";
import { useSyncExternalStore } from "react";
import {
  formatClock,
  formatCompactVolume,
  formatCryptoPrice,
  formatPercent,
  formatSignedChange,
} from "./format.ts";
import {
  BellIcon,
  CryptoIcon,
  PriceChartSvg,
  RefreshIcon,
  SettingsIcon,
  SparklineSvg,
  TrendChevron,
} from "./icons.tsx";
import { bindLocale, currentLocale, onLocaleChange } from "./locale.ts";
import {
  exchangeDisplayName,
  exchangeShortLabel,
  type ChartRange,
  type CryptoPluginState,
  type WatchItem,
} from "./protocol.ts";
import { PAGE_TITLE, textFor } from "./text.ts";
import { useCrypto, useCryptoSelected } from "./useCrypto.ts";
import { CryptoWidget } from "./widget.tsx";
import "./styles.css";

const PAGE_ID = "crypto-ticker";
const RANGES: ChartRange[] = ["1h", "24h", "7d"];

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

function activeAlertCountByItem(state: CryptoPluginState): Map<string, number> {
  const counts = new Map<string, number>();
  if (!state.config.alertsEnabled) return counts;
  for (const rule of state.config.priceAlerts) {
    if (!rule.enabled) continue;
    counts.set(rule.itemId, (counts.get(rule.itemId) ?? 0) + 1);
  }
  return counts;
}

export default function apply(ctx: Context) {
  bindLocale(ctx);
  const openSettings = getSettingsOpener(ctx);
  const openPage = getIslandOpener(ctx);

  function CryptoPage() {
    useSyncExternalStore(onLocaleChange, currentLocale);
    const copy = textFor(currentLocale());
    const { state, error, refresh, selectCoin, setChartRange } = useCrypto(ctx);
    const { config, quotes, selectedId, chartRange, chart, chartLoading, wsStatus, exchangeRate, refreshing } = state;

    const rootClass = `ct-root ct-page ${config.colorScheme === "red-up" ? "is-red-up" : "is-green-up"}`;
    const priceOpts = (item?: WatchItem) => ({
      currency: config.currency,
      rate: exchangeRate.rate,
      precision: item?.precision,
    });

    if (config.watchlist.length === 0) {
      return (
        <div className={rootClass}>
          <div className="ct-empty">
            <span className="ct-empty__icon">
              <CryptoIcon size={22} />
            </span>
            <p className="ct-empty__title">{copy.emptyTitle}</p>
            <p className="ct-empty__desc">{copy.emptyDesc}</p>
            {openSettings && (
              <button type="button" className="ct-btn ct-btn--primary" onClick={openSettings}>
                {copy.openSettings}
              </button>
            )}
          </div>
        </div>
      );
    }

    const activeItem =
      config.watchlist.find((item) => item.id === selectedId) ?? config.watchlist[0];
    const activeQuote = quotes[activeItem.id];
    const activeUp = (activeQuote?.changePercent24h ?? 0) >= 0;
    const activeWs = wsStatus[activeItem.exchange];
    const alertCounts = activeAlertCountByItem(state);
    const totalActiveAlerts = [...alertCounts.values()].reduce((s, n) => s + n, 0);

    let upCount = 0;
    let downCount = 0;
    for (const item of config.watchlist) {
      const q = quotes[item.id];
      if (!q) continue;
      if (q.changePercent24h >= 0) upCount += 1;
      else downCount += 1;
    }

    const activePoints = chart && chart.id === activeItem.id ? chart.points : [];
    const chartHigh =
      activePoints.length > 0
        ? Math.max(...activePoints.map((p) => p.close))
        : (activeQuote?.high24h ?? 0);
    const chartLow =
      activePoints.length > 0
        ? Math.min(...activePoints.map((p) => p.close))
        : (activeQuote?.low24h ?? 0);
    const chartRef =
      chartRange === "24h"
        ? (activeQuote?.open24h ?? activePoints[0]?.open ?? 0)
        : (activePoints[0]?.open ?? activeQuote?.open24h ?? 0);

    const statusDotClass =
      activeWs === "connected"
        ? "ct-dot is-live"
        : activeWs === "connecting" || activeWs === "reconnecting"
          ? "ct-dot is-warn"
          : "ct-dot";

    const statusText =
      activeWs === "connected"
        ? copy.liveWs
        : activeWs === "connecting" || activeWs === "reconnecting"
          ? copy.connecting
          : copy.liveRest;

    const toolbar = (
      <div className="ct-toolbar">
        <div className="ct-toolbar__left">
          <span className="ct-breadth" aria-label="market breadth">
            <span className="ct-up">{`↑${upCount}`}</span>
            <span className="ct-down">{`↓${downCount}`}</span>
          </span>
          {(totalActiveAlerts > 0 || (config.alertsEnabled && config.volatilityAlert.enabled)) && (
            <span className="ct-alert-pill" title={copy.alertsBadge(totalActiveAlerts)}>
              <BellIcon size={11} />
              <span>
                {totalActiveAlerts > 0
                  ? copy.alertsBadge(totalActiveAlerts)
                  : `${config.volatilityAlert.windowMin}m ±${config.volatilityAlert.thresholdPct}%`}
              </span>
            </span>
          )}
        </div>
        <div className="ct-toolbar__right">
          <button
            type="button"
            className="ct-icon-btn"
            disabled={refreshing}
            onClick={refresh}
            title={refreshing ? copy.refreshing : copy.refresh}
            aria-label={copy.refresh}
          >
            <RefreshIcon size={13} spinning={refreshing} />
          </button>
          {openSettings && (
            <button
              type="button"
              className="ct-icon-btn"
              onClick={openSettings}
              title={copy.settingsTip}
              aria-label={copy.settingsTip}
            >
              <SettingsIcon size={13} />
            </button>
          )}
        </div>
      </div>
    );

    const detailCard = (
      <section className="ct-detail">
        <div className="ct-detail__head">
          <div className="ct-detail__title-row">
            <span className="ct-detail__symbol">{activeItem.base}</span>
            <span className="ct-ex-badge">{exchangeShortLabel(activeItem.exchange)}</span>
            <span className="ct-detail__pair">{`${activeItem.base}/${activeItem.quote}`}</span>
            {activeItem.name && activeItem.name.toUpperCase() !== activeItem.base && (
              <span className="ct-detail__name">{activeItem.name}</span>
            )}
          </div>
          <div className="ct-detail__status">
            <span className={statusDotClass} aria-hidden="true" />
            <span>{`${statusText} · ${formatClock(activeQuote?.updatedAt ?? state.lastSyncAt)}`}</span>
          </div>
        </div>

        <div className="ct-detail__hero">
          <div className="ct-detail__price-group">
            <span className={activeUp ? "ct-detail__price ct-up" : "ct-detail__price ct-down"}>
              {activeQuote ? formatCryptoPrice(activeQuote.price, priceOpts(activeItem)) : "—"}
            </span>
            {activeQuote && (
              <>
                <span className={activeUp ? "ct-detail__delta ct-up" : "ct-detail__delta ct-down"}>
                  {formatSignedChange(activeQuote.change24h, priceOpts(activeItem))}
                </span>
                <span className={activeUp ? "ct-pct-pill is-up" : "ct-pct-pill is-down"}>
                  {formatPercent(activeQuote.changePercent24h)}
                </span>
              </>
            )}
          </div>
          <div className="ct-range-tabs" role="tablist" aria-label={copy.title}>
            {RANGES.map((r) => (
              <button
                key={r}
                type="button"
                role="tab"
                aria-selected={chartRange === r}
                className={chartRange === r ? "ct-range-tab is-active" : "ct-range-tab"}
                onClick={() => setChartRange(r)}
              >
                {copy.ranges[r]}
              </button>
            ))}
          </div>
        </div>

        <div className="ct-detail__chart-wrap">
          {activePoints.length >= 2 ? (
            <PriceChartSvg
              points={activePoints}
              refPrice={chartRef}
              up={activeUp}
              highLabel={formatCryptoPrice(chartHigh, priceOpts(activeItem))}
              lowLabel={formatCryptoPrice(chartLow, priceOpts(activeItem))}
              refLabel={copy.chartOpenRef(formatCryptoPrice(chartRef, priceOpts(activeItem)))}
            />
          ) : (
            <div className="ct-chart-placeholder">
              {chartLoading ? copy.loadingChart : copy.noChartData}
            </div>
          )}
        </div>

        <div className="ct-metrics">
          <div className="ct-metric">
            <span className="ct-metric__label">{copy.metricOpen}</span>
            <span className="ct-metric__val">
              {activeQuote ? formatCryptoPrice(activeQuote.open24h, priceOpts(activeItem)) : "—"}
            </span>
          </div>
          <div className="ct-metric">
            <span className="ct-metric__label">{copy.metricHigh}</span>
            <span className="ct-metric__val">
              {activeQuote ? formatCryptoPrice(activeQuote.high24h, priceOpts(activeItem)) : "—"}
            </span>
          </div>
          <div className="ct-metric">
            <span className="ct-metric__label">{copy.metricLow}</span>
            <span className="ct-metric__val">
              {activeQuote ? formatCryptoPrice(activeQuote.low24h, priceOpts(activeItem)) : "—"}
            </span>
          </div>
          <div className="ct-metric">
            <span className="ct-metric__label">{copy.metricVol}</span>
            <span className="ct-metric__val">
              {activeQuote
                ? formatCompactVolume(activeQuote.quoteVolume24h, config.currency, exchangeRate.rate)
                : "—"}
            </span>
          </div>
        </div>
      </section>
    );

    const watchlistRows = (
      <ul className="ct-list" role="listbox" aria-label={copy.title}>
        {config.watchlist.map((item) => {
          const q = quotes[item.id];
          const up = (q?.changePercent24h ?? 0) >= 0;
          const isSelected = item.id === activeItem.id;
          const itemAlerts = alertCounts.get(item.id) ?? 0;

          return (
            <li key={item.id}>
              <button
                type="button"
                role="option"
                aria-selected={isSelected}
                className={`ct-row${isSelected ? " is-selected" : ""}${up ? " is-up" : " is-down"}`}
                onClick={() => selectCoin(item.id)}
              >
                <span className="ct-row__stripe" aria-hidden="true" />
                <div className="ct-row__meta">
                  <div className="ct-row__title-line">
                    <span className="ct-row__symbol">{item.base}</span>
                    {itemAlerts > 0 && (
                      <span className="ct-row__bell" title={copy.alertsBadge(itemAlerts)}>
                        <BellIcon size={10} />
                      </span>
                    )}
                  </div>
                  <span className="ct-row__sub">
                    {`${exchangeShortLabel(item.exchange)} ${item.base}/${item.quote}`}
                  </span>
                </div>
                <SparklineSvg values={q?.sparkline ?? []} up={up} width={44} height={18} />
                <span className="ct-row__price">
                  {q ? formatCryptoPrice(q.price, priceOpts(item)) : "—"}
                </span>
                <span className={up ? "ct-pct-pill is-up" : "ct-pct-pill is-down"}>
                  {q ? formatPercent(q.changePercent24h) : "—"}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    );

    const gridView = (
      <div className="ct-grid">
        {config.watchlist.map((item) => {
          const q = quotes[item.id];
          const up = (q?.changePercent24h ?? 0) >= 0;
          const isSelected = item.id === activeItem.id;
          return (
            <button
              key={item.id}
              type="button"
              className={`ct-tile${isSelected ? " is-selected" : ""}${up ? " is-up" : " is-down"}`}
              onClick={() => selectCoin(item.id)}
            >
              <div className="ct-tile__top">
                <span className="ct-row__symbol">{item.base}</span>
                <span className="ct-ex-badge">{exchangeShortLabel(item.exchange)}</span>
              </div>
              <div className="ct-tile__mid">
                <span className={up ? "ct-tile__price ct-up" : "ct-tile__price ct-down"}>
                  {q ? formatCryptoPrice(q.price, priceOpts(item)) : "—"}
                </span>
                <SparklineSvg values={q?.sparkline ?? []} up={up} width={52} height={18} />
              </div>
              <div className="ct-tile__foot">
                <span className="ct-row__sub">{`${item.base}/${item.quote}`}</span>
                <span className={up ? "ct-pct-pill is-up" : "ct-pct-pill is-down"}>
                  {q ? formatPercent(q.changePercent24h) : "—"}
                </span>
              </div>
            </button>
          );
        })}
      </div>
    );

    const tableView = (
      <div className="ct-table-wrap">
        <table className="ct-table">
          <thead>
            <tr>
              <th>{copy.isZh ? "币种" : "Coin"}</th>
              <th>{copy.isZh ? "现价" : "Price"}</th>
              <th>24h%</th>
              <th>{copy.metricVol}</th>
            </tr>
          </thead>
          <tbody>
            {config.watchlist.map((item) => {
              const q = quotes[item.id];
              const up = (q?.changePercent24h ?? 0) >= 0;
              const isSelected = item.id === activeItem.id;
              return (
                <tr
                  key={item.id}
                  className={isSelected ? "is-selected" : undefined}
                  onClick={() => selectCoin(item.id)}
                >
                  <td>
                    <span className="ct-row__symbol">{item.base}</span>
                    <span className="ct-table__ex">{exchangeShortLabel(item.exchange)}</span>
                  </td>
                  <td className="ct-num">
                    {q ? formatCryptoPrice(q.price, priceOpts(item)) : "—"}
                  </td>
                  <td className={up ? "ct-num ct-up" : "ct-num ct-down"}>
                    {q ? formatPercent(q.changePercent24h) : "—"}
                  </td>
                  <td className="ct-num ct-muted">
                    {q ? formatCompactVolume(q.quoteVolume24h, config.currency, exchangeRate.rate) : "—"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );

    return (
      <div className={rootClass}>
        {config.pageLayout === "split" ? (
          <div className="ct-split">
            {detailCard}
            <div className="ct-rail">
              {toolbar}
              {watchlistRows}
            </div>
          </div>
        ) : (
          <div className="ct-single">
            {toolbar}
            {config.pageLayout === "grid" && gridView}
            {config.pageLayout === "table" && tableView}
            {config.pageLayout === "cards" && watchlistRows}
          </div>
        )}
        {(error || state.error) && <p className="ct-error">{error ?? state.error}</p>}
      </div>
    );
  }

  function selectBarDigest(state: CryptoPluginState): string {
    const { config, quotes, barIndex, exchangeRate } = state;
    if (config.barMode === "hidden" || config.watchlist.length === 0) return "";
    const idx = config.barMode === "rotate" ? barIndex % config.watchlist.length : 0;
    const item = config.watchlist[idx] ?? config.watchlist[0];
    if (!item) return "";
    const quote = quotes[item.id];
    const up = (quote?.changePercent24h ?? 0) >= 0 ? "1" : "0";
    const priceText = quote
      ? formatCryptoPrice(quote.price, {
          currency: config.currency,
          rate: exchangeRate.rate,
          precision: item.precision,
          compact: true,
        })
      : "—";
    const pctText = quote ? formatPercent(quote.changePercent24h) : "—";
    return [
      item.base,
      item.quote,
      item.exchange,
      config.colorScheme,
      config.barShowPrice && quote ? "1" : "0",
      up,
      priceText,
      pctText,
    ].join("\x1f");
  }

  function CryptoCollapsedBar() {
    useSyncExternalStore(onLocaleChange, currentLocale);
    const copy = textFor(currentLocale());
    const digest = useCryptoSelected(ctx, selectBarDigest);
    if (!digest) return null;

    const [base, quoteSym, exchange, colorScheme, showPrice, upFlag, priceText, pctText] =
      digest.split("\x1f");
    const up = upFlag === "1";
    const tooltip = copy.barTooltip(
      `${base}/${quoteSym}`,
      exchangeDisplayName(exchange as "gate" | "binance" | "okx"),
      priceText,
      pctText,
    );

    return (
      <span
        className={`ct-root ct-bar ${colorScheme === "red-up" ? "is-red-up" : "is-green-up"}`}
        title={tooltip}
      >
        <span className="ct-bar__sym">{base}</span>
        {showPrice === "1" && <span className="ct-bar__price">{priceText}</span>}
        <span className={up ? "ct-bar__pct ct-up" : "ct-bar__pct ct-down"}>
          <TrendChevron up={up} size={11} />
          <span>{pctText}</span>
        </span>
      </span>
    );
  }

  function CryptoWidgetSlot({ width, height }: { width: number; height: number }) {
    useSyncExternalStore(onLocaleChange, currentLocale);
    const { state, selectCoin } = useCrypto(ctx);
    return (
      <CryptoWidget
        state={state}
        width={width}
        height={height}
        onOpenPage={openPage}
        onSelectCoin={(id) => {
          selectCoin(id);
          openPage?.();
        }}
      />
    );
  }

  ctx.slots.add("island.page/v1", {
    id: PAGE_ID,
    title: PAGE_TITLE,
    component: CryptoPage,
    icon: CryptoIcon,
  });

  ctx.slots.add("island.collapsed/v1", {
    id: PAGE_ID,
    opens: PAGE_ID,
    label: PAGE_TITLE,
    component: CryptoCollapsedBar,
    hideable: true,
  });

  try {
    ctx.slots.add("island.widget/v1", {
      id: PAGE_ID,
      label: PAGE_TITLE,
      sizes: ["bar", "s", "m", "l", "w"],
      icon: CryptoIcon,
      component: CryptoWidgetSlot,
    });
  } catch {
    // Older Fuyu builds without custom panel widgets still render page and bar cleanly.
  }
}
