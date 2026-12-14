import type { Locale } from "./locale.ts";

export const PAGE_TITLE = {
  "zh-CN": "2FA 验证码",
  en: "2FA Authenticator",
} as const;

export const WIDGET_LABEL = {
  "zh-CN": "2FA 验证码",
  en: "2FA Codes",
} as const;

export interface CopyDict {
  title: string;
  setupHint: string;
  page: {
    searchPlaceholder: string;
    filterAll: string;
    filterPinned: string;
    addAccount: string;
    lockNow: string;
    settings: string;
    unlockedFor: (dur: string) => string;
    noLockBadge: string;
    maskedToggleOn: string;
    maskedToggleOff: string;
    emptyTitle: string;
    emptyDesc: string;
    emptyAction: string;
    noMatches: string;
    copied: (issuer: string) => string;
    pasted: (issuer: string) => string;
    copyBtn: string;
    pasteBtn: string;
    nextCode: (code: string) => string;
    nextCodeTitle: string;
    stepHotp: string;
    hotpCounter: (counter: number) => string;
    lockedTitle: string;
    lockedDesc: string;
    passcodePlaceholder: string;
    unlockBtn: string;
    biometricBtn: (label: string) => string;
    biometricFailed: string;
    wrongPasscode: string;
    cooldownHint: (sec: number) => string;
    quickImportTitle: string;
    quickImportIssuerPlaceholder: string;
    quickImportAccountPlaceholder: string;
    quickImportPlaceholder: string;
    quickImportHint: string;
    importSubmit: string;
    cancel: string;
    importedSummary: (added: number, skipped: number) => string;
    editBtn: string;
    editAccountTitle: string;
    editSaved: string;
    editDeleted: string;
    vaultErrorTitle: string;
    vaultErrorHint: string;
    retryVaultBtn: string;
    retryingVaultBtn: string;
  };
  widget: {
    lockedTitle: string;
    lockedHint: string;
    emptyTitle: string;
    emptyHint: string;
    openPage: string;
    copiedShort: string;
    actionHint: string;
    scrollHint: string;
  };
  bar: {
    locked: string;
    empty: string;
  };
  settings: {
    saved: string;
    securityTitle: string;
    securityDesc: string;
    lockEnabled: string;
    lockEnabledDesc: string;
    passcodeSetStatus: string;
    passcodeUnsetStatus: string;
    currentPasscode: string;
    newPasscode: string;
    confirmPasscode: string;
    setPasscodeBtn: string;
    changePasscodeBtn: string;
    removePasscodeBtn: string;
    passcodeTooShort: string;
    passcodeMismatch: string;
    passcodeSaved: string;
    passcodeRemoved: string;
    unlockRequiredFirst: string;
    timeoutLabel: string;
    timeoutOption: (min: number) => string;
    lockSliding: string;
    lockSlidingDesc: string;
    lockOnSystemLock: string;
    lockOnSystemLockDesc: string;
    displayTitle: string;
    privacyMask: string;
    privacyMaskDesc: string;
    clickAction: string;
    clickCopy: string;
    clickPaste: string;
    collapseAfterAction: string;
    collapseAfterActionDesc: string;
    showNextCodeSec: string;
    barEnabled: string;
    barEnabledDesc: string;
    barPinned: string;
    barPinnedAuto: string;
    addTitle: string;
    tabManual: string;
    tabImport: string;
    issuerLabel: string;
    issuerPlaceholder: string;
    accountLabel: string;
    accountPlaceholder: string;
    secretLabel: string;
    secretPlaceholder: string;
    typeLabel: string;
    algorithmLabel: string;
    digitsLabel: string;
    periodLabel: string;
    tagsLabel: string;
    tagsPlaceholder: string;
    livePreview: string;
    invalidSecret: string;
    addBtn: string;
    addedOk: string;
    importPlaceholder: string;
    importFormatsHint: string;
    importBtn: string;
    qrDropBtn: string;
    qrUnsupported: string;
    qrNoCode: string;
    qrFound: (count: number) => string;
    accountsTitle: (count: number) => string;
    noAccounts: string;
    pin: string;
    unpin: string;
    edit: string;
    save: string;
    cancel: string;
    delete: string;
    confirmDelete: string;
    moveUp: string;
    moveDown: string;
    backupTitle: string;
    backupDesc: string;
    backupPassphrase: string;
    exportCopyBtn: string;
    exportDownloadBtn: string;
    exportSuccess: (count: number) => string;
    restorePlaceholder: string;
    restoreFileBtn: string;
    restoreBtn: string;
    restoreSuccess: (added: number, skipped: number) => string;
    privacyNote: string;
  };
  search: {
    lockedTitle: string;
    lockedSubtitle: string;
    copiedMsg: (issuer: string, code: string) => string;
    pastedMsg: (issuer: string, code: string) => string;
    hotpTag: string;
  };
  clipboard: {
    importLabel: { zh: string; en: string };
    lockedMsg: string;
    importedMsg: (added: number, skipped: number) => string;
    nothingFound: string;
  };
}

