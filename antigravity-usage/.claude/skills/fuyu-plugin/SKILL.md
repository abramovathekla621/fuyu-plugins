---
name: fuyu-plugin
description: Build or change this Fuyu plugin. Use for any request about this project, from a one-line idea ("show how many glasses of water I drank today") to a fix, a new setting, the icon, screenshots or getting it into the Fuyu market. Turns the request into a plugin that passes `npm run check` and looks right in `fuyu-plugin preview`.
---

# Build a Fuyu plugin

The rules are in `AGENTS.md` at the project root; read it first. This is the order to work in.

## 1. Pin the request down

- Ask at most three questions, and only ones that change what you build (which data, where it shows, what
  happens on a click). Decide the rest yourself and list those decisions at the end.
- Pick the parts: does it need the host (data, files, network, timers, a service)? An island page, a collapsed-bar
  item, a widget, a settings section? Match each need to a service or slot in the tables in `AGENTS.md`. If no
  service gives the data, the host fetches or reads it itself.
- Write down the host methods the windows will call and the topics the host will publish, with their data types,
  in one shared file such as `src/protocol.ts`.

## 2. Turn the example into the plugin

- `npm install` first, so the reference under the SDK's `docs/` folder and the type declarations are there.
- Replace the timer example: host, island page, settings section, `src/text.ts`, styles. Delete the parts the
  plugin does not need, with their `package.json` entries.
- Update `package.json`: `fuyu.inject`, `fuyu.slots`, `fuyu.network`, `fuyu.client`, display name and description
  in both languages, the top-level `description` (equal to the English one), and `fuyu.activation` when the host
  part can start later than Fuyu ("When the host part starts" in `AGENTS.md`).
- Rewrite `shots/sample.ts` for the new host methods: realistic data, like a real user's day, no "foo" or "test".
  Answer the buttons with functions that change the sample's state and `demo.publish` it, as the template's sample
  does, so the preview reacts to clicks.
- Rewrite `README.md`: first heading is the plugin's name; what it does, where it shows up, what it reads, writes
  and connects to.
- Icon: `npx fuyu-plugin icon --search <word>`, then `npx fuyu-plugin icon --glyph <name> --color "#rrggbb"`.

## 3. Check loop

```sh
npm run typecheck && npm run lint && npm run check
npx fuyu-plugin preview --open
```

- Fix every error and rerun until all three are clean. `ok with N warning(s)` is a pass while developing. Each
  problem `check` prints ends with a code in brackets, such as `[engines]`, and the first of each code has a `fix:`
  line under it; `errors.md` in the SDK docs explains every code.
- `preview` builds `build/preview.html`: the island page, collapsed bar and settings section running on
  `shots/sample.ts` (clickable, with dark/light, 中文/English and wide/narrow switches), then the market card. Without
  a browser to look at it, run `npx fuyu-plugin shots --matrix` and read the 8 PNGs in `build/shots-matrix/`: fix
  text that overflows or is hard to read in any of them. `shots:unanswered` means the sample misses a host method.
- Common failures: a service or slot name that is not in the tables (look it up, never guess); a `ctx` member
  used without naming it in `inject` and `fuyu.inject`; `fetch` in a window instead of the host; a domain missing
  from `fuyu.network`; a timer or listener the lint rules reject (use the `ctx` versions).

## 4. Try it in Fuyu

Only when Fuyu is running on this computer: `npm run dev` in the background. Its output is the plugin's log from
Fuyu, host part and windows. After each change read it, or `npx fuyu-plugin logs --lines 100`, and fix every `error`
and `failed:` line before going on; for `waiting for <service>` or `failed:`, `npx fuyu-plugin diag` says why and how
to fix it.
`npx fuyu-plugin data` shows what the plugin stored; `npx fuyu-plugin trigger <event>` (`--list` names them) sends
the plugin an event such as a timer due, so you can watch it react in the log. Without `npm run dev`,
`npx fuyu-plugin reload` after each change builds, loads it in Fuyu and prints whether it runs; with the
`fuyu-plugin dev-mcp` MCP server connected, call its `reload`, `logs` and `diag` tools instead. More in "Work loop"
in `AGENTS.md` and in `debugging.md` of the SDK docs. Tell the user where the plugin shows up and what to check, since you cannot see the island.

## 5. Report

End with: what the plugin does and where it shows up; what it reads, writes and which hosts it contacts; the
decisions you made on your own; anything the user should check on the real island.

## 6. Market (only when the user asks)

Follow "Getting it into the market" in `AGENTS.md`: icon, `npx fuyu-plugin shots` and `fuyu.screenshots`,
`npm run check -- --market --strict`, a public GitHub repository, a pushed commit, then
`npx fuyu-plugin publish --dry-run`. Show the user the dry run and open the pull request with
`npx fuyu-plugin publish` only when they say so: it is public and goes to the Fuyu maintainers.
