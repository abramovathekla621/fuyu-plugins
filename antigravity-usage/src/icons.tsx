export function UsageIcon({ size = 16, strokeWidth = 1.9 }: { size?: number | string; strokeWidth?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z" />
      <path d="M18.5 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8.8-2.2z" />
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
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={spinning ? "agy-spin" : undefined}
      aria-hidden="true"
    >
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <polyline points="21 3 21 9 15 9" />
    </svg>
  );
}

export function SettingsIcon({ size = 14 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 0 1 0 4h-.09c-.66 0-1.25.4-1.51 1z" />
    </svg>
  );
}

export function LockIcon({ size = 18 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="4" y="11" width="16" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </svg>
  );
}

const RING_RADIUS = 7;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
const RING_MIN_FRAC = 0.09;
const RING_SEGMENT_GAP = 1.0;

function computeRingFractions(
  inputTokens: number,
  outputTokens: number,
  cachedTokens: number,
): [number, number, number] {
  const raw: [number, number, number] = [
    Math.max(0, inputTokens),
    Math.max(0, outputTokens),
    Math.max(0, cachedTokens),
  ];
  const total = raw[0] + raw[1] + raw[2];
  if (total <= 0) return [0, 0, 0];

  const fracs: [number, number, number] = [raw[0] / total, raw[1] / total, raw[2] / total];
  // Guarantee a minimum readable arc for any non-zero segment while keeping sum = 1.
  let deficit = 0;
  let surplusTotal = 0;
  for (let i = 0; i < 3; i += 1) {
    if (fracs[i] > 0 && fracs[i] < RING_MIN_FRAC) {
      deficit += RING_MIN_FRAC - fracs[i];
      fracs[i] = RING_MIN_FRAC;
    } else if (fracs[i] > RING_MIN_FRAC) {
      surplusTotal += fracs[i] - RING_MIN_FRAC;
    }
  }
  if (deficit > 0 && surplusTotal > 0) {
    for (let i = 0; i < 3; i += 1) {
      if (fracs[i] > RING_MIN_FRAC) {
        const share = (fracs[i] - RING_MIN_FRAC) / surplusTotal;
        fracs[i] -= deficit * share;
      }
    }
  }
  return fracs;
}

/**
 * Compact donut ring showing per-slot token split: Input (blue), Output (amber), Cached (sky).
 */
export function TimeTokenRing({
  inputTokens,
  outputTokens,
  cachedTokens,
  size = 18,
}: {
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  size?: number;
}) {
  const [fIn, fOut, fCache] = computeRingFractions(inputTokens, outputTokens, cachedTokens);
  const segments = [
    { key: "in", frac: fIn, cls: "agy-ring__in" },
    { key: "out", frac: fOut, cls: "agy-ring__out" },
    { key: "cache", frac: fCache, cls: "agy-ring__cache" },
  ].filter((s) => s.frac > 0);

  const gap = segments.length > 1 ? RING_SEGMENT_GAP : 0;
  let cursor = 0;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      aria-hidden="true"
      className="agy-time-ring"
    >
      <circle
        cx="10"
        cy="10"
        r={RING_RADIUS}
        className="agy-ring__track"
        strokeWidth="2.8"
      />
      {segments.map((seg) => {
        const arc = seg.frac * RING_CIRCUMFERENCE;
        const dashLen = Math.max(0.8, arc - gap);
        const offset = -cursor;
        cursor += arc;
        return (
          <circle
            key={seg.key}
            cx="10"
            cy="10"
            r={RING_RADIUS}
            className={seg.cls}
            strokeWidth="3"
            strokeLinecap="butt"
            strokeDasharray={`${dashLen} ${RING_CIRCUMFERENCE}`}
            strokeDashoffset={offset}
            transform="rotate(-90 10 10)"
          />
        );
      })}
    </svg>
  );
}
