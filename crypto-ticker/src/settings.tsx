import type { Context } from "fuyu-plugin";
import { useEffect, useState, useSyncExternalStore } from "react";
import {
  formatClock,
  formatCryptoPrice,
  formatRelativeTime,
  parseManualPairInput,
} from "./format.ts";
import { bindLocale, currentLocale, onLocaleChange } from "./locale.ts";
import {
  exchangeDisplayName,
  exchangeShortLabel,
  makeItemId,
  type BarMode,
  type ColorScheme,
  type DisplayCurrency,
  type ExchangeId,
  type PageLayout,
  type PairSearchResult,
  type PriceAlertRule,
  type WatchItem,
} from "./protocol.ts";
import { textFor } from "./text.ts";
import { useCrypto } from "./useCrypto.ts";
import "./styles.css";

const LAYOUTS: PageLayout[] = ["split", "grid", "table", "cards"];
const COLORS: ColorScheme[] = ["green-up", "red-up"];
const BAR_MODES: BarMode[] = ["rotate", "first", "hidden"];

export default function apply(ctx: Context) {
  bindLocale(ctx);

  function SettingsSection() {
    useSyncExternalStore(onLocaleChange, currentLocale);
    const copy = textFor(currentLocale());
    const s = copy.settings;
    const {
      state,
      error,
      updateConfig,
      searchPairs,
      sendTestAlert,
      clearRecentAlerts,
    } = useCrypto(ctx);
    const { config, quotes, wsStatus, recentAlerts, lastSyncAt } = state;

    const [savedHint, setSavedHint] = useState(false);
    const [searchExchange, setSearchExchange] = useState<ExchangeId | "all">("gate");
    const [query, setQuery] = useState("");
    const [searching, setSearching] = useState(false);
    const [results, setResults] = useState<PairSearchResult[] | null>(null);

    const [alertItemId, setAlertItemId] = useState<string>(config.watchlist[0]?.id ?? "");
    const [alertDir, setAlertDir] = useState<"above" | "below">("above");
    const [alertTarget, setAlertTarget] = useState("");
    const [alertRepeat, setAlertRepeat] = useState(false);

    const [volThresholdInput, setVolThresholdInput] = useState(String(config.volatilityAlert.thresholdPct));
    const [volCooldownInput, setVolCooldownInput] = useState(String(config.volatilityAlert.cooldownMin));
    const [rateInput, setRateInput] = useState(String(config.fallbackRate));
    const [testSent, setTestSent] = useState<string | null>(null);

    useEffect(() => {
      if (!config.watchlist.some((item) => item.id === alertItemId)) {
        setAlertItemId(config.watchlist[0]?.id ?? "");
      }
    }, [config.watchlist, alertItemId]);

    useEffect(() => {
      setVolThresholdInput(String(config.volatilityAlert.thresholdPct));
      setVolCooldownInput(String(config.volatilityAlert.cooldownMin));
      setRateInput(String(config.fallbackRate));
    }, [config.volatilityAlert.thresholdPct, config.volatilityAlert.cooldownMin, config.fallbackRate]);

    const save = (patch: Parameters<typeof updateConfig>[0]) => {
      setSavedHint(false);
      void updateConfig(patch).then((res) => {
        if (res) setSavedHint(true);
      });
    };

    const runSearch = async () => {
      const q = query.trim();
      if (!q) {
        setResults(null);
        return;
      }
      setSearching(true);
      try {
        const list = await searchPairs(q, searchExchange);
        setResults(list);
      } finally {
        setSearching(false);
      }
    };

    const addWatchItem = (candidate: WatchItem) => {
      if (config.watchlist.some((item) => item.id === candidate.id)) return;
      save({ watchlist: [...config.watchlist, candidate] });
    };

    const addManualPair = () => {
      const parsed = parseManualPairInput(query);
      if (!parsed) return;
      const ex: ExchangeId = searchExchange === "all" ? "gate" : searchExchange;
      addWatchItem({
        id: makeItemId(ex, parsed.base, parsed.quote),
        exchange: ex,
        base: parsed.base,
        quote: parsed.quote,
      });
      setQuery("");
      setResults(null);
    };

    const moveItem = (idx: number, delta: -1 | 1) => {
      const nextIdx = idx + delta;
      if (nextIdx < 0 || nextIdx >= config.watchlist.length) return;
      const next = config.watchlist.slice();
      const [moved] = next.splice(idx, 1);
      next.splice(nextIdx, 0, moved);
      save({ watchlist: next });
    };

    const removeItem = (id: string) => {
      save({
        watchlist: config.watchlist.filter((item) => item.id !== id),
        priceAlerts: config.priceAlerts.filter((rule) => rule.itemId !== id),
      });
    };

    const addPriceAlert = () => {
      const target = Number(alertTarget);
      if (!alertItemId || !Number.isFinite(target) || target <= 0) return;
      const rule: PriceAlertRule = {
        id: `${alertItemId}:${alertDir}:${target}:${Date.now()}`,
        itemId: alertItemId,
        direction: alertDir,
        targetPrice: target,
        enabled: true,
        repeat: alertRepeat,
        cooldownMin: 15,
        lastTriggeredAt: null,
      };
      save({ priceAlerts: [...config.priceAlerts, rule] });
      setAlertTarget("");
    };

    const toggleAlertRule = (id: string, enabled: boolean) => {
      save({
        priceAlerts: config.priceAlerts.map((rule) =>
          rule.id === id ? { ...rule, enabled, lastTriggeredAt: enabled ? null : rule.lastTriggeredAt } : rule,
        ),
      });
    };

    const removeAlertRule = (id: string) => {
      save({ priceAlerts: config.priceAlerts.filter((rule) => rule.id !== id) });
    };

    const commitVolThreshold = () => {
      const v = Number(volThresholdInput);
      if (Number.isFinite(v) && v >= 0.5 && v <= 50) {
        save({ volatilityAlert: { ...config.volatilityAlert, thresholdPct: v } });
      } else {
        setVolThresholdInput(String(config.volatilityAlert.thresholdPct));
      }
    };

    const commitVolCooldown = () => {
      const v = Number(volCooldownInput);
      if (Number.isFinite(v) && v >= 1 && v <= 1440) {
        save({ volatilityAlert: { ...config.volatilityAlert, cooldownMin: Math.round(v) } });
      } else {
        setVolCooldownInput(String(config.volatilityAlert.cooldownMin));
      }
    };

    const commitRate = () => {
      const v = Number(rateInput);
      if (Number.isFinite(v) && v >= 3 && v <= 20) {
        save({ fallbackRate: v });
      } else {
        setRateInput(String(config.fallbackRate));
      }
    };

    const activeExchanges = new Set(config.watchlist.map((item) => item.exchange));
    const wsConnected = [...activeExchanges].filter((ex) => wsStatus[ex] === "connected").length;
    const watchIds = new Set(config.watchlist.map((item) => item.id));

    return (
      <section className={`ct-root ct-settings ${config.colorScheme === "red-up" ? "is-red-up" : "is-green-up"}`}>
        <div className="ct-settings__head">
          <div>
            <h3 className="ct-settings__title">{s.title}</h3>
            <p className="ct-settings__subtitle">{s.subtitle}</p>
          </div>
          {savedHint && <span className="ct-settings__saved">{s.saved}</span>}
        </div>

        {/* 1. Watchlist management (inspired by @fuyu/stock + full Gate small-cap search) */}
        <div className="ct-settings__group">
          <span className="ct-field__label">{s.watchlistTitle}</span>
          <p className="ct-field__hint">{s.watchlistHint}</p>

          <div className="ct-search-bar">
            <select
              className="ct-select ct-select--ex"
              aria-label="exchange"
              value={searchExchange}
              onChange={(e) => setSearchExchange(e.target.value as ExchangeId | "all")}
            >
              <option value="gate">{s.exchanges.gate}</option>
              <option value="binance">{s.exchanges.binance}</option>
              <option value="okx">{s.exchanges.okx}</option>
              <option value="all">{s.exchangeAll}</option>
            </select>
            <input
              type="text"
              className="ct-input"
              placeholder={s.searchPlaceholder}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void runSearch();
                }
              }}
            />
            <button type="button" className="ct-btn" disabled={searching} onClick={() => void runSearch()}>
              {searching ? s.searching : s.searchBtn}
            </button>
            <button
              type="button"
              className="ct-btn"
              disabled={!parseManualPairInput(query)}
              onClick={addManualPair}
            >
              {s.addManualBtn}
            </button>
          </div>

          {results !== null && (
            <div className="ct-search-results">
              {results.length === 0 ? (
                <p className="ct-field__hint">{s.noSearchResults}</p>
              ) : (
                <ul className="ct-result-list">
                  {results.slice(0, 12).map((hit) => {
                    const exists = watchIds.has(hit.id);
                    return (
                      <li key={hit.id} className="ct-result-row">
                        <div className="ct-result-row__info">
                          <span className="ct-ex-badge">{exchangeShortLabel(hit.exchange)}</span>
                          <strong>{`${hit.base}/${hit.quote}`}</strong>
                          {hit.name && hit.name.toUpperCase() !== hit.base && (
                            <span className="ct-muted">{hit.name}</span>
                          )}
                        </div>
                        <button
                          type="button"
                          className="ct-btn ct-btn--sm"
                          disabled={exists}
                          onClick={() =>
                            addWatchItem({
                              id: hit.id,
                              exchange: hit.exchange,
                              base: hit.base,
                              quote: hit.quote,
                              name: hit.name,
                              precision: hit.precision,
                            })
                          }
                        >
                          {exists ? s.addedTag : s.addBtn}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}

          {config.watchlist.length > 0 && (
            <ul className="ct-watch-editor">
              {config.watchlist.map((item, idx) => {
                const q = quotes[item.id];
                return (
                  <li key={item.id} className="ct-watch-item">
                    <div className="ct-watch-item__main">
                      <span className="ct-ex-badge">{exchangeShortLabel(item.exchange)}</span>
                      <strong>{`${item.base}/${item.quote}`}</strong>
                      {q && (
                        <span className="ct-num ct-muted">
                          {formatCryptoPrice(q.price, { precision: item.precision })}
                        </span>
                      )}
                    </div>
                    <div className="ct-watch-item__ops">
                      <button
                        type="button"
                        className="ct-btn ct-btn--ghost ct-btn--sm"
                        disabled={idx === 0}
                        onClick={() => moveItem(idx, -1)}
                        title={s.moveUp}
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        className="ct-btn ct-btn--ghost ct-btn--sm"
                        disabled={idx === config.watchlist.length - 1}
                        onClick={() => moveItem(idx, 1)}
                        title={s.moveDown}
                      >
                        ↓
                      </button>
                      <button
                        type="button"
                        className="ct-btn ct-btn--ghost ct-btn--sm"
                        onClick={() => removeItem(item.id)}
                      >
                        {s.remove}
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* 2. Price target + sharp volatility island alerts */}
        <div className="ct-settings__group">
          <div className="ct-settings__card-head">
            <span className="ct-field__label">{s.alertsTitle}</span>
            <button
              type="button"
              className="ct-btn ct-btn--sm"
              onClick={() =>
                void sendTestAlert().then((res) =>
                  setTestSent(res?.shown ? (copy.isZh ? "已弹出" : "Shown") : (copy.isZh ? "已发送" : "Sent")),
                )
              }
            >
              {testSent ? `${s.testAlertBtn} (${testSent})` : s.testAlertBtn}
            </button>
          </div>

          <div className="ct-field-row">
            <label className="ct-check">
              <input
                type="checkbox"
                checked={config.alertsEnabled}
                onChange={(e) => save({ alertsEnabled: e.target.checked })}
              />
              <span>{s.alertsMaster}</span>
            </label>
            <select
              className="ct-select ct-select--sm"
              aria-label={s.notifyDuration}
              value={String(config.notifyDurationSec)}
              onChange={(e) => save({ notifyDurationSec: Number(e.target.value) })}
            >
              <option value="5">5s</option>
              <option value="10">10s</option>
              <option value="15">15s</option>
              <option value="20">20s</option>
            </select>
          </div>

          <label className="ct-check">
            <input
              type="checkbox"
              checked={config.volatilityAlert.enabled}
              onChange={(e) =>
                save({ volatilityAlert: { ...config.volatilityAlert, enabled: e.target.checked } })
              }
            />
            <span>{s.volEnabled}</span>
          </label>

          {config.volatilityAlert.enabled && (
            <div className="ct-field-grid">
              <div className="ct-field">
                <label className="ct-field__label" htmlFor="ct-vol-win">
                  {s.volWindow}
                </label>
                <select
                  id="ct-vol-win"
                  className="ct-select"
                  value={String(config.volatilityAlert.windowMin)}
                  onChange={(e) =>
                    save({
                      volatilityAlert: { ...config.volatilityAlert, windowMin: Number(e.target.value) },
                    })
                  }
                >
                  <option value="5">5 min</option>
                  <option value="15">15 min</option>
                  <option value="30">30 min</option>
                  <option value="60">60 min</option>
                </select>
              </div>
              <div className="ct-field">
                <label className="ct-field__label" htmlFor="ct-vol-pct">
                  {s.volThreshold}
                </label>
                <input
                  id="ct-vol-pct"
                  type="number"
                  step="0.5"
                  min="0.5"
                  max="50"
                  className="ct-input"
                  value={volThresholdInput}
                  onChange={(e) => setVolThresholdInput(e.target.value)}
                  onBlur={commitVolThreshold}
                />
              </div>
              <div className="ct-field">
                <label className="ct-field__label" htmlFor="ct-vol-cd">
                  {s.volCooldown}
                </label>
                <input
                  id="ct-vol-cd"
                  type="number"
                  min="1"
                  max="1440"
                  className="ct-input"
                  value={volCooldownInput}
                  onChange={(e) => setVolCooldownInput(e.target.value)}
                  onBlur={commitVolCooldown}
                />
              </div>
            </div>
          )}

          <div className="ct-subblock">
            <span className="ct-field__label">{s.priceAlertsTitle}</span>
            {config.watchlist.length > 0 && (
              <div className="ct-alert-form">
                <select
                  className="ct-select"
                  aria-label="alert coin"
                  value={alertItemId}
                  onChange={(e) => setAlertItemId(e.target.value)}
                >
                  {config.watchlist.map((item) => (
                    <option key={item.id} value={item.id}>
                      {`${exchangeShortLabel(item.exchange)} ${item.base}/${item.quote}`}
                    </option>
                  ))}
                </select>
                <select
                  className="ct-select ct-select--sm"
                  aria-label="direction"
                  value={alertDir}
                  onChange={(e) => setAlertDir(e.target.value as "above" | "below")}
                >
                  <option value="above">{copy.alertAbove}</option>
                  <option value="below">{copy.alertBelow}</option>
                </select>
                <input
                  type="number"
                  step="any"
                  className="ct-input"
                  placeholder={s.targetPricePlaceholder}
                  value={alertTarget}
                  onChange={(e) => setAlertTarget(e.target.value)}
                />
                <label className="ct-check ct-check--compact">
                  <input
                    type="checkbox"
                    checked={alertRepeat}
                    onChange={(e) => setAlertRepeat(e.target.checked)}
                  />
                  <span>{s.repeatLabel}</span>
                </label>
                <button
                  type="button"
                  className="ct-btn"
                  disabled={!alertTarget || Number(alertTarget) <= 0}
                  onClick={addPriceAlert}
                >
                  {s.addAlertBtn}
                </button>
              </div>
            )}

            {config.priceAlerts.length === 0 ? (
              <p className="ct-field__hint">{s.priceAlertEmpty}</p>
            ) : (
              <ul className="ct-alert-list">
                {config.priceAlerts.map((rule) => {
                  const item = config.watchlist.find((w) => w.id === rule.itemId);
                  return (
                    <li key={rule.id} className="ct-alert-row">
                      <label className="ct-check">
                        <input
                          type="checkbox"
                          checked={rule.enabled}
                          onChange={(e) => toggleAlertRule(rule.id, e.target.checked)}
                        />
                        <span>
                          <strong>{item ? `${item.base}/${item.quote}` : rule.itemId}</strong>
                          {` · ${rule.direction === "above" ? copy.alertAbove : copy.alertBelow} ${formatCryptoPrice(rule.targetPrice, { precision: item?.precision })}`}
                          <em className="ct-muted">{` (${rule.repeat ? s.repeatLabel : s.onceLabel})`}</em>
                        </span>
                      </label>
                      <button
                        type="button"
                        className="ct-btn ct-btn--ghost ct-btn--sm"
                        onClick={() => removeAlertRule(rule.id)}
                      >
                        {s.remove}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {recentAlerts.length > 0 && (
            <div className="ct-subblock">
              <div className="ct-settings__card-head">
                <span className="ct-field__label">{s.recentAlertsTitle}</span>
                <button type="button" className="ct-btn ct-btn--ghost ct-btn--sm" onClick={clearRecentAlerts}>
                  {s.clearAlerts}
                </button>
              </div>
              <ul className="ct-alert-list">
                {recentAlerts.slice(0, 6).map((ev) => (
                  <li key={ev.id} className="ct-alert-row">
                    <span>
                      <strong>{ev.symbol}</strong>
                      {` (${exchangeDisplayName(ev.exchange)}) · ${ev.detail}`}
                    </span>
                    <span className="ct-muted">{formatRelativeTime(ev.triggeredAt, copy.isZh)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {/* 3. Appearance, Collapsed bar & Stream */}
        <div className="ct-settings__group">
          <span className="ct-field__label">{s.appearanceTitle}</span>
          <div className="ct-field-grid">
            <div className="ct-field">
              <label className="ct-field__label" htmlFor="ct-layout">
                {s.pageLayout}
              </label>
              <select
                id="ct-layout"
                className="ct-select"
                value={config.pageLayout}
                onChange={(e) => save({ pageLayout: e.target.value as PageLayout })}
              >
                {LAYOUTS.map((layout) => (
                  <option key={layout} value={layout}>
                    {s.layouts[layout]}
                  </option>
                ))}
              </select>
            </div>

            <div className="ct-field">
              <label className="ct-field__label" htmlFor="ct-color">
                {s.colorScheme}
              </label>
              <select
                id="ct-color"
                className="ct-select"
                value={config.colorScheme}
                onChange={(e) => save({ colorScheme: e.target.value as ColorScheme })}
              >
                {COLORS.map((c) => (
                  <option key={c} value={c}>
                    {s.colors[c]}
                  </option>
                ))}
              </select>
            </div>

            <div className="ct-field">
              <label className="ct-field__label" htmlFor="ct-currency">
                {s.currency}
              </label>
              <select
                id="ct-currency"
                className="ct-select"
                value={config.currency}
                onChange={(e) => save({ currency: e.target.value as DisplayCurrency })}
              >
                <option value="USDT">USDT ($)</option>
                <option value="CNY">CNY (¥)</option>
              </select>
            </div>
          </div>

          {config.currency === "CNY" && (
            <div className="ct-field-row">
              <label className="ct-check">
                <input
                  type="checkbox"
                  checked={config.autoFetchRate}
                  onChange={(e) => save({ autoFetchRate: e.target.checked })}
                />
                <span>{s.autoFetchRate}</span>
              </label>
              <input
                type="number"
                step="0.01"
                min="3"
                max="20"
                className="ct-input ct-input--sm"
                aria-label={s.fallbackRate}
                value={rateInput}
                onChange={(e) => setRateInput(e.target.value)}
                onBlur={commitRate}
              />
            </div>
          )}

          <div className="ct-field-grid">
            <div className="ct-field">
              <label className="ct-field__label" htmlFor="ct-bar-mode">
                {s.barMode}
              </label>
              <select
                id="ct-bar-mode"
                className="ct-select"
                value={config.barMode}
                onChange={(e) => save({ barMode: e.target.value as BarMode })}
              >
                {BAR_MODES.map((m) => (
                  <option key={m} value={m}>
                    {s.barModes[m]}
                  </option>
                ))}
              </select>
            </div>

            <div className="ct-field">
              <label className="ct-field__label" htmlFor="ct-bar-sec">
                {s.barRotateSec}
              </label>
              <select
                id="ct-bar-sec"
                className="ct-select"
                value={String(config.barRotateSec)}
                onChange={(e) => save({ barRotateSec: Number(e.target.value) })}
              >
                <option value="3">3s</option>
                <option value="5">5s</option>
                <option value="8">8s</option>
                <option value="10">10s</option>
              </select>
            </div>

            <div className="ct-field">
              <label className="ct-field__label" htmlFor="ct-rest-sec">
                {s.restFallback}
              </label>
              <select
                id="ct-rest-sec"
                className="ct-select"
                value={String(config.restFallbackSec)}
                onChange={(e) => save({ restFallbackSec: Number(e.target.value) })}
              >
                <option value="15">15s</option>
                <option value="30">30s</option>
                <option value="60">60s</option>
                <option value="120">120s</option>
              </select>
            </div>
          </div>

          <label className="ct-check">
            <input
              type="checkbox"
              checked={config.barShowPrice}
              onChange={(e) => save({ barShowPrice: e.target.checked })}
            />
            <span>{s.barShowPrice}</span>
          </label>

          <label className="ct-check">
            <input
              type="checkbox"
              checked={config.wsEnabled}
              onChange={(e) => save({ wsEnabled: e.target.checked })}
            />
            <span>{s.wsEnabled}</span>
          </label>

          <p className="ct-field__hint">{s.wsHint}</p>
          <p className="ct-field__hint">
            {s.statusLine(wsConnected, activeExchanges.size, formatClock(lastSyncAt))}
          </p>
        </div>

        {error && <p className="ct-error">{error}</p>}
      </section>
    );
  }

  ctx.slots.add("settings.section/v1", {
    id: "crypto-ticker",
    category: "pluginsV3",
    component: SettingsSection,
  });
}
