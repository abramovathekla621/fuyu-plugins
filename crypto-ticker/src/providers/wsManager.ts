import type { ExchangeId, WatchItem, WsConnStatus } from "../protocol.ts";
import { binanceSymbol, buildBinanceWsUrl, parseBinanceWsMessage } from "./binance.ts";
import { GATE_WS_URL, gatePairSymbol, parseGateWsMessage } from "./gate.ts";
import { OKX_WS_URL, okxInstId, parseOkxWsMessage } from "./okx.ts";
import type { TickerPatch, TimerScheduler, WebSocketFactory, WebSocketLike } from "./types.ts";

const WS_OPEN = 1;
const PING_INTERVAL_MS = 20_000;
const CONNECT_TIMEOUT_MS = 15_000;
const STALE_TIMEOUT_MS = 90_000;
const INITIAL_RECONNECT_MS = 2_000;
const MAX_RECONNECT_MS = 30_000;
const EXCHANGES: ExchangeId[] = ["gate", "binance", "okx"];

interface ExchangeSocketState {
  exchange: ExchangeId;
  items: WatchItem[];
  signature: string;
  ws: WebSocketLike | null;
  status: WsConnStatus;
  retryMs: number;
  lastAttemptAt: number;
  lastMessageAt: number;
  stopConnectTimeout: (() => void) | null;
  stopReconnect: (() => void) | null;
  stopPing: (() => void) | null;
  symbolLookup: Map<string, WatchItem>;
}

export interface WsManagerOptions {
  scheduler: TimerScheduler;
  createWebSocket?: WebSocketFactory;
  onTick: (patch: TickerPatch) => void;
  onStatusChange: (status: Record<ExchangeId, WsConnStatus>) => void;
}

function defaultWebSocketFactory(url: string): WebSocketLike {
  const Ctor = (globalThis as unknown as { WebSocket?: new (u: string) => WebSocketLike }).WebSocket;
  if (typeof Ctor !== "function") {
    throw new Error("Global WebSocket is unavailable in this runtime");
  }
  return new Ctor(url);
}

function itemsSignature(items: readonly WatchItem[]): string {
  return items
    .map((item) => item.id)
    .sort()
    .join(",");
}

export class ExchangeWsManager {
  private readonly scheduler: TimerScheduler;
  private readonly createWs: WebSocketFactory;
  private readonly onTick: (patch: TickerPatch) => void;
  private readonly onStatusChange: (status: Record<ExchangeId, WsConnStatus>) => void;
  private readonly sockets = new Map<ExchangeId, ExchangeSocketState>();
  private enabled = true;
  private stopped = false;

  constructor(options: WsManagerOptions) {
    this.scheduler = options.scheduler;
    this.createWs = options.createWebSocket ?? defaultWebSocketFactory;
    this.onTick = options.onTick;
    this.onStatusChange = options.onStatusChange;

    for (const exchange of EXCHANGES) {
      this.sockets.set(exchange, {
        exchange,
        items: [],
        signature: "",
        ws: null,
        status: "disabled",
        retryMs: INITIAL_RECONNECT_MS,
        lastAttemptAt: 0,
        lastMessageAt: 0,
        stopConnectTimeout: null,
        stopReconnect: null,
        stopPing: null,
        symbolLookup: new Map(),
      });
    }
  }

  getStatus(): Record<ExchangeId, WsConnStatus> {
    return {
      gate: this.sockets.get("gate")?.status ?? "disabled",
      binance: this.sockets.get("binance")?.status ?? "disabled",
      okx: this.sockets.get("okx")?.status ?? "disabled",
    };
  }

