// `binds { … }` in config.kdl, niri-style. Pure; unit-tested.
import type { Node } from '@bgotink/kdl';
import { getLocation } from '@bgotink/kdl';
import { BINDINGS, isWheelCode, workspaceNumberAction, type Action, type Binding, type ModToken, type WorkspaceNumberAction } from './keybindings.ts';

/** Longest `cooldown-ms` accepted on a bind. */
const MAX_COOLDOWN_MS = 5000;

/** Action names accepted in binds: lenta's own, plus niri's name where there's an equivalent. */
const ACTIONS: Record<string, Exclude<Action, WorkspaceNumberAction>> = {
  'focus-column-left': 'focus-column-left',
  'focus-column-right': 'focus-column-right',
  'focus-tab-down': 'focus-tab-down',
  'focus-tab-up': 'focus-tab-up',
  'focus-window-down': 'focus-tab-down',
  'focus-window-up': 'focus-tab-up',
  'move-column-left': 'move-column-left',
  'move-column-right': 'move-column-right',
  'new-tab': 'new-tab',
  'close-tab': 'close-tab',
  'close-window': 'close-tab',
  'reopen-closed-tab': 'reopen-closed-tab',
  'edit-url': 'edit-url',
  'cycle-width': 'cycle-width',
  'switch-preset-column-width': 'cycle-width',
  'toggle-maximize': 'toggle-maximize',
  'maximize-column': 'toggle-maximize',
  'consume-into-column': 'consume-into-column',
  'consume-window-into-column': 'consume-into-column',
  'expel-from-column': 'expel-from-column',
  'expel-window-from-column': 'expel-from-column',
  'toggle-overview': 'toggle-overview',
  'search-tabs': 'search-tabs',
  back: 'back',
  forward: 'forward',
  reload: 'reload',
  find: 'find',
  'zoom-in': 'zoom-in',
  'zoom-out': 'zoom-out',
  'zoom-reset': 'zoom-reset',
  devtools: 'devtools',
  'toggle-adblock-for-site': 'toggle-adblock-for-site',
  'focus-workspace-down': 'focus-workspace-down',
  'focus-workspace-up': 'focus-workspace-up',
  'focus-tab-or-workspace-down': 'focus-tab-or-workspace-down',
  'focus-tab-or-workspace-up': 'focus-tab-or-workspace-up',
  'focus-window-or-workspace-down': 'focus-tab-or-workspace-down',
  'focus-window-or-workspace-up': 'focus-tab-or-workspace-up',
  'move-column-to-workspace-down': 'move-column-to-workspace-down',
  'move-column-to-workspace-up': 'move-column-to-workspace-up',
  'move-workspace-down': 'move-workspace-down',
  'move-workspace-up': 'move-workspace-up',
  'toggle-bookmark': 'toggle-bookmark',
  'clear-history': 'clear-history',
};

/** Actions that take a workspace number, like niri's `focus-workspace 3`. */
const NUMBERED_ACTIONS = new Set(['focus-workspace', 'move-column-to-workspace']);
/** Workspace numbers accepted in binds (1 = top). */
const MAX_WORKSPACE_NUMBER = 99;

/** The name written into a generated config.kdl: niri's where it exists, so niri users feel at home. */
const PREFERRED_NAME: Record<Exclude<Action, WorkspaceNumberAction>, string> = {
  'focus-column-left': 'focus-column-left',
  'focus-column-right': 'focus-column-right',
  'focus-tab-down': 'focus-window-down',
  'focus-tab-up': 'focus-window-up',
  'move-column-left': 'move-column-left',
  'move-column-right': 'move-column-right',
  'new-tab': 'new-tab',
  'close-tab': 'close-window',
  'reopen-closed-tab': 'reopen-closed-tab',
  'edit-url': 'edit-url',
  'cycle-width': 'switch-preset-column-width',
  'toggle-maximize': 'maximize-column',
  'consume-into-column': 'consume-window-into-column',
  'expel-from-column': 'expel-window-from-column',
  'toggle-overview': 'toggle-overview',
  'search-tabs': 'search-tabs',
  back: 'back',
  forward: 'forward',
  reload: 'reload',
  find: 'find',
  'zoom-in': 'zoom-in',
  'zoom-out': 'zoom-out',
  'zoom-reset': 'zoom-reset',
  devtools: 'devtools',
  'toggle-adblock-for-site': 'toggle-adblock-for-site',
  'focus-workspace-down': 'focus-workspace-down',
  'focus-workspace-up': 'focus-workspace-up',
  'focus-tab-or-workspace-down': 'focus-window-or-workspace-down',
  'focus-tab-or-workspace-up': 'focus-window-or-workspace-up',
  'move-column-to-workspace-down': 'move-column-to-workspace-down',
  'move-column-to-workspace-up': 'move-column-to-workspace-up',
  'move-workspace-down': 'move-workspace-down',
  'move-workspace-up': 'move-workspace-up',
  'toggle-bookmark': 'toggle-bookmark',
  'clear-history': 'clear-history',
};

