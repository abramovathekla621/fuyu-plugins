import { assert, test } from "fuyu-plugin/testing";
import { formatCryptoPrice, formatCompactVolume, parseManualPairInput } from "../src/format.ts";
import type { ExchangeId, WatchItem, WsConnStatus } from "../src/protocol.ts";
import { parseBinanceCandles, parseBinanceWsMessage } from "../src/providers/binance.ts";
import {
  clearGateCatalogCache,
  gateProvider,
  normalizeGateTicker,
  parseGateCandles,
  parseGateWsMessage,
} from "../src/providers/gate.ts";
import { parseOkxCandles, parseOkxWsMessage } from "../src/providers/okx.ts";
import type { TickerPatch, WebSocketLike } from "../src/providers/types.ts";
import { ExchangeWsManager } from "../src/providers/wsManager.ts";

test("formatCryptoPrice adapts precision from BTC down to micro-cap Gate tokens", () => {
  assert.equal(formatCryptoPrice(48355.8), "$48,355.80");
  assert.equal(formatCryptoPrice(48355.8, { compact: true }), "$48.36K");
  assert.equal(formatCryptoPrice(0.05559, { precision: 5 }), "$0.05559");
  assert.equal(formatCryptoPrice(0.00000821), "$0.00000821");
  assert.equal(formatCryptoPrice(100, { currency: "CNY", rate: 7.2 }), "¥720.000");
  assert.equal(formatCompactVolume(1_250_000_000), "$1.25B");
});

test("parseManualPairInput handles bare tickers, slash pairs, underscore pairs, and concatenated pairs", () => {
  assert.deepEqual(parseManualPairInput("prl"), { base: "PRL", quote: "USDT" });
  assert.deepEqual(parseManualPairInput("PRL_USDT"), { base: "PRL", quote: "USDT" });
  assert.deepEqual(parseManualPairInput("eth/btc"), { base: "ETH", quote: "BTC" });
  assert.deepEqual(parseManualPairInput("PEPEUSDT"), { base: "PEPE", quote: "USDT" });
  assert.equal(parseManualPairInput("   "), null);
});

test("Gate ticker, WS update, candle column order, and small-cap pair search parse accurately", async () => {
  const restPatch = normalizeGateTicker(
    {
      currency_pair: "PRL_USDT",
      last: "0.05519",
      change_percentage: "-2.02",
      base_volume: "5788803",
      quote_volume: "331423.34",
      high_24h: "0.06245",
      low_24h: "0.05498",
    },
    "rest",
    1700000000000,
  );
  assert.ok(restPatch);
  assert.equal(restPatch.id, "gate:PRL/USDT");
  assert.equal(restPatch.price, 0.05519);
  assert.equal(restPatch.changePercent24h, -2.02);
  assert.ok(restPatch.open24h > restPatch.price);

  const wsPatch = parseGateWsMessage(
    JSON.stringify({
      time_ms: 1796806043763,
      channel: "spot.tickers",
      event: "update",
      result: {
        currency_pair: "PRL_USDT",
        last: "0.05620",
        change_percentage: "1.80",
        base_volume: "6000000",
        quote_volume: "340000",
        high_24h: "0.06245",
        low_24h: "0.05498",
      },
    }),
  );
  assert.ok(wsPatch);
  assert.equal(wsPatch.source, "ws");
  assert.equal(wsPatch.price, 0.0562);

  // Gate v4 candle order: [ts, quoteVol, close, high, low, open, baseVol, isClosed]
  const candles = parseGateCandles([
    ["1796805000", "563.03", "0.05559", "0.05566", "0.05543", "0.05543", "10133", "true"],
    ["1796804100", "319.02", "0.05550", "0.05561", "0.05540", "0.05561", "5737", "true"],
  ]);
  assert.equal(candles.length, 2);
  assert.equal(candles[0].ts, 1796804100);
  assert.equal(candles[0].close, 0.0555);
  assert.equal(candles[0].open, 0.05561);
  assert.equal(candles[1].close, 0.05559);

  clearGateCatalogCache();
  const hits = await gateProvider.searchPairs("prl", async () => ({
    ok: true,
    status: 200,
    text: async () =>
      JSON.stringify([
        { id: "PRL_USDT", base: "PRL", base_name: "Perle", quote: "USDT", precision: 5, trade_status: "tradable" },
        { id: "PRL_ETH", base: "PRL", base_name: "Perle", quote: "ETH", precision: 8, trade_status: "tradable" },
        { id: "DEAD_USDT", base: "DEAD", base_name: "Dead", quote: "USDT", precision: 4, trade_status: "untradable" },
      ]),
  }));
  assert.equal(hits.length, 2);
  assert.equal(hits[0].id, "gate:PRL/USDT");
  assert.equal(hits[0].precision, 5);
});

