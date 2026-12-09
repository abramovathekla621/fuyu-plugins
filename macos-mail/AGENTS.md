# AGENTS.md

<!-- BEGIN:fuyu-plugin-agent-rules -->
## Read the docs of the installed Fuyu plugin SDK

The SDK changes between versions, so names you remember may be gone or new. The reference for the installed
`fuyu-plugin` is in `node_modules/fuyu-plugin/docs/` (in Chinese).
Where your memory or the rest of this file disagrees with it about the SDK, trust the reference. Start at
`README.md`, then:

- `services-and-slots.md`: every service, slot and `ctx` member. Look names up there; never guess them.
- `package.md`: every `package.json` field. `cli.md`: every `fuyu-plugin` command.
- `debugging.md`: the plugin's log from Fuyu while `npm run dev` runs; fix every `error` and `failed:` line.
- After each change, `npx fuyu-plugin reload` builds, has Fuyu load the plugin and prints whether it runs and why
  not. `npx fuyu-plugin dev-mcp` serves the same debugging tools over MCP; `debugging.md` shows how to connect it.
- `errors.md`: what each code in brackets from `npm run check` means, such as `[engines]`, and how to fix it.

`fuyu-plugin dev` and `fuyu-plugin check` rewrite this block to match the installed SDK: write your own notes
outside it, and commit it with your work.
<!-- END:fuyu-plugin-agent-rules -->

