import type { Context } from "fuyu-plugin";
import { useEffect, useState, useSyncExternalStore } from "react";
import { formatDateTime } from "./format.ts";
import { bindLocale, currentLocale, onLocaleChange } from "./locale.ts";
import type { BarDisplayStyle, DisplayCurrency, UsageRange } from "./protocol.ts";
import { textFor } from "./text.ts";
import { useUsage } from "./useUsage.ts";
import "./styles.css";

const RANGES: UsageRange[] = ["today", "yesterday", "3d", "7d", "30d"];
const BAR_STYLES: BarDisplayStyle[] = ["both", "cost", "tokens", "hidden"];

export default function apply(ctx: Context) {
  bindLocale(ctx);

  function SettingsSection() {
    useSyncExternalStore(onLocaleChange, currentLocale);
    const copy = textFor(currentLocale());
    const s = copy.settings;
    const { state, error, refreshUsage, refreshPricing, updateConfig } = useUsage(ctx);
    const { config, pricing, exchangeRate, scanning, pricingRefreshing, problem } = state;

    const [dirInput, setDirInput] = useState("");
    const [rateInput, setRateInput] = useState(String(config.fallbackRate));
    const [savedHint, setSavedHint] = useState(false);

    useEffect(() => {
      setRateInput(String(config.fallbackRate));
    }, [config.fallbackRate]);

    const save = (patch: Parameters<typeof updateConfig>[0]) => {
      setSavedHint(false);
      void updateConfig(patch).then((res) => {
        if (res) setSavedHint(true);
      });
    };

    const addExtraDir = () => {
      const trimmed = dirInput.trim();
      if (!trimmed) return;
      if (config.extraDirs.includes(trimmed)) {
        setDirInput("");
        return;
      }
      save({ extraDirs: [...config.extraDirs, trimmed] });
      setDirInput("");
    };

    const removeExtraDir = (target: string) => {
      save({ extraDirs: config.extraDirs.filter((item) => item !== target) });
    };

    const commitRate = () => {
      const parsed = Number(rateInput);
      if (Number.isFinite(parsed) && parsed >= 3 && parsed <= 20) {
        save({ fallbackRate: parsed });
      } else {
        setRateInput(String(config.fallbackRate));
      }
    };

    return (
      <section className="agy-settings">
        <div className="agy-settings__head">
          <div>
            <h3 className="agy-settings__title">{s.title}</h3>
            <p className="agy-settings__subtitle">{s.subtitle}</p>
          </div>
          {savedHint && <span className="agy-settings__saved">{s.saved}</span>}
        </div>

        {problem?.kind === "restricted" && (
          <div className="agy-settings__alert">
            <strong>{copy.restrictedTitle}</strong>
            <p>{copy.restrictedDesc}</p>
          </div>
        )}

        <div className="agy-settings__group">
          <div className="agy-field">
            <label className="agy-field__label" htmlFor="agy-refresh-interval">
              {s.refreshInterval}
            </label>
            <select
              id="agy-refresh-interval"
              className="agy-select"
              value={String(config.refreshIntervalSec)}
              onChange={(e) => save({ refreshIntervalSec: Number(e.target.value) })}
            >
              {s.intervalOptions.map((opt) => (
                <option key={opt.value} value={String(opt.value)}>
                  {opt.label}
                </option>
              ))}
            </select>
            <p className="agy-field__hint">{s.refreshIntervalHint}</p>
          </div>

          <div className="agy-field-grid">
            <div className="agy-field">
              <label className="agy-field__label" htmlFor="agy-bar-style">
                {s.barStyle}
              </label>
              <select
                id="agy-bar-style"
                className="agy-select"
                value={config.barStyle}
                onChange={(e) => save({ barStyle: e.target.value as BarDisplayStyle })}
              >
                {BAR_STYLES.map((style) => (
                  <option key={style} value={style}>
                    {s.barStyles[style]}
                  </option>
                ))}
              </select>
            </div>

            <div className="agy-field">
              <label className="agy-field__label" htmlFor="agy-default-range">
                {s.defaultRange}
              </label>
              <select
                id="agy-default-range"
                className="agy-select"
                value={config.defaultRange}
                onChange={(e) => save({ defaultRange: e.target.value as UsageRange })}
              >
                {RANGES.map((item) => (
                  <option key={item} value={item}>
                    {copy.ranges[item]}
                  </option>
                ))}
              </select>
            </div>

            <div className="agy-field">
              <label className="agy-field__label" htmlFor="agy-currency">
                {s.currency}
              </label>
              <select
                id="agy-currency"
                className="agy-select"
                value={config.currency}
                onChange={(e) => save({ currency: e.target.value as DisplayCurrency })}
              >
                <option value="USD">USD ($)</option>
                <option value="CNY">CNY (¥)</option>
              </select>
            </div>
          </div>

          <label className="agy-check">
            <input
              type="checkbox"
              checked={config.autoFetchRate}
              onChange={(e) => save({ autoFetchRate: e.target.checked })}
            />
            <span>{s.autoFetchRate}</span>
          </label>

          <div className="agy-field agy-field--inline">
            <label className="agy-field__label" htmlFor="agy-fallback-rate">
              {s.fallbackRate}
            </label>
            <input
              id="agy-fallback-rate"
              type="number"
              step="0.01"
              min="3"
              max="20"
              className="agy-input agy-input--sm"
              value={rateInput}
              onChange={(e) => setRateInput(e.target.value)}
              onBlur={commitRate}
            />
          </div>
        </div>

        <div className="agy-settings__group">
          <label className="agy-check">
            <input
              type="checkbox"
              checked={config.scanDefaultGemini}
              onChange={(e) => save({ scanDefaultGemini: e.target.checked })}
            />
            <span>{s.scanDefaultGemini}</span>
          </label>

          <div className="agy-field">
            <label className="agy-field__label" htmlFor="agy-extra-dir">
              {s.extraDirs}
            </label>
            <div className="agy-dir-add">
              <input
                id="agy-extra-dir"
                type="text"
                className="agy-input"
                placeholder={s.extraDirPlaceholder}
                value={dirInput}
                onChange={(e) => setDirInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addExtraDir();
                  }
                }}
              />
              <button type="button" className="agy-btn" onClick={addExtraDir}>
                {s.addDir}
              </button>
            </div>
            <p className="agy-field__hint">{s.extraDirsHint}</p>
            {config.extraDirs.length > 0 && (
              <ul className="agy-dir-list">
                {config.extraDirs.map((dir) => (
                  <li key={dir} className="agy-dir-item">
                    <span className="agy-dir-item__path" title={dir}>
                      {dir}
                    </span>
                    <button
                      type="button"
                      className="agy-btn agy-btn--ghost"
                      onClick={() => removeExtraDir(dir)}
                    >
                      {s.removeDir}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <div className="agy-settings__group">
          <div className="agy-settings__card-head">
            <span className="agy-field__label">{s.pricingCard}</span>
            <div className="agy-btn-row">
              <button
                type="button"
                className="agy-btn"
                disabled={pricingRefreshing}
                onClick={refreshPricing}
              >
                {pricingRefreshing ? s.syncingPricing : s.syncPricingNow}
              </button>
              <button
                type="button"
                className="agy-btn"
                disabled={scanning}
                onClick={() => refreshUsage(true)}
              >
                {scanning ? copy.refreshing : s.rescanFull}
              </button>
            </div>
          </div>

          <p className="agy-field__hint">
            {s.pricingStatus(
              pricing.prices.length,
              copy.pricingSourceLabel(pricing.source),
              pricing.fetchedAt ? formatDateTime(pricing.fetchedAt) : "—",
              pricing.stale,
            )}
          </p>
          <p className="agy-field__hint">
            {s.rateStatus(exchangeRate.rate, copy.rateSourceLabel(exchangeRate.source))}
          </p>
          {(pricing.warning || exchangeRate.warning) && (
            <p className="agy-field__warn">
              {`${s.warningPrefix}${[pricing.warning, exchangeRate.warning].filter(Boolean).join(" | ")}`}
            </p>
          )}
        </div>

        {error && <p className="agy-error">{error}</p>}
      </section>
    );
  }

  ctx.slots.add("settings.section/v1", {
    id: "antigravity-usage",
    category: "pluginsV3",
    component: SettingsSection,
  });
}
