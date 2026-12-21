// config.kdl ↔ Config. Pure (text in, text out); validation stays in config.ts. Unit-tested.
import { getLocation, InvalidKdlError, parse, type Document, type Node } from '@bgotink/kdl';
import { DEFAULT_CONFIG, parseConfig, type Config, type ConfigResult } from './config.ts';

/**
 * `warnings` lists everything worth logging. `errors` is the subset that makes the file unusable
 * as written — a syntax error or an invalid value (which fell back to its default) — so a live
 * reload keeps the previous config instead. Unknown settings are only warnings.
 */
export interface KdlConfigResult extends ConfigResult {
  readonly errors: readonly string[];
}
import { parseBinds, renderBindsKdl } from './binds.ts';
import type { Binding, ModKey } from './keybindings.ts';

/** niri-style names for Mod; Option/Cmd/Win spellings are accepted too. */
const MOD_NAMES: Record<string, ModKey> = {
  alt: 'alt',
  option: 'alt',
  ctrl: 'ctrl',
  control: 'ctrl',
  super: 'meta',
  meta: 'meta',
  cmd: 'meta',
  command: 'meta',
  win: 'meta',
};

/** Where each validated setting lives in config.kdl, to phrase warnings in the file's terms. */
const KDL_PATHS: Record<string, string> = {
  mod: 'input.mod-key',
  gap: 'layout.gaps',
  widthPresets: 'layout.preset-column-widths',
  defaultWidth: 'layout.default-column-width',
  animationMs: 'animations.duration-ms',
  searchUrl: 'search-url',
  discardAfterMinutes: 'tabs.discard-after-minutes',
  adblock: 'adblock.enabled',
  swipeStrip: 'gestures.swipe-strip',
  historyEnabled: 'history.enabled',
  historyKeepDays: 'history.keep-days',
  updatesCheck: 'updates.check',
  workspaces: 'workspace',
};

/** Parses config.kdl text into a validated Config. Never throws; problems become warnings. */
export function parseConfigKdl(text: string): KdlConfigResult {
  let doc: Document;
  try {
    doc = parse(text, { storeLocations: true });
  } catch (error) {
    if (!(error instanceof InvalidKdlError)) throw error;
    const details = [...error.flat()].map((e) => (e.start ? `line ${e.start.line}, column ${e.start.column}: ${e.message}` : e.message));
    const errors = details.map((d) => `config.kdl is not valid KDL (${d}); using defaults`);
    return { config: DEFAULT_CONFIG, warnings: errors, errors };
  }

  const raw: Record<string, unknown> = {};
  const warnings: string[] = [];
  const bindErrors: string[] = [];
  let binds: readonly Binding[] | undefined;
  const unknown = (node: Node, where: string): void => {
    const line = getLocation(node)?.start.line;
    warnings.push(`unknown setting "${where}${node.getName()}"${line ? ` (line ${line})` : ''}; ignored`);
  };
  const first = (node: Node): unknown => node.getArgument(0);

  for (const node of doc.nodes) {
    const children = node.children?.nodes ?? [];
    switch (node.getName()) {
      case 'input':
        for (const child of children) {
          if (child.getName() !== 'mod-key') unknown(child, 'input.');
          else {
            const name = first(child);
            raw['mod'] = typeof name === 'string' ? (MOD_NAMES[name.toLowerCase()] ?? name) : name;
          }
        }
        break;
      case 'layout':
        for (const child of children) {
          const grandchildren = child.children?.nodes ?? [];
          if (child.getName() === 'gaps') raw['gap'] = first(child);
          else if (child.getName() === 'preset-column-widths') raw['widthPresets'] = grandchildren.map((p) => proportion(p));
          else if (child.getName() === 'default-column-width') raw['defaultWidth'] = grandchildren[0] ? proportion(grandchildren[0]) : undefined;
          else unknown(child, 'layout.');
        }
        break;
      case 'animations':
        for (const child of children) {
          if (child.getName() === 'off') raw['animationMs'] = 0;
          else if (child.getName() === 'duration-ms') raw['animationMs'] = first(child);
          else unknown(child, 'animations.');
        }
        break;
      case 'binds': {
        // Present = the complete list (niri semantics); on any error the built-in ones are kept.
        const parsed = parseBinds(children);
        if (parsed.errors.length > 0) bindErrors.push(...parsed.errors);
        else binds = parsed.binds;
        break;
      }
      case 'search-url':
        raw['searchUrl'] = first(node);
        break;
      case 'tabs':
        for (const child of children) {
          if (child.getName() === 'discard-after-minutes') raw['discardAfterMinutes'] = first(child);
          else unknown(child, 'tabs.');
        }
        break;
      case 'history':
        for (const child of children) {
          if (child.getName() === 'enabled') raw['historyEnabled'] = first(child);
          else if (child.getName() === 'keep-days') raw['historyKeepDays'] = first(child);
          else unknown(child, 'history.');
        }
        break;
      case 'workspace': {
        // niri's named workspaces: one `workspace "name"` per line, top to bottom.
        const names = (raw['workspaces'] as unknown[] | undefined) ?? [];
        names.push(first(node));
        raw['workspaces'] = names;
        for (const child of children) unknown(child, 'workspace.');
        break;
      }
      case 'updates':
        for (const child of children) {
          if (child.getName() === 'check') raw['updatesCheck'] = first(child);
          else unknown(child, 'updates.');
        }
        break;
      case 'gestures':
        for (const child of children) {
          if (child.getName() === 'swipe-strip') raw['swipeStrip'] = first(child);
          else unknown(child, 'gestures.');
        }
        break;
      case 'adblock':
        for (const child of children) {
          if (child.getName() === 'enabled') raw['adblock'] = first(child);
          else unknown(child, 'adblock.');
        }
        break;
      default:
        unknown(node, '');
    }
  }

  const result = parseConfig(raw);
  const translated = result.warnings.map((w) => {
    const key = w.slice(0, w.indexOf(':'));
    return KDL_PATHS[key] ? `${KDL_PATHS[key]}${w.slice(key.length)}` : w;
  });
  const config = binds ? { ...result.config, binds } : result.config;
  return { config, warnings: [...warnings, ...translated, ...bindErrors], errors: [...translated, ...bindErrors] };
}

