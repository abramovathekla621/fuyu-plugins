# 加密行情（Crypto）

基于 [浮屿 (Fuyu)](https://github.com/TixXin/fuyu) 插件平台 v3 开发的加密币实时行情与灵动岛提醒插件。界面排版与交互参考浮屿官方「自选股」插件，针对加密币 7×24 全天候交易与小币种监控进行了深度定制。

> **支持平台**：仅限 `macOS`（`fuyu.platforms: ["macos"]`，Windows 环境未测试）。

## 主要功能

- **多交易所现货 + Gate 全量小币**：原生支持 **Gate 现货（含全部 ~2,000+ 小币与精确小数位）**、**Binance** 与 **OKX**，设置页可按交易所搜索或直接输入代码（如 `PRL`、`PEPE`、`BTC/USDT`）一键订阅。
- **WebSocket 秒级实时跳动 + REST 自动兜底**：
  - 分别直连 Gate (`wss://api.gateio.ws/ws/v4/`)、Binance (`wss://data-stream.binance.vision/stream`)、OKX (`wss://ws.okx.com/ws/v5/public`) 公共行情流，支持心跳保活、断线指数退避重连，并按 1 秒合并广播至界面，现价与走势图右端实时跳动。
  - WS 断线或关闭时自动由 REST 兜底补齐行情与 24h 指标；离线保留上次缓存，不清空价格。
- **到价与短时剧烈波动灵动岛提醒（`messages/v1`）**：
  - **到价提醒**：支持对任意自选币设置「涨破 / 跌破」目标价，可选「触发一次」或「冷却后重复」。
  - **剧烈波动提醒**：自动监测全部自选币在自定义窗口（5 / 15 / 30 / 60 分钟）内的短时急涨急跌，触发后通过浮屿灵动岛弹出通知，点击「查看行情」自动切至对应币种。
- **全场景浮屿插槽（参考自选股排版）**：
  - **展开页（`island.page/v1`）**：支持「左图右表（默认）/ 瓷砖网格 / 终端表格 / 极简卡片」4 种排版；左图支持 `1时 / 24时 / 7天` 走势图、基准虚线与 24h 开/高/低/成交额，右表带涨跌分布统计、迷你走势线与提醒标识。
  - **收起条（`island.collapsed/v1`）**：支持自选轮播、只显示第一只或隐藏，可选同时展示实时现价与涨跌幅。
  - **首页自定义小组件（`island.widget/v1`）**：原生无边框融合风格，支持 `bar` / `s` / `m` / `l` / `w` 尺寸，点击币种直达展开页。
  - **设置分节（`settings.section/v1`）**：搜索与排序自选币、管理到价/异动提醒与触发记录、切换绿涨红跌/红涨绿跌、USDT/CNY 计价及 WS/REST 参数。
- **只读 MCP 工具**：提供 `crypto_quotes`，供 AI 代理直接查询自选币实时价格、涨跌幅与提醒状态。

## 读取、写入与联网说明

- **本机读取**：不读取用户主目录或任何账号凭据，仅读取自身插件数据目录 `ctx.dataDir` 下的配置与缓存（**无需手动信任即可在受限模式下运行**）。
- **本机写入（仅限 `ctx.dataDir`）**：
  - `config.json`（自选列表、外观与提醒规则）
  - `quotes-cache.json`（最近行情快照，用于重启秒开）
  - `fx-rate-cache.json`（USD → CNY 每日汇率缓存）
- **联网域名（均为免登录公开行情与汇率接口）**：
  - `api.gateio.ws`（Gate 现货 REST 行情、K 线、全量交易对列表及 WebSocket）
  - `data-api.binance.vision`、`data-stream.binance.vision`（Binance 公共 REST 与 WebSocket）
  - `www.okx.com`、`ws.okx.com`（OKX 公共 REST 与 WebSocket）
  - `open.er-api.com`（USD → CNY 汇率，可在设置中关闭）

## 开发与验证

```sh
npm install
npm run typecheck
npm run lint
npm test
npm run check
npm run package
```
