// Keys added in newer lenta versions, offered to a config.kdl whose own `binds` section (which
// replaces the built-in bindings, like niri's) predates them. Node fs only, no Electron (unit-tested).
import path from 'node:path';
import { getLocation, parse } from '@bgotink/kdl';
import { bindKdlLine, chordLabel } from './binds.ts';
import { isRecord, readJsonFile, writeJsonFile } from './json-file.ts';
import { BINDINGS, effectiveChords, type Action, type Binding, type ModKey } from './keybindings.ts';

export const OFFERED_BINDS_FILE = 'offered-binds.json';

/**
 * Actions that arrived after config.kdl got its `binds` section (0.2.0), grouped the way the bar
 * names them. Only these are ever offered: a missing older binding was removed on purpose.
 */
const NEW_ACTION_GROUPS: readonly { readonly name: string; readonly matches: (action: Action) => boolean }[] = [
  { name: 'workspaces', matches: (action) => action.includes('workspace') },
  { name: 'ad blocker', matches: (action) => action === 'toggle-adblock-for-site' },
];

export interface NewBinds {
  /** Built-in bindings to offer, in their built-in order. */
  readonly binds: readonly Binding[];
  /** What they're for, e.g. "workspaces (⌥U, ⌥I, …), ad blocker (⌥B)". */
  readonly summary: string;
  /** The same without keys, e.g. "workspaces, ad blocker". */
  readonly names: string;
}

/**
 * Built-in bindings for newly added actions that `userBinds` binds to no key at all, whose keys
 * `userBinds` doesn't already use, and that weren't offered before.
 */
export function missingNewBinds(userBinds: readonly Binding[], mod: ModKey, platform: string, offered: ReadonlySet<Action>): NewBinds {
  const usedChords = new Set(effectiveChords(mod, platform, userBinds));
  const boundActions = new Set(userBinds.map((b) => b.action));
  const binds = BINDINGS.filter((b) => {
    if (b.platform && (b.platform === 'mac') !== (platform === 'darwin')) return false;
    if (!NEW_ACTION_GROUPS.some((group) => group.matches(b.action))) return false;
    if (boundActions.has(b.action) || offered.has(b.action)) return false;
    return !usedChords.has(effectiveChords(mod, platform, [b])[0]!);
  });
  const groups = NEW_ACTION_GROUPS.flatMap(({ name, matches }) => {
    const keys = binds.filter((b) => matches(b.action)).map((b) => chordLabel(b, mod, platform));
    return keys.length === 0 ? [] : [{ name, keys: `${keys.slice(0, 2).join(', ')}${keys.length > 2 ? ', …' : ''}` }];
  });
  return { binds, summary: groups.map((g) => `${g.name} (${g.keys})`).join(', '), names: groups.map((g) => g.name).join(', ') };
}

/**
 * Appends `binds` at the end of config.kdl's `binds` section, after a comment line, leaving the
 * rest of the text exactly as it was. Throws if the text doesn't parse or has no `binds` section.
 */
export function appendBinds(text: string, binds: readonly Binding[], comment: string): string {
  const doc = parse(text, { storeLocations: true });
  const section = doc.nodes.find((node) => node.getName() === 'binds');
  const end = section && getLocation(section)?.end.offset;
  const close = end === undefined ? -1 : text.lastIndexOf('}', end - 1);
  if (close === -1) throw new Error('config.kdl has no binds section');
  const head = text.slice(0, close).replace(/\s*$/, '');
  return `${head}\n\n    // ${comment}\n${binds.map(bindKdlLine).join('\n')}\n${text.slice(close)}`;
}

/** Actions already offered (added or declined), so each is offered once. */
export class OfferedBinds {
  readonly #file: string | undefined;
  readonly #offered: Set<Action>;

  /** Without a directory nothing is persisted (tests). */
  constructor(dir?: string) {
    this.#file = dir === undefined ? undefined : path.join(dir, OFFERED_BINDS_FILE);
    const raw = this.#file ? readJsonFile(this.#file) : undefined;
    const list = isRecord(raw) && raw['version'] === 1 && Array.isArray(raw['offered']) ? raw['offered'] : [];
    this.#offered = new Set(list.filter((action): action is Action => typeof action === 'string'));
  }

  get actions(): ReadonlySet<Action> {
    return this.#offered;
  }

  add(actions: readonly Action[]): void {
    for (const action of actions) this.#offered.add(action);
    if (this.#file) writeJsonFile(this.#file, { version: 1, offered: [...this.#offered].sort() }, 'offered key bindings');
  }
}