test("Binance and OKX WS messages and candle sorting parse accurately", () => {
  const btcItem: WatchItem = { id: "binance:BTC/USDT", exchange: "binance", base: "BTC", quote: "USDT" };
  const bnPatch = parseBinanceWsMessage(
    JSON.stringify({
      stream: "btcusdt@ticker",
      data: {
        e: "24hrTicker",
        E: 1796805983018,
        s: "BTCUSDT",
        c: "48341.54",
        o: "47593.40",
        h: "48576.77",
        l: "46191.05",
        p: "748.14",
        P: "1.57",
        v: "15000",
        q: "720000000",
      },
    }),
    new Map([["BTCUSDT", btcItem]]),
  );
  assert.ok(bnPatch);
  assert.equal(bnPatch.price, 48341.54);
  assert.equal(bnPatch.changePercent24h, 1.57);

  const okxPatches = parseOkxWsMessage(
    JSON.stringify({
      arg: { channel: "tickers", instId: "SOL-USDT" },
      data: [{ instId: "SOL-USDT", last: "145.2", open24h: "140.0", high24h: "148.0", low24h: "139.0", vol24h: "1000", volCcy24h: "145000", ts: "1796806000000" }],
    }),
  );
  assert.equal(okxPatches.length, 1);
  assert.equal(okxPatches[0].id, "okx:SOL/USDT");
  assert.ok(okxPatches[0].changePercent24h > 3.7);

  // OKX returns descending candles; parser sorts ascending
  const okxCandles = parseOkxCandles({
    data: [
      ["1796805900000", "144", "146", "143", "145.2", "50", "7250"],
      ["1796805000000", "143", "145", "142", "144.0", "40", "5760"],
    ],
  });
  assert.equal(okxCandles[0].ts, 1796805000);
  assert.equal(okxCandles[1].close, 145.2);

  const bnCandles = parseBinanceCandles([
    [1796805000000, "48000", "48500", "47900", "48342", "300", 1796805899999, "14500000"],
  ]);
  assert.equal(bnCandles.length, 1);
  assert.equal(bnCandles[0].close, 48342);
});