/** An action as written in config.kdl: `focus-window-down`, `focus-workspace 3`. */
function actionKdl(action: Action): string {
  const target = workspaceNumberAction(action);
  if (!target) return PREFERRED_NAME[action as Exclude<Action, WorkspaceNumberAction>];
  const name = target.kind === 'focus' ? 'focus-workspace' : 'move-column-to-workspace';
  return `${name} ${target.number !== undefined ? target.number : JSON.stringify(target.name)}`;
}

/** The action a node inside a bind names, or why it can't be used. */
function parseAction(node: Node): Action | { error: string } {
  const name = node.getName();
  if (NUMBERED_ACTIONS.has(name)) {
    const n = node.getArgument(0);
    // A name, like niri's `focus-workspace "chat"` (a named workspace from the config).
    if (typeof n === 'string' && n.trim() !== '') return name === 'focus-workspace' ? `focus-workspace:${n}` : `move-column-to-workspace:${n}`;
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > MAX_WORKSPACE_NUMBER) {
      return { error: `"${name}" needs a workspace number from 1 to ${MAX_WORKSPACE_NUMBER} or a name, e.g. ${name} 1` };
    }
    return name === 'focus-workspace' ? `focus-workspace-${n}` : `move-column-to-workspace-${n}`;
  }
  const action = ACTIONS[name];
  return action ?? { error: `unknown action "${name}"` };
}

const MODIFIERS: Record<string, ModToken> = {
  mod: 'mod',
  primary: 'primary',
  shift: 'shift',
  alt: 'alt',
  option: 'alt',
  ctrl: 'ctrl',
  control: 'ctrl',
  super: 'super',
  cmd: 'super',
  command: 'super',
  win: 'super',
};

/** niri / xkb key names (case-insensitive) → KeyboardEvent.code, for keys that aren't letters, digits or F-keys. */
const NAMED_KEYS: Record<string, string> = {
  comma: 'Comma',
  period: 'Period',
  slash: 'Slash',
  backslash: 'Backslash',
  semicolon: 'Semicolon',
  apostrophe: 'Quote',
  grave: 'Backquote',
  minus: 'Minus',
  equal: 'Equal',
  bracketleft: 'BracketLeft',
  bracketright: 'BracketRight',
  left: 'ArrowLeft',
  right: 'ArrowRight',
  up: 'ArrowUp',
  down: 'ArrowDown',
  home: 'Home',
  end: 'End',
  page_up: 'PageUp',
  page_down: 'PageDown',
  return: 'Enter',
  enter: 'Enter',
  tab: 'Tab',
  space: 'Space',
  escape: 'Escape',
  backspace: 'Backspace',
  delete: 'Delete',
  kp_add: 'NumpadAdd',
  kp_subtract: 'NumpadSubtract',
  kp_0: 'Numpad0',
  wheelscrolldown: 'WheelScrollDown',
  wheelscrollup: 'WheelScrollUp',
  wheelscrollleft: 'WheelScrollLeft',
  wheelscrollright: 'WheelScrollRight',
};

/** KeyboardEvent.code for a niri-style key name, or undefined. */
export function keyCode(name: string): string | undefined {
  if (/^[a-z]$/i.test(name)) return `Key${name.toUpperCase()}`;
  if (/^[0-9]$/.test(name)) return `Digit${name}`;
  if (/^f([1-9]|1[0-9]|2[0-4])$/i.test(name)) return name.toUpperCase();
  return NAMED_KEYS[name.toLowerCase()];
}

/** The niri-style name of a code (inverse of keyCode), for writing config.kdl. */
export function keyName(code: string): string {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (/^F\d+$/.test(code)) return code;
  const entry = Object.entries(NAMED_KEYS).find(([, c]) => c === code);
  if (!entry) return code;
  // Prefer the CamelCase niri spelling for the common punctuation names.
  const camel: Record<string, string> = {
    bracketleft: 'BracketLeft',
    bracketright: 'BracketRight',
    kp_add: 'KP_Add',
    kp_subtract: 'KP_Subtract',
    kp_0: 'KP_0',
    page_up: 'Page_Up',
    page_down: 'Page_Down',
    wheelscrolldown: 'WheelScrollDown',
    wheelscrollup: 'WheelScrollUp',
    wheelscrollleft: 'WheelScrollLeft',
    wheelscrollright: 'WheelScrollRight',
  };
  return camel[entry[0]] ?? entry[0][0]!.toUpperCase() + entry[0].slice(1);
}