  sync(watchlist: readonly WatchItem[], enabled: boolean): void {
    if (this.stopped) return;
    const enabledChanged = this.enabled !== enabled;
    this.enabled = enabled;

    const grouped: Record<ExchangeId, WatchItem[]> = { gate: [], binance: [], okx: [] };
    for (const item of watchlist) {
      grouped[item.exchange].push(item);
    }

    for (const exchange of EXCHANGES) {
      const slot = this.sockets.get(exchange)!;
      const nextItems = grouped[exchange];
      const nextSig = itemsSignature(nextItems);

      if (!enabled || nextItems.length === 0) {
        slot.items = nextItems;
        slot.signature = nextSig;
        slot.symbolLookup = new Map();
        this.teardownSlot(slot, "disabled");
        continue;
      }

      const needsRestart = enabledChanged || nextSig !== slot.signature || (!slot.ws && !slot.stopReconnect);
      slot.items = nextItems;
      slot.signature = nextSig;
      slot.symbolLookup = new Map(nextItems.map((item) => [binanceSymbol(item), item]));

      if (needsRestart) {
        slot.retryMs = INITIAL_RECONNECT_MS;
        this.connectSlot(slot);
      }
    }
  }

  ensureHealthy(nowMs = Date.now()): void {
    if (this.stopped || !this.enabled) return;
    for (const slot of this.sockets.values()) {
      if (slot.items.length === 0) continue;
      if (!slot.ws && !slot.stopReconnect) {
        slot.retryMs = INITIAL_RECONNECT_MS;
        this.connectSlot(slot);
        continue;
      }
      if (slot.ws && slot.status !== "connected" && nowMs - slot.lastAttemptAt > CONNECT_TIMEOUT_MS + 5_000) {
        this.handleSocketLoss(slot, slot.ws);
        continue;
      }
      if (
        slot.ws &&
        slot.status === "connected" &&
        (slot.ws.readyState !== WS_OPEN || nowMs - slot.lastMessageAt > STALE_TIMEOUT_MS)
      ) {
        this.handleSocketLoss(slot, slot.ws);
      }
    }
  }

  stop(): void {
    this.stopped = true;
    for (const slot of this.sockets.values()) {
      this.teardownSlot(slot, "disabled");
    }
  }

  private setStatus(slot: ExchangeSocketState, next: WsConnStatus): void {
    if (slot.status === next) return;
    slot.status = next;
    this.onStatusChange(this.getStatus());
  }

  private clearTimers(slot: ExchangeSocketState): void {
    if (slot.stopConnectTimeout) {
      slot.stopConnectTimeout();
      slot.stopConnectTimeout = null;
    }
    if (slot.stopReconnect) {
      slot.stopReconnect();
      slot.stopReconnect = null;
    }
    if (slot.stopPing) {
      slot.stopPing();
      slot.stopPing = null;
    }
  }

  private handleSocketLoss(slot: ExchangeSocketState, ws: WebSocketLike): void {
    if (slot.ws !== ws) return;
    this.closeSocketQuietly(ws);
    slot.ws = null;
    this.clearTimers(slot);
    if (this.stopped || !this.enabled || slot.items.length === 0) {
      this.setStatus(slot, "disabled");
      return;
    }
    this.scheduleReconnect(slot);
  }

  private closeSocketQuietly(ws: WebSocketLike | null): void {
    if (!ws) return;
    ws.onopen = null;
    ws.onmessage = null;
    ws.onerror = null;
    ws.onclose = null;
    try {
      ws.close();
    } catch {
      // Ignore close failures on already-closing sockets
    }
  }

  private teardownSlot(slot: ExchangeSocketState, status: WsConnStatus): void {
    this.clearTimers(slot);
    this.closeSocketQuietly(slot.ws);
    slot.ws = null;
    this.setStatus(slot, status);
  }

