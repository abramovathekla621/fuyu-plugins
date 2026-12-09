import { assert, test } from "fuyu-plugin/testing";
import {
  builtinFallbackPrices,
  isExchangeRateStale,
  isPricingStale,
  parseClaudePrices,
  parseEffectivePrice,
  parseExchangeRateJson,
  parseGeminiPrices,
  PARSER_REVISION,
} from "../src/pricingFetcher.ts";
import { estimateTotalCostUsd, findModelPricing } from "../src/pricingMatch.ts";

test("parses scheduled price cutovers and image output prices", () => {
  const scheduled = "$0.75 through December 31, 2026. $1.50 starting January 1, 2027.";
  assert.equal(parseEffectivePrice(scheduled, new Date("2026-12-07T00:00:00Z"), false), 0.75);
  assert.equal(parseEffectivePrice(scheduled, new Date("2027-01-02T00:00:00Z"), false), 1.5);

  const dual = "$3 (text and thinking) $60.00 (images)";
  assert.equal(parseEffectivePrice(dual, new Date("2026-12-07T00:00:00Z"), true), 60);
});

test("parses Gemini markdown & HTML and Claude markdown tables", () => {
  const geminiMd = `
## Gemini 4 Neon {% id="gemini-4-neon" %}
{% tabs %}
  {% tab title="Standard" %}
  {% table %}
  * Input price
  * Free
  * $3.00
  ---
  * Output price
  * Free
  * $15.00
  ---
  * Context caching price
  * Free
  * $0.15
  {% /table %}
  {% /tab %}
{% /tabs %}
`;
  const geminiParsed = parseGeminiPrices(geminiMd, new Date("2026-12-07T00:00:00Z"));
  assert.equal(geminiParsed.length, 1);
  assert.deepEqual(geminiParsed[0], { model: "gemini-4-neon", input: 3, output: 15, cached: 0.15 });

  const claudeMd = `
| Model | Base Input Tokens | 5m Cache Writes | 1h Cache Writes | Cache Hits & Refreshes | Output Tokens |
| --- | --- | --- | --- | --- | --- |
| **Claude Opus 4.6** (new) | $5 / MTok | $6.25 / MTok | $10 / MTok | $0.50 / MTok | $25 / MTok |
`;
  const claudeParsed = parseClaudePrices(claudeMd, new Date("2026-12-07T00:00:00Z"));
  assert.equal(claudeParsed.length, 1);
  assert.deepEqual(claudeParsed[0], { model: "Claude Opus 4.6", input: 5, output: 25, cached: 0.5 });

  assert.equal(parseExchangeRateJson('{"rates":{"CNY":7.2345}}'), 7.2345);
  assert.equal(parseExchangeRateJson('{"rates":{"EUR":0.92}}'), null);
});

test("matches Gemini effort/experiment aliases and Claude thinking models accurately", () => {
  const prices = builtinFallbackPrices(new Date("2026-12-07T00:00:00Z"));

  const neon = findModelPricing("Gemini 4 Neon (XHigh)", prices);
  assert.equal(neon?.model, "gemini-4-neon");
  assert.equal(neon?.input, 3);
  assert.equal(neon?.output, 15);

  const flashExp = findModelPricing("gemini-3.8-flash-exp-b", prices);
  assert.equal(flashExp?.model, "gemini-3.8-flash");

  const claudeThink = findModelPricing("claude-opus-4-6-thinking", prices);
  assert.equal(claudeThink?.model, "Claude Opus 4.6");

  // Composite Claude suffixes (thinking + effort, extra high, dated snapshot, 1M context, version-first)
  assert.equal(findModelPricing("Claude Opus 4.6 (Thinking, High)", prices)?.model, "Claude Opus 4.6");
  assert.equal(findModelPricing("Claude Opus 5.5 (Extra High)", prices)?.model, "Claude Opus 5.5");
  assert.equal(findModelPricing("claude-sonnet-4-6-20260205", prices)?.model, "Claude Sonnet 4.6");
  assert.equal(findModelPricing("Claude Sonnet 4.6 (1M context)", prices)?.model, "Claude Sonnet 4.6");
  assert.equal(findModelPricing("Claude 4.6 Sonnet", prices)?.model, "Claude Sonnet 4.6");

  // Flash Lite / image variants must not borrow regular Flash pricing
  assert.equal(findModelPricing("gemini-3.8-flash-image", prices), undefined);

  const est = estimateTotalCostUsd(
    [
      { model: "Gemini 4 Neon (XHigh)", inputTokens: 1_000_000, outputTokens: 100_000, cachedTokens: 1_000_000 },
      { model: "unknown-custom-model", inputTokens: 1000, outputTokens: 500, cachedTokens: 0 },
    ],
    prices,
  );
  assert.equal(est.pricedModels, 1);
  assert.equal(est.unpricedModels, 1);
  assert.ok(Math.abs(est.usd - (3 + 1.5 + 0.15)) < 1e-9);
});

test("detects 24h TTL staleness for pricing and exchange rate dynamically", () => {
  const t0 = new Date("2026-12-08T10:00:00Z");
  const t0Sec = Math.floor(t0.getTime() / 1000);
  const pricing = {
    parserRevision: PARSER_REVISION,
    prices: builtinFallbackPrices(t0),
    fetchedAt: t0Sec,
    stale: false,
    source: "official" as const,
    warning: null,
  };
  const rate = {
    rate: 7.2,
    fetchedAt: t0Sec,
    stale: false,
    source: "live" as const,
    warning: null,
  };

  assert.equal(isPricingStale(pricing, new Date(t0.getTime() + 23 * 3600 * 1000)), false);
  assert.equal(isPricingStale(pricing, new Date(t0.getTime() + 25 * 3600 * 1000)), true);
  assert.equal(isExchangeRateStale(rate, true, new Date(t0.getTime() + 23 * 3600 * 1000)), false);
  assert.equal(isExchangeRateStale(rate, true, new Date(t0.getTime() + 25 * 3600 * 1000)), true);
  assert.equal(isExchangeRateStale(rate, false, new Date(t0.getTime() + 25 * 3600 * 1000)), false);
});
