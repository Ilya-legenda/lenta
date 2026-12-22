# lenta

*lenta* (Russian «лента»: strip, ribbon) is a keyboard-driven desktop web browser inspired by
[niri](https://github.com/YaLTeR/niri), the scrollable-tiling Wayland compositor. There is no
tab bar: every tab is a column on an infinite horizontal strip, and you move along it with the
keyboard.

![lenta demo](docs/demo.gif)

## How it works

- **Tabs are columns.** A new tab opens as a new column to the right of the focused one.
  Existing columns never resize.
- **Stacks.** A column can hold several tabs stacked vertically, sharing its height.
- **Minimal scrolling.** The view scrolls just enough to keep the focused column fully visible,
  with a short ease-out animation (niri's default behavior).
- **Widths.** Columns are 1/3, 1/2 or 2/3 of the window, or maximized to full width.
- **Workspaces.** Like niri's: strips stacked vertically, each with its own columns, sliding
  up and down as you switch. There's always an empty one at the bottom; an emptied one
  disappears once you leave it. Named ones (`workspace "chat"` in the config) stay, empty or
  not, with their name in the top bar and the overview.
- **Overview.** Zoom out to every workspace at once, pick a tab and zoom back in on it, or drag
  tiles between columns, stacks and workspaces. `Mod+/` searches open tabs, bookmarks and history.
- **Mouse and touchpad, the niri way.** A two-finger sideways swipe scrolls the strip and settles
  on a column; `Mod` + swipe or wheel switches workspaces; `Mod` + drag moves a tab.
- **History and bookmarks.** The address bar completes from history; `Cmd/Ctrl+D` bookmarks.
- **Session restore.** Columns, stacks, widths, URLs, back/forward history and focus are restored on launch. Tabs
  load lazily, when they first scroll into view.
- **Ad and tracker blocking, built in.** A shield in the top bar counts what was blocked on the
  page; click it (or `Mod+B`) to turn blocking off for a site. See
  [Ad and tracker blocking](#ad-and-tracker-blocking).
- **Configured like niri.** One `config.kdl` in niri's syntax, `binds` included, applied as soon
  as you save it. Updates install themselves on Windows and the Linux AppImage.

## Install

Download the installer for your system from
[Releases](https://github.com/Ilya-legenda/lenta/releases):

| OS | File |
|----|------|
| macOS (Apple Silicon / Intel) | `lenta-<version>-arm64.dmg` / `lenta-<version>.dmg` |
| Linux | `lenta-<version>.AppImage` or `lenta_<version>_amd64.deb` |
| Windows | `lenta-Setup-<version>.exe` |

The builds aren't code-signed yet, so the first launch needs one extra step:

- **macOS:** after dragging lenta into Applications, run
  `xattr -dr com.apple.quarantine /Applications/lenta.app`, or try to open it once and then
  choose **Open Anyway** in System Settings → Privacy & Security.
- **Windows:** in the SmartScreen dialog, click **More info → Run anyway**.
- **Linux (AppImage):** `chmod +x lenta-*.AppImage`, then run it.

## Getting started

Requires Node.js 23.6 or newer. It runs on macOS, Linux and Windows. Development and testing
happen mostly on macOS (Apple Silicon).

```sh
npm install
npm start          # build and launch
npm run dev        # rebuild and restart on every change
npm test           # unit tests (node:test, no Electron needed)
npm run typecheck
npm run build      # bundle into dist/
npm run dist       # installers for the current OS in release/
```

## Keybindings

`Mod` is **Option (⌥)** on macOS and **Alt** on Linux and Windows. You can change it in the
[config](#configuration). Keys are matched by physical position, so they work on any keyboard
layout.

> **On Linux**, many desktops (GNOME, KDE, most tiling window managers) keep Alt + drag and
> Alt + wheel for moving windows, so those never reach lenta. If your keys are taken, set
> `mod-key "Super"` (or `"Ctrl"`) in `input { }` — or, under niri itself, any key niri leaves
> free.

| Keys | Action |
|------|--------|
| `Mod+H` / `Mod+L` | Focus column left / right |
| `Mod+J` / `Mod+K` | Focus tab down / up within the column |
| `Mod+Shift+H` / `Mod+Shift+L` | Move column left / right |
| `Mod+T` | New tab (new column, focus the address bar) |
| `Mod+W` | Close tab |
| `Mod+Shift+T` | Reopen the last closed tab, where it was, with its history |
| `Mod+E` | Edit the current tab's address |
| `Mod+R` | Cycle column width (1/3 → 1/2 → 2/3) |
| `Mod+F` | Maximize / unmaximize column |
| `Mod+,` | Consume the next column's top tab into the focused column |
| `Mod+.` | Expel the focused tab into its own column |
| `Mod+O` | Toggle overview |
| `Mod+/` | Search tabs: overview with a search field |
| `Mod+[` / `Mod+]` | Back / forward |
| `Mod+Shift+R` | Reload |
| `Mod+B` | Turn the ad blocker off / on for this site (reloads the page) |
| `Mod+U` / `Mod+I` (or `Mod+Page_Down` / `Mod+Page_Up`) | Workspace below / above |
| `Mod+1` … `Mod+9` | Workspace 1 … 9 (counted from the top) |
| `Mod+Ctrl+Page_Down` / `Mod+Ctrl+Page_Up` (macOS also `Mod+Ctrl+U` / `Mod+Ctrl+I`) | Move the column to the workspace below / above, and follow it |
| `Mod+Shift+1` … `Mod+Shift+9` (macOS also `Mod+Ctrl+1` … `9`) | Move the column to workspace 1 … 9 |
| `Mod+Shift+U` / `Mod+Shift+I` (or with `Page_Down` / `Page_Up`) | Move the workspace down / up |

niri's `Mod+Ctrl+letter` / `Mod+Ctrl+digit` keys are bound on macOS only: on Windows, Ctrl+Alt
is AltGr, and some keyboard layouts type characters with it. `focus-window-or-workspace-down` /
`-up` (the next tab in the column, or the next workspace from its end) can be bound in
`config.kdl`.

**Mouse and touchpad**, like niri:

| Gesture | Action |
|---------|--------|
| Two-finger sideways swipe | Scroll the strip with your fingers; it settles on the next column that way. Where the page under the pointer can scroll sideways itself (a carousel, a wide table), it gets the swipe instead. If everything fits, the swipe moves focus to the next column |
| `Mod` + sideways swipe | The same, wherever the pointer is |
| `Mod` + swipe or wheel up / down | Workspace above / below: one per swipe |
| `Mod+Shift` + wheel | Focus column left / right, a column per notch |
| `Mod+Ctrl` + wheel up / down | Move the column to the workspace above / below |
| `Mod+Ctrl` (+ `Shift`) + wheel | Move the column left / right |
| `Mod` + drag a tab (left button) | Move it, like niri's interactive move: a bar in the gap shows where it lands. Near a column's side or in a gap it becomes a column of its own; over the middle of a column it joins that stack. Dragging to the window's side scrolls the strip; `Escape` cancels |
| Mouse back / forward buttons | Back / forward |

The wheel bindings live in `binds` too, with niri's names: `Mod+WheelScrollDown cooldown-ms=150 {
focus-workspace-down; }` (`WheelScrollUp`, `WheelScrollLeft`, `WheelScrollRight`; `cooldown-ms`
makes one swipe or one burst of notches a single step). They work over the page, the top bar and
the gaps between tabs, but not inside another site's iframe. `gestures { swipe-strip #false }`
in [config.kdl](#configuration) keeps plain sideways swipes for pages (`Mod` + swipe still
scrolls the strip).

**Browser keys** use the platform's usual modifier, **Cmd** on macOS and **Ctrl** elsewhere,
so they never clash with `Mod`:

| Keys | Action |
|------|--------|
| `Cmd+F` | Find in page (`Enter` / `Shift+Enter`: next / previous, `Escape`: close) |
| `Cmd+=` / `Cmd+-` / `Cmd+0` | Zoom in / out / reset (per site, like Chrome; also Ctrl + mouse wheel) |
| `Cmd+Option+I` (macOS), `Ctrl+Shift+I` or `F12` | Toggle DevTools for the focused tab, in a separate window |

**Downloads** go straight to your Downloads folder, without a dialog and never overwriting
(`report (1).pdf`). The top bar shows progress, then the finished file: click it to show it in
Finder / Explorer.

**Your own keys:** all of these live in the `binds` section of [`config.kdl`](#configuration), in
niri's syntax — edit, save, and they apply at once:

```kdl
binds {
    Mod+H { focus-column-left; }
    Mod+Shift+H { move-column-left; }
    Mod+J { focus-window-down; }      // niri's action names work (focus-tab-down too)
    Primary+F { find; }               // Primary = Cmd on macOS, Ctrl elsewhere
    F12 { devtools; }
}
```

Like in niri, `binds` is the complete list: a key that isn't listed does nothing. Modifiers are
`Mod` (your `mod-key`), `Primary`, `Shift`, `Alt`, `Ctrl` and `Super`; keys use niri's names
(`H`, `Comma`, `BracketLeft`, `Minus`, `F12`, `Left`, …). Duplicate keys, unknown actions and
plain letters without a modifier are errors — the previous bindings stay until it's fixed.
Actions: `focus-column-left/right`, `focus-window-down/up`, `move-column-left/right`, `new-tab`,
`close-window`, `reopen-closed-tab`, `edit-url`, `switch-preset-column-width`, `maximize-column`,
`consume-window-into-column`, `expel-window-from-column`, `toggle-overview`, `search-tabs`, `back`, `forward`,
`reload`, `find`, `zoom-in`, `zoom-out`, `zoom-reset`, `devtools`, `toggle-adblock-for-site`,
`focus-workspace-down/up`, `focus-workspace N`, `focus-window-or-workspace-down/up`,
`move-column-to-workspace-down/up`, `move-column-to-workspace N`, `move-workspace-down/up`.

**New keys after an update.** Since your `binds` is the complete list, keys that a newer lenta
adds (like workspaces) aren't bound for you automatically. When there are some, a bar offers
them once: **Add to config.kdl** appends them at the end of `binds`, with a comment, leaving
the rest of the file as it is; **Not now** leaves the file alone and doesn't ask again for
those keys. Keys you already use for something else are never offered.

**Address bar:** `Enter` loads, `Escape` returns to the page. Text without a dot, or with a
space, goes to the search engine. `localhost:3000` is treated as an address.

**History and bookmarks:** visited pages are remembered (`history.json`, forgotten after 90 days
by default). Typing in the address bar completes from them (`git` → `github.com/`; keep typing,
or `Tab` / `→` to accept). `Cmd+D` (`Ctrl+D`) or the star in the top bar bookmarks the page.
`Mod+/` searches bookmarks (★) and history too, listed under the field: arrows / `Tab` reach
them after the open tabs, `Enter` opens one in a new column. `clear-history` (bind it in
`binds`) forgets everything; `history { enabled #false }` stops recording.

**Overview:** every workspace, stacked like in niri. Arrow keys or `h` `j` `k` `l` move the
selection (`j` / `k` go on to the next workspace at the end of a column; `Page Down` / `Page Up`
jump a workspace); `/` starts a search across all workspaces (or open it with `Mod+/`): tabs
whose title or address don't match fade out, arrows and `Tab` step through the matches,
`Escape` clears the search. **Drag a tile** to move the tab: to another column, into a stack, or
to another workspace (onto the empty one at the bottom for a new workspace); a bar shows where
it lands, and dragging to an edge pans the overview. **Middle-click a tile** to close the tab. `Enter`, a click or `Mod+O` zooms
in on the selected tab. `Escape` returns to the tab you started from.

## Configuration

`config.kdl` is created with the defaults and comments on first launch, in the app's data
folder. The syntax is [KDL](https://kdl.dev), like niri's config:

| OS | Location |
|----|----------|
| macOS | `~/Library/Application Support/lenta/` |
| Linux | `~/.config/lenta/` |
| Windows | `%APPDATA%\lenta\` |

```kdl
input {
    mod-key "Alt"          // "Alt" (Option on macOS), "Ctrl" or "Super" (Cmd / Win)
}

layout {
    gaps 8
    preset-column-widths {
        proportion 0.33333
        proportion 0.5
        proportion 0.66667
    }
    default-column-width { proportion 0.5; }
}

animations {
    duration-ms 200        // or `off`
}

search-url "https://duckduckgo.com/?q=%s"

tabs {
    discard-after-minutes 30
}

history {
    enabled #true          // #false stops recording visited pages
    keep-days 90
}

updates {
    check #true            // #false: never look for new versions
}

workspace "work"           // named workspaces, top to bottom (none by default)
workspace "chat"

gestures {
    swipe-strip #true      // #false: a sideways swipe scrolls the strip only with Mod
}

adblock {
    enabled #true          // #false turns the ad blocker off everywhere
}
```

| Setting | Meaning |
|---------|---------|
| `input.mod-key` | Modifier for strip navigation: `"Alt"` (Option on macOS), `"Ctrl"` or `"Super"` (Cmd / Win) |
| `layout.gaps` | Gap between columns and tabs, in px (0–64) |
| `layout.preset-column-widths` | Widths cycled by `Mod+R`, as `proportion` fractions of the window |
| `layout.default-column-width` | Width of new columns (snapped to the nearest preset) |
| `animations` | `duration-ms` for scrolling and zooming, or `off` |
| `search-url` | Search engine URL; `%s` is replaced by the query |
| `binds` | Key bindings; see [Keybindings](#keybindings) |
| `tabs.discard-after-minutes` | Unload tabs hidden this long to save memory; they reload when shown again (0 = never). The focused tab, tabs playing audio and tabs you typed into in the last 30 minutes are never unloaded |
| `history.enabled`, `history.keep-days` | Remember visited pages (for address completion and `Mod+/`), forgetting those not visited for `keep-days` (1–3650, default 90) |
| `workspace "name"` | A named workspace, like niri's: it stays even when empty and keeps its tabs across restarts; the first ones are at the top, in this order. Bind it with `focus-workspace "chat"` / `move-column-to-workspace "chat"`. Removing the line makes it an ordinary workspace |
| `updates.check` | Look for new versions on GitHub every 6 hours (see [Updates](#updates)): `#true` (default) or `#false` |
| `gestures.swipe-strip` | A two-finger sideways swipe scrolls the strip where the page can't scroll sideways: `#true` (default) or `#false` (only with `Mod`) |
| `adblock.enabled` | The built-in ad and tracker blocker: `#true` (default) or `#false`. KDL v2 writes booleans with a `#` |

**Changes apply as soon as you save the file**, like in niri: gaps and widths relayout at once
(columns keep their nearest width), the new `mod-key` works on the next key press. If the saved
file has an error, lenta keeps the previous settings and says what's wrong in a bar for a few
seconds.

At startup, if a setting is invalid, only that setting falls back to its default, and a warning names it
(`layout.gaps: expected …`). Unknown settings are ignored with a warning; a syntax error is
reported with its line and column, and the defaults are used until it's fixed. An existing
`config.json` from lenta 0.1.x is converted to `config.kdl` once (kept as `config.json.bak`).

The session (`session.json`), history (`history.json`), bookmarks (`bookmarks.json`),
remembered site permissions (`permissions.json`), sites the ad
blocker is off for (`adblock-sites.json`) and the blocker's filter cache (`adblock/`) are saved
next to the config.

## Architecture

```
src/
  core/layout/  Pure TypeScript layout engine: zero Electron/DOM/Node imports
  main/         Electron main process: window, tab views, input, animation, snapshots,
                session, config
  preload/      Typed bridge between main and the shell UI
  renderer/     Shell UI: address bar, column minimap, focus ring, overview
  shared/       IPC channel names and types shared by main, preload and renderer
```

- **`core/layout`** owns the strip state: columns, stacks, focus, widths and view offset. It
  exposes pure functions (`addTab`, `focusLeft`, `consumeIntoColumn`, `computeLayout`, …) and
  is reusable outside this app. The overview runs its selection through the same engine.
  `tsconfig.core.json` and a unit test make sure no platform import sneaks in.
- **Each tab is its own `WebContentsView`**, positioned with `setBounds`. There are no
  `<webview>`s or iframes, so sites that block framing still work.
- **Input** is intercepted with `before-input-event` on every web contents. `globalShortcut` is
  not used, so nothing is captured outside the app.
- **Performance.** Only tabs on screen, plus one column on each side, are visible. The others
  are hidden and throttled. The scroll animation runs in the main process, and only views that
  actually move are touched. The overview draws downscaled JPEG snapshots, never live pages,
  so it stays smooth with 50+ tabs.

## Privacy and permissions

Every site may write to the clipboard and go fullscreen, and `mailto:` / `tel:` links open in
your mail or phone app. When a site wants more, a bar under the top bar asks you:

> **meet.google.com** wants to use your camera and microphone — Allow once · Always allow · Block · ×

- **Asked:** camera, microphone, location, notifications, MIDI, reading the clipboard, and links
  into other apps (Zoom, Slack, …).
- **Always denied:** USB / HID / serial devices, screen sharing, and links to risky schemes
  (`file:`, `smb:`, `ms-msdt:`, …).
- A background tab's question waits until you switch to it (its dot on the minimap turns
  orange). Leaving the page or closing the tab answers "no".
- "Always allow" and "Block" are remembered per site in `permissions.json` next to the config.
  When the current site has remembered decisions, an icon appears in the top bar; click it to
  forget them.
- Denied requests are logged with the site's origin only.

## Updates

lenta checks GitHub for a new release 30 seconds after launch and then every 6 hours (it asks
github.com for the latest release, nothing else is sent). On **Windows** and the **Linux
AppImage** the update downloads in the background and a bar offers **Restart now**; **Later**
installs it the next time you quit. On **macOS** (the app isn't signed, so it can't replace
itself) and for the **.deb**, the bar links to the release page instead; **Not now** skips that
version. `updates { check #false }` in `config.kdl` turns checks off. Builds run from source
(`npm start`) never check.

## Ad and tracker blocking

lenta blocks ads and trackers in every tab, popups included, with
[@ghostery/adblocker](https://github.com/ghostery/adblocker) and these filter lists: EasyList,
EasyPrivacy and uBlock Origin's filters (ads, privacy, badware, unbreak). It blocks requests and
hides the empty ad slots they leave behind.

- **The shield** in the top bar shows how many requests were blocked on the current page. Click
  it, or press `Mod+B`, to turn blocking off for the site (`example.com`, including its
  subdomains); click again to turn it back on. The page reloads either way, and the choice is
  remembered in `adblock-sites.json`.
- **To turn the blocker off everywhere**, set `enabled #false` in the `adblock` section of
  `config.kdl`. It applies as soon as you save; pages already open keep what they loaded until
  you reload them.
- **Never filtered:** lenta's own pages, sign-in pages (Google, Microsoft, Apple, GitHub, Okta,
  Auth0, …) and requests to them, page loads themselves (so downloads from links aren't touched),
  and requests not made by a tab.
- **Updates.** The lists are downloaded from GitHub (raw.githubusercontent.com) and compiled in
  the background, at most once a day; lenta starts from the cached copy, so a slow or missing
  network never delays startup. If an update fails, the cached lists stay in use. On the very
  first launch without network, pages load unfiltered until a download succeeds (retried
  hourly). Nothing about your browsing is sent anywhere.
- **YouTube:** video ads are a moving target, and lenta doesn't promise to block them.

## Crash reports

If lenta crashes, a crash report (minidump) is saved locally in the `Crashpad` folder next to
the config. Nothing is ever uploaded; attach the newest `.dmp` from `Crashpad/pending` to an
issue if you'd like it looked at.

## Known limitations

- **It's Electron.** lenta is Chromium underneath, so pages work as in Chrome, but the
  installers are ~120 MB and memory use is Chrome's. It was the way to get a real browser engine
  with full control over every tab's view; a native rewrite isn't planned.
- **Builds aren't signed.** macOS needs the Gatekeeper step under [Install](#install) and can't
  update itself (it tells you when a release is out); Windows shows SmartScreen once.
- **Tested mostly on macOS.** Windows and Linux builds pass the same tests and are built on
  every release, but get less hands-on use — reports are very welcome. Touchpad gestures were
  tuned on a MacBook; other touchpads may feel more or less sensitive.
- `Mod` + wheel and `Mod` + drag don't work inside another site's embedded frame (a YouTube
  player, a map): the page under the pointer there is a separate document lenta doesn't see.
- **Signing in to a Google account (Gmail, Drive, YouTube) doesn't work in lenta for now.** Google
  refuses sign-in from Electron-based browsers ("This browser or app may not be secure") — a
  common limitation, not specific to lenta. When that page appears, lenta offers to open the
  page you were going to in your default browser. "Sign in with Google" on other sites may
  work.
- Until you decide on a permission, sites that only *check* it see "prompt"; cross-origin
  iframes and service workers still see "denied" (an Electron limitation).

## Not yet

Extensions, sync, a downloads list, a history page, multiple windows and a settings UI are out of
scope for now.

## License

This program is free software: you can redistribute it and/or modify it under the terms of the
GNU General Public License as published by the Free Software Foundation, either version 3 of
the License, or (at your option) any later version. See [LICENSE](LICENSE).
