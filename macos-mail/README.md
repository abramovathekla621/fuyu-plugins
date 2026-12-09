# Mac 邮件（Apple Mail）

基于 [浮屿 (Fuyu)](https://github.com/TixXin/fuyu) 插件平台 v3 开发的 macOS 系统「邮件（Mail.app）」桥接插件。

无需在浮屿里重复配置十几个邮箱的 IMAP/授权码，自动接管你在 macOS Mail.app 中已经登录的**全部邮箱账号收件箱**，实现新邮件灵动岛横幅提醒、未读列表查看、一键打开原邮件、一键标为已读以及首页自定义面板小组件。

## 主要功能

- **零账号配置，覆盖全部邮箱**：自动发现 macOS「邮件」App 里所有已配置账号的 `INBOX`（自动排除垃圾邮件、广告邮件、废纸篓、草稿、已发送），可在设置中按账号勾选静音。
- **双引擎毫秒级读取**：
  1. **SQLite 极速直读（默认优先）**：只读访问 `~/Library/Mail/V*/MailData/Envelope Index`（配合 `-wal` 文件指纹，空闲检查 < 1ms），并从 `~/Library/Accounts/Accounts4.sqlite` 读取邮箱友好名称，自带正文摘要和 `message://` 精准深链；即使 Mail.app 未打开也能监控。
  2. **AppleScript 自动回退**：当 Fuyu 未授予「完全磁盘访问权限」时自动无缝切换为 AppleScript 查询运行中的 Mail.app。
- **浮屿原生灵动岛通知（`messages/v1`）**：
  - 首次启动记录当前未读基线，不刷屏历史旧邮件；
  - 之后有新邮件到达立即弹出灵动岛横幅（多封批量到达自动合并防打扰），带「打开邮件」与「标为已读」快捷按钮。
- **全场景浮屿插槽**：收起条未读徽章（`island.collapsed/v1`）、展开态多账号未读收件箱页（`island.page/v1`）、首页原生无嵌套风格小组件（`island.widget/v1`，支持 `bar`/`s`/`m`/`l`/`w`）及设置页（`settings.section/v1`）。

## 读取、写入与联网说明

- **本机读取（纯只读，绝不读取任何密码或密钥）**：
  - `~/Library/Mail/V*/MailData/Envelope Index`（收件箱未读邮件头与摘要）
  - `~/Library/Accounts/Accounts4.sqlite`（仅读邮箱显示名映射）
- **本机程序调用**：
  - `/usr/bin/open`（通过 `message://` 深链唤起 Mail.app 打开指定邮件）
  - `/usr/bin/pgrep` 与 `/usr/bin/osascript`（AppleScript 回退查询与「标为已读」动作，全部采用参数数组传递，无 shell 拼接）
- **本机写入（仅限插件数据目录 `ctx.dataDir`）**：
  - `config.json`（插件偏好与静音账号列表）
- **联网域名**：**无（0 联网，100% 纯本地运行）**。

## 权限说明（安装后必看）

1. **浮屿信任**：安装插件后，在浮屿「设置 → 插件 → Mac 邮件」中点击 **信任（Trust）**，解除受限沙箱。
2. **macOS 隐私权限（二选一，推荐方式 A）**：
   - **方式 A（推荐，SQLite 极速直读）**：打开 macOS「系统设置 → 隐私与安全性 → **完全磁盘访问权限**」，勾选 `Fuyu` 并重启浮屿。
   - **方式 B（AppleScript 桥接）**：保持 Mail.app 在后台运行，首次提示时允许 `Fuyu` 在「自动化」中控制「邮件」。
