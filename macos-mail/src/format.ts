export function formatRelativeTime(epochSec: number, isZh: boolean, nowMs = Date.now()): string {
  if (!epochSec || !Number.isFinite(epochSec)) return "—";
  const diffSec = Math.max(0, Math.floor(nowMs / 1000) - epochSec);
  if (diffSec < 60) return isZh ? "刚刚" : "Just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return isZh ? `${diffMin}分钟前` : `${diffMin}m`;
  const diffHour = Math.floor(diffMin / 60);
  const date = new Date(epochSec * 1000);
  const now = new Date(nowMs);
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (sameDay) {
    const hh = String(date.getHours()).padStart(2, "0");
    const mm = String(date.getMinutes()).padStart(2, "0");
    return `${hh}:${mm}`;
  }
  if (diffHour < 48) return isZh ? "昨天" : "Yesterday";
  const mo = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  return `${mo}-${dd}`;
}

export function formatClock(epochSec: number | null): string {
  if (!epochSec || !Number.isFinite(epochSec)) return "—";
  const date = new Date(epochSec * 1000);
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  const ss = String(date.getSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

export function formatSenderDisplay(senderName: string, senderAddress: string): string {
  const cleanName = senderName.replace(/^["']|["']$/g, "").trim();
  if (cleanName) return cleanName;
  const cleanAddr = senderAddress.trim();
  if (!cleanAddr) return "Unknown";
  return cleanAddr;
}

export function parseAppleScriptSender(raw: string): { senderName: string; senderAddress: string } {
  const trimmed = raw.trim();
  const match = /^(.*?)<([^>]+)>$/.exec(trimmed);
  if (match) {
    return {
      senderName: match[1].trim().replace(/^["']+|["']+$/g, "").trim(),
      senderAddress: match[2].trim(),
    };
  }
  return { senderName: "", senderAddress: trimmed };
}

export function buildMessageDeepLink(messageIdHeader: string | null): string | null {
  if (!messageIdHeader) return null;
  const stripped = messageIdHeader.trim().replace(/^<+|>+$/g, "");
  if (!stripped) return null;
  return `message://%3C${encodeURIComponent(stripped)}%3E`;
}