/** `proportion 0.5` → 0.5; anything else (e.g. niri's `fixed 800`) is passed on to fail validation. */
function proportion(node: Node): unknown {
  return node.getName() === 'proportion' ? node.getArgument(0) : `${node.getName()} (only "proportion" is supported)`;
}

/** Renders a Config as a commented config.kdl, the way a fresh install on `platform` gets it. */
export function renderConfigKdl(config: Config, platform: string = process.platform): string {
  const modName = config.mod === 'alt' ? 'Alt' : config.mod === 'ctrl' ? 'Ctrl' : 'Super';
  const fraction = (n: number): string => String(Number(n.toFixed(5)));
  const presets = config.widthPresets.map((p) => `        proportion ${fraction(p)}`).join('\n');
  const defaultWidth = config.widthPresets[config.defaultWidthIndex] ?? config.widthPresets[0] ?? 0.5;
  return `// lenta configuration — https://github.com/Ilya-legenda/lenta#configuration
// Changes apply when you save. KDL syntax, like niri's config.

input {
    // Modifier for strip navigation: "Alt" (Option on macOS), "Ctrl" or "Super" (Cmd / Win).
    mod-key "${modName}"
}

layout {
    // Gap between columns and tabs, in pixels (0–64).
    gaps ${config.gap}

    // Widths that Mod+R cycles through, as fractions of the window.
    preset-column-widths {
${presets}
    }

    // Width of new columns (snapped to the nearest preset).
    default-column-width { proportion ${fraction(defaultWidth)}; }
}

animations {
    // Scroll and zoom duration. Replace with \`off\` to disable animations.
    ${config.animationMs === 0 ? 'off' : `duration-ms ${config.animationMs}`}
}

// Where text without a dot or with a space goes. %s is the query.
search-url "${config.searchUrl.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"

tabs {
    // Unload tabs hidden this long to save memory (0 = never). The focused tab, tabs playing
    // audio and tabs you typed into in the last 30 minutes are never unloaded.
    discard-after-minutes ${config.discardAfterMinutes}
}

history {
    // Visited pages, for Mod+/ search and address completion; kept in history.json next to
    // this file. #false stops recording (what's there stays until it's cleared or expires).
    enabled ${config.historyEnabled ? '#true' : '#false'}
    // Forget pages not visited for this many days (1–3650).
    keep-days ${config.historyKeepDays}
}

// Named workspaces, like niri's: they stay even when empty, at the top in this order, and keep
// their tabs across restarts. Bind them with \`focus-workspace "chat"\` and
// \`move-column-to-workspace "chat"\`.
${config.workspaces.length > 0 ? config.workspaces.map((name) => `workspace ${JSON.stringify(name)}`).join('\n') : '// workspace "chat"'}

updates {
    // Look for new lenta versions on GitHub (every 6 hours). On Windows and the Linux AppImage
    // they download and install on restart; elsewhere the bar links to the release.
    check ${config.updatesCheck ? '#true' : '#false'}
}

gestures {
    // Two-finger sideways swipe on a touchpad scrolls the strip (it settles on a column), where
    // the page under the pointer can't scroll sideways itself. #false: only with Mod held.
    swipe-strip ${config.swipeStrip ? '#true' : '#false'}
}

adblock {
    // Built-in ad and tracker blocker (EasyList, EasyPrivacy and uBlock Origin's filters, updated
    // daily). #false turns it off everywhere; the shield in the top bar (Mod+B) turns it off for
    // one site. Sign-in pages and lenta's own pages are never filtered.
    enabled ${config.adblock ? '#true' : '#false'}
}

// Key bindings. This list replaces the built-in one: remove a line to unbind a key.
// Modifiers: Mod (mod-key above), Primary (Cmd on macOS, Ctrl elsewhere), Shift, Alt, Ctrl, Super.
// Actions use niri's names where there's one (focus-window-down, maximize-column, …).
${renderBindsKdl(platform, config.binds)}`;
}
