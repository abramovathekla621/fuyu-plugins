import type { Context } from "fuyu-plugin";

export type PluginLocale = "zh-CN" | "en";

type Listener = () => void;

const listeners = new Set<Listener>();
let current: PluginLocale = detectDefaultLocale();

function detectDefaultLocale(): PluginLocale {
  if (typeof navigator !== "undefined" && typeof navigator.language === "string") {
    return navigator.language.toLowerCase().startsWith("zh") ? "zh-CN" : "en";
  }
  return "zh-CN";
}

function normalizeLocale(value: string | undefined): PluginLocale {
  return typeof value === "string" && value.toLowerCase().startsWith("zh") ? "zh-CN" : "en";
}

function setLocale(next: PluginLocale): void {
  if (next === current) return;
  current = next;
  for (const fn of listeners) fn();
}

export function currentLocale(): PluginLocale {
  return current;
}

export function onLocaleChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function bindLocale(ctx: Context): void {
  const loc = (ctx as { locale?: { current?: string; onChange?: (fn: (next: string) => void) => () => void } }).locale;
  if (!loc) return;
  if (typeof loc.current === "string") setLocale(normalizeLocale(loc.current));
  loc.onChange?.((next) => setLocale(normalizeLocale(next)));
}