const ZH: CopyDict = {
  title: "2FA 验证码",
  setupHint: "添加一个 2FA 账号密钥",
  page: {
    searchPlaceholder: "搜索服务名、账号或标签…",
    filterAll: "全部",
    filterPinned: "置顶",
    addAccount: "导入",
    lockNow: "锁定",
    settings: "设置",
    unlockedFor: (dur) => `已解锁 · 剩 ${dur}`,
    noLockBadge: "未设锁",
    maskedToggleOn: "隐藏验证码",
    maskedToggleOff: "显示验证码",
    emptyTitle: "还没有 2FA 验证码",
    emptyDesc: "支持 otpauth://、Google 迁移码、Aegis / 2FAS / Bitwarden JSON 或手动输入 Base32 密钥，全部纯离线加密保存在系统钥匙串。",
    emptyAction: "添加第一个账号",
    noMatches: "没有匹配的账号",
    copied: (issuer) => `已复制 ${issuer} 验证码`,
    pasted: (issuer) => `已粘贴 ${issuer} 验证码`,
    copyBtn: "复制",
    pasteBtn: "粘贴",
    nextCode: (code) => `下期 ${code}`,
    nextCodeTitle: "点击复制下一周期验证码",
    stepHotp: "+1 生成",
    hotpCounter: (counter) => `计数 #${counter}`,
    lockedTitle: "2FA 保险库已锁定",
    lockedDesc: "验证口令后查看验证码，超时或系统锁屏将自动隐藏。",
    passcodePlaceholder: "输入解锁口令",
    unlockBtn: "解锁",
    biometricBtn: (label) => `使用 ${label} 解锁`,
    biometricFailed: "验证未通过，请重试或输入解锁口令",
    wrongPasscode: "口令不正确，请重试",
    cooldownHint: (sec) => `尝试次数过多，请 ${sec} 秒后再试`,
    quickImportTitle: "快速导入 / 添加 2FA",
    quickImportIssuerPlaceholder: "服务名（可选，如 GitHub）",
    quickImportAccountPlaceholder: "账号 / 备注（可选）",
    quickImportPlaceholder: "粘贴 Base32 密钥、otpauth://、Google 迁移码或导出 JSON（支持多行）",
    quickImportHint: "所有密钥仅保存在本机加密保险库中，绝不联网上传。",
    importSubmit: "立即导入",
    cancel: "取消",
    importedSummary: (added, skipped) =>
      skipped > 0 ? `成功导入 ${added} 个，跳过 ${skipped} 个重复项` : `成功导入 ${added} 个账号`,
    editBtn: "编辑备注",
    editAccountTitle: "编辑账号与备注",
    editSaved: "已保存修改",
    editDeleted: "已删除账号",
    vaultErrorTitle: "密钥保险库暂时不可用",
    vaultErrorHint: "若系统弹出钥匙串授权框，请输入登录密码并点击左侧「始终允许」（请勿直接按回车），随后点击下方重试即可恢复。",
    retryVaultBtn: "重试连接钥匙串",
    retryingVaultBtn: "正在重试…",
  },
  widget: {
    lockedTitle: "2FA 已锁定",
    lockedHint: "点击前往解锁查看",
    emptyTitle: "暂无 2FA 账号",
    emptyHint: "点击添加验证码",
    openPage: "打开 2FA",
    copiedShort: "已复制",
    actionHint: "单击复制验证码，双击打开 2FA",
    scrollHint: "滚轮上下切换账号",
  },
  bar: {
    locked: "2FA 已锁",
    empty: "2FA",
  },
  settings: {
    saved: "已保存",
    securityTitle: "安全与访问锁",
    securityDesc: "开启后，在宿主进程侧强制拦截所有验证码生成与读取；超时或系统锁屏后自动隐藏验证码。",
    lockEnabled: "启用访问锁",
    lockEnabledDesc: "锁定状态下验证码不会传到界面或统一搜索",
    passcodeSetStatus: "已设置解锁口令（scrypt 哈希存系统钥匙串）",
    passcodeUnsetStatus: "尚未设置解锁口令",
    currentPasscode: "当前口令",
    newPasscode: "新口令（至少 4 位）",
    confirmPasscode: "确认新口令",
    setPasscodeBtn: "设置口令并开启锁定",
    changePasscodeBtn: "更新口令",
    removePasscodeBtn: "移除口令并关闭锁定",
    passcodeTooShort: "口令长度至少 4 位",
    passcodeMismatch: "两次输入的口令不一致",
    passcodeSaved: "解锁口令已更新",
    passcodeRemoved: "已移除解锁口令",
    unlockRequiredFirst: "请先在岛页面或下方解锁后，再修改安全与账号配置",
    timeoutLabel: "单次验证有效时长",
    timeoutOption: (min) => `${min} 分钟`,
    lockSliding: "活跃操作自动续期",
    lockSlidingDesc: "每次复制或粘贴验证码后重新计算过期时间",
    lockOnSystemLock: "系统锁屏 / 休眠时立即锁定",
    lockOnSystemLockDesc: "监听系统锁屏和睡眠唤醒事件自动上锁",
    displayTitle: "显示与交互",
    privacyMask: "防窥遮罩模式",
    privacyMaskDesc: "默认以圆点隐藏数字，点击卡片直接复制或悬停查看",
    clickAction: "点击卡片默认动作",
    clickCopy: "复制到剪贴板",
    clickPaste: "直接粘贴到当前窗口",
    collapseAfterAction: "复制 / 粘贴后自动收起岛",
    collapseAfterActionDesc: "获取验证码后顺手收起灵动岛，减少干扰",
    showNextCodeSec: "临期显示下一周期验证码（秒）",
    barEnabled: "在收起条显示常用账号（默认关闭）",
    barEnabledDesc: "开启后在收起条显示单个钉选账号，锁定状态下自动隐藏为“已锁”",
    barPinned: "收起条钉选账号",
    barPinnedAuto: "自动选第一个置顶账号",
    addTitle: "添加与导入账号",
    tabManual: "手动添加",
    tabImport: "批量导入 / 迁移",
    issuerLabel: "服务名称",
    issuerPlaceholder: "例如 GitHub、Cloudflare、Google",
    accountLabel: "账号 / 备注",
    accountPlaceholder: "例如 name@example.com",
    secretLabel: "Base32 密钥",
    secretPlaceholder: "例如 JBSW Y3DP EHPK 3PXP",
    typeLabel: "类型",
    algorithmLabel: "算法",
    digitsLabel: "位数",
    periodLabel: "周期（秒）",
    tagsLabel: "标签（逗号分隔）",
    tagsPlaceholder: "工作, 云服务",
    livePreview: "实时预览",
    invalidSecret: "密钥格式无效（需合法 Base32 字符）",
    addBtn: "添加账号",
    addedOk: "已加密保存至保险库",
    importPlaceholder: "支持：\n• otpauth://totp/...（可多行）\n• Google Authenticator 导出 otpauth-migration://...\n• Aegis / 2FAS / Bitwarden 导出的 JSON",
    importFormatsHint: "导入完成后会自动按服务名+账号+密钥去重；所有密钥仅存于本地 AES-256-GCM 加密保险库。",
    importBtn: "解析并导入",
    qrDropBtn: "选择二维码图片识别",
    qrUnsupported: "当前 WebView 环境不支持原生二维码识别，请使用链接或 JSON 导入",
    qrNoCode: "未在图片中识别到有效二维码",
    qrFound: (count) => `识别到 ${count} 条二维码内容，已填入导入框`,
    accountsTitle: (count) => `已保存账号（${count}）`,
    noAccounts: "还没有保存任何 2FA 账号。",
    pin: "置顶",
    unpin: "取消置顶",
    edit: "编辑",
    save: "保存",
    cancel: "取消",
    delete: "删除",
    confirmDelete: "确认删除",
    moveUp: "上移",
    moveDown: "下移",
    backupTitle: "加密备份与恢复",
    backupDesc: "使用独立口令（scrypt + AES-256-GCM）导出加密备份文件，方便跨设备迁移；绝不导出明文密钥文件。",
    backupPassphrase: "备份加密口令（至少 4 位）",
    exportCopyBtn: "复制加密备份 JSON",
    exportDownloadBtn: "下载加密备份文件",
    exportSuccess: (count) => `已加密导出 ${count} 个账号`,
    restorePlaceholder: "粘贴 .fuyu-2fa.json 加密备份内容，或点击下方选择文件",
    restoreFileBtn: "选择备份文件",
    restoreBtn: "解密并恢复",
    restoreSuccess: (added, skipped) => `恢复完成：新增 ${added} 个，跳过 ${skipped} 个已有账号`,
    privacyNote: "纯离线运行，零网络请求，不向 AI/MCP 暴露任何验证码；主密钥受操作系统钥匙串保护。",
  },
  search: {
    lockedTitle: "2FA 验证码已锁定",
    lockedSubtitle: "回车打开 2FA 页面解锁查看",
    copiedMsg: (issuer, code) => `已复制 ${issuer}：${code}`,
    pastedMsg: (issuer, code) => `已粘贴 ${issuer}：${code}`,
    hotpTag: "计数型 HOTP",
  },
  clipboard: {
    importLabel: { zh: "导入到 2FA 验证码", en: "Import into 2FA Authenticator" },
    lockedMsg: "2FA 保险库已锁定，请先解锁后再导入",
    importedMsg: (added, skipped) =>
      skipped > 0 ? `已导入 ${added} 个 2FA 账号（跳过 ${skipped} 个重复）` : `已导入 ${added} 个 2FA 账号`,
    nothingFound: "未解析到有效的 2FA 密钥",
  },
};

