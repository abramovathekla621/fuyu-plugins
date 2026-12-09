import type { KeyboardEvent } from "react";
import {
  cacheHitRatio,
  formatCompactTokens,
  formatCurrency,
  formatPercent,
  shortModelLabel,
} from "./format.ts";
import { UsageIcon } from "./icons.tsx";
import { currentLocale } from "./locale.ts";
import { estimateModelCostUsd, estimateTotalCostUsd } from "./pricingMatch.ts";
import type { ModelPricing, ModelUsageRow, UsagePluginState } from "./protocol.ts";
import { textFor } from "./text.ts";

const MODEL_COLOR_CLASSES = [
  "is-c0",
  "is-c1",
  "is-c2",
  "is-c3",
] as const;

interface ModelSlice {
  key: string;
  label: string;
  costUsd: number | null;
  totalTokens: number;
  weight: number;
  share: number;
  colorClass: (typeof MODEL_COLOR_CLASSES)[number];
}

function activateOnKey(action: (() => void) | null) {
  return (event: KeyboardEvent) => {
    if (!action) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      action();
    }
  };
}

function buildModelSlices(
  models: readonly ModelUsageRow[],
  prices: readonly ModelPricing[],
): { topRows: ModelSlice[]; ringSlices: ModelSlice[] } {
  const nonEmpty = models.filter((row) => row.totalTokens > 0);
  if (nonEmpty.length === 0) return { topRows: [], ringSlices: [] };

  const enriched = nonEmpty.map((row) => ({
    row,
    costUsd: estimateModelCostUsd(row, prices).usd,
  }));
  const useCost = enriched.every((item) => item.costUsd !== null && item.costUsd >= 0) &&
    enriched.some((item) => (item.costUsd ?? 0) > 0);

  const sorted = [...enriched].sort((a, b) => {
    const wa = useCost ? (a.costUsd ?? 0) : a.row.totalTokens;
    const wb = useCost ? (b.costUsd ?? 0) : b.row.totalTokens;
    return wb - wa || b.row.totalTokens - a.row.totalTokens || a.row.model.localeCompare(b.row.model);
  });

  const totalWeight = sorted.reduce(
    (sum, item) => sum + (useCost ? (item.costUsd ?? 0) : item.row.totalTokens),
    0,
  );
  if (totalWeight <= 0) return { topRows: [], ringSlices: [] };

  const topRows: ModelSlice[] = sorted.slice(0, 3).map((item, idx) => {
    const weight = useCost ? (item.costUsd ?? 0) : item.row.totalTokens;
    return {
      key: item.row.model,
      label: shortModelLabel(item.row.model),
      costUsd: item.costUsd,
      totalTokens: item.row.totalTokens,
      weight,
      share: weight / totalWeight,
      colorClass: MODEL_COLOR_CLASSES[idx],
    };
  });

  const ringSlices = [...topRows];
  if (sorted.length > 3) {
    const restWeight = sorted
      .slice(3)
      .reduce((sum, item) => sum + (useCost ? (item.costUsd ?? 0) : item.row.totalTokens), 0);
    if (restWeight > 0) {
      ringSlices.push({
        key: "__other__",
        label: "Other",
        costUsd: null,
        totalTokens: sorted.slice(3).reduce((sum, item) => sum + item.row.totalTokens, 0),
        weight: restWeight,
        share: restWeight / totalWeight,
        colorClass: MODEL_COLOR_CLASSES[3],
      });
    }
  }

  return { topRows, ringSlices };
}

function adjustRingFractions(shares: readonly number[]): number[] {
  const minFrac = 0.05;
  const fracs = shares.map((s) => Math.max(0, s));
  let deficit = 0;
  let surplus = 0;
  for (let i = 0; i < fracs.length; i += 1) {
    if (fracs[i] > 0 && fracs[i] < minFrac) {
      deficit += minFrac - fracs[i];
      fracs[i] = minFrac;
    } else if (fracs[i] > minFrac) {
      surplus += fracs[i] - minFrac;
    }
  }
  if (deficit > 0 && surplus > 0) {
    for (let i = 0; i < fracs.length; i += 1) {
      if (fracs[i] > minFrac) {
        fracs[i] -= deficit * ((fracs[i] - minFrac) / surplus);
      }
    }
  }
  return fracs;
}

function ModelDonut({
  slices,
  size,
  showCenter,
}: {
  slices: readonly ModelSlice[];
  size: number;
  showCenter: boolean;
}) {
  if (slices.length === 0) return null;

  const r = 21;
  const circumference = 2 * Math.PI * r;
  const gap = slices.length > 1 ? 2.4 : 0;
  const fracs = adjustRingFractions(slices.map((s) => s.share));
  const topPct = Math.round(slices[0].share * 100);
  let cursor = 0;

  return (
    <div
      className="agy-widget__donut"
      style={{ width: `${size}px`, height: `${size}px` }}
      aria-hidden="true"
    >
      <svg width={size} height={size} viewBox="0 0 56 56" fill="none">
        <circle
          cx="28"
          cy="28"
          r={r}
          className="agy-widget__donut-track"
          strokeWidth="6.5"
        />
        {slices.map((slice, idx) => {
          const arc = fracs[idx] * circumference;
          const dash = Math.max(1.8, arc - gap);
          const offset = -cursor;
          cursor += arc;
          return (
            <circle
              key={slice.key}
              cx="28"
              cy="28"
              r={r}
              className={`agy-widget__donut-seg ${slice.colorClass}`}
              strokeWidth="6.5"
              strokeLinecap="butt"
              strokeDasharray={`${dash.toFixed(2)} ${circumference.toFixed(2)}`}
              strokeDashoffset={offset.toFixed(2)}
              transform="rotate(-90 28 28)"
            />
          );
        })}
      </svg>
      {showCenter && <span className="agy-widget__donut-pct">{`${topPct}%`}</span>}
    </div>
  );
}