For AI coding agents working on this [Fuyu](https://github.com/TixXin/fuyu) plugin. The project starts as a working
example (a timer page); replace it with what the user asked for. A step-by-step procedure for turning a request into
a finished plugin is in `.claude/skills/fuyu-plugin/SKILL.md`; any agent can follow it.

**Done means:** `npm run typecheck`, `npm run lint`, `npm test` and `npm run check` finish without errors, the
island page looks right in `npx fuyu-plugin preview` (or in the running Fuyu after `npm run dev`), and you have told
the user what the plugin reads, writes and connects to. You cannot see the real island, so also tell the user where
the plugin shows up and what to check there.

## A plugin has the same access as Fuyu

There is no permission list: the host part is plain Node code. So stay inside the request. Don't read files, run
programs or contact hosts the feature does not need, don't touch anything outside this folder, and never put
secrets in the source. Finish with a short list of what the plugin reads, writes and which hosts it contacts,
because the user decides from that list whether to keep it.

The one exception: a `.fuyu` file installed by hand runs in a restricted plugin process until the user trusts it.
There it reads only its own package and `ctx.dataDir`, writes only `ctx.dataDir`, cannot run programs, its
`provides` / `replaces` do nothing, and `ctx.secrets`, `ctx.windows`, `ctx.island`, `ctx.settings`,
`ctx.activities` and `ctx.mcp` throw the error code `restricted`. Network, services and the island's calls to
the host part still work. Keep the plugin usable there: data under `ctx.dataDir`, and a clear message instead of a
crash when one of those members is refused. `npm run dev` runs in the main process, so it never shows this.

## Parts

Each part is optional; delete the ones the plugin does not need, together with their `package.json` entries.

| Source | Runs in | Declared in `package.json` |
|---|---|---|
| `src/host.ts` | Fuyu's plugin process (Node): background logic, services, files, network | `fuyu.host: "dist/host.js"` |
| `src/island.tsx` | the island window (React) | `fuyu.client.island: "dist/island.js"` |
| `src/settings.tsx` | the settings window (React) | `fuyu.client.settings: "dist/settings.js"` |
| `shots/sample.ts` | only `fuyu-plugin preview` and `shots`: answers the island's host calls with sample data | not declared, not packed |

The manifest names built files; the build finds the source by path (`dist/x.js` comes from `src/x.ts` or `.tsx`).
Windows cannot use Node. A window asks the host with `ctx.host.call(method, params)` and listens with
`ctx.host.on(topic)`; the host answers with `ctx.clients.handle(method, handler)` and sends with
`ctx.clients.publish(topic, data)`. Keep the method and topic names and the data types in one shared file
(`src/timers.ts` does it) so both sides and the sample agree. A handler gets the window's `params` as plain JSON
with no type guarantee: check them before use.

Every plugin has `ctx.dataDir`, `ctx.setTimeout`, `ctx.setInterval`, `ctx.sleep`, `ctx.effect`, `ctx.services` and
`ctx.inject` without declaring anything. Every other `ctx` member (`clients`, `locale`, `config`, `http`, `island`,
`settings`, `commands`, `activities`, `mcp`, the seams below) is named in `inject` and `fuyu.inject`.

Node's built-in modules (`node:fs`, `node:path`, …) have no types until you add them: run
`npm install -D @types/node` and put `/// <reference types="node" />` on the first line of `src/host.ts`. Don't
declare the modules by hand and don't add `node` to `types` in `tsconfig.json`.

## Look names up, never guess them

Only the services, slots and `ctx` members in the reference exist. A made-up service name leaves the plugin waiting
forever, and a made-up slot fails when the plugin loads, so the build will not catch it for you. The tables below
list every name; the details are in the reference that comes with the installed SDK (in Chinese), at
`node_modules/fuyu-plugin/docs/` after `npm install`:

| File | What is in it |
|---|---|
| `services-and-slots.md` | every service with its methods and events, the extension seams, every slot with its fields, the theme variables, `ctx.settings`, `ctx.island`, `ctx.locale`, `ctx.activities`, `ctx.mcp`, storing secrets |
| `package.md` | every manifest field, what a `.fuyu` package may contain |
| `cli.md` | every `fuyu-plugin` command and option |
| `first-plugin.md` | a worked example, from an empty project to a page that stores data |
| `screenshots.md` | how to write `shots/sample.ts` and take screenshots |
| `debugging.md` | the plugin's log from Fuyu, breakpoints, its stored data, a separate Fuyu for development, the MCP tools for agents |
| `testing.md` | `npm test`: `fuyu-plugin/testing` runs the host part in a real in-memory host with fake network, clock and services |
| `review.md`, `market-rules.md`, `publish.md`, `official-quality.md` | what the market checks, its rules, how to submit, the bar official plugins meet |

Exact signatures are in the type declarations: follow the imports in `src/host.ts` into `node_modules`. The same
documents are online at https://github.com/TixXin/fuyu/tree/main/docs/plugins, and finished plugins to copy patterns
from (weather, pomodoro, world clock, GitHub issues, launcher) are at
https://github.com/TixXin/fuyu/tree/main/plugins/v3/official.

### Services

Used from the host part: `ctx.services.get(timersV1)`, with the constant imported from `fuyu-plugin/services`.

| Service | Constant | What it gives |
|---|---|---|
| `accounts/v1` | `accountsV1` | sign in to the user's account at a web service and send requests as it (host part only) |
| `agents/v1` | `agentsV1` | AI agent sessions (Claude Code, Codex, …), usage, focus a session's window |
| `ai/v1` | `aiV1` | ask the AI model the user set up for translation, with streaming |
| `ask/v1` | `askV1` | open the island's quick-ask page with text |
| `text-actions/v1` | `textActionsV1` | the selected-text action bar: list and run text actions |
| `actions/v1` | `actionsV1` | the user's no-code action files: list, run |
| `clipboard.actions/v1` | `clipboardActionsV1` | list and run clipboard actions |
| `calendar/v1` | `calendarV1` | calendar events from last month to next month |
| `clipboard/v1` | `clipboardV1` | recent copied text, copy text, paste into the front window |
| `commands/v1` | `commandsV1` | plugin commands and their global shortcuts |
| `file-shelf/v1` | `fileShelfV1` | the file shelf: list, add local files |
| `lyrics/v1` | `lyricsV1` | synced lyrics for the current track |
| `market/v1` | `marketV1` | the plugin market (used by Fuyu's own settings) |
| `media/v1` | `mediaV1` | what is playing, play / pause / next / previous / seek |
| `messages/v1` | `messagesV1` | unread counts per source, show a message on the island |
| `plugin-config/v1` | `pluginConfigV1` | settings declared with `fuyu.config` (a JSON Schema form) |
| `plugin-windows/v1` | `pluginWindowsV1` | rules for plugin windows |
| `reminders/v1` | `remindersV1` | push a reminder card to the island |
| `screenshot.actions/v1` | `screenshotActionsV1` | list and run after-screenshot actions |
| `search/v1` | `searchV1` | unified search: sources, query, open the search page |
| `secrets/v1` | `secretsV1` | the plugin's own secrets in the system keychain |
| `system-context/v1` | `systemContextV1` | the front app (program name only), idle, lock, wake, power, network, displays: a snapshot and change events |
| `timers/v1` | `timersV1` | countdowns, pomodoros, stopwatches and their "due" event |
| `todos/v1` | `todosV1` | today's to-dos, scheduled ones, daily notes |
| `translator/v1` | `translatorV1` | translate and rewrite text with the user's engines |

Extension seams add one more source, engine or action to a built-in feature; each is a `ctx` member you name in
`inject`: `translator.engines` (`ctx.translatorEngines`), `lyrics.sources` (`ctx.lyricsSources`), `calendar.sources`
(`ctx.calendarSources`), `agents.sources` (`ctx.agentSources`), `clipboard.actions` (`ctx.clipboardActions`, also
the selected-text bar), `screenshot.actions` (`ctx.screenshotActions`), `messages.sources` (`ctx.messageSources`),
`search.sources` (`ctx.searchSources`; register it inside `ctx.inject(["search.sources"], …)`, see the reference).

### Slots

Filled from a window part with `ctx.slots.add(name, item)`; a slot belongs to one window.

| Slot | Window | What it is |
|---|---|---|
| `island.page/v1` | island | a page of the open island, with a button in the island's header (2 per plugin) |
| `island.header/v1` | island | a button on the right of the open island's header |
| `island.collapsed/v1` | island | an item on the collapsed bar, a few characters wide (2 per plugin); `opens: "<page id>"` opens your page on a click, `label` names it in the bar settings, `group` and `width` can be left out |
| `island.collapsed-center/v1` | island | the picture in the middle of the collapsed bar |
| `island.widget/v1` | island | a widget on the user's custom panel, in sizes `bar`, `s`, `m`, `l`, `w` |
| `island.alert/v1` | island | a short alert on the collapsed island (volume, device, quota) |
| `island.notice/v1` | island | a notice strip on the collapsed island (timer done, screenshot saved) |
| `island.line/v1` | island | a thin strip under the island (a lyric line, a translation) |
| `island.side/v1` | island | an item of the vertical side bar when the island is docked to an edge |
| `island.overlay/v1` | island | a floating bubble or banner under the island |
| `island.runner/v1` | island | no UI: code that runs while the island window is open |
| `island.dev/v1` | island | a demo or debugging strip at the top of the open island |
| `side-dock.action/v1` | island | a button on the side dock's quick bar |
| `settings.category/v1` | settings | a category in the settings window's sidebar |
| `settings.section/v1` | settings | a section card on a settings page; the plugin's own settings go here |
| `settings.runner/v1` | settings | no UI: code that runs while the settings window is open |
| `plugin-window.view/v1` | plugin-window | the content of a plugin's own window, opened with `ctx.windows` |

## Declarations must match the code

Fuyu, the build and the market compare `package.json` with what the code does, and flag a plugin that differs.

- A service used in the host: its name in `export const inject` in `src/host.ts` **and** in `fuyu.inject.required`
  (or `optional`). A plugin whose required service is missing does not start; it waits.
- A slot filled with `ctx.slots.add`: its name in `fuyu.slots`. A slot belongs to one window (`island.*` only in
  `src/island.tsx`).
- A host contacted: its domain in `fuyu.network`. Make the request with `fetch` in the host part, not in a window;
  it goes through the proxy the user set in Fuyu.
- A `ctx` member other than the ones the example uses (`ctx.commands`, `ctx.settings`, `ctx.island`, …): its name in
  `inject` and in `fuyu.inject` too, as the reference shows for each.
- Remove what the example declares and you no longer use (`timers/v1`, a slot, a client file).
- `fuyu.nodeApis` is written by the build; don't add it yourself.

The example's identity has to go too: `fuyu.displayName` and `fuyu.description` in both languages (the top-level
`description` equals the English one), `README.md` (its first heading names the plugin), the island page's `title`
(the same as `fuyu.displayName`), the icon, and `shots/sample.ts`.

## When the host part starts

Without `fuyu.activation` the host part starts with Fuyu. Every plugin that does so makes Fuyu start slower, so
start later when you can (any one condition starts it):

- A plugin with an island page, a settings section or a window: `["window:island"]` (or `window:settings`). The
  island connects as soon as it is up, so this means "once the island is usable".
- Only provides a service to other plugins: `service:<scope>.<name>/v1` (it must be in `provides` or `replaces`). A
  service this plugin provides is named under its package scope: `@someone/fuyu-weather` provides
  `someone.weather/v1`, and `check` reports `service-scope` otherwise. Built-in services it replaces go in
  `replaces` unchanged.
- Only runs from a command or shortcut: `command:<id>` (it must be in `fuyu.commands`). To list a command in the
  island's right-click menu or on the tray card, give its `fuyu.commands` entry `"menus": ["island"]`, `["tray"]`
  or both (the tray card shows up to 8).
- Fetches on a timer and nothing is urgent: `schedule:5m`, then `ctx.setInterval`.
- Must be there from the start (watches system events, keeps reminders): leave it out.

`apply` only registers (`provide`, `on`, `commands.register`, `clients.handle`); do the heavy work on first
use or in a timer. The market times `apply`: a plugin that starts with Fuyu is yellow over 30 ms and refused over
100 ms; an on-demand one is yellow over 500 ms. Details: the "activation" part of `node_modules/fuyu-plugin/docs/package.md`.

## Everything the plugin adds must go away when it stops

Users switch plugins on and off without restarting Fuyu, so the lint rules send you to the managed versions:

- No `setTimeout` / `setInterval`: `ctx.setTimeout`, `ctx.setInterval`, `ctx.sleep` in the host. A window has no
  timers, so anything that changes with time (a clock, a countdown, a count that resets at midnight) is worked out
  in the host and sent with `ctx.clients.publish`.
- No `addEventListener`: `ctx.host.on`, a service's `on()`, or React event props.
- No `<style>`, `document.head` or `adoptedStyleSheets`: `import "./styles.css"` and the build adds it.
- Anything else to undo when the plugin stops (a request in flight, an open file): register it with
  `ctx.effect(() => () => undo())`. `ctx.on("dispose", …)` does not type-check.
- Something that changes at a time of day (a count that resets at midnight): work the current day out again on every
  read and every timer tick, and also `ctx.setTimeout` to the next boundary. The computer may sleep through it.

## Interface

- Every visible string in Chinese and English, the way `src/text.ts` does it. Titles in the manifest and in slots
  take `{ "zh-CN": "…", "en": "…" }`.
- Colors, font and radius come from the slot's variables (`--fuyu-plugin-text`, `--fuyu-plugin-text-secondary`,
  `--fuyu-plugin-text-muted`, `--fuyu-plugin-surface`, `--fuyu-plugin-surface-hover`, `--fuyu-plugin-border`,
  `--fuyu-plugin-accent`, `--fuyu-plugin-on-accent`, `--fuyu-plugin-warning`, `--fuyu-plugin-danger`,
  `--fuyu-plugin-font`, `--fuyu-plugin-radius`), so the plugin fits both the dark and the light island. No
  hard-coded colors.