/** Parses "Mod+Shift+H" into modifier tokens and a key code; throws a readable message. */
export function parseChord(text: string): { mods: ModToken[]; code: string } {
  const parts = text.split('+');
  const key = parts.pop() ?? '';
  const mods: ModToken[] = [];
  for (const part of parts) {
    const token = MODIFIERS[part.toLowerCase()];
    if (!token) throw new Error(`unknown modifier "${part}" in "${text}" (use Mod, Primary, Shift, Alt, Ctrl or Super)`);
    if (!mods.includes(token)) mods.push(token);
  }
  const code = keyCode(key);
  if (!code) throw new Error(`unknown key "${key}" in "${text}"`);
  const bare = !/^F\d+$/.test(code) && mods.every((m) => m === 'shift');
  if (bare && isWheelCode(code)) throw new Error(`"${text}" has no modifier, so it would block scrolling`);
  if (bare) throw new Error(`"${text}" has no modifier, so it would block typing (only F-keys may go without one)`);
  return { mods, code };
}

/** A canonical form of a chord (modifier order doesn't matter), for duplicate checks. */
function chordKey(binding: { mods: readonly ModToken[]; code: string }): string {
  return [...binding.mods].sort().join('+') + '+' + binding.code;
}

/** Parses the children of a `binds` node. Every problem is an error (with its line). */
export function parseBinds(nodes: readonly Node[]): { binds: Binding[]; errors: string[] } {
  const binds: Binding[] = [];
  const errors: string[] = [];
  const seen = new Map<string, number | undefined>();
  for (const node of nodes) {
    const line = getLocation(node)?.start.line;
    const at = line ? ` (line ${line})` : '';
    const name = node.getName();
    let chord: { mods: ModToken[]; code: string };
    try {
      chord = parseChord(name);
    } catch (error) {
      errors.push(`binds: ${(error as Error).message}${at}`);
      continue;
    }
    const actions = node.children?.nodes ?? [];
    if (actions.length !== 1) {
      errors.push(
        actions.length === 0
          ? `binds: "${name}" has no action, e.g. ${name} { focus-column-left; }${at}`
          : `binds: "${name}" has ${actions.length} actions; one per key${at}`,
      );
      continue;
    }
    const action = parseAction(actions[0]!);
    if (typeof action !== 'string') {
      errors.push(`binds: ${action.error} for "${name}"${at}`);
      continue;
    }
    const cooldown = node.getProperty('cooldown-ms');
    if (cooldown !== undefined && (typeof cooldown !== 'number' || !Number.isInteger(cooldown) || cooldown < 0 || cooldown > MAX_COOLDOWN_MS)) {
      errors.push(`binds: cooldown-ms for "${name}" must be a whole number of ms from 0 to ${MAX_COOLDOWN_MS}${at}`);
      continue;
    }
    const key = chordKey(chord);
    if (seen.has(key)) {
      const first = seen.get(key);
      errors.push(`binds: "${name}" is bound twice${first && line ? ` (lines ${first} and ${line})` : at}`);
      continue;
    }
    seen.set(key, line);
    binds.push({ ...chord, action, ...(typeof cooldown === 'number' && cooldown > 0 ? { cooldownMs: cooldown } : {}) });
  }
  return { binds, errors };
}

/** "Mod+Shift+H", "Primary+Equal", "F12": a binding as written in config.kdl. */
export function chordText(binding: Pick<Binding, 'mods' | 'code'>): string {
  const order: ModToken[] = ['mod', 'primary', 'super', 'ctrl', 'alt', 'shift'];
  const names: Record<ModToken, string> = { mod: 'Mod', primary: 'Primary', super: 'Super', ctrl: 'Ctrl', alt: 'Alt', shift: 'Shift' };
  const mods = order.filter((m) => binding.mods.includes(m)).map((m) => names[m]);
  return [...mods, keyName(binding.code)].join('+');
}

/** One line of a `binds` block, indented: `    Mod+3 { focus-workspace 3; }`. */
export function bindKdlLine(binding: Binding): string {
  const cooldown = binding.cooldownMs ? ` cooldown-ms=${binding.cooldownMs}` : '';
  return `    ${chordText(binding)}${cooldown} { ${actionKdl(binding.action)}; }`;
}

/** The `binds { … }` block for config.kdl: the built-in bindings that apply on `platform`. */
export function renderBindsKdl(platform: string, bindings: readonly Binding[] = BINDINGS): string {
  const lines = bindings.filter((b) => !b.platform || (b.platform === 'mac') === (platform === 'darwin')).map(bindKdlLine);
  return `binds {\n${lines.join('\n')}\n}\n`;
}

