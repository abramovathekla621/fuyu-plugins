/// <reference types="node" />
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  DEFAULT_CONFIG,
  type MailBarStyle,
  type MailPluginConfig,
  type MailSourceMode,
} from "./protocol.ts";

const CONFIG_FILE = "config.json";

const VALID_MODES = new Set<MailSourceMode>(["auto", "sqlite", "applescript"]);
const VALID_BAR_STYLES = new Set<MailBarStyle>(["when_unread", "always", "hidden"]);

export function normalizeConfig(patch: unknown, base: MailPluginConfig = DEFAULT_CONFIG): MailPluginConfig {
  const input = patch && typeof patch === "object" ? (patch as Record<string, unknown>) : {};

  let pollIntervalSec = base.pollIntervalSec;
  if (typeof input.pollIntervalSec === "number" && Number.isFinite(input.pollIntervalSec)) {
    const rounded = Math.round(input.pollIntervalSec);
    pollIntervalSec = rounded <= 0 ? 0 : Math.min(600, Math.max(5, rounded));
  }

  const sourceMode =
    typeof input.sourceMode === "string" && VALID_MODES.has(input.sourceMode as MailSourceMode)
      ? (input.sourceMode as MailSourceMode)
      : base.sourceMode;

  const notifyNewMail =
    typeof input.notifyNewMail === "boolean" ? input.notifyNewMail : base.notifyNewMail;

  let notifyDurationSec = base.notifyDurationSec;
  if (typeof input.notifyDurationSec === "number" && Number.isFinite(input.notifyDurationSec)) {
    notifyDurationSec = Math.min(30, Math.max(3, Math.round(input.notifyDurationSec)));
  }

  const barStyle =
    typeof input.barStyle === "string" && VALID_BAR_STYLES.has(input.barStyle as MailBarStyle)
      ? (input.barStyle as MailBarStyle)
      : base.barStyle;

  let maxMessages = base.maxMessages;
  if (typeof input.maxMessages === "number" && Number.isFinite(input.maxMessages)) {
    maxMessages = Math.min(100, Math.max(5, Math.round(input.maxMessages)));
  }

  let mutedAccountIds = base.mutedAccountIds;
  if (Array.isArray(input.mutedAccountIds)) {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const id of input.mutedAccountIds) {
      if (typeof id !== "string") continue;
      const trimmed = id.trim();
      if (!trimmed || seen.has(trimmed)) continue;
      seen.add(trimmed);
      list.push(trimmed);
    }
    mutedAccountIds = list;
  }

  return {
    pollIntervalSec,
    sourceMode,
    notifyNewMail,
    notifyDurationSec,
    barStyle,
    maxMessages,
    mutedAccountIds,
  };
}

export function loadConfig(dataDir: string): MailPluginConfig {
  try {
    const raw = readFileSync(join(dataDir, CONFIG_FILE), "utf8");
    return normalizeConfig(JSON.parse(raw), DEFAULT_CONFIG);
  } catch {
    return { ...DEFAULT_CONFIG, mutedAccountIds: [] };
  }
}

export function saveConfig(dataDir: string, config: MailPluginConfig): void {
  const filePath = join(dataDir, CONFIG_FILE);
  const tmpPath = `${filePath}.tmp.${process.pid}`;
  try {
    mkdirSync(dirname(filePath), { recursive: true });
    writeFileSync(tmpPath, `${JSON.stringify(config, null, 2)}\n`, "utf8");
    renameSync(tmpPath, filePath);
  } catch {
    try {
      unlinkSync(tmpPath);
    } catch {
      // Non-fatal
    }
  }
}