- The island is small. A page is a compact panel (752 × 274 points), an item on the collapsed bar is a few
  characters wide; put the most important reading first, and don't use `width: 100%` or `flex: 1` in a
  collapsed-bar item.
- Prefix every CSS class with the plugin's name, as `src/styles.css` does: plugin styles share the window with Fuyu.
- Fuyu's own controls are in `fuyu-plugin/ui` (`Button`, `ListRow`, `Switch`, `TextInput`, `Select`,
  `SegmentedControl`, `EmptyState`, `Spinner`; props in its types). They match the island in both themes; prefer
  them to hand-drawn controls. The kit needs nothing in `fuyu.experimental`. Details: the "界面组件" part of
  `node_modules/fuyu-plugin/docs/services-and-slots.md`.

## Settings and data

- Settings: keep them in `config.json` under `ctx.dataDir` and edit them in a `settings.section/v1` section, the
  way the official weather plugin does. Only that file follows the user to their other devices and into backups.
  If the plugin is empty until something is set (a city, a repository), report it with
  `ctx.settings.setup?.({ needed, hint })`.
- API keys and tokens: `secrets/v1`, never `config.json`.
- The user's account at a web service (a calendar, GitHub, ...): `accounts/v1` signs in through the system browser
  and sends requests with the account's authorization; the plugin never sees the token. Every host it uses goes in
  `fuyu.network`. It has not been tried against a real service yet. Details: the "登录账号" part of
  `node_modules/fuyu-plugin/docs/services-and-slots.md`.
