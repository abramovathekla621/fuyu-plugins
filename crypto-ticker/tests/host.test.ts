import { assert, createTestHost, test } from "fuyu-plugin/testing";
import { messagesV1 } from "fuyu-plugin/services";
import { METHODS, TOPICS, type CryptoPluginState, type PairSearchResult } from "../src/protocol.ts";

test("host loads Gate small-cap & Binance quotes, triggers price alert via messages/v1, and disposes cleanly", async (t) => {
  const notified: Array<{ title?: string; body?: string }> = [];
  let prlPrice = "0.05500";

  const host = await createTestHost({
    data: {
      "config.json": {
        watchlist: [
          { id: "gate:PRL/USDT", exchange: "gate", base: "PRL", quote: "USDT", name: "Perle", precision: 5 },
          { id: "binance:BTC/USDT", exchange: "binance", base: "BTC", quote: "USDT", name: "Bitcoin" },
        ],
        wsEnabled: false,
        restFallbackSec: 30,
        barMode: "rotate",
        barRotateSec: 5,
        alertsEnabled: true,
        priceAlerts: [
          {
            id: "prl-up",
            itemId: "gate:PRL/USDT",
            direction: "above",
            targetPrice: 0.06,
            enabled: true,
            repeat: false,
            cooldownMin: 15,
            lastTriggeredAt: null,
          },
        ],
        volatilityAlert: {
          enabled: false,
          windowMin: 15,
          thresholdPct: 5,
          cooldownMin: 15,
        },
      },
    },
    services: [
      [
        messagesV1,
        {
          sources: () => ({ sources: [] }),
          notify: (notice: { title?: string; body?: string }) => {
            notified.push(notice);
            return { shown: true, receivedAt: Date.now() };
          },
          clear: () => ({ ok: true }),
        },
      ],
    ],
    fetch: (req) => {
      const url = typeof req === "string" ? req : req.url;
      if (url.includes("api.gateio.ws/api/v4/spot/tickers")) {
        return new Response(
          JSON.stringify([
            {
              currency_pair: "PRL_USDT",
              last: prlPrice,
              change_percentage: "2.10",
              base_volume: "5000000",
              quote_volume: "300000",
              high_24h: "0.06100",
              low_24h: "0.05100",
            },
          ]),
          { status: 200 },
        );
      }
      if (url.includes("api.gateio.ws/api/v4/spot/candlesticks")) {
        return new Response(
          JSON.stringify([
            ["1796804100", "300", "0.0540", "0.0545", "0.0535", "0.0538", "5500", "true"],
            ["1796805000", "400", prlPrice, "0.0560", "0.0540", "0.0540", "7000", "true"],
          ]),
          { status: 200 },
        );
      }
      if (url.includes("api.gateio.ws/api/v4/spot/currency_pairs")) {
        return new Response(
          JSON.stringify([
            { id: "PRL_USDT", base: "PRL", base_name: "Perle", quote: "USDT", precision: 5, trade_status: "tradable" },
            { id: "KAS_USDT", base: "KAS", base_name: "Kaspa", quote: "USDT", precision: 5, trade_status: "tradable" },
          ]),
          { status: 200 },
        );
      }
      if (url.includes("data-api.binance.vision/api/v3/ticker/24hr")) {
        return new Response(
          JSON.stringify([
            {
              symbol: "BTCUSDT",
              lastPrice: "48500.00",
              openPrice: "47500.00",
              highPrice: "49000.00",
              lowPrice: "47000.00",
              priceChange: "1000.00",
              priceChangePercent: "2.11",
              volume: "20000",
              quoteVolume: "970000000",
            },
          ]),
          { status: 200 },
        );
      }
      if (url.includes("data-api.binance.vision/api/v3/klines")) {
        return new Response(
          JSON.stringify([
            [1796804100000, "47800", "48200", "47700", "48100", "100", 1796804999999, "4810000"],
            [1796805000000, "48100", "48600", "48000", "48500", "120", 1796805899999, "5820000"],
          ]),
          { status: 200 },
        );
      }
      if (url.includes("open.er-api.com")) {
        return new Response(JSON.stringify({ rates: { CNY: 7.22 } }), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    },
  });
  t.after(() => host.stop());

  await host.idle();
  host.expectStatus("running");

  const initial = (await host.call(METHODS.getState)) as CryptoPluginState;
  assert.equal(initial.quotes["gate:PRL/USDT"]?.price, 0.055);
  assert.equal(initial.quotes["binance:BTC/USDT"]?.price, 48500);
  assert.equal(initial.exchangeRate.rate, 7.22);
  assert.equal(notified.length, 0);
  assert.ok(host.published.some((msg) => msg.topic === TOPICS.state));

  // Search Gate small-cap pair
  const hits = (await host.call(METHODS.searchPairs, { query: "kas", exchange: "gate" })) as PairSearchResult[];
  assert.equal(hits.length, 1);
  assert.equal(hits[0].id, "gate:KAS/USDT");

  // Simulate PRL pumping above 0.06 target on next poll -> triggers island notification
  prlPrice = "0.06120";
  await host.call(METHODS.refresh);
  await host.idle();

  assert.equal(notified.length, 1);
  assert.ok(notified[0].title?.includes("PRL/USDT"));

  const afterAlert = (await host.call(METHODS.getState)) as CryptoPluginState;
  assert.equal(afterAlert.recentAlerts.length, 1);
  assert.equal(afterAlert.config.priceAlerts[0].enabled, false);

  // Collapsed bar rotates automatically after 5s via lightweight TOPICS.ticks (without chart payload)
  const prevBarIndex = afterAlert.barIndex;
  await host.clock.advance(5_000);
  await host.idle();
  const afterRotate = (await host.call(METHODS.getState)) as CryptoPluginState;
  assert.notEqual(afterRotate.barIndex, prevBarIndex);
  const tickMsg = host.published.find((msg) => msg.topic === TOPICS.ticks);
  assert.ok(tickMsg, "bar rotation should publish lightweight ticks topic");
  assert.equal("chart" in (tickMsg.data as Record<string, unknown>), false);

  // Disabling leaves zero dangling timers
  await host.disable();
  assert.equal(host.clock.pending(), 0);
});
