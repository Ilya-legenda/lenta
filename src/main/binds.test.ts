import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parse } from '@bgotink/kdl';
import { bindKdlLine, cheatSheet, chordLabel, chordText, keyCode, keyName, parseBinds, parseChord, renderBindsKdl } from './binds.ts';
import { parseConfigKdl } from './config-kdl.ts';
import { DEFAULT_CONFIG } from './config.ts';
import { matchAction, type KeyInput } from './keybindings.ts';

const bindsOf = (text: string) => parseBinds(parse(text, { storeLocations: true }).nodes);
const key = (code: string, mods: Partial<Omit<KeyInput, 'code' | 'type'>> = {}): KeyInput => ({ type: 'keyDown', code, alt: false, control: false, meta: false, shift: false, ...mods });

describe('key names', () => {
  it('maps niri key names to physical codes and back', () => {
    for (const [name, code] of [
      ['H', 'KeyH'],
      ['h', 'KeyH'],
      ['7', 'Digit7'],
      ['F12', 'F12'],
      ['Comma', 'Comma'],
      ['BracketLeft', 'BracketLeft'],
      ['Equal', 'Equal'],
      ['Left', 'ArrowLeft'],
      ['Page_Down', 'PageDown'],
      ['KP_Add', 'NumpadAdd'],
    ] as const) {
      assert.equal(keyCode(name), code, name);
      assert.equal(keyCode(keyName(code)), code, `round trip ${code}`);
    }
    assert.equal(keyCode('Hyper'), undefined);
  });
});

describe('parseChord', () => {
  it('parses modifiers in any order and spelling', () => {
    assert.deepEqual(parseChord('Mod+Shift+H'), { mods: ['mod', 'shift'], code: 'KeyH' });
    assert.deepEqual(parseChord('Cmd+Option+I'), { mods: ['super', 'alt'], code: 'KeyI' });
    assert.deepEqual(parseChord('Primary+Equal'), { mods: ['primary'], code: 'Equal' });
    assert.deepEqual(parseChord('F12'), { mods: [], code: 'F12' });
  });

  it('refuses keys that would block typing, unknown modifiers and unknown keys', () => {
    assert.throws(() => parseChord('H'), /would block typing/);
    assert.throws(() => parseChord('Shift+H'), /would block typing/);
    assert.throws(() => parseChord('Hyper+H'), /unknown modifier "Hyper"/);
    assert.throws(() => parseChord('Mod+Banana'), /unknown key "Banana"/);
  });

  it('writes chords back the way config.kdl spells them', () => {
    assert.equal(chordText(parseChord('Shift+Mod+H')), 'Mod+Shift+H');
    assert.equal(chordText(parseChord('Primary+Minus')), 'Primary+Minus');
  });
});

