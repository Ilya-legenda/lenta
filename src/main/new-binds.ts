// Keys added in newer lenta versions, offered to a config.kdl whose own `binds` section (which
// replaces the built-in bindings, like niri's) predates them. Node fs only, no Electron (unit-tested).
import path from 'node:path';
import { getLocation, parse } from '@bgotink/kdl';
import { bindKdlLine, chordLabel } from './binds.ts';
import { isRecord, readJsonFile, writeJsonFile } from './json-file.ts';
import { BINDINGS, effectiveChords, isWheelCode, type Binding, type ModKey } from './keybindings.ts';

export const OFFERED_BINDS_FILE = 'offered-binds.json';

interface NewGroup {
  /** How the bar names it. */
  readonly name: string;
  readonly matches: (binding: Binding) => boolean;
  /** Whether `userBinds` lack this binding of the group (then it's offered). */
  readonly missing: (binding: Binding, userBinds: readonly Binding[]) => boolean;
  /** What's remembered as offered (once offered, never again). */
  readonly key: (binding: Binding) => string;
}

/** A key binding for an action the user binds to no key at all. */
const newAction = (name: string, matches: (binding: Binding) => boolean): NewGroup => ({
  name,
  matches: (b) => !isWheelCode(b.code) && matches(b),
  missing: (b, userBinds) => !userBinds.some((u) => u.action === b.action),
  key: (b) => b.action,
});

/**
 * Bindings that arrived after config.kdl got its `binds` section (0.2.0), grouped the way the bar
 * names them. Only these are ever offered: a missing older binding was removed on purpose. The
 * wheel's bindings repeat actions that have keys, so they're offered as a whole, to configs that
 * bind no wheel at all.
 */
const NEW_GROUPS: readonly NewGroup[] = [
  newAction('workspaces', (b) => b.action.includes('workspace')),
  newAction('ad blocker', (b) => b.action === 'toggle-adblock-for-site'),
  newAction('bookmarks', (b) => b.action === 'toggle-bookmark'),
  {
    name: 'mouse wheel',
    matches: (b) => isWheelCode(b.code),
    missing: (_b, userBinds) => !userBinds.some((u) => isWheelCode(u.code)),
    key: () => 'wheel',
  },
];

export interface NewBinds {
  /** Built-in bindings to offer, in their built-in order. */
  readonly binds: readonly Binding[];
  /** What they're for, e.g. "workspaces (⌥U, ⌥I, …), ad blocker (⌥B)". */
  readonly summary: string;
  /** The same without keys, e.g. "workspaces, ad blocker". */
  readonly names: string;
  /** To remember as offered once answered (OfferedBinds). */
  readonly keys: readonly string[];
}

/**
 * Built-in bindings of the new groups that `userBinds` lack (see NEW_GROUPS), whose keys
 * `userBinds` doesn't already use, and that weren't offered before.
 */
export function missingNewBinds(userBinds: readonly Binding[], mod: ModKey, platform: string, offered: ReadonlySet<string>): NewBinds {
  const usedChords = new Set(effectiveChords(mod, platform, userBinds));
  const groupOf = (b: Binding): NewGroup | undefined => NEW_GROUPS.find((group) => group.matches(b));
  const binds = BINDINGS.filter((b) => {
    if (b.platform && (b.platform === 'mac') !== (platform === 'darwin')) return false;
    const group = groupOf(b);
    if (!group || !group.missing(b, userBinds) || offered.has(group.key(b))) return false;
    return !usedChords.has(effectiveChords(mod, platform, [b])[0]!);
  });
  const groups = NEW_GROUPS.flatMap((group) => {
    const labels = binds.filter((b) => groupOf(b) === group).map((b) => chordLabel(b, mod, platform));
    return labels.length === 0 ? [] : [{ name: group.name, labels: `${labels.slice(0, 2).join(', ')}${labels.length > 2 ? ', …' : ''}` }];
  });
  return {
    binds,
    summary: groups.map((g) => `${g.name} (${g.labels})`).join(', '),
    names: groups.map((g) => g.name).join(', '),
    keys: [...new Set(binds.map((b) => groupOf(b)!.key(b)))],
  };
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

/** Bindings already offered (added or declined), by group key, so each is offered once. */
export class OfferedBinds {
  readonly #file: string | undefined;
  readonly #offered: Set<string>;

  /** Without a directory nothing is persisted (tests). */
  constructor(dir?: string) {
    this.#file = dir === undefined ? undefined : path.join(dir, OFFERED_BINDS_FILE);
    const raw = this.#file ? readJsonFile(this.#file) : undefined;
    const list = isRecord(raw) && raw['version'] === 1 && Array.isArray(raw['offered']) ? raw['offered'] : [];
    this.#offered = new Set(list.filter((key): key is string => typeof key === 'string'));
  }

  get keys(): ReadonlySet<string> {
    return this.#offered;
  }

  add(keys: readonly string[]): void {
    for (const key of keys) this.#offered.add(key);
    if (this.#file) writeJsonFile(this.#file, { version: 1, offered: [...this.#offered].sort() }, 'offered key bindings');
  }
}