- Other data (caches, history): other files under `ctx.dataDir`, nowhere else.

## Work loop

```sh
npm install
npm run typecheck
npm run lint
npm run check                 # what the market would stop, without running the plugin
npm test                      # tests/*.test.ts against the built host part, see testing.md
npx fuyu-plugin preview --open  # island page, collapsed bar, settings section on shots/sample.ts; market card
npx fuyu-plugin shots --matrix  # the same in dark/light x zh-CN/en x wide/narrow, 8 PNGs in build/shots-matrix/
npm run dev                   # needs Fuyu running: builds, registers the plugin, rebuilds on every change
```

Repeat the first five until they are clean. `npm run check` ends with `ok with N warning(s)` on a fresh project:
that is a pass. Warnings starting with `review:` or `listing:` matter only when publishing to the market.

`shots/sample.ts` stands in for the host part in `preview` and `shots`: `host.calls` answers every
`ctx.host.call` the island and the settings section make, keyed by method name; a function answer gets
`(params, demo)` and can change the sample's state and send it with `demo.publish(topic, data)`, so clicks work in the
preview; `live(demo)` can keep it moving with `demo.every(ms, run)`; `services` answers services the island calls
itself. The template's sample does all of this. Keep it in step with the host's methods. `shots:unanswered` names a
method the sample does not answer.

