import type { ModelPricing, ModelUsageRow } from "./protocol.ts";

interface PricingKeys {
  exact: string;
  base?: string;
}

const GEMINI_DISTINCT_VARIANTS = new Set([
  "lite",
  "image",
  "vision",
  "audio",
  "tts",
  "live",
  "embedding",
  "embeddings",
  "robotics",
  "native",
]);

const GEMINI_EXP_TOKENS = new Set(["exp", "experimental", "preview", "test"]);
const GEMINI_EFFORT_TOKENS = new Set([
  "high",
  "medium",
  "low",
  "minimal",
  "thinking",
  "tiered",
  "xhigh",
  "extra",
]);

const CLAUDE_FAMILIES = new Set(["opus", "sonnet", "haiku"]);
const CLAUDE_IGNORED_SUFFIXES = new Set([
  "low",
  "medium",
  "high",
  "xhigh",
  "extra",
  "minimal",
  "thinking",
  "extended",
  "context",
  "fast",
  "preview",
  "latest",
  "new",
]);

function normalizeClaudeKey(tokens: string[]): string | null {
  if (tokens[0] !== "claude" || tokens.length < 3) return null;

  let family: string | null = null;
  let versionDigits = "";
  let suffixStart = -1;

  if (CLAUDE_FAMILIES.has(tokens[1])) {
    // e.g. claude-opus-4-6-thinking-high / Claude Opus 5.5 (Extra High) / Claude Sonnet 4.6 (1M context)
    family = tokens[1];
    let i = 2;
    while (i < tokens.length && /^\d+$/.test(tokens[i])) {
      if (tokens[i].length === 8 && tokens[i].startsWith("20")) break;
      if (tokens[i + 1] === "m" || tokens[i + 1] === "k") break;
      versionDigits += tokens[i];
      i += 1;
    }
    suffixStart = i;
  } else if (/^\d+$/.test(tokens[1])) {
    // e.g. Claude 4.6 Sonnet
    let i = 1;
    while (i < tokens.length && /^\d+$/.test(tokens[i])) {
      versionDigits += tokens[i];
      i += 1;
    }
    if (i < tokens.length && CLAUDE_FAMILIES.has(tokens[i])) {
      family = tokens[i];
      suffixStart = i + 1;
    }
  }

  if (!family || !versionDigits) return null;

  for (let i = suffixStart; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (/^20\d{6}$/.test(tok)) continue;
    if (CLAUDE_IGNORED_SUFFIXES.has(tok)) continue;
    // Allow "1m" or "200k" context window annotations split into number + unit
    if (/^\d+$/.test(tok) && (tokens[i + 1] === "m" || tokens[i + 1] === "k")) {
      i += 1;
      continue;
    }
    return null;
  }

  return `claude${family}${versionDigits}`;
}

/**
 * Normalize model names for pricing lookup.
 * Experimental / reasoning / effort labels inherit their base version's rate
 * while keeping distinct variants (Flash Lite, media, embeddings) isolated.
 */
export function pricingKeys(model: string): PricingKeys {
  const name = model.trim().toLowerCase().replace(/-n$/, "");
  const tokens = name.match(/[a-z]+|[0-9]+/g) ?? [];
  const exact = tokens.join("-");

  const gemini = /^gemini-([0-9]+(?:-[0-9]+)*)-(flash(?:-lite)?|pro|argon|carbon|hydrogen|neon)(?:-(.*))?$/.exec(
    exact,
  );
  if (gemini) {
    const suffix = gemini[3] ? gemini[3].split("-") : [];
    const distinctVariant = suffix.some((token) => GEMINI_DISTINCT_VARIANTS.has(token));
    let experimental = false;
    const alias =
      !distinctVariant &&
      suffix.every((token) => {
        if (GEMINI_EXP_TOKENS.has(token)) experimental = true;
        return experimental || /^[a-z]$/.test(token) || GEMINI_EFFORT_TOKENS.has(token);
      });
    return {
      exact,
      base: alias ? `gemini-${gemini[1]}-${gemini[2]}` : undefined,
    };
  }

  const claudeKey = normalizeClaudeKey(tokens);
  if (claudeKey) {
    return { exact: claudeKey, base: undefined };
  }

  const compact = name.replace(/[^a-z0-9]/g, "");
  return {
    exact: compact,
    base: undefined,
  };
}

export function findModelPricing(
  model: string,
  prices: readonly ModelPricing[] | null | undefined,
): ModelPricing | undefined {
  if (!prices || prices.length === 0) return undefined;
  const keys = pricingKeys(model);
  const entries = prices.map((price) => ({ price, keys: pricingKeys(price.model) }));

  let matches = entries.filter((entry) => entry.keys.exact === keys.exact);
  if (matches.length === 0 && keys.base) {
    const aliases = entries.filter((entry) => entry.keys.base === keys.base);
    const baseExact = aliases.filter((entry) => entry.keys.exact === keys.base);
    matches = baseExact.length > 0 ? baseExact : aliases;
  }
  if (matches.length === 0) return undefined;
  if (matches.length > 1) {
    const first = matches[0].price;
    const allAgree = matches.every(
      (m) =>
        m.price.input === first.input &&
        m.price.output === first.output &&
        m.price.cached === first.cached,
    );
    if (!allAgree) return undefined;
  }

  const price = matches[0].price;
  if (
    !Number.isFinite(price.input) ||
    !Number.isFinite(price.output) ||
    !Number.isFinite(price.cached) ||
    price.input < 0 ||
    price.output < 0 ||
    price.cached < 0
  ) {
    return undefined;
  }
  return price;
}

export function estimateModelCostUsd(
  row: Pick<ModelUsageRow, "model" | "inputTokens" | "outputTokens" | "cachedTokens">,
  prices: readonly ModelPricing[] | null | undefined,
): { usd: number | null; pricing?: ModelPricing } {
  if (row.inputTokens === 0 && row.outputTokens === 0 && row.cachedTokens === 0) {
    return { usd: 0 };
  }
  const pricing = findModelPricing(row.model, prices);
  if (!pricing) return { usd: null };
  const usd =
    (row.inputTokens * pricing.input + row.outputTokens * pricing.output + row.cachedTokens * pricing.cached) /
    1_000_000;
  return { usd, pricing };
}

export interface CostSummary {
  usd: number;
  pricedModels: number;
  unpricedModels: number;
}

export function estimateTotalCostUsd(
  models: readonly Pick<ModelUsageRow, "model" | "inputTokens" | "outputTokens" | "cachedTokens">[],
  prices: readonly ModelPricing[] | null | undefined,
): CostSummary {
  let usd = 0;
  let pricedModels = 0;
  let unpricedModels = 0;
  for (const row of models) {
    if (row.inputTokens === 0 && row.outputTokens === 0 && row.cachedTokens === 0) continue;
    const result = estimateModelCostUsd(row, prices);
    if (result.usd === null) {
      unpricedModels += 1;
    } else {
      pricedModels += 1;
      usd += result.usd;
    }
  }
  return { usd, pricedModels, unpricedModels };
}