test("ExchangeWsManager subscribes, streams ticks, and reconnects on close, handshake error, timeout, and sleep recovery", () => {
  const created: Array<{ url: string; ws: FakeWs }> = [];
  const ticks: TickerPatch[] = [];
  const statuses: Array<Record<ExchangeId, WsConnStatus>> = [];
  const pendingTimeouts: Array<{ fn: () => void; ms: number; active: boolean }> = [];

  class FakeWs implements WebSocketLike {
    readyState = 0;
    sent: string[] = [];
    closed = false;
    onopen: ((ev: unknown) => void) | null = null;
    onmessage: ((ev: { data: unknown }) => void) | null = null;
    onerror: ((ev: unknown) => void) | null = null;
    onclose: ((ev: unknown) => void) | null = null;
    send(data: string) {
      this.sent.push(data);
    }
    close() {
      this.closed = true;
      this.readyState = 3;
    }
    emitOpen() {
      this.readyState = 1;
      this.onopen?.({});
    }
    emitMessage(data: string) {
      this.onmessage?.({ data });
    }
    emitError() {
      this.onerror?.({});
    }
    emitClose() {
      this.readyState = 3;
      this.onclose?.({});
    }
  }

  const activeTimeouts = () => pendingTimeouts.filter((t) => t.active);

  const manager = new ExchangeWsManager({
    scheduler: {
      setTimeout(fn, ms) {
        const entry = { fn, ms, active: true };
        pendingTimeouts.push(entry);
        return () => {
          entry.active = false;
        };
      },
      setInterval() {
        return () => {};
      },
    },
    createWebSocket: (url) => {
      const ws = new FakeWs();
      created.push({ url, ws });
      return ws;
    },
    onTick: (patch) => ticks.push(patch),
    onStatusChange: (status) => statuses.push(status),
  });

  manager.sync(
    [{ id: "gate:PRL/USDT", exchange: "gate", base: "PRL", quote: "USDT" }],
    true,
  );
  assert.equal(created.length, 1);
  assert.ok(created[0].url.includes("api.gateio.ws"));
  assert.equal(activeTimeouts().length, 1);
  assert.equal(activeTimeouts()[0].ms, 15_000);

  created[0].ws.emitOpen();
  assert.equal(manager.getStatus().gate, "connected");
  assert.equal(activeTimeouts().length, 0);
  assert.equal(created[0].ws.sent.length, 1);
  assert.ok(created[0].ws.sent[0].includes("PRL_USDT"));

  created[0].ws.emitMessage(
    JSON.stringify({
      channel: "spot.tickers",
      event: "update",
      result: { currency_pair: "PRL_USDT", last: "0.0571", change_percentage: "3.1" },
    }),
  );
  assert.equal(ticks.length, 1);
  assert.equal(ticks[0].price, 0.0571);

  created[0].ws.emitClose();
  assert.equal(manager.getStatus().gate, "reconnecting");
  assert.equal(activeTimeouts().length, 1);
  const reconnect1 = activeTimeouts()[0];
  reconnect1.active = false;
  reconnect1.fn();
  assert.equal(created.length, 2);

  // Node 22 undici quirk: handshake drops with onerror and never emits onclose.
  created[1].ws.emitError();
  assert.equal(created[1].ws.closed, true);
  assert.equal(manager.getStatus().gate, "reconnecting");
  assert.equal(activeTimeouts().length, 1);
  // Late onclose on the already-discarded socket must not schedule a duplicate reconnect.
  created[1].ws.emitClose();
  assert.equal(activeTimeouts().length, 1);

  const reconnect2 = activeTimeouts()[0];
  reconnect2.active = false;
  reconnect2.fn();
  assert.equal(created.length, 3);

  // Stalled handshake hits 15s connect timeout and schedules reconnect cleanly.
  assert.equal(activeTimeouts().length, 1);
  assert.equal(activeTimeouts()[0].ms, 15_000);
  const connectTimeout = activeTimeouts()[0];
  connectTimeout.active = false;
  connectTimeout.fn();
  assert.equal(created[2].ws.closed, true);
  assert.equal(manager.getStatus().gate, "reconnecting");
  assert.equal(activeTimeouts().length, 1);

  // Recover onto socket #4 and verify ensureHealthy() detects stale socket after >90s.
  const reconnect3 = activeTimeouts()[0];
  reconnect3.active = false;
  reconnect3.fn();
  assert.equal(created.length, 4);
  created[3].ws.emitOpen();
  assert.equal(manager.getStatus().gate, "connected");
  // Healthy at 65s (e.g. smart power mode 3x ping interval) must NOT be torn down.
  manager.ensureHealthy(Date.now() + 65_000);
  assert.equal(manager.getStatus().gate, "connected");
  // Stale past 90s triggers clean reconnect.
  manager.ensureHealthy(Date.now() + 95_000);
  assert.equal(created[3].ws.closed, true);
  assert.equal(manager.getStatus().gate, "reconnecting");

  manager.stop();
  assert.equal(manager.getStatus().gate, "disabled");
  assert.equal(activeTimeouts().length, 0);
});
