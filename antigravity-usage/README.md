# Antigravity 用量（Antigravity Usage）

基于 [浮屿 (Fuyu)](https://github.com/TixXin/fuyu) 插件平台 v3 开发的纯本地 Antigravity Token 用量看板与 API 等效费用估算插件。

> **支持平台**：仅限 `macOS`（`fuyu.platforms: ["macos"]`，Windows 环境未测试）。

功能逻辑参考并重构自开源项目 [anglee0323/agy-switch](https://github.com/anglee0323/agy-switch) 的本地用量统计与官方定价解析模块，重点解决了原桌面端必须打开主窗口才会刷新用量与价格表的问题：依托浮屿常驻宿主进程与文件指纹增量缓存，实现毫秒级后台自动刷新与实时收起条展示。

## 主要功能

- **真正的后台自动增量刷新**：在浮屿常驻 Node 宿主进程中按配置间隔（默认 60 秒）执行扫描，基于 `.db` 与 `-wal` 的 `mtimeMs + size` 文件指纹缓存，只重读发生变动的活跃对话库，500+ 数据库场景下增量扫描通常仅需数毫秒。
- **每日后台自动同步官方定价页与汇率**：无需打开界面，每小时自动检查 24 小时缓存，到期后后台解析 Google Gemini 与 Anthropic Claude 官方定价页（含内置兜底价表，已适配 Gemini 4 Carbon / Argon / Hydrogen / Neon、Gemini 3.8 Flash、Claude 5.5 等模型），并可选同步 USD → CNY 实时汇率。
- **全场景浮屿界面覆盖**：
  - **收起条（`island.collapsed/v1`）**：实时显示今日等效费用与总 Token，点击直达展开页。
  - **展开看板（`island.page/v1`）**：支持今日 / 昨日 / 3 天 / 7 天 / 30 天切换、等效费用、Token 构成条、缓存命中率、近期响应中位数（首字延迟 + 正文 tok/s）、逐小时/按日时间卡片、分模型用量与费用明细。
  - **自定义面板小组件（`island.widget/v1`）**：支持 `bar`、`s`、`m`、`l` 四种尺寸。
  - **设置分节（`settings.section/v1`）**：支持自定义刷新间隔、收起条样式、货币与汇率、以及添加自定义扫描目录（自动 `realpath` 去重）。
- **只读 MCP 工具（可选）**：当浮屿开启本机接口时，向 AI 代理提供只读工具 `usage_summary` 查询本地用量与费用。

## 读取、写入与联网说明

- **本机读取（纯只读）**：
  - 默认只读扫描 `~/.gemini/antigravity*/conversations/*.db` 与 `~/.gemini/antigravity/token_usage_archive.db`。
  - 如用户在设置中配置了额外扫描目录，只读扫描对应目录下的 `conversations/*.db` 与 `token_usage_archive.db`。
  - 不读取任何 OAuth Token、钥匙串凭据或账号密码，不修改任何 Antigravity 数据库文件。
- **本机写入（仅限插件数据目录 `ctx.dataDir`）**：
  - `config.json`（插件配置）
  - `scan-cache.json`（文件指纹与近 30 天精简统计缓存，不含对话文本，用于重启秒开）
  - `pricing-cache.json`（每日官方定价表缓存）
  - `exchange-rate-cache.json`（每日汇率缓存）
- **联网域名（仅同步公开价格与汇率，绝不上传对话内容或凭据）**：
  - `aistudio.google.com`（Google Gemini 官方公开定价文档）
  - `platform.claude.com`（Anthropic Claude 官方公开定价文档）
  - `open.er-api.com`（USD → CNY 公开汇率接口，可在设置中关闭）

> **关于手动安装 `.fuyu` 的受限模式**：手动安装的 `.fuyu` 插件在用户信任前运行在浮屿受限进程中，无法访问 `~/.gemini`。请在浮屿「设置 → 插件」中点击信任该插件，即可正常扫描本机数据库。

## 开发与验证

```sh
npm install
npm run typecheck
npm run lint
npm test
npm run check
npm run package
```

开发热重载（需本机运行浮屿）：

```sh
npm run dev
```

## 致谢与许可说明

- 本地 Antigravity SQLite / Protobuf 数据结构解析与官方定价页解析规则参考自 [anglee0323/agy-switch](https://github.com/anglee0323/agy-switch)（CC BY-NC-SA 4.0），本插件全部以 TypeScript 为浮屿 v3 插件平台重新设计与实现。
- 若涉及商业分发，请注意上游参考项目的非商业条款约束。