const EN: CopyDict = {
  title: "2FA Authenticator",
  setupHint: "Add a 2FA secret key",
  page: {
    searchPlaceholder: "Search issuer, account, or tag…",
    filterAll: "All",
    filterPinned: "Pinned",
    addAccount: "Import",
    lockNow: "Lock",
    settings: "Settings",
    unlockedFor: (dur) => `Unlocked · ${dur} left`,
    noLockBadge: "Unlocked",
    maskedToggleOn: "Mask codes",
    maskedToggleOff: "Show codes",
    emptyTitle: "No 2FA accounts yet",
    emptyDesc: "Import otpauth:// URIs, Google migration links, Aegis/2FAS/Bitwarden JSON, or enter a Base32 key. Stored 100% offline with OS keychain encryption.",
    emptyAction: "Add first account",
    noMatches: "No matching accounts",
    copied: (issuer) => `Copied ${issuer} code`,
    pasted: (issuer) => `Pasted ${issuer} code`,
    copyBtn: "Copy",
    pasteBtn: "Paste",
    nextCode: (code) => `Next ${code}`,
    nextCodeTitle: "Click to copy the next period's code",
    stepHotp: "+1 Next",
    hotpCounter: (counter) => `Counter #${counter}`,
    lockedTitle: "2FA Vault Locked",
    lockedDesc: "Enter your passcode to view codes. Codes hide automatically on timeout or screen lock.",
    passcodePlaceholder: "Enter passcode",
    unlockBtn: "Unlock",
    biometricBtn: (label) => `Unlock with ${label}`,
    biometricFailed: "Authentication failed. Try again or enter your passcode.",
    wrongPasscode: "Incorrect passcode",
    cooldownHint: (sec) => `Too many attempts. Try again in ${sec}s`,
    quickImportTitle: "Quick Import / Add 2FA",
    quickImportIssuerPlaceholder: "Issuer (optional, e.g. GitHub)",
    quickImportAccountPlaceholder: "Account / Remark (optional)",
    quickImportPlaceholder: "Paste Base32 key, otpauth://, Google migration URI, or export JSON",
    quickImportHint: "All secrets stay encrypted locally and are never uploaded.",
    importSubmit: "Import",
    cancel: "Cancel",
    importedSummary: (added, skipped) =>
      skipped > 0 ? `Imported ${added}, skipped ${skipped} duplicates` : `Imported ${added} account(s)`,
    editBtn: "Edit",
    editAccountTitle: "Edit Account & Remark",
    editSaved: "Changes saved",
    editDeleted: "Account deleted",
    vaultErrorTitle: "Secret Vault Temporarily Unavailable",
    vaultErrorHint: "If macOS prompts for Keychain access, enter your login password and click 'Always Allow' (avoid pressing Return), then click Retry below.",
    retryVaultBtn: "Retry Keychain",
    retryingVaultBtn: "Retrying…",
  },
  widget: {
    lockedTitle: "2FA Locked",
    lockedHint: "Click to unlock",
    emptyTitle: "No 2FA codes",
    emptyHint: "Click to add",
    openPage: "Open 2FA",
    copiedShort: "Copied",
    actionHint: "Click to copy the code, double-click to open 2FA",
    scrollHint: "Scroll to switch accounts",
  },
  bar: {
    locked: "2FA Locked",
    empty: "2FA",
  },
  settings: {
    saved: "Saved",
    securityTitle: "Security & Access Lock",
    securityDesc: "Enforces a host-side lock gate so no OTP codes are generated or sent to UI/search while locked or after timeout.",
    lockEnabled: "Enable vault lock",
    lockEnabledDesc: "Require passcode before viewing or copying codes",
    passcodeSetStatus: "Passcode configured (scrypt hash stored in OS keychain)",
    passcodeUnsetStatus: "No passcode set yet",
    currentPasscode: "Current passcode",
    newPasscode: "New passcode (min 4 chars)",
    confirmPasscode: "Confirm new passcode",
    setPasscodeBtn: "Set passcode & enable lock",
    changePasscodeBtn: "Update passcode",
    removePasscodeBtn: "Remove passcode & disable lock",
    passcodeTooShort: "Passcode must be at least 4 characters",
    passcodeMismatch: "Passcodes do not match",
    passcodeSaved: "Passcode updated",
    passcodeRemoved: "Passcode removed",
    unlockRequiredFirst: "Unlock the vault first before changing security settings or accounts",
    timeoutLabel: "Unlock session duration",
    timeoutOption: (min) => `${min} min`,
    lockSliding: "Extend timeout on activity",
    lockSlidingDesc: "Reset expiration timer each time you copy or paste a code",
    lockOnSystemLock: "Lock immediately on screen lock / sleep",
    lockOnSystemLockDesc: "Auto-lock when macOS/Windows locks or sleeps",
    displayTitle: "Display & Interaction",
    privacyMask: "Privacy mask mode",
    privacyMaskDesc: "Hide digits with dots by default; click card to copy or hover to reveal",
    clickAction: "Default card click action",
    clickCopy: "Copy to clipboard",
    clickPaste: "Paste into active window",
    collapseAfterAction: "Collapse island after copy / paste",
    collapseAfterActionDesc: "Automatically tuck the island away after grabbing a code",
    showNextCodeSec: "Show next code preview within (sec)",
    barEnabled: "Show pinned code in collapsed bar (off by default)",
    barEnabledDesc: "Shows one pinned account in the collapsed bar; automatically hides when locked",
    barPinned: "Collapsed bar pinned account",
    barPinnedAuto: "First pinned account",
    addTitle: "Add & Import Accounts",
    tabManual: "Manual Entry",
    tabImport: "Batch Import / Migrate",
    issuerLabel: "Issuer",
    issuerPlaceholder: "e.g. GitHub, Cloudflare, Google",
    accountLabel: "Account / Label",
    accountPlaceholder: "e.g. name@example.com",
    secretLabel: "Base32 Secret",
    secretPlaceholder: "e.g. JBSW Y3DP EHPK 3PXP",
    typeLabel: "Type",
    algorithmLabel: "Algorithm",
    digitsLabel: "Digits",
    periodLabel: "Period (s)",
    tagsLabel: "Tags (comma-separated)",
    tagsPlaceholder: "Work, Cloud",
    livePreview: "Live preview",
    invalidSecret: "Invalid Base32 secret",
    addBtn: "Add Account",
    addedOk: "Encrypted & saved to vault",
    importPlaceholder: "Supports:\n• otpauth://totp/... (multi-line)\n• Google Authenticator otpauth-migration://...\n• Aegis / 2FAS / Bitwarden JSON exports",
    importFormatsHint: "Duplicates are skipped automatically; all secrets stay in your local AES-256-GCM vault.",
    importBtn: "Parse & Import",
    qrDropBtn: "Scan QR Code Image",
    qrUnsupported: "Native QR image scanning is unavailable in this WebView; paste URI or JSON instead",
    qrNoCode: "No QR code detected in the selected image",
    qrFound: (count) => `Detected ${count} QR payload(s) and filled the import box`,
    accountsTitle: (count) => `Saved Accounts (${count})`,
    noAccounts: "No 2FA accounts saved yet.",
    pin: "Pin",
    unpin: "Unpin",
    edit: "Edit",
    save: "Save",
    cancel: "Cancel",
    delete: "Delete",
    confirmDelete: "Confirm",
    moveUp: "Up",
    moveDown: "Down",
    backupTitle: "Encrypted Backup & Restore",
    backupDesc: "Export a passphrase-encrypted (.fuyu-2fa.json) bundle using scrypt + AES-256-GCM. Plaintext secrets are never exported.",
    backupPassphrase: "Backup passphrase (min 4 chars)",
    exportCopyBtn: "Copy Encrypted JSON",
    exportDownloadBtn: "Download Backup File",
    exportSuccess: (count) => `Encrypted ${count} account(s)`,
    restorePlaceholder: "Paste .fuyu-2fa.json content or choose a backup file",
    restoreFileBtn: "Choose Backup File",
    restoreBtn: "Decrypt & Restore",
    restoreSuccess: (added, skipped) => `Restored: ${added} added, ${skipped} skipped`,
    privacyNote: "100% offline, zero network access, never exposed to AI/MCP tools; master key protected by OS keychain.",
  },
  search: {
    lockedTitle: "2FA Authenticator Locked",
    lockedSubtitle: "Press Enter to open and unlock",
    copiedMsg: (issuer, code) => `Copied ${issuer}: ${code}`,
    pastedMsg: (issuer, code) => `Pasted ${issuer}: ${code}`,
    hotpTag: "HOTP counter",
  },
  clipboard: {
    importLabel: { zh: "导入到 2FA 验证码", en: "Import into 2FA Authenticator" },
    lockedMsg: "2FA vault is locked. Unlock it first to import.",
    importedMsg: (added, skipped) =>
      skipped > 0 ? `Imported ${added} 2FA account(s) (${skipped} skipped)` : `Imported ${added} 2FA account(s)`,
    nothingFound: "No valid 2FA secret found in clipboard text",
  },
};

export function textFor(locale: Locale): CopyDict {
  return locale === "en" ? EN : ZH;
}
