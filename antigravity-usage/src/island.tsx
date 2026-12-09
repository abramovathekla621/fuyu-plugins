import type { Context } from "fuyu-plugin";
import { useEffect, useState, useSyncExternalStore } from "react";
import {
  cacheHitRatio,
  formatClock,
  formatCompactTokens,
  formatCurrency,
  formatDateTime,
  formatExactInt,
  formatLocalDate,
  formatPercent,
  meanRequestInput,
  shortModelLabel,
} from "./format.ts";
import { LockIcon, RefreshIcon, SettingsIcon, TimeTokenRing, UsageIcon } from "./icons.tsx";
import { bindLocale, currentLocale, onLocaleChange } from "./locale.ts";
import { estimateModelCostUsd, estimateTotalCostUsd } from "./pricingMatch.ts";
import {
  modelsForRange,
  totalsForRange,
  type BucketModelTokens,
  type UsageRange,
  type UsageSummary,
} from "./protocol.ts";
import { PAGE_TITLE, textFor } from "./text.ts";
import { useUsage } from "./useUsage.ts";
import { UsageWidget } from "./widget.tsx";
import "./styles.css";

const PAGE_ID = "antigravity-usage";
const RANGES: UsageRange[] = ["today", "yesterday", "3d", "7d", "30d"];
const TIME_PAGE_SIZE = 6;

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

interface TrendBucket {
  key: string;
  label: string;
  tokens: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  requests: number;
  byModel: BucketModelTokens[];
}

function buildTrendBuckets(usage: UsageSummary | null, range: UsageRange): TrendBucket[] {
  if (!usage) return [];
  const anchor = new Date((usage.scannedAt || Math.floor(Date.now() / 1000)) * 1000);
  if (range === "today" || range === "yesterday") {
    const targetDate = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate());
    if (range === "yesterday") targetDate.setDate(targetDate.getDate() - 1);
    const dayStr = formatLocalDate(targetDate);
    const byHour = new Map(usage.hourly.map((h) => [h.hour, h]));
    const allHours: TrendBucket[] = [];
    let firstActive = -1;
    let lastActive = -1;
    for (let h = 0; h < 24; h += 1) {
      const hh = String(h).padStart(2, "0");
      const key = `${dayStr} ${hh}:00`;
      const hit = byHour.get(key);
      const tokens = hit?.totalTokens ?? 0;
      if (tokens > 0) {
        if (firstActive === -1) firstActive = h;
        lastActive = h;
      }
      allHours.push({
        key,
        label: `${hh}:00`,
        tokens,
        inputTokens: hit?.inputTokens ?? 0,
        outputTokens: hit?.outputTokens ?? 0,
        cachedTokens: hit?.cachedTokens ?? 0,
        requests: hit?.requestCount ?? 0,
        byModel: hit?.byModel ?? [],
      });
    }

    // Keep a focused contiguous window (at least 6 slots, no leading dead midnight hours)
    let startHour: number;
    let endHour: number;
    if (firstActive === -1) {
      endHour = range === "today" ? Math.max(5, anchor.getHours()) : 23;
      startHour = Math.max(0, endHour - 5);
    } else {
      endHour = range === "today" ? Math.max(lastActive, anchor.getHours()) : lastActive;
      if (endHour - firstActive + 1 < 6) {
        startHour = Math.max(0, endHour - 5);
        endHour = Math.min(23, Math.max(endHour, startHour + 5));
      } else {
        startHour = firstActive;
      }
    }
    return allHours.slice(startHour, endHour + 1);
  }

  const days = range === "3d" ? 3 : range === "7d" ? 7 : 30;
  const byDay = new Map(usage.daily.map((d) => [d.date, d]));
  const allDays: TrendBucket[] = [];
  let firstActive = -1;
  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const d = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate() - offset);
    const key = formatLocalDate(d);
    const hit = byDay.get(key);
    const tokens = hit?.totalTokens ?? 0;
    if (tokens > 0 && firstActive === -1) firstActive = allDays.length;
    allDays.push({
      key,
      label: key.slice(5),
      tokens,
      inputTokens: hit?.inputTokens ?? 0,
      outputTokens: hit?.outputTokens ?? 0,
      cachedTokens: hit?.cachedTokens ?? 0,
      requests: hit?.requestCount ?? 0,
      byModel: hit?.byModel ?? [],
    });
  }
  if (days === 30 && firstActive > 0) {
    const startIdx = Math.min(firstActive, Math.max(0, allDays.length - 6));
    return allDays.slice(startIdx);
  }
  return allDays;
}

