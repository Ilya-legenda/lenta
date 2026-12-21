import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseConfigKdl, renderConfigKdl } from './config-kdl.ts';
import { DEFAULT_CONFIG } from './config.ts';
import { matchAction, type KeyInput } from './keybindings.ts';
import { appendBinds, missingNewBinds, OfferedBinds } from './new-binds.ts';

/** A config.kdl written by lenta 0.3.0: its own binds, from before the ad blocker and workspaces. */
const OLD_BINDS = `binds {
    Mod+H { focus-column-left; }
    Mod+T { new-tab; }
    Mod+Shift+R { reload; }
    Primary+F { find; }
}
`;
const oldBinds = parseConfigKdl(OLD_BINDS).config.binds;
const none = new Set<string>();
const key = (code: string, mods: Partial<Omit<KeyInput, 'code' | 'type'>> = {}): KeyInput => ({ type: 'keyDown', code, alt: false, control: false, meta: false, shift: false, ...mods });

describe('missingNewBinds', () => {
  it('offers the keys of actions added since binds became configurable', () => {
    const { binds, summary } = missingNewBinds(oldBinds, 'alt', 'darwin', none);
    const actions = new Set(binds.map((b) => b.action));
    assert.ok(actions.has('toggle-adblock-for-site'));
    assert.ok(actions.has('focus-workspace-down'));
    assert.ok(actions.has('focus-workspace-9'));
    assert.ok(actions.has('move-column-to-workspace-3'));
    // Older actions the user left out were removed on purpose: never offered.
    assert.ok(!actions.has('close-tab'));
    assert.ok(!actions.has('zoom-in'));
    assert.equal(summary, 'workspaces (⌥U, ⌥I, …), ad blocker (⌥B), bookmarks (⌘D), mouse wheel (⌥Wheel↓, ⌥Wheel↑, …)');
    assert.equal(missingNewBinds(oldBinds, 'alt', 'darwin', none).names, 'workspaces, ad blocker, bookmarks, mouse wheel');
  });

  it('follows the platform: no Mod+Ctrl+letter outside macOS', () => {
    const { binds, summary } = missingNewBinds(oldBinds, 'alt', 'win32', none);
    assert.ok(binds.every((b) => !b.mods.includes('ctrl') || b.code.startsWith('Page') || b.code.startsWith('Wheel')));
    assert.equal(summary, 'workspaces (Alt+U, Alt+I, …), ad blocker (Alt+B), bookmarks (Ctrl+D), mouse wheel (Alt+Wheel↓, Alt+Wheel↑, …)');
  });

  it('skips actions the user already binds, and keys the user already uses', () => {
    const custom = parseConfigKdl(`binds {
        Mod+N { focus-workspace-down; }
        Mod+B { back; }
        Mod+U { reload; }
    }`).config.binds;
    const binds = missingNewBinds(custom, 'alt', 'darwin', none).binds.filter((b) => !b.code.startsWith('Wheel'));
    assert.ok(!binds.some((b) => b.action === 'focus-workspace-down'), 'already bound to another key');
    assert.ok(!binds.some((b) => b.action === 'toggle-adblock-for-site'), 'Mod+B is taken');
    assert.ok(!binds.some((b) => b.code === 'KeyU' && b.mods.length === 1), 'Mod+U is taken');
    assert.ok(binds.some((b) => b.action === 'focus-workspace-up'));
  });

  it('offers nothing twice', () => {
    const first = missingNewBinds(oldBinds, 'alt', 'darwin', none);
    assert.deepEqual(missingNewBinds(oldBinds, 'alt', 'darwin', new Set(first.keys)), { binds: [], summary: '', names: '', keys: [] });
  });

  it('offers the wheel as a whole, only to configs that bind no wheel at all', () => {
    const wheel = (binds: ReturnType<typeof missingNewBinds>) => binds.binds.filter((b) => b.code.startsWith('Wheel'));
    assert.equal(wheel(missingNewBinds(oldBinds, 'alt', 'darwin', none)).length, 12, 'even though their actions have keys');
    const withWheel = parseConfigKdl('binds { Mod+WheelScrollDown { focus-column-right; } }').config.binds;
    assert.equal(wheel(missingNewBinds(withWheel, 'alt', 'darwin', none)).length, 0);
    assert.equal(wheel(missingNewBinds(oldBinds, 'alt', 'darwin', new Set(['wheel']))).length, 0);
    assert.ok(missingNewBinds(oldBinds, 'alt', 'darwin', none).keys.includes('wheel'));
  });

  it('offers nothing to a config already up to date', () => {
    const current = parseConfigKdl(renderConfigKdl(DEFAULT_CONFIG, 'darwin')).config.binds;
    assert.equal(missingNewBinds(current, 'alt', 'darwin', none).binds.length, 0);
  });
});

