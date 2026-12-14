# Changelog

## 0.1.2

- 修复在 Node 22 运行环境下代理或网络握手中断时，`WebSocket` 仅触发 `onerror` 而不触发 `onclose` 导致长连接永久僵死在连接中、退化为 REST 轮询的问题。
- 新增 15 秒 WebSocket 握手超时定时器，避免网络黑洞或代理节点无响应时连接长期挂起。
- 将保活静默超时阈值由 50 秒调整至 90 秒，兼容浮屿 `smart` 智能省电模式（空闲时定时器 3× 降频至 60 秒），减少空闲误断连。
- 在定期检查与手动刷新时新增 WebSocket 健康自愈（`ensureHealthy`），在系统休眠唤醒或节点切换后自动拉起秒级推送。
- 将 `fuyu.platforms` 明确收窄为仅 `["macos"]`（Windows 环境未测试）。

- Fixed an issue on Node 22 where a dropped TCP/TLS handshake fires `WebSocket.onerror` without `onclose`, leaving the real-time stream stuck in `connecting` forever.
- Added a 15s WebSocket handshake timeout so stalled proxy/network dials recover promptly.
- Raised stale keepalive timeout from 50s to 90s to stay compatible with Fuyu's `smart` power mode (3× idle timer throttling).
- Added self-healing WebSocket health checks during routine ticks and manual refreshes to recover after sleep/wake or proxy switches.
- Scoped `fuyu.platforms` to `["macos"]` only (Windows untested).

## 0.1.1

- 优化行情刷新广播机制：WebSocket 秒级更新走轻量 `crypto.ticks` 主题按 1 秒合并下发，降低 CPU 占用。
- 完善 Gate / Binance / OKX 公共接口与代理兼容性。

## 0.1.0

- 首个版本发布：支持 Gate 全量现货小币、Binance、OKX 行情、K 线走势图、WebSocket 秒级跳动、到价/短时剧烈波动灵动岛提醒、收起条轮播、首页小组件与只读 MCP 工具 `crypto_quotes`。
