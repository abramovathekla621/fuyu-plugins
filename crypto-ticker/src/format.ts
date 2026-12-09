import type { DisplayCurrency } from "./protocol.ts";

/**
 * Dynamic precision formatter suited for crypto prices spanning $100,000+ (BTC)
 * down to $0.0000008 (micro-cap / meme tokens on Gate).
 */
export function formatCryptoPrice(
  price: number,
  options: {
    currency?: DisplayCurrency;
    rate?: number;
    precision?: number;
    compact?: boolean;
    withSymbol?: boolean;
  } = {},
): string {
  if (!Number.isFinite(price)) return "—";
  const currency = options.currency ?? "USDT";
  const rate = options.rate && Number.isFinite(options.rate) && options.rate > 0 ? options.rate : 7.25;
  const converted = currency === "CNY" ? price * rate : price;
  const prefix = options.withSymbol === false ? "" : currency === "CNY" ? "¥" : "$";
  const abs = Math.abs(converted);

  if (options.compact && abs >= 100_000) {
    return `${prefix}${(converted / 1_000).toFixed(1)}K`;
  }
  if (options.compact && abs >= 10_000) {
    return `${prefix}${(converted / 1_000).toFixed(2)}K`;
  }

  const explicitPrecision =
    typeof options.precision === "number" &&
    Number.isInteger(options.precision) &&
    options.precision >= 0 &&
    options.precision <= 10 &&
    currency === "USDT";
  let decimals: number;
  if (explicitPrecision) {
    decimals = options.precision!;
  } else if (abs === 0) {
    decimals = 2;
  } else if (abs >= 1000) {
    decimals = 2;
  } else if (abs >= 10) {
    decimals = 3;
  } else if (abs >= 1) {
    decimals = 4;
  } else if (abs >= 0.01) {
    decimals = 5;
  } else if (abs >= 0.0001) {
    decimals = 6;
  } else {
    // Keep 4 significant digits for ultra-small micro-cap tokens
    const leadingZeros = Math.max(0, Math.floor(-Math.log10(abs)));
    decimals = Math.min(10, leadingZeros + 4);
  }

  const formatted = converted.toLocaleString("en-US", {
    minimumFractionDigits: explicitPrecision || decimals <= 4 ? decimals : 0,
    maximumFractionDigits: decimals,
    useGrouping: abs >= 1000,
  });
  return `${prefix}${formatted}`;
}

export function formatSignedChange(
  delta: number,
  options: { currency?: DisplayCurrency; rate?: number; precision?: number } = {},
): string {
  if (!Number.isFinite(delta)) return "—";
  const sign = delta > 0 ? "+" : delta < 0 ? "-" : "";
  const formatted = formatCryptoPrice(Math.abs(delta), {
    currency: options.currency,
    rate: options.rate,
    precision: options.precision,
    withSymbol: false,
  });
  return `${sign}${formatted}`;
}

export function formatPercent(pct: number): string {
  if (!Number.isFinite(pct)) return "0.00%";
  const sign = pct > 0 ? "+" : "";
  return `${sign}${pct.toFixed(2)}%`;
}

export function formatCompactVolume(amount: number, currency: DisplayCurrency = "USDT", rate = 7.25): string {
  if (!Number.isFinite(amount) || amount < 0) return "—";
  const converted = currency === "CNY" ? amount * rate : amount;
  const prefix = currency === "CNY" ? "¥" : "$";
  if (converted >= 1_000_000_000) return `${prefix}${(converted / 1_000_000_000).toFixed(2)}B`;
  if (converted >= 1_000_000) return `${prefix}${(converted / 1_000_000).toFixed(2)}M`;
  if (converted >= 1_000) return `${prefix}${(converted / 1_000).toFixed(1)}K`;
  return `${prefix}${converted.toFixed(0)}`;
}

export function formatClock(ms: number | null): string {
  if (!ms || !Number.isFinite(ms)) return "—";
  const d = new Date(ms);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

export function formatRelativeTime(ms: number, isZh: boolean): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 10) return isZh ? "刚刚" : "now";
  if (diffSec < 60) return isZh ? `${diffSec}秒前` : `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return isZh ? `${diffMin}分钟前` : `${diffMin}m ago`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return isZh ? `${diffHour}小时前` : `${diffHour}h ago`;
  const diffDay = Math.floor(diffHour / 24);
  return isZh ? `${diffDay}天前` : `${diffDay}d ago`;
}

export function parseManualPairInput(raw: string): { base: string; quote: string } | null {
  const cleaned = raw.trim().toUpperCase();
  if (!cleaned) return null;
  const sepMatch = /^([A-Z0-9]{1,20})[\s/_-]([A-Z0-9]{2,10})$/.exec(cleaned);
  if (sepMatch) {
    return { base: sepMatch[1], quote: sepMatch[2] };
  }
  const suffixMatch = /^([A-Z0-9]{1,16})(USDT|USDC|BTC|ETH|FDUSD)$/.exec(cleaned);
  if (suffixMatch) {
    return { base: suffixMatch[1], quote: suffixMatch[2] };
  }
  if (/^[A-Z0-9]{1,16}$/.test(cleaned)) {
    return { base: cleaned, quote: "USDT" };
  }
  return null;
}
