// Pure key → action mapping. No Electron imports so it can be unit-tested with node:test.

/** Which modifier acts as Mod. `alt` is Option on macOS; `meta` is Cmd / Win / Super. */
export type ModKey = 'alt' | 'ctrl' | 'meta';

export const DEFAULT_MOD: ModKey = 'alt';

/**
 * Switch to / move the focused column to workspace N (1 = top), like niri's `focus-workspace N`
 * and `move-column-to-workspace N`; config.kdl writes them with the number as an argument.
 */
export type WorkspaceNumberAction =
  | `focus-workspace-${number}`
  | `move-column-to-workspace-${number}`
  /** By name, for named workspaces: `focus-workspace "chat"` in config.kdl. */
  | `focus-workspace:${string}`
  | `move-column-to-workspace:${string}`;

export type Action =
  | WorkspaceNumberAction
  | 'focus-column-left'
  | 'focus-column-right'
  | 'focus-tab-down'
  | 'focus-tab-up'
  | 'move-column-left'
  | 'move-column-right'
  | 'new-tab'
  | 'close-tab'
  | 'reopen-closed-tab'
  | 'edit-url'
  | 'cycle-width'
  | 'toggle-maximize'
  | 'consume-into-column'
  | 'expel-from-column'
  | 'toggle-overview'
  | 'search-tabs'
  | 'back'
  | 'forward'
  | 'reload'
  | 'find'
  | 'zoom-in'
  | 'zoom-out'
  | 'zoom-reset'
  | 'devtools'
  | 'toggle-adblock-for-site'
  | 'focus-workspace-down'
  | 'focus-workspace-up'
  | 'focus-tab-or-workspace-down'
  | 'focus-tab-or-workspace-up'
  | 'move-column-to-workspace-down'
  | 'move-column-to-workspace-up'
  | 'move-workspace-down'
  | 'move-workspace-up'
  | 'toggle-bookmark'
  | 'clear-history';

/**
 * `focus-workspace-3` → { kind: 'focus', number: 3 }; `move-column-to-workspace:chat` →
 * { kind: 'move', name: 'chat' }; undefined for other actions.
 */
export function workspaceNumberAction(action: Action): { kind: 'focus' | 'move'; number?: number; name?: string } | undefined {
  const match = /^(focus-workspace|move-column-to-workspace)(?:-(\d+)|:(.+))$/s.exec(action);
  if (!match) return undefined;
  const kind = match[1] === 'focus-workspace' ? 'focus' : 'move';
  return match[2] !== undefined ? { kind, number: Number(match[2]) } : { kind, name: match[3]! };
}

/** Mod+1…9 and the column moves to workspace 1…9; Ctrl+Alt is AltGr on Windows, so macOS only. */
const NUMBERED: readonly Binding[] = [1, 2, 3, 4, 5, 6, 7, 8, 9].flatMap((n): Binding[] => [
  { code: `Digit${n}`, mods: ['mod'], action: `focus-workspace-${n}` },
  { code: `Digit${n}`, mods: ['mod', 'shift'], action: `move-column-to-workspace-${n}` },
  { code: `Digit${n}`, mods: ['mod', 'ctrl'], action: `move-column-to-workspace-${n}`, platform: 'mac' },
]);

/** The subset of Electron's `Input` (before-input-event) that matching needs. */
export interface KeyInput {
  readonly type: string;
  readonly code: string;
  readonly alt: boolean;
  readonly control: boolean;
  readonly meta: boolean;
  readonly shift: boolean;
}

/**
 * A modifier in a binding. `mod` is the configurable Mod (strip navigation); `primary` is the
 * platform's usual browser modifier (Cmd on macOS, Ctrl elsewhere) for find/zoom/devtools; the
 * rest are literal keys (`super` = Cmd / Win).
 */
export type ModToken = 'mod' | 'primary' | 'shift' | 'alt' | 'ctrl' | 'super';

export interface Binding {
  /** Physical key (`KeyboardEvent.code`), layout- and Option-independent; or a wheel direction (`WheelScrollDown`, …). */
  readonly code: string;
  /** Exactly these modifiers must be held, no others. */
  readonly mods: readonly ModToken[];
  readonly action: Action;
  /** Limit to macOS or to everything else; both when absent. */
  readonly platform?: 'mac' | 'other';
  /** Wheel bindings: at most one action per this many ms (or per touchpad swipe), like niri's `cooldown-ms`. */
  readonly cooldownMs?: number;
}