export default function apply(ctx: Context) {
  bindLocale(ctx);
  const openSettings = getSettingsOpener(ctx);
  const openPage = getIslandOpener(ctx);

  function UsagePage() {
    useSyncExternalStore(onLocaleChange, currentLocale);
    const copy = textFor(currentLocale());
    const { state, error, refreshUsage } = useUsage(ctx);
    const { config, usage, pricing, exchangeRate, scanning, problem } = state;

    const [range, setRange] = useState<UsageRange>(config.defaultRange);
    const [touchedRange, setTouchedRange] = useState(false);
    // Offset in slots from the latest (rightmost) window of the time strip; 0 = latest 6 slots.
    const [timeBackOffset, setTimeBackOffset] = useState(0);

    useEffect(() => {
      if (!touchedRange) setRange(config.defaultRange);
    }, [config.defaultRange, touchedRange]);

    const totals = totalsForRange(usage, range);
    const models = modelsForRange(usage, range);
    const cost = estimateTotalCostUsd(models, pricing.prices);
    const hit = cacheHitRatio(totals.inputTokens, totals.cachedTokens);
    const avgIn = meanRequestInput(totals.inputTokens, totals.cachedTokens, totals.requestCount);
    const buckets = buildTrendBuckets(usage, range);

    const maxBackOffset = Math.max(0, buckets.length - TIME_PAGE_SIZE);
    const clampedBackOffset = Math.min(timeBackOffset, maxBackOffset);
    const windowEnd = buckets.length - clampedBackOffset;
    const windowStart = Math.max(0, windowEnd - TIME_PAGE_SIZE);
    const visibleBuckets = buckets.slice(windowStart, windowEnd);
    const canPagePrev = windowStart > 0;
    const canPageNext = clampedBackOffset > 0;

    const tokenSum = Math.max(1, totals.inputTokens + totals.outputTokens + totals.cachedTokens);
    const inputPct = (totals.inputTokens / tokenSum) * 100;
    const outputPct = (totals.outputTokens / tokenSum) * 100;
    const cachedPct = (totals.cachedTokens / tokenSum) * 100;

    const costLabel = formatCurrency(cost.usd, config.currency, exchangeRate.rate);
    const hasAnyData = Boolean(usage && (usage.last30Days.totalTokens > 0 || usage.databasesScanned > 0));
    const maxModelTokens = models.reduce((max, row) => Math.max(max, row.totalTokens), 0);

    return (
      <div className="agy-page">
        <header className="agy-head">
          <div className="agy-head__left">
            <span className="agy-head__icon">
              <UsageIcon size={15} />
            </span>
            <h3 className="agy-head__title">{copy.title}</h3>
            <span className="agy-badge">
              {config.refreshIntervalSec > 0
                ? copy.autoRefreshBadge(config.refreshIntervalSec)
                : copy.manualOnlyBadge}
            </span>
          </div>
          <div className="agy-head__actions">
            <button
              type="button"
              className="agy-icon-btn"
              disabled={scanning}
              onClick={() => refreshUsage(false)}
              title={scanning ? copy.refreshing : copy.refresh}
              aria-label={copy.refresh}
            >
              <RefreshIcon size={13} spinning={scanning} />
            </button>
            {openSettings && (
              <button
                type="button"
                className="agy-icon-btn"
                onClick={openSettings}
                title={copy.settingsTip}
                aria-label={copy.settingsTip}
              >
                <SettingsIcon size={13} />
              </button>
            )}
          </div>
        </header>

        {problem?.kind === "restricted" ? (
          <div className="agy-empty">
            <span className="agy-empty__icon">
              <LockIcon size={20} />
            </span>
            <p className="agy-empty__title">{copy.restrictedTitle}</p>
            <p className="agy-empty__desc">{copy.restrictedDesc}</p>
            {openSettings && (
              <button type="button" className="agy-btn agy-btn--primary" onClick={openSettings}>
                {copy.openSettings}
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="agy-ranges" role="tablist" aria-label={copy.title}>
              {RANGES.map((item) => {
                const active = item === range;
                return (
                  <button
                    key={item}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    className={active ? "agy-range-tab is-active" : "agy-range-tab"}
                    onClick={() => {
                      setTouchedRange(true);
                      setRange(item);
                      setTimeBackOffset(0);
                    }}
                  >
                    {copy.ranges[item]}
                  </button>
                );
              })}
            </div>

            {!hasAnyData && !scanning ? (
              <div className="agy-empty">
                <span className="agy-empty__icon">
                  <UsageIcon size={20} />
                </span>
                <p className="agy-empty__title">{copy.emptyTitle}</p>
                <p className="agy-empty__desc">{copy.emptyDesc}</p>
              </div>
            ) : (
              <>
                <div className="agy-cards">
                  <div className="agy-card agy-card--accent">
                    <span className="agy-card__label">{copy.estimatedCost}</span>
                    <span className="agy-card__value">{costLabel}</span>
                    <span
                      className={
                        cost.unpricedModels > 0 || pricing.stale
                          ? "agy-card__sub is-warn"
                          : "agy-card__sub"
                      }
                    >
                      {cost.unpricedModels > 0
                        ? copy.partialEstimate(cost.unpricedModels)
                        : copy.pricingSourceLabel(pricing.source)}
                    </span>
                  </div>

                  <div className="agy-card">
                    <span className="agy-card__label">{copy.totalTokens}</span>
                    <span className="agy-card__value" title={formatExactInt(totals.totalTokens)}>
                      {formatCompactTokens(totals.totalTokens)}
                    </span>
                    <div className="agy-split-bar" aria-hidden="true">
                      <span className="agy-split-bar__in" style={{ width: `${inputPct}%` }} />
                      <span className="agy-split-bar__cache" style={{ width: `${cachedPct}%` }} />
                      <span className="agy-split-bar__out" style={{ width: `${outputPct}%` }} />
                    </div>
                    <span className="agy-card__sub">
                      {`${copy.input} ${formatCompactTokens(totals.inputTokens)} · ${copy.output} ${formatCompactTokens(totals.outputTokens)}`}
                    </span>
                  </div>

                  <div className="agy-card">
                    <span className="agy-card__label">{copy.cacheHit}</span>
                    <span className="agy-card__value">{formatPercent(hit)}</span>
                    <span className="agy-card__sub">
                      {`${copy.cached} ${formatCompactTokens(totals.cachedTokens)}`}
                    </span>
                  </div>

                  <div className="agy-card">
                    <span className="agy-card__label">
                      {usage?.recentPerformance ? copy.perfTitle : copy.requests}
                    </span>
                    {usage?.recentPerformance ? (
                      <>
                        <span className="agy-card__value">
                          {`${usage.recentPerformance.bodyTokensPerSecond.toFixed(1)} tok/s`}
                        </span>
                        <span className="agy-card__sub">
                          {`${copy.firstText} ${usage.recentPerformance.firstTextSeconds.toFixed(2)}s · ${totals.requestCount} ${copy.requests}`}
                        </span>
                      </>
                    ) : (
                      <>
                        <span className="agy-card__value">{formatExactInt(totals.requestCount)}</span>
                        <span className="agy-card__sub">
                          {`${copy.meanInput} ${avgIn !== null ? formatCompactTokens(avgIn) : "—"}`}
                        </span>
                      </>
                    )}
                  </div>
                </div>

                {visibleBuckets.length > 0 && (
                  <section className="agy-time-block">
                    <div className="agy-time-head">
                      <span className="agy-time-heading">{copy.timeHeading}</span>
                      <div className="agy-time-head__right">
                        <span className="agy-block__meta">
                          {`${totals.requestCount} ${copy.requests}${avgIn !== null ? ` · ${copy.meanInput} ${formatCompactTokens(avgIn)}` : ""}`}
                        </span>
                        {buckets.length > TIME_PAGE_SIZE && (
                          <span className="agy-time-nav">
                            <button
                              type="button"
                              className="agy-time-nav__btn"
                              disabled={!canPagePrev}
                              onClick={() =>
                                setTimeBackOffset((curr) => Math.min(maxBackOffset, curr + TIME_PAGE_SIZE))
                              }
                              title={copy.prevTimeWindow}
                              aria-label={copy.prevTimeWindow}
                            >
                              ‹
                            </button>
                            <button
                              type="button"
                              className="agy-time-nav__btn"
                              disabled={!canPageNext}
                              onClick={() =>
                                setTimeBackOffset((curr) => Math.max(0, curr - TIME_PAGE_SIZE))
                              }
                              title={copy.nextTimeWindow}
                              aria-label={copy.nextTimeWindow}
                            >
                              ›
                            </button>
                          </span>
                        )}
                      </div>
                    </div>
                    <div
                      className={
                        visibleBuckets.length <= 3
                          ? "agy-time-slots is-compact"
                          : "agy-time-slots"
                      }
                      role="list"
                      aria-label={copy.timeHeading}
                    >
                      {visibleBuckets.map((bucket) => {
                        const bucketCost =
                          bucket.byModel.length > 0
                            ? estimateTotalCostUsd(bucket.byModel, pricing.prices)
                            : null;
                        const subText =
                          bucket.tokens <= 0
                            ? ""
                            : bucketCost && bucketCost.pricedModels > 0
                              ? formatCurrency(bucketCost.usd, config.currency, exchangeRate.rate, true)
                              : copy.shortRequests(bucket.requests);
                        const bucketHit = cacheHitRatio(bucket.inputTokens, bucket.cachedTokens);
                        const tooltipParts = [
                          bucket.label,
                          `${formatCompactTokens(bucket.tokens)} tok (${copy.input} ${formatCompactTokens(bucket.inputTokens)} / ${copy.cached} ${formatCompactTokens(bucket.cachedTokens)} / ${copy.output} ${formatCompactTokens(bucket.outputTokens)})`,
                          `${bucket.requests} ${copy.requests}`,
                        ];
                        if (bucketCost && bucketCost.pricedModels > 0) {
                          tooltipParts.push(
                            formatCurrency(bucketCost.usd, config.currency, exchangeRate.rate),
                          );
                        }
                        if (bucketHit !== null) {
                          tooltipParts.push(`${copy.cacheHit} ${formatPercent(bucketHit)}`);
                        }
                        return (
                          <div
                            key={bucket.key}
                            role="listitem"
                            className={bucket.tokens > 0 ? "agy-time-slot is-active" : "agy-time-slot"}
                            title={tooltipParts.join(" · ")}
                          >
                            <span className="agy-time-slot__label">{bucket.label}</span>
                            <TimeTokenRing
                              inputTokens={bucket.inputTokens}
                              outputTokens={bucket.outputTokens}
                              cachedTokens={bucket.cachedTokens}
                              size={18}
                            />
                            <span
                              className={
                                bucket.tokens > 0
                                  ? "agy-time-slot__value"
                                  : "agy-time-slot__value is-empty"
                              }
                            >
                              {bucket.tokens > 0 ? formatCompactTokens(bucket.tokens) : "—"}
                            </span>
                            <span className="agy-time-slot__sub">{subText}</span>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                )}

                <section className="agy-block">
                  <div className="agy-block__head">
                    <span className="agy-block__title">{copy.modelsHeading}</span>
                    <span className="agy-block__meta">{`${models.length}`}</span>
                  </div>
                  {models.length === 0 ? (
                    <p className="agy-note">{range === "today" ? copy.widgetNoData : copy.rangeNoData}</p>
                  ) : (
                    <ul className="agy-models">
                      {models.map((row) => {
                        const est = estimateModelCostUsd(row, pricing.prices);
                        const sharePct =
                          maxModelTokens > 0 ? Math.max(4, Math.round((row.totalTokens / maxModelTokens) * 100)) : 0;
                        return (
                          <li key={row.model} className="agy-model-row">
                            <div className="agy-model-row__main">
                              <span className="agy-model-row__name" title={row.model}>
                                {shortModelLabel(row.model)}
                              </span>
                              <span className="agy-model-row__tokens">
                                {`${formatCompactTokens(row.totalTokens)} · ${row.requestCount}`}
                              </span>
                              <span
                                className={
                                  est.usd === null
                                    ? "agy-model-row__cost is-unpriced"
                                    : "agy-model-row__cost"
                                }
                              >
                                {est.usd !== null
                                  ? formatCurrency(est.usd, config.currency, exchangeRate.rate)
                                  : copy.unpriced}
                              </span>
                            </div>
                            <span className="agy-model-row__track" aria-hidden="true">
                              <span className="agy-model-row__fill" style={{ width: `${sharePct}%` }} />
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>
              </>
            )}
          </>
        )}

        {(error || (problem && problem.kind !== "restricted")) && (
          <p className="agy-error">{error ?? problem?.message}</p>
        )}

        {usage && (
          <footer className="agy-footer">
            <span>
              {copy.scannedFooter(
                formatClock(usage.scannedAt),
                usage.databasesScanned,
                usage.databasesChanged,
                usage.scanDurationMs,
                formatDateTime(usage.lastActivity),
              )}
            </span>
          </footer>
        )}
      </div>
    );
  }

  function UsageCollapsedBar() {
    useSyncExternalStore(onLocaleChange, currentLocale);
    const copy = textFor(currentLocale());
    const { state } = useUsage(ctx);
    const { config, usage, pricing, exchangeRate, problem } = state;

    if (config.barStyle === "hidden") return null;
    if (problem?.kind === "restricted") {
      return (
        <span className="agy-chip is-warn" title={copy.restrictedDesc}>
          <UsageIcon size={12} />
          <span className="agy-chip__primary">!</span>
        </span>
      );
    }

    const today = usage?.today;
    const models = usage?.byModelToday ?? [];
    const cost = estimateTotalCostUsd(models, pricing.prices);
    const tokensText = formatCompactTokens(today?.totalTokens ?? 0);
    const costText = formatCurrency(cost.usd, config.currency, exchangeRate.rate, true);
    const title = `${copy.barTodayLabel}: ${tokensText} tokens · ${costText}`;

    return (
      <span className="agy-chip" title={title}>
        <span className="agy-chip__icon">
          <UsageIcon size={12} />
        </span>
        {config.barStyle === "both" && (
          <>
            <span className="agy-chip__primary">{costText}</span>
            <span className="agy-chip__secondary">{tokensText}</span>
          </>
        )}
        {config.barStyle === "cost" && <span className="agy-chip__primary">{costText}</span>}
        {config.barStyle === "tokens" && <span className="agy-chip__primary">{tokensText}</span>}
      </span>
    );
  }

  function UsageWidgetSlot({ width, height }: { width: number; height: number }) {
    useSyncExternalStore(onLocaleChange, currentLocale);
    const { state } = useUsage(ctx);
    return <UsageWidget state={state} width={width} height={height} onOpenPage={openPage} />;
  }

  ctx.slots.add("island.page/v1", {
    id: PAGE_ID,
    title: PAGE_TITLE,
    component: UsagePage,
    icon: UsageIcon,
  });

  ctx.slots.add("island.collapsed/v1", {
    id: PAGE_ID,
    opens: PAGE_ID,
    label: PAGE_TITLE,
    component: UsageCollapsedBar,
    hideable: true,
  });

  try {
    ctx.slots.add("island.widget/v1", {
      id: PAGE_ID,
      label: PAGE_TITLE,
      sizes: ["bar", "s", "m", "l"],
      icon: UsageIcon,
      component: UsageWidgetSlot,
    });
  } catch {
    // Older Fuyu versions without island.widget/v1 still run the page and bar slots cleanly.
  }
}