/** Key labels for the cheat sheet: symbols where they're clearer than names. */
const KEY_LABELS: Record<string, string> = {
  Comma: ',', Period: '.', Slash: '/', Backslash: '\\', Semicolon: ';', Quote: "'", Backquote: '`',
  Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']',
  ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', PageUp: 'PgUp', PageDown: 'PgDn',
  WheelScrollDown: 'Wheel↓', WheelScrollUp: 'Wheel↑', WheelScrollLeft: 'Wheel←', WheelScrollRight: 'Wheel→',
  Enter: 'Enter', Tab: 'Tab', Space: 'Space', Escape: 'Esc', Backspace: '⌫', Delete: 'Del',
  NumpadAdd: 'Num+', NumpadSubtract: 'Num-', Numpad0: 'Num0',
};

/**
 * How a binding is pressed on `platform` with this Mod: "⌥H", "⌘F", "⌥⇧H" on macOS (Apple's
 * ⌃⌥⇧⌘ order), "Alt+H", "Ctrl+F", "Alt+Shift+H" elsewhere.
 */
export function chordLabel(binding: Pick<Binding, 'mods' | 'code'>, mod: 'alt' | 'ctrl' | 'meta', platform: string): string {
  const held = new Set<'ctrl' | 'alt' | 'shift' | 'meta'>();
  for (const token of binding.mods) {
    if (token === 'mod') held.add(mod);
    else if (token === 'primary') held.add(platform === 'darwin' ? 'meta' : 'ctrl');
    else if (token === 'super') held.add('meta');
    else held.add(token);
  }
  const key = KEY_LABELS[binding.code] ?? keyName(binding.code);
  if (platform === 'darwin') {
    const symbols = { ctrl: '⌃', alt: '⌥', shift: '⇧', meta: '⌘' } as const;
    return (['ctrl', 'alt', 'shift', 'meta'] as const).filter((m) => held.has(m)).map((m) => symbols[m]).join('') + key;
  }
  const names = { ctrl: 'Ctrl', alt: 'Alt', shift: 'Shift', meta: 'Super' } as const;
  return [...(['ctrl', 'alt', 'shift', 'meta'] as const).filter((m) => held.has(m)).map((m) => names[m]), key].join('+');
}

/** One cheat-sheet row: what to press, and what it does. */
export interface CheatSheetRow {
  readonly keys: string;
  readonly does: string;
}

/** Rows: each action with its own label, and the combined label when all of them are bound. */
const CHEAT_SHEET: readonly { actions: readonly (readonly [Action, string])[]; together: string }[] = [
  { actions: [['focus-column-left', 'focus column left'], ['focus-column-right', 'focus column right']], together: 'focus column left / right' },
  { actions: [['focus-tab-down', 'focus tab down'], ['focus-tab-up', 'focus tab up']], together: 'focus tab down / up' },
  { actions: [['new-tab', 'new tab'], ['close-tab', 'close tab']], together: 'new / close tab' },
  { actions: [['edit-url', 'edit address']], together: 'edit address' },
  { actions: [['cycle-width', 'cycle width'], ['toggle-maximize', 'maximize']], together: 'cycle width / maximize' },
  { actions: [['consume-into-column', 'stack into column'], ['expel-from-column', 'take out of column']], together: 'stack into / out of column' },
  { actions: [['toggle-overview', 'overview'], ['search-tabs', 'search tabs']], together: 'overview / search tabs' },
  { actions: [['focus-workspace-down', 'workspace below'], ['focus-workspace-up', 'workspace above']], together: 'workspace below / above' },
  {
    actions: [['move-column-to-workspace-down', 'move column to the workspace below'], ['move-column-to-workspace-up', 'move column to the workspace above']],
    together: 'move column to the workspace below / above',
  },
  { actions: [['toggle-adblock-for-site', 'ad blocker on this site']], together: 'ad blocker on this site' },
  { actions: [['toggle-bookmark', 'bookmark page']], together: 'bookmark page' },
  { actions: [['find', 'find in page']], together: 'find in page' },
];

/**
 * The new-tab page's cheat sheet for the bindings in effect: each row shows the first key bound
 * to each of its actions; rows whose actions are all unbound are left out.
 */
export function cheatSheet(binds: readonly Binding[], mod: 'alt' | 'ctrl' | 'meta', platform: string): CheatSheetRow[] {
  // Keys only: the wheel bindings repeat actions that already have keys.
  const applicable = binds.filter((b) => !isWheelCode(b.code) && (!b.platform || (b.platform === 'mac') === (platform === 'darwin')));
  return CHEAT_SHEET.flatMap(({ actions, together }) => {
    const bound = actions.flatMap(([action, label]) => {
      const binding = applicable.find((b) => b.action === action);
      return binding ? [{ binding, label }] : [];
    });
    if (bound.length === 0) return [];
    const keys = bound.map(({ binding }) => chordLabel(binding, mod, platform)).join(' / ');
    return [{ keys, does: bound.length === actions.length ? together : bound.map(({ label }) => label).join(' / ') }];
  });
}