export function UsageWidget({
  state,
  width,
  height,
  onOpenPage,
}: {
  state: UsagePluginState;
  width: number;
  height: number;
  onOpenPage: (() => void) | null;
}) {
  const copy = textFor(currentLocale());
  const { config, usage, pricing, exchangeRate, problem } = state;
  const wide = width >= 210;
  const tall = height >= 190;
  const compactBar = wide && height < 80;

  if (problem?.kind === "restricted") {
    return (
      <div
        className={`agy-widget is-empty${onOpenPage ? " is-clickable" : ""}`}
        role={onOpenPage ? "button" : undefined}
        tabIndex={onOpenPage ? 0 : undefined}
        onClick={() => onOpenPage?.()}
        onKeyDown={activateOnKey(onOpenPage)}
      >
        <UsageIcon size={18} />
        <span className="agy-widget__empty-text">{copy.restrictedTitle}</span>
      </div>
    );
  }

  const today = usage?.today;
  const models = usage?.byModelToday ?? [];
  const cost = estimateTotalCostUsd(models, pricing.prices);
  const costText = formatCurrency(cost.usd, config.currency, exchangeRate.rate, true);
  const totalTokens = today?.totalTokens ?? 0;
  const hit = today ? cacheHitRatio(today.inputTokens, today.cachedTokens) : null;
  const { topRows, ringSlices } = buildModelSlices(models, pricing.prices);

  const rootClass = [
    "agy-widget",
    wide ? "is-wide" : "",
    tall ? "is-tall" : "",
    compactBar ? "is-bar" : "",
    onOpenPage ? "is-clickable" : "",
  ]
    .filter(Boolean)
    .join(" ");

  const donutSize = tall ? 56 : compactBar ? 30 : 44;

  return (
    <div
      className={rootClass}
      role={onOpenPage ? "button" : undefined}
      tabIndex={onOpenPage ? 0 : undefined}
      onClick={() => onOpenPage?.()}
      onKeyDown={activateOnKey(onOpenPage)}
    >
      {!compactBar && (
        <div className="agy-widget__head">
          <span className="agy-widget__brand">
            <UsageIcon size={13} />
            <span>{copy.ranges.today}</span>
          </span>
          {wide && today && (
            <span className="agy-widget__meta">{`${today.requestCount} ${copy.requests}`}</span>
          )}
        </div>
      )}

      <div className={wide && ringSlices.length > 0 ? "agy-widget__hero-row" : "agy-widget__hero"}>
        <div className="agy-widget__hero">
          <span className="agy-widget__cost">{costText}</span>
          <span className="agy-widget__tokens">
            {totalTokens > 0 ? `${formatCompactTokens(totalTokens)} tok` : copy.widgetNoData}
          </span>
        </div>
        {wide && ringSlices.length > 0 && (
          <ModelDonut slices={ringSlices} size={donutSize} showCenter={!compactBar} />
        )}
      </div>

      {!wide && !tall && ringSlices.length > 0 && (
        <div className="agy-widget__minibar" aria-hidden="true">
          {ringSlices.map((slice) => (
            <span
              key={slice.key}
              className={`agy-widget__minibar-seg ${slice.colorClass}`}
              style={{ flex: `${Math.max(4, slice.share * 100).toFixed(2)} 0 0` }}
            />
          ))}
        </div>
      )}

      {wide && !compactBar && (
        <div className="agy-widget__subrow">
          <span>{`${copy.cacheHit} ${formatPercent(hit)}`}</span>
          {usage?.recentPerformance && (
            <span>{`${usage.recentPerformance.bodyTokensPerSecond.toFixed(0)} tok/s`}</span>
          )}
        </div>
      )}

      {tall && topRows.length > 0 && (
        <ul className="agy-widget__models">
          {topRows.map((row) => (
            <li key={row.key} className="agy-widget__model-row">
              <span className={`agy-widget__model-dot ${row.colorClass}`} aria-hidden="true" />
              <span className="agy-widget__model-name" title={row.label}>
                {row.label}
              </span>
              <span className="agy-widget__model-pct">{`${Math.round(row.share * 100)}%`}</span>
              <span className="agy-widget__model-val">
                {row.costUsd !== null
                  ? formatCurrency(row.costUsd, config.currency, exchangeRate.rate, true)
                  : formatCompactTokens(row.totalTokens)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