describe('appendBinds', () => {
  it('adds the keys at the end of binds, leaving everything else as it was', () => {
    const text = `// mine\ninput { mod-key "Alt"; }\n\n${OLD_BINDS}\ntabs { discard-after-minutes 5; }\n`;
    const { binds } = missingNewBinds(oldBinds, 'alt', 'darwin', none);
    const next = appendBinds(text, binds, 'Added by lenta 0.4.0: workspaces, ad blocker');
    assert.ok(next.startsWith(`// mine\ninput { mod-key "Alt"; }\n\nbinds {\n    Mod+H { focus-column-left; }`));
    assert.ok(next.endsWith('    Mod+Ctrl+Shift+WheelScrollUp { move-column-left; }\n}\n\ntabs { discard-after-minutes 5; }\n'));
    assert.match(next, /^ {4}Mod\+WheelScrollDown cooldown-ms=150 \{ focus-workspace-down; \}$/m);
    assert.match(next, /\n {4}Primary\+F \{ find; \}\n\n {4}\/\/ Added by lenta 0\.4\.0: workspaces, ad blocker\n {4}Mod\+B \{ toggle-adblock-for-site; \}\n {4}Primary\+D \{ toggle-bookmark; \}\n {4}Mod\+U \{ focus-workspace-down; \}\n/);
    const { config, errors } = parseConfigKdl(next);
    assert.deepEqual(errors, []);
    assert.equal(config.discardAfterMinutes, 5);
    assert.equal(matchAction(key('KeyU', { alt: true }), 'alt', 'darwin', config.binds), 'focus-workspace-down');
    assert.equal(matchAction(key('Digit3', { alt: true, control: true }), 'alt', 'darwin', config.binds), 'move-column-to-workspace-3');
    assert.equal(matchAction(key('KeyH', { alt: true }), 'alt', 'darwin', config.binds), 'focus-column-left');
    assert.ok(config.binds.some((b) => b.code === 'WheelScrollDown' && b.cooldownMs === 150), 'cooldown-ms survives the round trip');
  });

  it('works on a one-line or empty binds section', () => {
    const { binds } = missingNewBinds([], 'alt', 'linux', none);
    for (const text of ['binds { Mod+N { new-tab; } }', 'binds { }', 'binds {}\n']) {
      const { errors, config } = parseConfigKdl(appendBinds(text, binds, 'x'));
      assert.deepEqual(errors, [], text);
      assert.equal(matchAction(key('KeyU', { alt: true }), 'alt', 'linux', config.binds), 'focus-workspace-down', text);
    }
  });

  it('refuses a file without a binds section or with a syntax error', () => {
    assert.throws(() => appendBinds('tabs { }', [], 'x'), /no binds section/);
    assert.throws(() => appendBinds('binds {', [], 'x'));
  });
});

describe('OfferedBinds', () => {
  it('remembers what was offered across restarts', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'lenta-offered-'));
    new OfferedBinds(dir).add(['focus-workspace-down', 'toggle-adblock-for-site']);
    const again = new OfferedBinds(dir);
    assert.ok(again.keys.has('focus-workspace-down'));
    assert.ok(again.keys.has('toggle-adblock-for-site'));
    assert.ok(!again.keys.has('move-workspace-up'));
  });
});