describe('parseBinds', () => {
  it("accepts lenta's and niri's action names", () => {
    const { binds, errors } = bindsOf(`
      Mod+J { focus-window-down; }
      Mod+K { focus-tab-up; }
      Mod+R { switch-preset-column-width; }
      Mod+W { close-window; }
      Primary+F { find; }
    `);
    assert.deepEqual(errors, []);
    assert.deepEqual(binds.map((b) => b.action), ['focus-tab-down', 'focus-tab-up', 'cycle-width', 'close-tab', 'find']);
  });

  it('reads niri\'s numbered workspace actions', () => {
    const { binds, errors } = bindsOf(`
      Mod+1 { focus-workspace 1; }
      Mod+Ctrl+2 { move-column-to-workspace 12; }
      Mod+U { focus-workspace-down; }
      Mod+J { focus-window-or-workspace-down; }
    `);
    assert.deepEqual(errors, []);
    assert.deepEqual(binds.map((b) => b.action), ['focus-workspace-1', 'move-column-to-workspace-12', 'focus-workspace-down', 'focus-tab-or-workspace-down']);
  });

  it("reads niri's wheel bindings with their cooldown", () => {
    const { binds, errors } = bindsOf('Mod+WheelScrollDown cooldown-ms=150 { focus-workspace-down; }\nMod+Shift+WheelScrollUp { focus-column-left; }');
    assert.deepEqual(errors, []);
    assert.deepEqual(binds, [
      { mods: ['mod'], code: 'WheelScrollDown', action: 'focus-workspace-down', cooldownMs: 150 },
      { mods: ['mod', 'shift'], code: 'WheelScrollUp', action: 'focus-column-left' },
    ]);
  });

  it('refuses a wheel without a modifier and a bad cooldown', () => {
    const { binds, errors } = bindsOf(['WheelScrollDown { reload; }', 'Shift+WheelScrollUp { reload; }', 'Mod+WheelScrollLeft cooldown-ms=-5 { reload; }', 'Mod+WheelScrollRight cooldown-ms="x" { reload; }'].join('\n'));
    assert.equal(binds.length, 0);
    assert.deepEqual(errors, [
      'binds: "WheelScrollDown" has no modifier, so it would block scrolling (line 1)',
      'binds: "Shift+WheelScrollUp" has no modifier, so it would block scrolling (line 2)',
      'binds: cooldown-ms for "Mod+WheelScrollLeft" must be a whole number of ms from 0 to 5000 (line 3)',
      'binds: cooldown-ms for "Mod+WheelScrollRight" must be a whole number of ms from 0 to 5000 (line 4)',
    ]);
  });

  it('wants a workspace number from 1 to 99, or a name', () => {
    const { binds, errors } = bindsOf(['Mod+1 { focus-workspace; }', 'Mod+2 { focus-workspace 0; }', 'Mod+3 { move-column-to-workspace " "; }', 'Mod+4 { focus-workspace 1.5; }'].join('\n'));
    assert.equal(binds.length, 0);
    assert.deepEqual(errors, [
      'binds: "focus-workspace" needs a workspace number from 1 to 99 or a name, e.g. focus-workspace 1 for "Mod+1" (line 1)',
      'binds: "focus-workspace" needs a workspace number from 1 to 99 or a name, e.g. focus-workspace 1 for "Mod+2" (line 2)',
      'binds: "move-column-to-workspace" needs a workspace number from 1 to 99 or a name, e.g. move-column-to-workspace 1 for "Mod+3" (line 3)',
      'binds: "focus-workspace" needs a workspace number from 1 to 99 or a name, e.g. focus-workspace 1 for "Mod+4" (line 4)',
    ]);
  });

  it("reads niri's named workspace actions and writes them back", () => {
    const { binds, errors } = bindsOf('Mod+C { focus-workspace "chat"; }\nMod+Ctrl+C { move-column-to-workspace "my \\"work\\""; }');
    assert.deepEqual(errors, []);
    assert.deepEqual(binds.map((b) => b.action), ['focus-workspace:chat', 'move-column-to-workspace:my "work"']);
    assert.equal(bindKdlLine(binds[1]!), '    Mod+Ctrl+C { move-column-to-workspace "my \\"work\\""; }');
    assert.deepEqual(bindsOf(bindKdlLine(binds[1]!).trim()).binds.map((b) => b.action), ['move-column-to-workspace:my "work"'], 'round trip');
  });

  it('reports every problem with its line', () => {
    const { binds, errors } = bindsOf(['Mod+H { focus-column-left; }', 'Mod+L { teleport; }', 'Q { reload; }', 'Mod+E { }', 'mod+h { new-tab; }', 'Mod+T { new-tab; reload; }'].join('\n'));
    assert.equal(binds.length, 1);
    assert.deepEqual(errors, [
      'binds: unknown action "teleport" for "Mod+L" (line 2)',
      'binds: "Q" has no modifier, so it would block typing (only F-keys may go without one) (line 3)',
      'binds: "Mod+E" has no action, e.g. Mod+E { focus-column-left; } (line 4)',
      'binds: "mod+h" is bound twice (lines 1 and 5)',
      'binds: "Mod+T" has 2 actions; one per key (line 6)',
    ]);
  });
});

describe('binds in config.kdl', () => {
  it('replaces the built-in bindings entirely when present', () => {
    const { config, errors } = parseConfigKdl('binds { Mod+N { new-tab; }; Ctrl+Shift+Tab { focus-column-left; } }');
    assert.deepEqual(errors, []);
    assert.deepEqual(config.binds, [
      { mods: ['mod'], code: 'KeyN', action: 'new-tab' },
      { mods: ['ctrl', 'shift'], code: 'Tab', action: 'focus-column-left' },
    ]);
    assert.equal(matchAction(key('KeyN', { alt: true }), 'alt', 'darwin', config.binds), 'new-tab');
    assert.equal(matchAction(key('KeyT', { alt: true }), 'alt', 'darwin', config.binds), undefined, 'built-in Mod+T is gone');
    assert.equal(matchAction(key('Tab', { control: true, shift: true }), 'alt', 'darwin', config.binds), 'focus-column-left');
  });

  it('an empty binds section unbinds everything, like niri', () => {
    assert.deepEqual(parseConfigKdl('binds { }').config.binds, []);
  });

  it('keeps the built-in bindings and reports errors when binds is invalid', () => {
    const { config, errors } = parseConfigKdl('binds {\n  Mod+H { focus-column-left; }\n  Mod+H { focus-column-right; }\n}');
    assert.equal(config.binds, DEFAULT_CONFIG.binds);
    assert.deepEqual(errors, ['binds: "Mod+H" is bound twice (lines 2 and 3)']);
  });

  it('matches Super and literal Ctrl regardless of the Mod key', () => {
    const { config } = parseConfigKdl('binds { Super+Shift+O { toggle-overview; }; Ctrl+L { edit-url; } }');
    assert.equal(matchAction(key('KeyO', { meta: true, shift: true }), 'alt', 'linux', config.binds), 'toggle-overview');
    assert.equal(matchAction(key('KeyL', { control: true }), 'alt', 'darwin', config.binds), 'edit-url');
  });
});

