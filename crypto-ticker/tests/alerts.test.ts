import { assert, test } from "fuyu-plugin/testing";
import { CryptoAlertEngine } from "../src/alerts.ts";
import type { PriceAlertRule, VolatilityAlertConfig, WatchItem } from "../src/protocol.ts";

const PRL: WatchItem = {
  id: "gate:PRL/USDT",
  exchange: "gate",
  base: "PRL",
  quote: "USDT",
  precision: 5,
};

const VOL_OFF: VolatilityAlertConfig = {
  enabled: false,
  windowMin: 15,
  thresholdPct: 5,
  cooldownMin: 15,
};

test("one-shot price target alert triggers once and auto-disables rule", () => {
  const engine = new CryptoAlertEngine();
  const rules: PriceAlertRule[] = [
    {
      id: "r1",
      itemId: PRL.id,
      direction: "above",
      targetPrice: 0.06,
      enabled: true,
      repeat: false,
      cooldownMin: 15,
      lastTriggeredAt: null,
    },
  ];

  const t0 = 1_700_000_000_000;
  const first = engine.evaluateTick({
    item: PRL,
    price: 0.055,
    nowMs: t0,
    alertsEnabled: true,
    priceAlerts: rules,
    volatility: VOL_OFF,
  });
  assert.equal(first.triggers.length, 0);
  assert.equal(first.rulesChanged, false);

  const hit = engine.evaluateTick({
    item: PRL,
    price: 0.0605,
    nowMs: t0 + 10_000,
    alertsEnabled: true,
    priceAlerts: rules,
    volatility: VOL_OFF,
  });
  assert.equal(hit.triggers.length, 1);
  assert.equal(hit.triggers[0].kind, "price_above");
  assert.equal(hit.rulesChanged, true);
  assert.equal(rules[0].enabled, false);

  // Subsequent tick should not re-trigger disabled one-shot rule
  const after = engine.evaluateTick({
    item: PRL,
    price: 0.062,
    nowMs: t0 + 20_000,
    alertsEnabled: true,
    priceAlerts: rules,
    volatility: VOL_OFF,
  });
  assert.equal(after.triggers.length, 0);
});

test("repeating price alert respects cooldown window", () => {
  const engine = new CryptoAlertEngine();
  const rules: PriceAlertRule[] = [
    {
      id: "r2",
      itemId: PRL.id,
      direction: "below",
      targetPrice: 0.05,
      enabled: true,
      repeat: true,
      cooldownMin: 10,
      lastTriggeredAt: null,
    },
  ];

  const t0 = 1_700_000_000_000;
  const hit1 = engine.evaluateTick({
    item: PRL,
    price: 0.049,
    nowMs: t0,
    alertsEnabled: true,
    priceAlerts: rules,
    volatility: VOL_OFF,
  });
  assert.equal(hit1.triggers.length, 1);
  assert.equal(hit1.triggers[0].kind, "price_below");
  assert.equal(rules[0].enabled, true);

  // Within 10m cooldown -> suppressed
  const muted = engine.evaluateTick({
    item: PRL,
    price: 0.048,
    nowMs: t0 + 5 * 60_000,
    alertsEnabled: true,
    priceAlerts: rules,
    volatility: VOL_OFF,
  });
  assert.equal(muted.triggers.length, 0);

  // Past 10m cooldown -> fires again
  const hit2 = engine.evaluateTick({
    item: PRL,
    price: 0.047,
    nowMs: t0 + 11 * 60_000,
    alertsEnabled: true,
    priceAlerts: rules,
    volatility: VOL_OFF,
  });
  assert.equal(hit2.triggers.length, 1);
});

test("volatility alert detects sharp surge & drop inside rolling window and enforces cooldown", () => {
  const engine = new CryptoAlertEngine();
  const vol: VolatilityAlertConfig = {
    enabled: true,
    windowMin: 15,
    thresholdPct: 5,
    cooldownMin: 15,
  };
  const t0 = 1_700_000_000_000;

  // Baseline sample at 0.050
  assert.equal(
    engine.evaluateTick({
      item: PRL,
      price: 0.05,
      nowMs: t0,
      alertsEnabled: true,
      priceAlerts: [],
      volatility: vol,
    }).triggers.length,
    0,
  );

  // Small +2% move after 30s -> no trigger
  assert.equal(
    engine.evaluateTick({
      item: PRL,
      price: 0.051,
      nowMs: t0 + 30_000,
      alertsEnabled: true,
      priceAlerts: [],
      volatility: vol,
    }).triggers.length,
    0,
  );

  // Sharp +6% surge at 90s -> fires volatility_up
  const surge = engine.evaluateTick({
    item: PRL,
    price: 0.0532,
    nowMs: t0 + 90_000,
    alertsEnabled: true,
    priceAlerts: [],
    volatility: vol,
  });
  assert.equal(surge.triggers.length, 1);
  assert.equal(surge.triggers[0].kind, "volatility_up");

  // During 15m cooldown -> no second trigger even on further move
  assert.equal(
    engine.evaluateTick({
      item: PRL,
      price: 0.059,
      nowMs: t0 + 5 * 60_000,
      alertsEnabled: true,
      priceAlerts: [],
      volatility: vol,
    }).triggers.length,
    0,
  );

  // After cooldown + new sharp -8% drop -> fires volatility_down
  const tAfterCd = t0 + 17 * 60_000;
  engine.evaluateTick({
    item: PRL,
    price: 0.06,
    nowMs: tAfterCd,
    alertsEnabled: true,
    priceAlerts: [],
    volatility: vol,
  });
  const dump = engine.evaluateTick({
    item: PRL,
    price: 0.0545,
    nowMs: tAfterCd + 30_000,
    alertsEnabled: true,
    priceAlerts: [],
    volatility: vol,
  });
  assert.equal(dump.triggers.length, 1);
  assert.equal(dump.triggers[0].kind, "volatility_down");
});
