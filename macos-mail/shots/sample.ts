import type { SampleDemo, ShotsSample } from "fuyu-plugin";
import {
  DEFAULT_CONFIG,
  METHODS,
  TOPICS,
  type MailItem,
  type MailPluginConfig,
  type MailPluginState,
} from "../src/protocol.ts";

const NOW = new Date("2026-12-08T09:40:00+08:00").getTime();
const NOW_SEC = Math.floor(NOW / 1000);

let config: MailPluginConfig = { ...DEFAULT_CONFIG };
let items: MailItem[] = [
  {
    uid: "mail:101",
    rowId: 101,
    messageIdHeader: "msg-101@example.com",
    accountId: "acc-work",
    accountName: "工作邮箱",
    senderName: "运维告警平台",
    senderAddress: "alerts@ops.example.com",
    subject: "【巡检确认】南京节点合规核查工单已更新",
    summary: "工单 2612080012 已附最新检查清单，请在今日 14:00 前完成核验回单。",
    receivedAt: NOW_SEC - 180,
    flagged: false,
  },
  {
    uid: "mail:102",
    rowId: 102,
    messageIdHeader: "msg-102@example.com",
    accountId: "acc-gmail",
    accountName: "Gmail",
    senderName: "GitHub",
    senderAddress: "notifications@github.com",
    subject: "[TixXin/Fuyu] Release v0.3.16 notes published",
    summary: "Third-party panel widgets and plugin security refinements are now live.",
    receivedAt: NOW_SEC - 1600,
    flagged: false,
  },
  {
    uid: "mail:103",
    rowId: 103,
    messageIdHeader: "msg-103@example.com",
    accountId: "acc-qq",
    accountName: "QQ 邮箱",
    senderName: "招商银行信用卡",
    senderAddress: "service@cmb.example.com",
    subject: "12 月电子账单已生成，请查收",
    summary: "本期账单金额及还款日期详情请点击邮件正文查看。",
    receivedAt: NOW_SEC - 5400,
    flagged: false,
  },
];

let seq = NOW;
function makeState(): MailPluginState {
  seq += 1;
  const muted = new Set(config.mutedAccountIds);
  const visible = items.filter((m) => !muted.has(m.accountId));
  const counts = new Map<string, number>();
  for (const m of items) counts.set(m.accountId, (counts.get(m.accountId) ?? 0) + 1);
  return {
    config,
    backend: "sqlite",
    mailRunning: true,
    unreadTotal: visible.length,
    accounts: [
      { id: "acc-work", name: "工作邮箱", unreadCount: counts.get("acc-work") ?? 0 },
      { id: "acc-gmail", name: "Gmail", unreadCount: counts.get("acc-gmail") ?? 0 },
      { id: "acc-qq", name: "QQ 邮箱", unreadCount: counts.get("acc-qq") ?? 0 },
      { id: "acc-icloud", name: "iCloud", unreadCount: 0 },
    ],
    messages: visible,
    loading: false,
    problem: null,
    checkedAt: NOW_SEC,
    checkDurationMs: 4,
    updatedAt: seq,
  };
}

export default {
  now: NOW,
  host: {
    calls: {
      [METHODS.getState]: () => makeState(),
      [METHODS.refresh]: (_params: unknown, demo: SampleDemo) => {
        const next = makeState();
        demo.publish(TOPICS.state, next);
        return next;
      },
      [METHODS.openMessage]: () => ({ ok: true }),
      [METHODS.openMailApp]: () => ({ ok: true }),
      [METHODS.markRead]: (params: unknown, demo: SampleDemo) => {
        const uid =
          params && typeof params === "object" && typeof (params as { uid?: unknown }).uid === "string"
            ? (params as { uid: string }).uid
            : "";
        items = items.filter((m) => m.uid !== uid);
        const next = makeState();
        demo.publish(TOPICS.state, next);
        return next;
      },
      [METHODS.sendTestNotice]: () => ({ shown: true }),
      [METHODS.updateConfig]: (params: unknown, demo: SampleDemo) => {
        if (params && typeof params === "object") {
          config = { ...config, ...(params as Partial<MailPluginConfig>) };
        }
        const next = makeState();
        demo.publish(TOPICS.state, next);
        return next;
      },
    },
  },
} satisfies ShotsSample;
