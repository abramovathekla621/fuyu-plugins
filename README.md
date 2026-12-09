# Fuyu Plugins (`@abramovathekla621/*`)

Third-party plugins for [Fuyu (浮屿)](https://github.com/TixXin/fuyu) Plugin Platform v3.

## Plugins

| Plugin | Version | Platforms | Description |
| --- | --- | --- | --- |
| [`@abramovathekla621/antigravity-usage`](./antigravity-usage) | `0.2.4` | macOS, Windows | Local Antigravity token usage dashboard and API-equivalent cost estimator with automatic background incremental refresh. |
| [`@abramovathekla621/macos-mail`](./macos-mail) | `0.2.0` | macOS | Bridge all macOS Apple Mail accounts to Fuyu island alerts, unread inbox, and home widget (100% local, zero network). |
| [`@abramovathekla621/crypto-ticker`](./crypto-ticker) | `0.1.1` | macOS, Windows | Live crypto quotes on the island: Gate small-cap, Binance & OKX via WebSocket with charts and price/volatility alerts. |

## Development

Each plugin directory is an independent Node package using `fuyu-plugin` (`package-lock.json` locked):

```sh
cd <plugin-dir>
npm ci --ignore-scripts
npm run typecheck
npm run lint
npm test
npx fuyu-plugin check --market
```

## License

MIT
