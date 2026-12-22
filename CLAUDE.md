# lenta — brief, architecture & conventions

The app was developed as "niri-browser" and renamed to **lenta** (Russian «лента», the strip);
the GitHub repo is `Ilya-legenda/lenta`, licensed GPL-3.0-or-later like niri. The local
checkout lives in `~/lenta-browser`.

An open-source desktop web browser inspired by **niri** (the scrollable-tiling Wayland
compositor). There is no tab bar: tabs are columns on an infinite horizontal strip, navigated
with the keyboard. Targets macOS (primary dev: Apple Silicon), Linux and Windows.

## Core concept (copy niri's behavior)

- Each tab is a window on an infinite horizontal strip of columns. Opening a new tab inserts a
  new column **to the right of the focused one**. Existing columns **never resize** when a tab
  is added.
- A column can hold several tabs stacked vertically, sharing its height equally.
- The viewport scrolls horizontally to keep the focused column fully visible, **moving as little
  as possible** (niri's default "never center"). Scrolling is animated (~200 ms, ease-out).
- Column width presets: 1/3, 1/2, 2/3 of the viewport. One key cycles them; another maximizes
  the column to full width (toggle).
- Overview mode zooms out to show the whole strip. Pick a tab with arrows or mouse; Enter zooms
  back in on it.

## Tech stack

- Electron (latest stable) + TypeScript. **No UI framework** — plain TS/HTML/CSS for the shell.
- Each tab is its own `WebContentsView`, positioned with `setBounds`. **Never** `<webview>` or
  iframes (many sites block framing).
- npm scripts: `dev`, `build`, `test`, `start` (+ `typecheck`).
- Build: esbuild bundles `main`, `preload`, `renderer`; `tsc --noEmit` typechecks.
- Tests: `node:test`, run on `.ts` directly via Node's built-in type stripping (Node ≥ 23.6).
  Consequence: **erasable TS syntax only** (no `enum`, no `namespace`, no parameter
  properties) and relative imports use the `.ts` extension.

## Architecture (important)

```
src/
  core/layout/   PURE layout engine. ZERO Electron/DOM/Node imports. Reusable elsewhere.
  main/          Electron main: window, WebContentsViews, input, animation, snapshots,
                 persistence, config.
  preload/       contextBridge API exposed to the shell renderer (typed IPC).
  renderer/      Shell UI: thin top bar (URL/search + column minimap dots), focus border,
                 overview UI.
test/ or *.test.ts next to the layout module.
```

### `src/core/layout/` — the engine

- **Pure functions over immutable state.** Every operation is `(state, …) => newState`.
  No side effects, no timers, no I/O, no `Date.now()`, no randomness. IDs come from the caller.
- State owns: columns (ordered), tabs per column, focused column + focused tab per column,
  per-column width (preset index or maximized), viewport offset.
- API: `addTab`, `closeTab`, `focusLeft/Right/Up/Down`, `moveColumnLeft/Right`,
  `consumeIntoColumn`, `expelFromColumn`, `cycleWidth`, `toggleMaximize`, and
  `computeLayout(state, viewportW, viewportH, gap) → { rects per tab, scrollOffset }`.
- **Workspaces** (`workspaces.ts`, niri's dynamic workspaces): `WorkspacesState` = workspaces
  top to bottom, each `{ id, layout: LayoutState }` with its own focus and view offset, plus
  `active` and `nextId`. Invariants, restored by `normalize` after every operation: the last
  workspace is empty; an emptied workspace stays while active and disappears once left; an
  empty active workspace right above the trailing one replaces it (never two empty at the
  bottom — the one deviation from niri). Strip operations run through `updateActive(state, op)`
  (or `updateTabWorkspace` / `closeTabAnywhere` for a tab on any workspace); plus
  `focusWorkspace(Up/Down)`, `focusTabOrWorkspaceUp/Down`, `moveColumnToWorkspace(Up/Down)`
  (inserted right of the target's focused column, focus follows), `moveWorkspaceUp/Down`
  (never past the trailing empty one), `focusTabAnywhere`, `mapLayouts`, `restoreWorkspaces`.
  Tab ids are unique across all workspaces. **Named workspaces** (`Workspace.name`, config.kdl's
  top-level `workspace "chat"`, `Config.workspaces`): `normalize` never drops a named one and
  always keeps an *unnamed* empty workspace last (and never collapses an empty named one into
  it); `setWorkspaceNames` (startup, restore, config reload) creates missing names empty after
  the previous name (the first at the top) and turns names no longer configured into ordinary
  workspaces; `focusWorkspaceByName` / `moveColumnToWorkspaceByName` back niri's
  `focus-workspace "chat"` / `move-column-to-workspace "chat"` binds (Action strings
  `focus-workspace:chat`, parsed by `workspaceNumberAction`). Sessions keep the name; a fresh
  start begins on the top workspace. Shown: `ShellState.workspace.name` (top bar
  `#workspace-name`, minimap tooltip, empty hint "chat — empty"), overview row labels.
- **In `main/strip.ts`**: `#workspaces` holds the state; `#state` is a getter for the active
  workspace's strip and `#update(op)` writes it. `#apply(op)` takes a workspace op; a workspace
  switch jumps to that workspace's own view offset and is animated vertically **from
  snapshots** (`#animateSwitch`): live `WebContentsView`s are drawn above the shell, so sliding
  them would cover the top bar. Sequence: full-size captures of the on-screen outgoing tabs
  (`SnapshotStore.capture(…, sharp)`, ≤ 150 ms budget, ~15 ms in practice) while `#switchFrom`
  freezes every view as is; then the state is already switched, `#switch` hides all views (and
  the ring), and the shell (`renderer/workspace-switch.ts`) slides two layers of tiles
  (`WorkspaceSwitchPayload`) under the top bar for `animationMs`; a timer then shows the new
  workspace's live views and ends it. A switch during a switch starts from the previous one's
  end tiles (or shares its pending capture); `#switchToken` drops the superseded one. Keyboard
  focus sits on the shell meanwhile (`focusShell` IPC also blurs the URL field) so a second
  Mod+U isn't lost. `animations { off }` keeps the instant switch. Sharp snapshots are dropped
  when a newer small capture of the tab comes in (the page moved on). `#hideOtherWorkspaces` (in `#relayout`) hides views of tabs not
  on the active workspace. An empty workspace shows `ShellState.emptyHint` and gives keyboard
  focus to the shell so Mod keys keep working; closing the very last tab of all still opens a
  new tab. The overview (`renderer/overview.ts`) stacks every workspace (`OverviewPayload.workspaces`)
  top to bottom, `ROW_GAP` apart, the trailing empty one as a dashed placeholder; selection is a
  copy of `WorkspacesState` run through the same engine (h/l = focusLeft/Right, j/k =
  `focusTabOrWorkspaceDown/Up`, PageUp/Down = workspace), panning on both axes. Tab search
  matches across all workspaces. A pick sends `(workspaceId, tabId | null)`; main switches
  without the slide (the zoom-in already lands on that row). **Dragging a tile** (pointer
  captured on the overview root; > 5 px, else it's a pick) shows core `dropTarget` /
  `dropMarker` for the row under the pointer (an empty row highlights as a whole = new
  column there), pans at the edges, and on release sends `overviewMove(tabId, workspaceId,
  target)`; main applies core `moveTabToWorkspace` (the active workspace stays; an emptied one
  goes, dropping on the trailing one makes a new one) and answers `overviewUpdate` with a fresh
  payload; `Overview.update` redraws in place with the moved tab selected. **Middle click** on a
  tile → `overviewCloseTab` (not the last tab of all; the shell keeps keyboard focus).
- Rects are in **strip coordinates**; the caller subtracts the (animated) scroll offset.
  The engine computes the *target* offset; animation toward it lives in `main/`.
- **Minimal-scroll rule:** if the focused column is already fully visible, offset is unchanged;
  otherwise move just enough to bring its left or right edge (plus gap) into view.
- **Strip coordinates:** x = 0 is the outer gap left of column 0 (column 0 starts at x = gap),
  so a fresh state with `viewOffset = 0` is already aligned. Screen x = strip x − viewOffset.
- **Offset commit:** ops don't know the viewport size, so after each op the caller runs
  `computeLayout` and commits `scrollOffset` back with `setViewOffset` (that's the animation
  target in `main/`).
- Column width = `floor((viewportW − gap) · fraction − gap)` (niri's formula: N columns of 1/N
  exactly fill the viewport with N+1 gaps). Maximized = fraction 1.
- Consume takes the **top** tab of the right column; expel puts the tab in a new column to the
  right with the default width; closing a column focuses its right neighbour (left at the end).
- Purity is enforced twice: `tsconfig.core.json` (no DOM/Node libs, erasable syntax) and
  `src/core/purity.test.ts` (only relative imports inside `src/core`).
- Leak test: if the engine needs to know about Electron, URLs, webContents or pixels on a
  display, stop — that belongs in `main/`.
- Unit-tested with `node:test`: edge focus, minimal scrolling, consume/expel, closing the last
  tab in a column, width cycling.

### `src/main/`

- One `BaseWindow`/`BrowserWindow` whose own webContents is the shell renderer (top bar, gap
  background, focus border). Tab `WebContentsView`s are layered on top of it.
- **Input:** intercept in `before-input-event` on **every** webContents (each tab + the shell),
  match on `input.code` (e.g. `"KeyH"`), never `input.key` (Option+letter types special
  characters on macOS). Only `preventDefault` bound combos. **No `globalShortcut`.**
- **Animation:** main process drives the scroll offset at display refresh rate; only call
  `setBounds` on views whose rect actually changed.
- **Visibility/perf:** only tabs inside or adjacent to the viewport are `setVisible(true)`;
  far off-screen tabs are hidden with background throttling on.
- **Snapshots:** `capturePage()` when a tab leaves the viewport and every ~10 s while visible;
  stored as downscaled JPEG. The overview renders snapshots only, never live views.
- **Persistence:** session (columns, tabs, URLs, widths, focus) in `userData`, debounced writes,
  restored on launch. Config JSON in `userData` (later KDL, like niri).

### `src/renderer/`

- Thin top bar: URL/search field + minimap of columns as dots.
- Focused tab gets a **2 px accent border**, drawn by the renderer in the gap *behind* the view.
- Overview UI built from snapshots.
- Dark theme by default; clean and minimal. Gaps (default 8 px) show the window background.

## Keybindings (MVP)

Mod is configurable: default **Option** on macOS, **Alt** elsewhere.

| Keys | Action |
|------|--------|
| Mod+H / Mod+L | focus column left / right |
| Mod+J / Mod+K | focus tab down / up within column |
| Mod+Shift+H / Mod+Shift+L | move column left / right |
| Mod+T | new tab (new column, focus URL field) |
| Mod+W | close tab |
| Mod+E | edit current tab's URL |
| Mod+R | cycle column width (1/3 → 1/2 → 2/3) |
| Mod+F | maximize / unmaximize column |
| Mod+Comma | consume next column's tab into focused column |
| Mod+Period | expel focused tab into its own column |
| Mod+O | toggle overview |
| Mod+[ / Mod+] | back / forward |
| Mod+Shift+R | reload |
| Mod+B | ad blocker off / on for this site |
| Mod+U / Mod+I, Mod+Page_Down / Mod+Page_Up | workspace below / above |
| Mod+1…9 | workspace N |
| Mod+Ctrl+Page_Down / Page_Up (+ Mod+Ctrl+U / I on macOS) | move column to workspace below / above |
| Mod+Shift+1…9 (+ Mod+Ctrl+1…9 on macOS) | move column to workspace N |
| Mod+Shift+U / I, Mod+Shift+Page_Down / Page_Up | move workspace down / up |

**New keys for old configs** (`main/new-binds.ts`, pure + `offered-binds.json`): a `binds`
section replaces the built-ins, so keys added later never reach existing configs. At startup,
when config.kdl has its own binds, `missingNewBinds` picks built-in bindings for actions in
`NEW_ACTION_GROUPS` (added after 0.2.0: workspaces, ad blocker; older ones a user removed are
never offered) that the user binds to no key, whose keys aren't taken, and that weren't offered
before. The bar (`new-binds`) offers them until answered: Add → `appendBinds` inserts them at
the end of the binds section (text splice at the node's location, rest of the file untouched)
under a `// Added by lenta X: …` comment and the watcher applies it; either answer records the
actions as offered. When adding an action with a default key, add it to `NEW_ACTION_GROUPS`.

Workspace actions use niri's names; numbered ones are `focus-workspace N` /
`move-column-to-workspace N` in config.kdl and `focus-workspace-N` / `move-column-to-workspace-N`
as `Action` strings (`workspaceNumberAction` parses them). No Mod+Ctrl+letter/digit outside
macOS: Ctrl+Alt is AltGr on Windows. `focus-tab-or-workspace-down/up` (niri:
`focus-window-or-workspace-down/up`) exists but is unbound.

URL field: input with no dot and no space → search engine (configurable, default DuckDuckGo).

## Config (KDL in userData)

`config.kdl` (niri-style KDL v2, parsed with `@bgotink/kdl`, bundled by esbuild).
Booleans are KDL v2 keywords: `#true` / `#false` (a bare `true` is a syntax error). `config-kdl.ts` maps the document onto the raw object that
`config.ts`'s `parseConfig` validates (single source of validation) and renders a commented
default file; `config-file.ts` finds/creates it. Nodes: `input { mod-key "Alt"|"Ctrl"|"Super" }`
(Option/Cmd/Win spellings accepted), `layout { gaps N; preset-column-widths { proportion X… };
default-column-width { proportion X; } }`, `animations { duration-ms N | off }`,
`search-url "…%s…"`, `tabs { discard-after-minutes N }`, `adblock { enabled #true|#false }`. Warnings use KDL paths
(`layout.gaps: …`); unknown nodes warn with their line; a syntax error warns with line/column
and uses defaults; an invalid file is never overwritten. A legacy `config.json` (≤ 0.1.1) is
converted once (→ `config.json.bak`); a broken one is left alone.
**`binds`** (`main/binds.ts`): niri syntax `Mod+Shift+H { move-column-left; }`; present = the
complete list (niri semantics, empty = nothing bound); absent = built-in `BINDINGS`. Modifier
tokens `mod` / `primary` (Cmd on macOS, Ctrl elsewhere) / `shift` / `alt` / `ctrl` / `super`;
niri key names → `KeyboardEvent.code`; lenta's and niri's action names (`focus-window-down`,
`maximize-column`, `close-window`, …). Errors (all block a reload; at startup the built-ins
stay): unknown key/modifier/action, missing or multiple actions, duplicates (canonical
modifier set + code, with both lines), printable keys without a modifier (only F-keys may).
Generated config.kdl contains the full block for the current platform (`renderBindsKdl`).
`matchAction(..., config.binds)` reads the current config at key time, so binds reload live.
The new-tab page's cheat sheet is built from the binds in effect (`cheatSheet` /
`chordLabel`: ⌃⌥⇧⌘ symbols on macOS, "Alt+H" elsewhere; partially bound rows name only the
bound actions). `newtab.html` has no scripts; the tab preload fills `#keys` from a sync IPC
(`tab:cheat-sheet`) that main answers only when the sending frame is `NEW_TAB_URL`
(`main/pages.ts` holds the bundled pages' URLs).
**Live reload** (`main.ts` `watchFile`, folder watch + 250 ms debounce, so editors' atomic
rename-saves are caught): `readConfigFile` → if `errors` (syntax or invalid value; unknown
settings are only `warnings`) the previous config stays and `Strip.showConfigError` shows
`reloadErrorMessage(...)` in the bar for 8 s; otherwise `Strip.applyConfig`: Mod/search read
`#config` at use time, presets via the engine's pure `setWidthPresets` (columns keep the nearest
fraction), `Animator.setDuration`, discard timer restarted, `#relayout(false)`. Bar priority:
permission prompt > config error > Google sign-in notice. `LENTA_USER_DATA` overrides
the userData dir (tests/smoke scripts use a throwaway profile).

## Session

`session.json` in userData, versioned (v3): `workspaces` (non-empty ones, top to bottom) +
`activeWorkspace`; each workspace: columns → tabs `{url, title}` (`""` = new-tab page),
`focusedTab`, `width` **as a fraction** (mapped to the nearest preset on restore, so editing
presets never scrambles a session), `maximized`, plus `focusedColumn`. Written debounced (1 s,
atomic temp+rename) on layout changes and navigations, and flushed synchronously on window
`close`. Restore is **lazy**: tabs load the first time their view becomes visible; until then
URL/title come from the session. Built via the engine's pure `restoreLayout` (drops empty
columns, clamps indices) per workspace, via `restoreWorkspaces`. Only http(s)/file/about/data
URLs are restored. v1/v2 files (before workspaces) load as a single workspace. An empty active
workspace isn't saved; the one above it comes back active.

**History (session v2):** each tab may carry `history { entries: [{url,title}], index }` —
URLs and titles only (no Chromium `pageState`), trimmed by `trimHistory` to 50 entries around
the shown one (≤ 10 forward). `#tabHistory` reads `navigationHistory` (new-tab page as `''`,
crash page left out); lazily restored and discarded tabs come back through
`navigationHistory.restore()`. v1 files still parse; entries with unsafe URLs are dropped (the
whole history if the shown entry is unsafe).
## Out of scope (for now)

Bookmarks, history UI, extensions, sync, downloads UI, multiple windows, settings UI.

## How we work

1. Build in small steps. After each step: exact run/test instructions, then **wait for the
   user's confirmation** before continuing.
2. One git commit per working step. Keep `npm test` and `npm run typecheck` green.
3. Step order:
   1. skeleton + layout engine + tests
   2. one window with columns of views, Mod+H/L, animated scrolling
   3. new/close tab, URL bar, search
   4. stacking, consume/expel, widths, maximize
   5. overview with snapshots
   6. session persistence + config
   7. polish, README with GIF placeholder and keybinding table

## Packaging

`electron-builder.yml`: dmg (arm64 + x64), AppImage + deb, NSIS; output in `release/`
(git-ignored); only `dist/**`, `package.json` and `LICENSE` go into `app.asar` (runtime
dependencies are bundled by esbuild, so `!node_modules/**` keeps their copies out; the ad
blocker's preload is copied into `dist/`). `npm run dist` builds for the current OS. **Unsigned** (`mac.identity: null`):
macOS gets Electron's ad-hoc linker signature, which runs locally but Gatekeeper blocks
quarantined downloads — README documents `xattr -dr com.apple.quarantine` / Open Anyway.
Signing + notarization needs an Apple Developer ID (not set up). The icon is `build/icon.svg`,
rendered to `build/icon.png` by `npm run icon` (Electron offscreen render; capturePage on a
hidden transparent window fails with UnknownVizError). `npm audit` moderate findings are all
inside electron-builder's tooling; production deps are clean.

## History and bookmarks

- **`main/history.ts`** (`History`, Node fs only): one entry per URL (`url, title, visits,
  lastVisit`), http(s) only; a visit within 1 s of the last one isn't counted; `frecency` = visits
  halving every 30 days; entries older than `keepDays` are pruned (load, config reload), capped
  at 50k. Saved debounced (2 s) and flushed on window close. `search` = every word in title/URL,
  by frecency. `complete(typed)` = inline address completion: matches ignore scheme and `www.`
  unless typed; while still typing the host it completes to `host/`, past it to the most likely
  whole address.
- **`main/bookmarks.ts`**: `bookmarks.json`, saved at once; `toggle` (http(s) only), `search`
  newest first.
- **Strip:** `did-navigate` and main-frame `did-navigate-in-page` record visits,
  `page-title-updated` fixes titles (when `history.enabled`). `toggle-bookmark` (Primary+D, star
  button via `shell:bookmark-toggle`), `clear-history` (unbound). `ShellState.bookmarked` (null
  off web pages). Invoke handlers on the shell: `searchPages(query)` → bookmarks first, then
  history, minus URLs open in tabs, max 8; `completeUrl(typed)`; `openUrl(url)` opens a column.
- **Shell:** the URL field requests a completion after each insertion at the end and shows it
  selected (stale answers dropped); Tab accepts. The overview search lists the pages under the
  field (`.ov-results`); arrows/Tab step through matching tiles, then the pages; Enter on a
  page closes the overview back to where it was and opens the page in a new column.
- Config: `history { enabled #true; keep-days 90 }`.

## Updates

`electron-updater` (MIT, bundled by esbuild like the rest; it reads the release's `latest*.yml`
and `app-update.yml` that electron-builder's `publish: github` writes). `updates.ts` (pure):
`updateMode` = `install` on Windows NSIS and Linux AppImage (`APPIMAGE` env), `notify` on macOS
(unsigned: Squirrel.Mac would refuse) and .deb, `off` unpackaged or with `updates { check #false }`;
`compareVersions`, `parseLatestRelease` (GitHub `releases/latest`: published, non-prerelease,
github.com page only), `DismissedUpdate` (`updates.json`). `updater.ts`: first check after 30 s,
then every 6 h. install: `autoDownload`, `autoInstallOnAppQuit`, `update-downloaded` → bar
"ready" (Restart now → `quitAndInstall`, Later → on quit). notify: `net.fetch` the releases API
→ bar "out" (Open → `shell.openExternal` of the release page; either answer dismisses that
version). Drafts are invisible to both, so publishing the release is what ships it.
`LENTA_UPDATE_AS_VERSION=x.y.z` makes a source build check (notify mode) as that version. Never in
demo mode. Only the notify path is tested live (macOS); the install path is electron-updater's
standard flow.

## Mouse and touchpad

- **Where the wheel is caught:** in the pages, not in main. Electron's `before-mouse-event` never
  sees wheel events (only clicks and moves), and `input-event` reports them without deltas.
  `preload/wheel.ts` (shared by the tab preload and the shell preload) listens with `passive:
  false`. With a modifier held, it asks main synchronously (`input:wheel`, `sendSync`) and
  cancels the event if main says it's lenta's. Without one, a sideways swipe the page can't use
  (decided at the gesture's first event: `scrollsSideways` along the composed path, or
  `defaultPrevented`) goes to `input:wheel-pan`. Plain scrolling never waits on main. Not in
  cross-origin iframes (main-frame preload).
- **`main/wheel.ts` (`WheelGestures`, pure):** a gesture is events < 150 ms apart (momentum
  included), classified at its first event: Mod + sideways → `pan`; a matching wheel binding →
  `bind`; else `pass`. Chromium's DOM can't tell a touchpad from a mouse, so steps count
  `wheelDelta / 120` "ticks" (a notch = 1, ~40 px of touchpad on macOS = 1, verified on real
  hardware). Bindings with `cooldown-ms` (workspaces) fire once per gesture; others fire per
  tick. Shift + wheel turned sideways by macOS maps back to the vertical binding.
- **Wheel binds:** niri's `WheelScrollDown/Up/Left/Right` key names, `cooldown-ms=N` property
  (`Binding.cooldownMs`); a wheel needs a non-Shift modifier ("would block scrolling"); not in the
  cheat sheet. Defaults are niri's (Mod = workspaces, Mod+Shift = columns, Mod+Ctrl = move).
  `new-binds.ts` offers them as one group ("mouse wheel", offered-key `wheel`) to configs that
  bind no wheel at all.
- **Pan (`Strip.#pan` / `#endPan`):** the animator jumps with the fingers (clamped to the
  strip). When the gesture ends, `snapView(layout, offset, w, gap, direction)` (core) picks the
  next column edge in the direction travelled (summed finger deltas; < 8 px = nearest). If the
  view can't move (everything fits, or at the end), the swipe moves focus a column instead.
- **Mod + drag (`Strip.#startDrag` / `#dragTick` / `#endDrag`):** `preload/drag.ts` catches a
  Mod+`pointerdown` (pointer events come before mouse events, so pages with their own pointer
  dragging never start it), asks main (`input:drag-start`, sync), and if it's a drag swallows
  every pointer/mouse/click event until the release (`input:drag-end`); the click after an
  Option+press would otherwise download a link. Main follows the pointer by polling
  `screen.getCursorScreenPoint()` every 16 ms (the page needn't see moves), so it works over any
  view. Past 5 px the view is raised and follows (never above the top bar), the ring hides, the
  strip scrolls near the window's sides, and core `dropTarget` / `dropMarker` (drop.ts: side
  quarter or gap = column of its own, middle = stack above/below the tab under the pointer)
  give the target and the bar the shell draws in the gap (`shell:drop-marker`). The drop runs
  core `moveTab` (a lone tab takes its column and width along; out of a stack = default width;
  same place = focus only) keeping the scrolled offset. Escape (before-input-event) or the
  window's blur cancels. Within the active workspace only; across workspaces = the overview.
- **Mouse back / forward buttons:** the tab preload's `mouseup` with button 3/4 →
  `tab:mouse-history`.
- `LENTA_DEBUG_WHEEL=1` logs every wheel event main gets and what it made of it.

## Ad blocker

`@ghostery/adblocker-electron` (MPL-2.0) supplies the engine only; lenta wires it into the
default session itself (`main/adblock.ts`) instead of `enableBlockingInSession`, so it can skip
pages and count blocks. Pieces:

- **`adblock-policy.ts`** (pure): `adblockSite(url)` = registrable domain via `tldts`
  (`allowPrivateDomains`, so alice.github.io ≠ bob.github.io; localhost/IPs = host; undefined for
  non-http(s)), `isSignInUrl` (built-in OAuth/SSO host list), `blocksOnPage`.
- **`adblock-sites.ts`**: sites switched off, `adblock-sites.json` (`{version:1, off:[…]}`),
  written atomically via `json-file.ts` (shared with `permissions.json`).
- **`adblock-cache.ts`** (`EngineCache`, pure, deps injected): `<userData>/adblock/engine.bin` +
  `meta.json` (`fetchedAt`, `lists`). Loaded synchronously at startup (~10 ms); a refresh runs
  10 s after start and is re-checked hourly, only when stale (> 24 h, or the list set changed);
  one at a time; a failure keeps the current engine and blocks retries for an hour; a new engine
  is load-tested before it replaces the cache. Version-mismatched caches (library upgrade) fail
  to deserialize → treated as missing.
- **Download + compile**: `net.fetch` (Chromium stack, system proxy) of
  `adsAndTrackingLists` minus Peter Lowe's list (non-commercial terms), with an `ok` check and a
  60 s timeout; parsing (~1–2 s CPU) runs in a **utility process** (`adblock-compile.ts` →
  `dist/adblock-compile.cjs`), never the main process.
- **Hot path**: `onBeforeRequest` passes main frames, sign-in URLs and requests without a
  `webContents` (downloads, service workers, our own fetches) straight through; the per-tab
  "does the blocker apply to this page" verdict is memoized by URL; `engine.match` is ~4 µs.
  `onHeadersReceived` (CSP filters) judges a main-frame response by its own URL (the tab still
  shows the old one). Only one listener per webRequest event exists in Electron: anything else
  needing webRequest must go through `Adblock`.
- **Cosmetics**: the library's preload (`@ghostery/adblocker-electron-preload`) is copied to
  `dist/adblock-preload.cjs` and registered with `session.registerPreloadScript` (it runs in every
  frame, the shell too); its two `ipcMain.handle` channels apply the same page check, using the
  sender's URL, not the URL the page passes. `build.mjs` rewrites the library's
  `require.resolve`-based `preload_path.js` to point at that copy (node_modules isn't packaged).
- **UI**: `ShellState.adblock` (`on`/`off`/`unavailable`, site, count; null on non-web or sign-in
  pages or when disabled); counts reset on `did-navigate`, pushed at most every 250 ms and only for
  the focused tab. Shield click / `toggle-adblock-for-site` (Mod+B) toggles the site and reloads.

## Demo recording (docs/demo.gif)

`npm run demo` (`scripts/record-demo.mjs`, macOS; needs `brew install ffmpeg gifski` and Screen
Recording permission for the launching app) starts lenta with `LENTA_DEMO=1` (`main/demo.ts`):
throwaway profile (no legacy carry-over, never the real session), five fixed tabs, a fixed
1280×800 always-on-top window, no cursor (pages via insertCSS, the shell via the
`--lenta-demo` argument → `.demo` class; ffmpeg's `-capture_cursor 0` alone is not enough), the
Wikipedia fundraising banners hidden, and a key overlay (a transparent `WebContentsView` kept on
top) labelling each action with its real chord. It waits for the tabs to load and the pointer to
leave the window, then reports `ready` (window bounds + scale) on stdout; the recorder sends JSON
commands on stdin (`action` → `strip.dispatch`, `key`, `type`, `quit`) with ~0.4–1.3 s pauses,
records the screen with ffmpeg avfoundation, crops the window and encodes 1100 px / 20 fps with
gifski (quality lowered until ≤ 8 MB). The scenario (0.6) moves a column to a second
workspace, opens a tab there, comes back, stacks, picks the second workspace in the overview and
ends with a tab search (so the loop cuts from there back to the first frame).

## CI and releases

- `.github/workflows/ci.yml`: on push to main and PRs — `npm ci` (with
  `ELECTRON_SKIP_BINARY_DOWNLOAD`), typecheck, test, build on ubuntu/macos/windows, Node 24.
  That's why `scripts/build.mjs` imports `electron` lazily (only `--dev` needs the binary).
- `.github/workflows/release.yml`: on a `v*` tag, each OS checks the tag equals
  `v` + package.json version, tests, builds and runs `electron-builder --publish always` into a
  **draft** GitHub release (GITHUB_TOKEN, `contents: write`). Releasing = bump version, commit,
  tag, push the tag, then review and publish the draft.

## Conventions & gotchas

- Strict TypeScript (`strict`, `noUncheckedIndexedAccess`).
- Renderer is sandboxed: `contextIsolation: true`, `nodeIntegration: false`, typed IPC via
  preload only. Tab views get `tab-preload.cjs` (permission states) plus the ad blocker's
  session-wide cosmetic preload.
- macOS needs an application menu with Edit roles (copy/paste/undo/select-all) or Cmd+C/V
  won't work in web content. On Windows/Linux hide the menu bar so Alt doesn't toggle it.
- **Discarding** (`main/discard.ts`, `config.discardAfterMinutes`, default 30, 0 = off): a loaded
  tab hidden that long — never the focused one, never `isCurrentlyAudible()`, never one typed
  into (keyDown/char `input-event`) within `TYPING_GRACE_MS` = 30 min — gets its view
  replaced by a fresh lazy one (same id, URL, title, snapshot) via the `pendingUrl` path; the
  old contents are closed. The `destroyed` handler only removes a tab if the destroyed contents
  are still the tab's current ones. Back/forward history survives (via `#savedTab`); page state (scroll, forms) is lost. Skipped while the
  overview is open (it hides every view).
- **Crash reports:** Crashpad is started first thing in `main.ts` with `uploadToServer: false`;
  `crashDumps` is set to `<userData>/Crashpad` (so throwaway profiles keep their own). Main and
  renderer crashes leave `.dmp` files in `Crashpad/pending` (verified with `process.crash()` and
  `forcefullyCrashRenderer()`). Never uploaded.
- **Single instance per profile** (`app.requestSingleInstanceLock()` in `main.ts`, after the
  userData override): a second launch focuses the running window and quits — two instances
  would race over `session.json` (seen as `ENOENT … session.json.tmp`) and overwrite each other's
  tabs, permissions and config watching. Smoke scripts using separate `LENTA_USER_DATA` profiles
  don't collide.
- **Crashed tabs:** on `render-process-gone` (not `clean-exit`) the tab records `crashedUrl`
  and loads bundled `renderer/crashed.html`. URL bar, session and discard all use
  `crashedUrl`; Mod+Shift+R loads it (not a reload of the crash page). Any real navigation
  (`did-navigate` to something else) clears it. Listeners use `#currentTab(id, contents)` so
  events from replaced (discarded) contents are ignored.
- **Permission bar:** undecided asks go to `Strip.askPermission` (routed from `main.ts`) and
  queue per tab (`Tab.prompts`). The focused tab's oldest prompt shows in a bar under the top
  bar; while it's shown the views are inset by `PROMPT_BAR_HEIGHT` (`#topInset`, relayout on
  change) because views sit above the shell. Choices: once (not remembered) / always / block
  (remembered in `permissions.json`) / × dismiss (denied, not remembered). A remembered answer
  also settles other queued prompts of that tab. Navigation, close, discard or crash resolve a
  tab's pending prompts as denied. Background tabs' pending prompts mark their minimap dot.
  No bar over the overview.
- **Site indicator:** `ShellState.site` lists the focused tab's remembered decisions (http/https
  origins only); the top-bar `#site-perms` button shows them and its click forgets the site.
- **Permission state correction** (`src/preload/tab-preload.ts`, tabs' only preload): Electron's
  permission checks are yes/no, so undecided would read as `denied` and sites that check first
  (webmail notifications) would never ask. The preload runs before page scripts (main frame
  only) and, via `contextBridge.executeInMainWorld`, overrides `Notification.permission` and
  `navigator.permissions.query` to read `default`/`prompt` when undecided. The state comes from
  a sync IPC (`tab:permission-state`) that main answers from `permissions.json` using the
  *sending frame's* URL, never page input; insecure pages and unknown names keep the native
  answer. Nothing is added to `window`. Not covered: cross-origin iframes, service workers.
- **User agent:** `app.userAgentFallback` has the `Electron/x` and `lenta/x` tokens
  stripped (`main/user-agent.ts`) so sites see plain Chrome. Client Hints brands still say
  "Chromium" (not "Google Chrome").
- **Google sign-in: not supported, by decision — no fingerprint spoofing.** accounts.google.com
  blocks Electron browsers at the identifier step ("This browser or app may not be secure"),
  before any account lookup. Diagnosed 2026-12-18 with a reserved test address: a Firefox
  identity (UA, hidden `userAgentData`/`vendor`) and a Chrome UA with hidden `userAgentData`
  were both blocked; Electron sends no `Sec-CH-UA*` headers at all and `window.chrome` differs
  from real Chrome. Third-party OAuth popups ("Sign in with Google" on Notion) passed the
  identifier step. lenta stays an honest Chrome UA everywhere and instead shows a notice on
  the block page (`main/google-signin.ts` → `Tab.notice`, also on `did-navigate-in-page`
  because the sign-in is a SPA) offering `shell.openExternal(continue URL)`. The bar under the
  top bar shows a `Bar` = permission prompt (priority) | sign-in notice.
- **Permissions** (`main/permissions.ts` policy, `main/site-permissions.ts` store, wired in
  `main.ts` on `session.defaultSession`): `classifyRequest` → always allowed
  (`clipboard-sanitized-write`, `fullscreen`, `mailto:`/`tel:` links), always denied (devices,
  screen capture, unknown, dangerous external schemes like `file:`/`smb:`/`ms-msdt:`), or *ask*
  for site keys (`camera`, `microphone`, `geolocation`, `notifications`, `midi`,
  `clipboard-read`, `external:<scheme>`). Asks first consult `permissions.json` (per requesting
  origin: allow/block); checks (`permissions.query`, notifications) are answered from it only
  and never prompt. Denials log origin + external scheme only.
- Chromium logging is set to fatal-only (`--log-level=3`): routine network noise (aborted TLS
  handshakes) otherwise floods stderr. Our own `console.warn`s are unaffected.
- Shell webContents also needs `before-input-event` handling, or bindings die while the URL
  field is focused.
- **Layout focus changes only by keyboard or a user click** (`input-event` mouseDown), never on
  a webContents `focus` event: pages autofocus on load. A page grabbing keyboard focus while
  not layout-focused gets focus handed back to the focused tab.
- **Visibility toggles can drop keyboard focus** (Chromium/macOS: `setVisible` on any view while
  others move can leave *no* webContents focused, so Mod keys die). `Strip` re-focuses the
  layout-focused tab after any frame that toggled visibility, but only if nothing in the
  window holds focus (never steals from the URL field).
- **Tabs:** new tab = bundled `renderer/newtab.html` (URL bar shows it as empty) + URL field
  focused. Closing the last tab opens a new-tab page instead of quitting. A tab whose contents
  get destroyed (page `window.close()`) is removed from the layout.
- **Tab search** (Mod+/, `search-tabs`; or `/` inside the overview): the overview opens with a
  search field (`OverviewPayload.startSearch`, or IPC `overviewSearch` if already open). Matching
  (`renderer/tab-search.ts`): every word in title or URL, case-insensitive. Non-matching tiles get
  `.dim`; the selection jumps to the first match; arrows / Tab step through matches in strip
  order; Enter opens a matching selection; Escape clears the query, then cancels. Plain hjkl stay
  navigation outside the search field.
- **Reopen closed tab** (Mod+Shift+T, `reopen-closed-tab`): `#removeTab` remembers up to 25
  closed tabs as `{ placement: placementOf(...), saved: #savedTab(...) }` (blank new tabs and
  page-destroyed contents are skipped). Reopening creates a lazy tab from `saved` (so history is
  restored like after a discard) and puts it back with the engine's pure `insertTab`: into its
  old stack next to the remembered neighbour if that tab still exists, else as its own column at
  the old index (clamped) with its old width. In memory only (not in the session).
- **Popups** (`setWindowOpenHandler` → `allow` + `createWindow`): Chromium's pre-made popup
  contents (`options.webContents`, untyped) are adopted into a new column's
  `WebContentsView`, so `window.opener`/`postMessage` and POST bodies work — OAuth "Sign in
  with Google" flows rely on this. noopener links get no opener, as the page asked.
  `outlivesOpener: true`: closing the opener tab never closes the popup's column. Never a
  native window.
- **Two modifier families** (`main/keybindings.ts`): `mod` (configurable, strip navigation) and
  `primary` (Cmd on macOS, Ctrl elsewhere) for browser keys — find, zoom, devtools. Each
  binding lists its exact modifier tokens; Mod bindings are listed first and win if Mod and
  primary are the same key. `effectiveChords` + a test guard against conflicts per platform.
- **Find in page:** Cmd/Ctrl+F opens a find field in the top bar bound to the focused tab
  (`#findTabId`); results come from `found-in-page` (finalUpdate). Electron's
  `findInPage({ findNext: true })` means *start a new session* — used when the text changes.
  Moving focus to another tab ends find (checked in `#pushShellState`). Escape keeps the
  current match selected.
- **Zoom** (`main/zoom.ts`, Chrome's 25–500% ladder): Cmd/Ctrl+=/−/0 and `zoom-changed`
  (Ctrl+wheel; Electron only reports it) call `setZoomFactor`. Chromium keeps zoom **per site**
  in memory (same-site tabs follow; not persisted across restarts). The top bar shows a badge
  when the focused tab isn't at 100% (`ShellState.zoom`). Synthetic wheel events don't trigger
  `zoom-changed`, so wheel zoom is untested by smoke scripts.
- **DevTools:** Cmd+Option+I (macOS) / Ctrl+Shift+I or F12 toggle them for the focused tab in
  `mode: 'detach'` (a column is too narrow to dock them) — the only extra native window. A tab
  with DevTools open is never discarded.
- **Downloads** (`main/downloads.ts` on the session's `will-download`, path logic in
  `main/download-path.ts`): saved to `app.getPath('downloads')` without a dialog;
  `safeFilename` drops directories/reserved chars, `uniqueDownloadPath` numbers duplicates and
  also avoids paths of in-flight downloads. The top bar shows the latest one (progress throttled
  to 200 ms) and reveals it via `shell.showItemInFolder` on click. Full downloads UI: out of scope.
- **URL field** (`main/url-input.ts`): scheme → as is; `localhost[:port]` → http; contains a
  space or no dot → search (`config.searchUrl`, `%s`); otherwise https://. While editing, state
  pushes don't overwrite the field; "editing" = `document.hasFocus() && activeElement === field`
  (activeElement alone stays on the field after focus moves into a tab view).
- **Snapshots** (`main/snapshots.ts`, 640px-wide JPEG data URLs): taken when a tab leaves the
  viewport (it's still visible as a pre-warmed neighbour, so not blank), every 10 s for
  in-viewport tabs, after a visible tab finishes loading, and of all visible tabs when the
  overview opens (≤400 ms budget). Hidden views can't be captured: a tab that was never on
  screen shows a hostname placeholder.
- **Overview:** main hides every view (`#overview` flag in `applyFrame`), focuses the shell and
  sends `OverviewPayload` (LayoutState + snapshots). The renderer runs selection on a copy of the
  state **with the same `core/layout` engine** (arrows/hjkl = focusLeft/…), zooms via CSS
  transform, and on exit animates to the target's `computeLayout` offset, then sends
  `overviewPick`; main does `focusTab` + an un-animated relayout. Enter / click / Mod+O commit
  the selection; Escape returns to the tab focused at open. Other Mod actions are swallowed
  while the overview is open so the two states can't diverge.
- Pure, unit-tested pieces of `main/` (`keybindings.ts`, `animator.ts`, `url-input.ts`, `config*.ts`, `session.ts`) take no Electron imports;
  the animator gets an injected clock/scheduler.
