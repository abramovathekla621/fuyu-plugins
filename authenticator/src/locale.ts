import type { Context } from "fuyu-plugin";

export type Locale = "zh-CN" | "en";

type Listener = () => void;

interface OptionalLocale {
  locale?: {
    current?: string | (() => string);
    onChange?: (cb: (next: string) => void) => () => void;
  };
}

let activeLocale: Locale = "zh-CN";
const listeners = new Set<Listener>();

function normalize(raw: string | undefined | null): Locale {
  if (typeof raw === "string" && raw.toLowerCase().startsWith("en")) return "en";
  return "zh-CN";
}

function setLocale(next: Locale): void {
  if (next === activeLocale) return;
  activeLocale = next;
  for (const listener of listeners) listener();
}

export function currentLocale(): Locale {
  return activeLocale;
}

export function onLocaleChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function bindLocale(ctx: Context): void {
  const holder = (ctx as unknown as OptionalLocale).locale;
  if (!holder) return;
  if (typeof holder.current === "string") {
    setLocale(normalize(holder.current));
  } else if (typeof holder.current === "function") {
    setLocale(normalize(holder.current()));
  }
  if (typeof holder.onChange === "function") {
    const off = holder.onChange((next) => {
      setLocale(normalize(next));
    });
    if (typeof off === "function") {
      ctx.effect(() => off);
    }
  }
}
