// Pure key → action mapping. No Electron imports so it can be unit-tested with node:test.

/** Which modifier acts as Mod. `alt` is Option on macOS; `meta` is Cmd / Win / Super. */
export type ModKey = 'alt' | 'ctrl' | 'meta';

export const DEFAULT_MOD: ModKey = 'alt';

export type Action =
  | 'focus-column-left'
  | 'focus-column-right'
  | 'focus-tab-down'
  | 'focus-tab-up'
  | 'move-column-left'
  | 'move-column-right'
  | 'new-tab'
  | 'close-tab'
  | 'edit-url'
  | 'cycle-width'
  | 'toggle-maximize'
  | 'consume-into-column'
  | 'expel-from-column'
  | 'toggle-overview'
  | 'back'
  | 'forward'
  | 'reload';

/** The subset of Electron's `Input` (before-input-event) that matching needs. */
export interface KeyInput {
  readonly type: string;
  readonly code: string;
  readonly alt: boolean;
  readonly control: boolean;
  readonly meta: boolean;
  readonly shift: boolean;
}

interface Binding {
  /** Physical key (`KeyboardEvent.code`), layout- and Option-independent. */
  readonly code: string;
  readonly shift: boolean;
  readonly action: Action;
}

export const BINDINGS: readonly Binding[] = [
  { code: 'KeyH', shift: false, action: 'focus-column-left' },
  { code: 'KeyL', shift: false, action: 'focus-column-right' },
  { code: 'KeyJ', shift: false, action: 'focus-tab-down' },
  { code: 'KeyK', shift: false, action: 'focus-tab-up' },
  { code: 'KeyH', shift: true, action: 'move-column-left' },
  { code: 'KeyL', shift: true, action: 'move-column-right' },
  { code: 'KeyT', shift: false, action: 'new-tab' },
  { code: 'KeyW', shift: false, action: 'close-tab' },
  { code: 'KeyE', shift: false, action: 'edit-url' },
  { code: 'KeyR', shift: false, action: 'cycle-width' },
  { code: 'KeyF', shift: false, action: 'toggle-maximize' },
  { code: 'Comma', shift: false, action: 'consume-into-column' },
  { code: 'Period', shift: false, action: 'expel-from-column' },
  { code: 'KeyO', shift: false, action: 'toggle-overview' },
  { code: 'BracketLeft', shift: false, action: 'back' },
  { code: 'BracketRight', shift: false, action: 'forward' },
  { code: 'KeyR', shift: true, action: 'reload' },
];

/** Returns the bound action for a keyDown with exactly Mod (+ optional Shift) held, if any. */
export function matchAction(input: KeyInput, mod: ModKey): Action | undefined {
  if (input.type !== 'keyDown') return undefined;
  const held: Record<ModKey, boolean> = { alt: input.alt, ctrl: input.control, meta: input.meta };
  for (const key of Object.keys(held) as ModKey[]) {
    if (held[key] !== (key === mod)) return undefined;
  }
  return BINDINGS.find((b) => b.code === input.code && b.shift === input.shift)?.action;
}
