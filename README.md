# Fuyu Plugins (`@abramovathekla621/*`)

Third-party plugins for [Fuyu (浮屿)](https://github.com/TixXin/fuyu) Plugin Platform v3. All plugins currently declare `"platforms": ["macos"]` (tested on macOS only; Windows untested).

## Plugins

| Plugin | Version | Platforms | Description |
| --- | --- | --- | --- |
| [`@abramovathekla621/antigravity-usage`](./antigravity-usage) | `0.2.4` | macOS | Local Antigravity token usage dashboard and API-equivalent cost estimator with automatic background incremental refresh. |
| [`@abramovathekla621/macos-mail`](./macos-mail) | `0.2.0` | macOS | Bridge all macOS Apple Mail accounts to Fuyu island alerts, unread inbox, and home widget (100% local, zero network). |
| [`@abramovathekla621/crypto-ticker`](./crypto-ticker) | `0.1.2` | macOS | Live crypto quotes from Gate, Binance and OKX with charts and price alerts. |
| [`@abramovathekla621/authenticator`](./authenticator) | `0.1.3` | macOS | Offline TOTP/HOTP/Steam 2FA manager with timed auto-lock, automatic Touch ID prompts on supported Macs, unified search, and one-click paste. |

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