describe('renderBindsKdl', () => {
  it("writes the platform's built-in bindings with niri names", () => {
    const mac = renderBindsKdl('darwin');
    assert.match(mac, /^ {4}Mod\+H \{ focus-column-left; \}$/m);
    assert.match(mac, /^ {4}Mod\+J \{ focus-window-down; \}$/m);
    assert.match(mac, /^ {4}Primary\+Alt\+I \{ devtools; \}$/m);
    assert.doesNotMatch(mac, /F12/);
    assert.match(renderBindsKdl('linux'), /^ {4}F12 \{ devtools; \}$/m);
    assert.match(mac, /^ {4}Mod\+3 \{ focus-workspace 3; \}$/m);
    assert.match(mac, /^ {4}Mod\+WheelScrollDown cooldown-ms=150 \{ focus-workspace-down; \}$/m);
    assert.match(mac, /^ {4}Mod\+Ctrl\+Shift\+WheelScrollUp \{ move-column-left; \}$/m);
    assert.match(mac, /^ {4}Mod\+Ctrl\+3 \{ move-column-to-workspace 3; \}$/m);
    assert.match(mac, /^ {4}Mod\+Ctrl\+U \{ move-column-to-workspace-down; \}$/m);
    // Ctrl+Alt is AltGr on Windows: no Mod+Ctrl+letter/digit outside macOS.
    assert.doesNotMatch(renderBindsKdl('win32'), /Mod\+Ctrl\+([A-Z0-9]) /);
    assert.match(renderBindsKdl('win32'), /^ {4}Mod\+Shift\+3 \{ move-column-to-workspace 3; \}$/m);
  });
});

describe('chordLabel', () => {
  it("uses Apple's symbols and order on macOS", () => {
    assert.equal(chordLabel(parseChord('Mod+H'), 'alt', 'darwin'), '⌥H');
    assert.equal(chordLabel(parseChord('Mod+Shift+H'), 'alt', 'darwin'), '⌥⇧H');
    assert.equal(chordLabel(parseChord('Primary+Alt+I'), 'alt', 'darwin'), '⌥⌘I');
    assert.equal(chordLabel(parseChord('Mod+Comma'), 'meta', 'darwin'), '⌘,');
  });

  it('spells modifiers out elsewhere', () => {
    assert.equal(chordLabel(parseChord('Mod+H'), 'alt', 'linux'), 'Alt+H');
    assert.equal(chordLabel(parseChord('Primary+F'), 'alt', 'win32'), 'Ctrl+F');
    assert.equal(chordLabel(parseChord('Super+Left'), 'alt', 'linux'), 'Super+←');
  });
});

describe('cheatSheet', () => {
  it('shows the built-in keys', () => {
    const rows = cheatSheet(DEFAULT_CONFIG.binds, 'alt', 'darwin');
    assert.deepEqual(rows[0], { keys: '⌥H / ⌥L', does: 'focus column left / right' });
    assert.deepEqual(rows.at(-1), { keys: '⌘F', does: 'find in page' });
    assert.equal(rows.length, 12);
    assert.deepEqual(rows[7], { keys: '⌥U / ⌥I', does: 'workspace below / above' });
    assert.deepEqual(rows[8], { keys: '⌃⌥U / ⌃⌥I', does: 'move column to the workspace below / above' });
    assert.deepEqual(cheatSheet(DEFAULT_CONFIG.binds, 'alt', 'linux')[8], { keys: 'Ctrl+Alt+PgDn / Ctrl+Alt+PgUp', does: 'move column to the workspace below / above' });
    assert.deepEqual(rows.at(-3), { keys: '⌥B', does: 'ad blocker on this site' });
    assert.deepEqual(rows.at(-2), { keys: '⌘D', does: 'bookmark page' });
  });

  it('shows keys, never the wheel', () => {
    const { config } = parseConfigKdl('binds { Mod+WheelScrollDown { focus-workspace-down; }; Mod+U { focus-workspace-up; } }');
    assert.deepEqual(cheatSheet(config.binds, 'alt', 'darwin'), [{ keys: '⌥U', does: 'workspace above' }]);
  });

  it('follows custom binds and leaves out unbound rows', () => {
    const { config } = parseConfigKdl('input { mod-key "Super"; }\nbinds { Mod+Left { focus-column-left; }; Mod+Right { focus-column-right; }; Mod+N { new-tab; } }');
    assert.deepEqual(cheatSheet(config.binds, config.mod, 'linux'), [
      { keys: 'Super+← / Super+→', does: 'focus column left / right' },
      { keys: 'Super+N', does: 'new tab' },
    ]);
  });
});