/** The wheel "keys" of a binding, niri's names: a scroll in that direction with the modifiers held. */
export const WHEEL_CODES = ['WheelScrollDown', 'WheelScrollUp', 'WheelScrollLeft', 'WheelScrollRight'] as const;
export type WheelCode = (typeof WHEEL_CODES)[number];

export function isWheelCode(code: string): code is WheelCode {
  return (WHEEL_CODES as readonly string[]).includes(code);
}

/**
 * The built-in bindings, used when config.kdl has no `binds` section (which replaces them all).
 * Mod bindings come first: if Mod and primary resolve to the same key, Mod wins.
 */
export const BINDINGS: readonly Binding[] = [
  { code: 'KeyH', mods: ['mod'], action: 'focus-column-left' },
  { code: 'KeyL', mods: ['mod'], action: 'focus-column-right' },
  { code: 'KeyJ', mods: ['mod'], action: 'focus-tab-down' },
  { code: 'KeyK', mods: ['mod'], action: 'focus-tab-up' },
  { code: 'KeyH', mods: ['mod', 'shift'], action: 'move-column-left' },
  { code: 'KeyL', mods: ['mod', 'shift'], action: 'move-column-right' },
  { code: 'KeyT', mods: ['mod'], action: 'new-tab' },
  { code: 'KeyW', mods: ['mod'], action: 'close-tab' },
  { code: 'KeyT', mods: ['mod', 'shift'], action: 'reopen-closed-tab' },
  { code: 'KeyE', mods: ['mod'], action: 'edit-url' },
  { code: 'KeyR', mods: ['mod'], action: 'cycle-width' },
  { code: 'KeyF', mods: ['mod'], action: 'toggle-maximize' },
  { code: 'Comma', mods: ['mod'], action: 'consume-into-column' },
  { code: 'Period', mods: ['mod'], action: 'expel-from-column' },
  { code: 'KeyO', mods: ['mod'], action: 'toggle-overview' },
  { code: 'Slash', mods: ['mod'], action: 'search-tabs' },
  { code: 'BracketLeft', mods: ['mod'], action: 'back' },
  { code: 'BracketRight', mods: ['mod'], action: 'forward' },
  { code: 'KeyR', mods: ['mod', 'shift'], action: 'reload' },
  { code: 'KeyB', mods: ['mod'], action: 'toggle-adblock-for-site' },
  { code: 'KeyD', mods: ['primary'], action: 'toggle-bookmark' },

  // Workspaces, as in niri. Mod+Ctrl+letter would also swallow AltGr+letter on Windows (some
  // layouts type characters with it), so those niri keys are macOS only; Page_Down/Up are safe.
  { code: 'KeyU', mods: ['mod'], action: 'focus-workspace-down' },
  { code: 'KeyI', mods: ['mod'], action: 'focus-workspace-up' },
  { code: 'PageDown', mods: ['mod'], action: 'focus-workspace-down' },
  { code: 'PageUp', mods: ['mod'], action: 'focus-workspace-up' },
  { code: 'KeyU', mods: ['mod', 'ctrl'], action: 'move-column-to-workspace-down', platform: 'mac' },
  { code: 'KeyI', mods: ['mod', 'ctrl'], action: 'move-column-to-workspace-up', platform: 'mac' },
  { code: 'PageDown', mods: ['mod', 'ctrl'], action: 'move-column-to-workspace-down' },
  { code: 'PageUp', mods: ['mod', 'ctrl'], action: 'move-column-to-workspace-up' },
  { code: 'KeyU', mods: ['mod', 'shift'], action: 'move-workspace-down' },
  { code: 'KeyI', mods: ['mod', 'shift'], action: 'move-workspace-up' },
  { code: 'PageDown', mods: ['mod', 'shift'], action: 'move-workspace-down' },
  { code: 'PageUp', mods: ['mod', 'shift'], action: 'move-workspace-up' },
  ...NUMBERED,

  // Mouse wheel and touchpad, niri's defaults. The cooldown makes one notch, or one swipe, one step.
  { code: 'WheelScrollDown', mods: ['mod'], action: 'focus-workspace-down', cooldownMs: 150 },
  { code: 'WheelScrollUp', mods: ['mod'], action: 'focus-workspace-up', cooldownMs: 150 },
  { code: 'WheelScrollDown', mods: ['mod', 'ctrl'], action: 'move-column-to-workspace-down', cooldownMs: 150 },
  { code: 'WheelScrollUp', mods: ['mod', 'ctrl'], action: 'move-column-to-workspace-up', cooldownMs: 150 },
  { code: 'WheelScrollRight', mods: ['mod'], action: 'focus-column-right' },
  { code: 'WheelScrollLeft', mods: ['mod'], action: 'focus-column-left' },
  { code: 'WheelScrollRight', mods: ['mod', 'ctrl'], action: 'move-column-right' },
  { code: 'WheelScrollLeft', mods: ['mod', 'ctrl'], action: 'move-column-left' },
  { code: 'WheelScrollDown', mods: ['mod', 'shift'], action: 'focus-column-right' },
  { code: 'WheelScrollUp', mods: ['mod', 'shift'], action: 'focus-column-left' },
  { code: 'WheelScrollDown', mods: ['mod', 'ctrl', 'shift'], action: 'move-column-right' },
  { code: 'WheelScrollUp', mods: ['mod', 'ctrl', 'shift'], action: 'move-column-left' },

  { code: 'KeyF', mods: ['primary'], action: 'find' },
  { code: 'Equal', mods: ['primary'], action: 'zoom-in' },
  { code: 'Equal', mods: ['primary', 'shift'], action: 'zoom-in' },
  { code: 'NumpadAdd', mods: ['primary'], action: 'zoom-in' },
  { code: 'Minus', mods: ['primary'], action: 'zoom-out' },
  { code: 'NumpadSubtract', mods: ['primary'], action: 'zoom-out' },
  { code: 'Digit0', mods: ['primary'], action: 'zoom-reset' },
  { code: 'Numpad0', mods: ['primary'], action: 'zoom-reset' },
  { code: 'KeyI', mods: ['primary', 'alt'], action: 'devtools', platform: 'mac' },
  { code: 'KeyI', mods: ['primary', 'shift'], action: 'devtools', platform: 'other' },
  { code: 'F12', mods: [], action: 'devtools', platform: 'other' },
];

