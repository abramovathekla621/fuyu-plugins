import { useId } from "react";
import type { CandlePoint } from "./protocol.ts";

export function CryptoIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9.5" />
      <path d="M9.5 8h4a2 2 0 0 1 0 4h-4zm0 4h4.5a2 2 0 0 1 0 4H9.5z" />
      <path d="M11 6v2m2.5-2v2M11 16v2m2.5-2v2" />
    </svg>
  );
}

export function RefreshIcon({ size = 14, spinning = false }: { size?: number; spinning?: boolean }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={spinning ? "ct-spin" : undefined}
      aria-hidden="true"
    >
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <path d="M21 3v6h-6" />
    </svg>
  );
}

export function SettingsIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </svg>
  );
}

export function BellIcon({ size = 13 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
      <path d="M13.73 21a2 2 0 0 1-3.46 0" />
    </svg>
  );
}

export function TrendChevron({ up, size = 11 }: { up: boolean; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {up ? <path d="M2.5 7.5 6 4l3.5 3.5" /> : <path d="M2.5 4.5 6 8l3.5-3.5" />}
    </svg>
  );
}

export function SparklineSvg({
  values,
  up,
  width = 48,
  height = 18,
}: {
  values: readonly number[];
  up: boolean;
  width?: number;
  height?: number;
}) {
  if (values.length < 2) {
    return <span className="ct-spark-empty" style={{ width: `${width}px`, height: `${height}px` }} aria-hidden="true" />;
  }
  let min = values[0];
  let max = values[0];
  for (const v of values) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const span = max - min;
  const padY = 2;
  const usableH = Math.max(1, height - padY * 2);
  const stepX = width / (values.length - 1);

  const pts = values
    .map((v, idx) => {
      const x = (idx * stepX).toFixed(1);
      const norm = span > 0 ? (v - min) / span : 0.5;
      const y = (padY + (1 - norm) * usableH).toFixed(1);
      return `${x},${y}`;
    })
    .join(" ");

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className={up ? "ct-spark is-up" : "ct-spark is-down"}
      fill="none"
      aria-hidden="true"
    >
      <polyline points={pts} stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function PriceChartSvg({
  points,
  refPrice,
  up,
  highLabel,
  lowLabel,
  refLabel,
}: {
  points: readonly CandlePoint[];
  refPrice: number;
  up: boolean;
  highLabel: string;
  lowLabel: string;
  refLabel: string;
}) {
  const gradId = useId();
  if (points.length < 2) return null;

  const w = 320;
  const h = 108;
  const padTop = 18;
  const padBottom = 18;
  const usableH = h - padTop - padBottom;
  const closes = points.map((p) => p.close);

  let min = closes[0];
  let max = closes[0];
  for (const v of closes) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (Number.isFinite(refPrice) && refPrice > 0) {
    if (refPrice < min) min = refPrice;
    if (refPrice > max) max = refPrice;
  }
  const span = max - min;

  const toY = (val: number): number => {
    const norm = span > 0 ? (val - min) / span : 0.5;
    return padTop + (1 - norm) * usableH;
  };

  const stepX = (w - 8) / (closes.length - 1);
  const coords = closes.map((v, idx) => ({
    x: idx * stepX,
    y: toY(v),
  }));

  const linePath = coords
    .map((pt, idx) => `${idx === 0 ? "M" : "L"}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`)
    .join(" ");
  const last = coords[coords.length - 1];
  const areaPath = `${linePath} L${last.x.toFixed(1)},${h} L0,${h} Z`;
  const refY = Number.isFinite(refPrice) && refPrice > 0 ? toY(refPrice) : null;

  return (
    <div className={up ? "ct-chart is-up" : "ct-chart is-down"}>
      <span className="ct-chart__bound ct-chart__bound--high">{highLabel}</span>
      <span className="ct-chart__bound ct-chart__bound--low">{lowLabel}</span>
      <span className="ct-chart__ref">{refLabel}</span>
      <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="ct-chart__svg" aria-hidden="true">
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="currentColor" stopOpacity="0.28" />
            <stop offset="100%" stopColor="currentColor" stopOpacity="0.01" />
          </linearGradient>
        </defs>
        {refY !== null && (
          <line
            x1="0"
            y1={refY.toFixed(1)}
            x2={w}
            y2={refY.toFixed(1)}
            className="ct-chart__ref-line"
            strokeDasharray="3 3"
          />
        )}
        <path d={areaPath} fill={`url(#${gradId})`} />
        <path d={linePath} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx={last.x.toFixed(1)} cy={last.y.toFixed(1)} r="3.4" fill="currentColor" />
      </svg>
    </div>
  );
}
