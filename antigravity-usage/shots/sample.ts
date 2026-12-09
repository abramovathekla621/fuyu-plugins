import type { SampleDemo, ShotsSample } from "fuyu-plugin";
import {
  DEFAULT_CONFIG,
  METHODS,
  TOPICS,
  type PluginConfig,
  type UsagePluginState,
  type UsageSummary,
} from "../src/protocol.ts";

const NOW = new Date("2026-12-07T15:30:00+08:00").getTime();
const NOW_SEC = Math.floor(NOW / 1000);

function makeHourly(): UsageSummary["hourly"] {
  const weights = [
    0, 0, 0, 0, 0, 0, 0, 0, 12, 48, 86, 110, 42, 65, 134, 98, 0, 0, 0, 0, 0, 0, 0, 0,
  ];
  const outputScales = [1, 1, 1, 1, 1, 1, 1, 1, 1.4, 0.9, 1.8, 0.7, 2.4, 1.1, 1.5, 0.6];
  const inputScales = [1, 1, 1, 1, 1, 1, 1, 1, 1.5, 1.2, 0.8, 1.6, 1.9, 0.9, 1.1, 1.4];
  return weights
    .map((w, h) => {
      if (w === 0) return null;
      const inputTokens = Math.round(w * 1800 * (inputScales[h] ?? 1));
      const cachedTokens = w * 9200;
      const outputTokens = Math.round(w * 650 * (outputScales[h] ?? 1));
      return {
        hour: `2026-12-07 ${String(h).padStart(2, "0")}:00`,
        inputTokens,
        outputTokens,
        cachedTokens,
        totalTokens: inputTokens + outputTokens + cachedTokens,
        requestCount: Math.max(1, Math.round(w / 10)),
        byModel: [
          {
            model: "Gemini 4 Neon (XHigh)",
            inputTokens: Math.round(inputTokens * 0.65),
            outputTokens: Math.round(outputTokens * 0.65),
            cachedTokens: Math.round(cachedTokens * 0.65),
          },
          {
            model: "Claude Opus 4.6 (Thinking)",
            inputTokens: inputTokens - Math.round(inputTokens * 0.65),
            outputTokens: outputTokens - Math.round(outputTokens * 0.65),
            cachedTokens: cachedTokens - Math.round(cachedTokens * 0.65),
          },
        ],
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);
}

function makeDaily(): UsageSummary["daily"] {
  const dates = [
    ["2026-12-01", 320],
    ["2026-12-02", 480],
    ["2026-12-03", 610],
    ["2026-12-04", 540],
    ["2026-12-05", 210],
    ["2026-12-06", 390],
    ["2026-12-07", 595],
  ] as const;
  return dates.map(([date, w]) => {
    const inputTokens = w * 1800;
    const cachedTokens = w * 9200;
    const outputTokens = w * 650;
    return {
      date,
      inputTokens,
      outputTokens,
      cachedTokens,
      totalTokens: inputTokens + outputTokens + cachedTokens,
      requestCount: Math.round(w / 10),
      byModel: [
        {
          model: "Gemini 4 Neon (XHigh)",
          inputTokens: Math.round(inputTokens * 0.65),
          outputTokens: Math.round(outputTokens * 0.65),
          cachedTokens: Math.round(cachedTokens * 0.65),
        },
        {
          model: "Claude Opus 4.6 (Thinking)",
          inputTokens: inputTokens - Math.round(inputTokens * 0.65),
          outputTokens: outputTokens - Math.round(outputTokens * 0.65),
          cachedTokens: cachedTokens - Math.round(cachedTokens * 0.65),
        },
      ],
    };
  });
}

let config: PluginConfig = { ...DEFAULT_CONFIG };
let usage: UsageSummary = {
  today: {
    inputTokens: 1_071_000,
    outputTokens: 386_750,
    cachedTokens: 5_474_000,
    totalTokens: 6_931_750,
    requestCount: 60,
  },
  yesterday: {
    inputTokens: 702_000,
    outputTokens: 253_500,
    cachedTokens: 3_588_000,
    totalTokens: 4_543_500,
    requestCount: 39,
  },
  last3Days: {
    inputTokens: 2_151_000,
    outputTokens: 776_750,
    cachedTokens: 10_994_000,
    totalTokens: 13_921_750,
    requestCount: 120,
  },
  last7Days: {
    inputTokens: 5_661_000,
    outputTokens: 2_044_250,
    cachedTokens: 28_934_000,
    totalTokens: 36_639_250,
    requestCount: 315,
  },
  last30Days: {
    inputTokens: 14_250_000,
    outputTokens: 5_120_000,
    cachedTokens: 74_800_000,
    totalTokens: 94_170_000,
    requestCount: 812,
  },
  daily: makeDaily(),
  hourly: makeHourly(),
  byModelToday: [
    {
      model: "Gemini 4 Neon (XHigh)",
      inputTokens: 560_000,
      outputTokens: 215_000,
      cachedTokens: 3_120_000,
      totalTokens: 3_895_000,
      requestCount: 32,
    },
    {
      model: "Claude Opus 4.6 (Thinking)",
      inputTokens: 310_000,
      outputTokens: 112_000,
      cachedTokens: 1_650_000,
      totalTokens: 2_072_000,
      requestCount: 18,
    },
    {
      model: "gemini-3.8-flash-exp-b",
      inputTokens: 201_000,
      outputTokens: 59_750,
      cachedTokens: 704_000,
      totalTokens: 964_750,
      requestCount: 10,
    },
  ],
  byModelYesterday: [
    {
      model: "Gemini 4 Carbon (High)",
      inputTokens: 420_000,
      outputTokens: 160_000,
      cachedTokens: 2_250_000,
      totalTokens: 2_830_000,
      requestCount: 24,
    },
    {
      model: "Claude Sonnet 4.6",
      inputTokens: 282_000,
      outputTokens: 93_500,
      cachedTokens: 1_338_000,
      totalTokens: 1_713_500,
      requestCount: 15,
    },
  ],
  byModel3Days: [
    {
      model: "Gemini 4 Neon (XHigh)",
      inputTokens: 1_120_000,
      outputTokens: 430_000,
      cachedTokens: 6_240_000,
      totalTokens: 7_790_000,
      requestCount: 64,
    },
    {
      model: "Claude Opus 4.6 (Thinking)",
      inputTokens: 620_000,
      outputTokens: 224_000,
      cachedTokens: 3_300_000,
      totalTokens: 4_144_000,
      requestCount: 36,
    },
    {
      model: "gemini-3.8-flash-exp-b",
      inputTokens: 411_000,
      outputTokens: 122_750,
      cachedTokens: 1_454_000,
      totalTokens: 1_987_750,
      requestCount: 20,
    },
  ],
  byModel7Days: [
    {
      model: "Gemini 4 Neon (XHigh)",
      inputTokens: 2_900_000,
      outputTokens: 1_120_000,
      cachedTokens: 16_200_000,
      totalTokens: 20_220_000,
      requestCount: 168,
    },
    {
      model: "Claude Opus 4.6 (Thinking)",
      inputTokens: 1_650_000,
      outputTokens: 590_000,
      cachedTokens: 8_600_000,
      totalTokens: 10_840_000,
      requestCount: 92,
    },
    {
      model: "gemini-3.8-flash-exp-b",
      inputTokens: 1_111_000,
      outputTokens: 334_250,
      cachedTokens: 4_134_000,
      totalTokens: 5_579_250,
      requestCount: 55,
    },
  ],
  byModel30Days: [
    {
      model: "Gemini 4 Neon (XHigh)",
      inputTokens: 7_200_000,
      outputTokens: 2_750_000,
      cachedTokens: 41_200_000,
      totalTokens: 51_150_000,
      requestCount: 420,
    },
    {
      model: "Claude Opus 4.6 (Thinking)",
      inputTokens: 4_300_000,
      outputTokens: 1_520_000,
      cachedTokens: 22_500_000,
      totalTokens: 28_320_000,
      requestCount: 245,
    },
    {
      model: "gemini-3.8-flash-exp-b",
      inputTokens: 2_750_000,
      outputTokens: 850_000,
      cachedTokens: 11_100_000,
      totalTokens: 14_700_000,
      requestCount: 147,
    },
  ],
  recentPerformance: {
    modelCount: 2,
    sourceCount: 2,
    sampleCount: 10,
    firstTextSeconds: 2.34,
    bodyTokensPerSecond: 118.6,
    lastActivity: NOW_SEC - 120,
  },
  databasesScanned: 557,
  databasesChanged: 1,
  generationsScanned: 4820,
  skippedLargeRecords: 0,
  unreadableDatabases: 0,
  lastActivity: NOW_SEC - 120,
  scannedAt: NOW_SEC,
  scanDurationMs: 4,
};

let seq = NOW;
function makeState(): UsagePluginState {
  seq += 1;
  return {
    config,
    usage,
    pricing: {
      parserRevision: 5,
      prices: [
        { model: "gemini-4-neon", input: 3.0, output: 15.0, cached: 0.15 },
        { model: "gemini-4-carbon", input: 4.0, output: 20.0, cached: 0.2 },
        { model: "gemini-3.8-flash", input: 0.75, output: 3.75, cached: 0.075 },
        { model: "Claude Opus 4.6", input: 5.0, output: 25.0, cached: 0.5 },
        { model: "Claude Sonnet 4.6", input: 3.0, output: 15.0, cached: 0.3 },
      ],
      fetchedAt: NOW_SEC - 3600,
      stale: false,
      source: "official",
      warning: null,
    },
    exchangeRate: {
      rate: 7.24,
      fetchedAt: NOW_SEC - 3600,
      stale: false,
      source: "live",
      warning: null,
    },
    scanning: false,
    pricingRefreshing: false,
    problem: null,
    updatedAt: seq,
  };
}

export default {
  now: NOW,
  host: {
    calls: {
      [METHODS.getState]: () => makeState(),
      [METHODS.refreshUsage]: (_params: unknown, demo: SampleDemo) => {
        usage = {
          ...usage,
          today: {
            ...usage.today,
            inputTokens: usage.today.inputTokens + 12_500,
            outputTokens: usage.today.outputTokens + 3_200,
            cachedTokens: usage.today.cachedTokens + 45_000,
            totalTokens: usage.today.totalTokens + 60_700,
            requestCount: usage.today.requestCount + 1,
          },
          databasesChanged: 1,
          scannedAt: Math.floor(Date.now() / 1000),
          scanDurationMs: 3,
        };
        const next = makeState();
        demo.publish(TOPICS.state, next);
        return next;
      },
      [METHODS.refreshPricing]: (_params: unknown, demo: SampleDemo) => {
        const next = makeState();
        demo.publish(TOPICS.state, next);
        return next;
      },
      [METHODS.updateConfig]: (params: unknown, demo: SampleDemo) => {
        if (params && typeof params === "object") {
          config = { ...config, ...(params as Partial<PluginConfig>) };
        }
        const next = makeState();
        demo.publish(TOPICS.state, next);
        return next;
      },
    },
  },
} satisfies ShotsSample;
