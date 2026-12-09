import type {
  ExchangeId,
  PriceAlertRule,
  VolatilityAlertConfig,
  WatchItem,
} from "./protocol.ts";

interface PriceSample {
  ts: number;
  price: number;
}

export interface PriceAlertTrigger {
  kind: "price_above" | "price_below";
  ruleId: string;
  itemId: string;
  exchange: ExchangeId;
  symbol: string;
  price: number;
  targetPrice: number;
  triggeredAt: number;
}

export interface VolatilityAlertTrigger {
  kind: "volatility_up" | "volatility_down";
  itemId: string;
  exchange: ExchangeId;
  symbol: string;
  price: number;
  basePrice: number;
  changePct: number;
  windowMin: number;
  triggeredAt: number;
}

export type AlertTrigger = PriceAlertTrigger | VolatilityAlertTrigger;

const SAMPLE_MIN_GAP_MS = 5_000;
const MIN_SPAN_FOR_VOLATILITY_MS = 5_000;

export class CryptoAlertEngine {
  private readonly history = new Map<string, PriceSample[]>();
  private readonly volCooldownUntil = new Map<string, number>();

  pruneSymbols(activeIds: ReadonlySet<string>): void {
    for (const key of this.history.keys()) {
      if (!activeIds.has(key)) this.history.delete(key);
    }
    for (const key of this.volCooldownUntil.keys()) {
      if (!activeIds.has(key)) this.volCooldownUntil.delete(key);
    }
  }

  clear(): void {
    this.history.clear();
    this.volCooldownUntil.clear();
  }

  evaluateTick(params: {
    item: WatchItem;
    price: number;
    nowMs: number;
    alertsEnabled: boolean;
    priceAlerts: PriceAlertRule[];
    volatility: VolatilityAlertConfig;
  }): { triggers: AlertTrigger[]; rulesChanged: boolean } {
    const { item, price, nowMs, alertsEnabled, priceAlerts, volatility } = params;
    if (!Number.isFinite(price) || price <= 0) {
      return { triggers: [], rulesChanged: false };
    }

    const triggers: AlertTrigger[] = [];
    let rulesChanged = false;
    const symbol = `${item.base}/${item.quote}`;

    // Always record rolling samples (even if alerts temporarily paused) so re-enabling has baseline.
    const windowMs = Math.max(1, volatility.windowMin) * 60_000;
    const samples = this.recordSample(item.id, price, nowMs, windowMs);

    if (!alertsEnabled) {
      return { triggers: [], rulesChanged: false };
    }

    // 1. Evaluate explicit price target rules
    for (const rule of priceAlerts) {
      if (!rule.enabled || rule.itemId !== item.id) continue;
      const hit =
        rule.direction === "above" ? price >= rule.targetPrice : price <= rule.targetPrice;
      if (!hit) continue;

      const cooldownMs = Math.max(1, rule.cooldownMin) * 60_000;
      if (rule.lastTriggeredAt !== null && nowMs - rule.lastTriggeredAt < cooldownMs) {
        continue;
      }

      rule.lastTriggeredAt = nowMs;
      if (!rule.repeat) {
        rule.enabled = false;
      }
      rulesChanged = true;

      triggers.push({
        kind: rule.direction === "above" ? "price_above" : "price_below",
        ruleId: rule.id,
        itemId: item.id,
        exchange: item.exchange,
        symbol,
        price,
        targetPrice: rule.targetPrice,
        triggeredAt: nowMs,
      });
    }

    // 2. Evaluate short-term sharp volatility across the rolling window
    if (volatility.enabled && samples.length >= 2) {
      const cooldownUntil = this.volCooldownUntil.get(item.id) ?? 0;
      if (nowMs >= cooldownUntil) {
        let minSample = samples[0];
        let maxSample = samples[0];
        for (let i = 1; i < samples.length - 1; i += 1) {
          const s = samples[i];
          if (s.price < minSample.price) minSample = s;
          if (s.price > maxSample.price) maxSample = s;
        }

        const risePct = minSample.price > 0 ? ((price - minSample.price) / minSample.price) * 100 : 0;
        const dropPct = maxSample.price > 0 ? ((maxSample.price - price) / maxSample.price) * 100 : 0;

        if (
          risePct >= volatility.thresholdPct &&
          nowMs - minSample.ts >= MIN_SPAN_FOR_VOLATILITY_MS &&
          risePct >= dropPct
        ) {
          this.volCooldownUntil.set(item.id, nowMs + Math.max(1, volatility.cooldownMin) * 60_000);
          // Reset rolling window baseline after firing so a single rally does not re-fire immediately.
          this.history.set(item.id, [{ ts: nowMs, price }]);
          triggers.push({
            kind: "volatility_up",
            itemId: item.id,
            exchange: item.exchange,
            symbol,
            price,
            basePrice: minSample.price,
            changePct: risePct,
            windowMin: volatility.windowMin,
            triggeredAt: nowMs,
          });
        } else if (
          dropPct >= volatility.thresholdPct &&
          nowMs - maxSample.ts >= MIN_SPAN_FOR_VOLATILITY_MS
        ) {
          this.volCooldownUntil.set(item.id, nowMs + Math.max(1, volatility.cooldownMin) * 60_000);
          this.history.set(item.id, [{ ts: nowMs, price }]);
          triggers.push({
            kind: "volatility_down",
            itemId: item.id,
            exchange: item.exchange,
            symbol,
            price,
            basePrice: maxSample.price,
            changePct: -dropPct,
            windowMin: volatility.windowMin,
            triggeredAt: nowMs,
          });
        }
      }
    }

    return { triggers, rulesChanged };
  }

  private recordSample(itemId: string, price: number, nowMs: number, windowMs: number): PriceSample[] {
    let list = this.history.get(itemId);
    if (!list) {
      list = [];
      this.history.set(itemId, list);
    }

    const cutoff = nowMs - windowMs;
    while (list.length > 0 && list[0].ts < cutoff) {
      list.shift();
    }

    const last = list[list.length - 1];
    if (!last || nowMs - last.ts >= SAMPLE_MIN_GAP_MS) {
      list.push({ ts: nowMs, price });
    } else {
      // Keep the most extreme / latest price within the current 5s bucket
      list[list.length - 1] = { ts: last.ts, price };
    }

    // Hard cap safety
    if (list.length > 800) {
      list.splice(0, list.length - 800);
    }
    return list;
  }
}