interface Held {
  alt: boolean;
  ctrl: boolean;
  meta: boolean;
  shift: boolean;
}

/** The exact physical modifiers a binding needs on this platform with this Mod. */
function resolve(mods: readonly ModToken[], mod: ModKey, platform: string): Held {
  const held: Held = { alt: false, ctrl: false, meta: false, shift: false };
  for (const token of mods) {
    if (token === 'mod') held[mod] = true;
    else if (token === 'primary') held[platform === 'darwin' ? 'meta' : 'ctrl'] = true;
    else if (token === 'super') held.meta = true;
    else held[token] = true;
  }
  return held;
}

function appliesTo(binding: Binding, platform: string): boolean {
  if (!binding.platform) return true;
  return (binding.platform === 'mac') === (platform === 'darwin');
}

/**
 * Returns the bound action for a keyDown with exactly a binding's modifiers held, if any. The
 * first matching binding wins.
 */
export function matchAction(input: KeyInput, mod: ModKey, platform: string, bindings: readonly Binding[] = BINDINGS): Action | undefined {
  return input.type === 'keyDown' ? matchBinding(input, mod, platform, bindings)?.action : undefined;
}

/** The first binding for `input.code` with exactly its modifiers held (keys and wheel alike). */
export function matchBinding(input: Omit<KeyInput, 'type'>, mod: ModKey, platform: string, bindings: readonly Binding[] = BINDINGS): Binding | undefined {
  return bindings.find((b) => {
    if (b.code !== input.code || !appliesTo(b, platform)) return false;
    const need = resolve(b.mods, mod, platform);
    return need.alt === input.alt && need.ctrl === input.control && need.meta === input.meta && need.shift === input.shift;
  });
}

/** Bindings in effect on a platform as `code+modifiers` keys (for conflict checks). */
export function effectiveChords(mod: ModKey, platform: string, bindings: readonly Binding[] = BINDINGS): string[] {
  return bindings.filter((b) => appliesTo(b, platform)).map((b) => {
    const h = resolve(b.mods, mod, platform);
    return `${b.code}${h.alt ? '+alt' : ''}${h.ctrl ? '+ctrl' : ''}${h.meta ? '+meta' : ''}${h.shift ? '+shift' : ''}`;
  });
}
