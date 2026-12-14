# 2FA 验证码（@abramovathekla621/authenticator）

纯离线、零网络请求的 Fuyu v3 两步验证（2FA / OTP）插件，支持 TOTP、HOTP 与 Steam Guard，采用系统钥匙串信封加密与宿主侧强制访问锁。

> **支持平台**：仅限 `macOS`（`fuyu.platforms: ["macos"]`，Windows 环境未测试）。

## 核心特性

- **多协议纯离线计算**：基于 Node.js 内置 `node:crypto`，完整实现 RFC 6238 TOTP（`SHA1` / `SHA256` / `SHA512`，6/7/8 位，自定义周期）、RFC 4226 HOTP（计数器步进）与 Steam Guard 5 位字母数字动态码。
- **操作系统钥匙串信封加密**：
  - 所有 2FA 密钥不以明文落盘，也不存入明文 `config.json`。
  - 通过 Fuyu `secrets/v1` 在 macOS 系统钥匙串中仅保存 2 条凭据（随机 256-bit `vault-key` 主密钥与 `scrypt` 派生 `lock-hash`），用 `AES-256-GCM` 加密保存全部账号密钥至本机 `secrets.vault.json`（突破 32 条密钥上限，支持无限账号）。
  - 原始 Base32 密钥永不离开插件宿主进程。
- **宿主侧访问锁与超时自动隐藏**：
  - 支持设置解锁口令（`scrypt` + `timingSafeEqual`），单次解锁有效时长可选 `1 / 5 / 15（默认）/ 30 / 60 分钟`，支持「活跃操作自动续期」或「固定时长过期」。
  - 通过 `system-context/v1` 监听系统锁屏与休眠事件，锁屏后立即自动上锁隐藏验证码。
  - 连续 5 次输入错误口令自动触发 30 秒防爆破冷却；支持菜单栏 / 右键命令一键立即锁定。
  - 锁定状态下宿主进程不计算、不向界面或统一搜索发送任何验证码。
  - 开启访问锁且宿主 `biometrics/v1` 服务可用时，每次进入已锁定的岛上 2FA 页面会自动唤起一次 Touch ID。取消后可点击指纹按钮重试，也可以输入插件解锁口令。首页小组件和设置页不会自动发起验证。
- **丰富导入与加密备份**：
  - 单条 / 多行 `otpauth://` 链接
  - Google Authenticator 批量导出 `otpauth-migration://offline?data=...`（内置零依赖 Protobuf 解析）
  - Aegis / 2FAS / Bitwarden 导出的 JSON
  - 手动输入 Base32 密钥（附带实时预览校对）
  - 浏览器原生 `BarcodeDetector` 二维码图片识别（环境支持时自动出现）
  - 支持独立口令加密导出 / 恢复 `.fuyu-2fa.json`（`scrypt + AES-256-GCM`），绝不导出明文密钥文件
- **深度融入 Fuyu 灵动岛**：
  - **岛上 2FA 面板（`island.page/v1`）**：搜索、置顶 / 标签筛选、环形倒计时、临期（≤5 秒）可点击下期验证码预览、防窥遮罩、一键复制或直接粘贴到前台窗口、复制后自动收起岛。
  - **统一搜索直出（`search.sources`）**：在统一搜索中输入服务名或 `2fa` 即时计算并显示实时验证码，回车一键复制或粘贴；锁定状态下自动提示先解锁。
  - **剪贴板识别导入（`clipboard.actions`）**：复制 `otpauth://` 或 Google 迁移链接后，可在剪贴板动作中一键导入。
  - **首页小组件**支持 `s / m / l / w` 四种尺寸。单击复制验证码，双击同一账号直接打开 2FA 页面。锁定或尚无账号时单击就可进入。账号多时可滚轮切换。
  - **收起条**默认关闭，可在设置中手动开启并钉选单个常用账号。
- **隐私与安全边界**：
  - 零第三方运行时依赖，零网络权限（不声明 `fuyu.network`），不执行任何外部进程（无 `child_process`）。
  - 不向 AI / MCP 暴露任何读取验证码的工具。

## 开发与验证

```bash
npm run typecheck
npm run lint
npm test
npx fuyu-plugin check --market --strict
npm run package
```

## License

MIT