`npm run dev` keeps running; start it in the background, and only when Fuyu is running. Its output is the plugin's
log from Fuyu: `console.*` and uncaught errors of the host part and of the windows (window lines start with the
window, such as `(island)`), and status lines (`running`, `failed: <reason>`, `waiting for <service>`, `reload`).
After each change, read it and fix every `error` and `failed:` line before going on:

```sh
npx fuyu-plugin logs --lines 100   # the same log after the fact; --json for one record per line
npx fuyu-plugin diag               # why it waits or failed: each reason with a code and a fix, what it depends on
npx fuyu-plugin data               # the data folder, config.json and secret names Fuyu keeps for the plugin
npx fuyu-plugin data --reset --yes # wipe data and settings, as if just installed (ask the user first)
npx fuyu-plugin trigger --list     # events Fuyu sends to plugins; trigger <name> sends one to this plugin
npx fuyu-plugin call todos/v1.list # call a service as the plugin (--json '<params>') and print the answer
npx fuyu-plugin logs --calls       # the log with the plugin's service calls: parameters, time, errors
npx fuyu-plugin reload             # one round without npm run dev: build, load in Fuyu, wait, print state and log
```

With an MCP client, `npx fuyu-plugin dev-mcp` serves these as tools for this plugin: `reload` after each change,
then `logs` and `diag`; `shots`, `call`, `emit`, `trigger`, `data`, `reset_data`. Add it to Claude Code with
`claude mcp add --scope project fuyu-plugin -- npx fuyu-plugin dev-mcp`; for Codex, an `[mcp_servers.fuyu-plugin]`
entry in `~/.codex/config.toml` with `cwd` set to this folder (`node_modules/fuyu-plugin/docs/debugging.md` has both).

To see how the plugin reacts to an event (an agent session changing, the screen locking, a timer due, a notice
button pressed), send it with `trigger` or `emit` instead of asking the user to cause it: it reaches only this
plugin's host code.

`npx fuyu-plugin dev --inspect` opens a Node debugger for breakpoints in the host part; that is for the user at
Chrome or VS Code, not for you. No log line within 10 seconds of `npm run dev` means Fuyu is not running or is too
old to write the log. The details are in `node_modules/fuyu-plugin/docs/debugging.md`. If you cannot run commands, give the user the files
and these commands to run themselves.

## Getting it into the market

Only when the user asks. The market builds the plugin from a commit of a public GitHub repository, and a maintainer
reviews every version.

- `npx fuyu-plugin icon --glyph <lucide name> --color "#rrggbb"` draws the icon in the official style
  (`--search <word>` lists glyph names). Quote the colour: an unquoted `#` starts a comment in most shells. Pick a
  colour the command does not warn about (`icon:same-colour`, `icon:close-colour`).
- `npx fuyu-plugin shots` writes `screenshots/page.png` and `bar.png` from the sample; list them in
  `fuyu.screenshots` with a caption in both languages.
- `npm run check -- --market --strict` must pass: a description that fits two lines on the market card and says
  what the plugin does for the user (not how it is built), a README whose first heading is the plugin's name, at
  least one screenshot.
- Dependencies are locked with `package-lock.json` from the npm registry; no install scripts run in the market build.
- The package name is `@<repository owner>/<name>`; the code is open source under the `license` in `package.json`;
  no obfuscated code, no binaries, no secrets in the repository.
- Then, with the GitHub command line `gh` logged in: `npx fuyu-plugin keygen` (once), commit and `git push`,
  `npx fuyu-plugin publish --dry-run` to see the market file and pull request, and `npx fuyu-plugin publish` to
  open it. Opening the pull request is the user's call: show them the dry run and ask first.