  private connectSlot(slot: ExchangeSocketState): void {
    if (this.stopped || !this.enabled || slot.items.length === 0) return;
    this.clearTimers(slot);
    this.closeSocketQuietly(slot.ws);
    slot.ws = null;

    const url =
      slot.exchange === "gate"
        ? GATE_WS_URL
        : slot.exchange === "okx"
          ? OKX_WS_URL
          : buildBinanceWsUrl(slot.items);
    if (!url) {
      this.setStatus(slot, "disabled");
      return;
    }

    this.setStatus(slot, slot.status === "reconnecting" ? "reconnecting" : "connecting");

    let ws: WebSocketLike;
    try {
      ws = this.createWs(url);
    } catch {
      this.scheduleReconnect(slot);
      return;
    }

    slot.ws = ws;
    slot.lastAttemptAt = Date.now();
    slot.lastMessageAt = slot.lastAttemptAt;

    slot.stopConnectTimeout = this.scheduler.setTimeout(() => {
      slot.stopConnectTimeout = null;
      if (this.stopped || slot.ws !== ws || ws.readyState === WS_OPEN) return;
      this.handleSocketLoss(slot, ws);
    }, CONNECT_TIMEOUT_MS);

    ws.onopen = () => {
      if (this.stopped || slot.ws !== ws) return;
      if (slot.stopConnectTimeout) {
        slot.stopConnectTimeout();
        slot.stopConnectTimeout = null;
      }
      slot.retryMs = INITIAL_RECONNECT_MS;
      slot.lastMessageAt = Date.now();
      this.setStatus(slot, "connected");
      this.sendSubscribe(slot, ws);
      this.startKeepalive(slot, ws);
    };

    ws.onmessage = (ev) => {
      if (this.stopped || slot.ws !== ws) return;
      slot.lastMessageAt = Date.now();
      const raw = typeof ev.data === "string" ? ev.data : String(ev.data ?? "");
      this.handleMessage(slot, raw);
    };

    ws.onerror = () => {
      // Node 22 undici WebSocket may emit onerror without onclose when TCP drops mid-handshake.
      this.handleSocketLoss(slot, ws);
    };

    ws.onclose = () => {
      this.handleSocketLoss(slot, ws);
    };
  }

  private sendSubscribe(slot: ExchangeSocketState, ws: WebSocketLike): void {
    if (ws.readyState !== WS_OPEN) return;
    try {
      if (slot.exchange === "gate") {
        ws.send(
          JSON.stringify({
            time: Math.floor(Date.now() / 1000),
            channel: "spot.tickers",
            event: "subscribe",
            payload: slot.items.map((item) => gatePairSymbol(item)),
          }),
        );
      } else if (slot.exchange === "okx") {
        ws.send(
          JSON.stringify({
            op: "subscribe",
            args: slot.items.map((item) => ({
              channel: "tickers",
              instId: okxInstId(item),
            })),
          }),
        );
      }
    } catch {
      // Socket closed during subscribe; reconnect will recover.
    }
  }

  private startKeepalive(slot: ExchangeSocketState, ws: WebSocketLike): void {
    if (slot.stopPing) slot.stopPing();
    slot.stopPing = this.scheduler.setInterval(() => {
      if (this.stopped || slot.ws !== ws) return;
      const idleMs = Date.now() - slot.lastMessageAt;
      if (idleMs > STALE_TIMEOUT_MS) {
        this.handleSocketLoss(slot, ws);
        return;
      }
      if (ws.readyState !== WS_OPEN) return;
      try {
        if (slot.exchange === "gate") {
          ws.send(JSON.stringify({ time: Math.floor(Date.now() / 1000), channel: "spot.ping" }));
        } else if (slot.exchange === "okx") {
          ws.send("ping");
        }
      } catch {
        // Ignore ping errors; watchdog/onclose handles reconnect.
      }
    }, PING_INTERVAL_MS);
  }

  private handleMessage(slot: ExchangeSocketState, raw: string): void {
    if (slot.exchange === "gate") {
      const patch = parseGateWsMessage(raw);
      if (patch) this.onTick(patch);
      return;
    }
    if (slot.exchange === "binance") {
      const patch = parseBinanceWsMessage(raw, slot.symbolLookup);
      if (patch) this.onTick(patch);
      return;
    }
    const patches = parseOkxWsMessage(raw);
    for (const patch of patches) this.onTick(patch);
  }

  private scheduleReconnect(slot: ExchangeSocketState): void {
    if (this.stopped || !this.enabled || slot.items.length === 0) {
      this.setStatus(slot, "disabled");
      return;
    }
    this.setStatus(slot, "reconnecting");
    const delay = slot.retryMs;
    slot.retryMs = Math.min(MAX_RECONNECT_MS, Math.round(slot.retryMs * 1.8));
    slot.stopReconnect = this.scheduler.setTimeout(() => {
      slot.stopReconnect = null;
      this.connectSlot(slot);
    }, delay);
  }
}
