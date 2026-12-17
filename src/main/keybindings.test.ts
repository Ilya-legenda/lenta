import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { effectiveChords, matchAction, type KeyInput, type ModKey } from './keybindings.ts';

function key(code: string, mods: Partial<Omit<KeyInput, 'code' | 'type'>> = {}, type = 'keyDown'): KeyInput {
  return { type, code, alt: false, control: false, meta: false, shift: false, ...mods };
}

const mac = (input: KeyInput, mod: ModKey = 'alt') => matchAction(input, mod, 'darwin');
const linux = (input: KeyInput, mod: ModKey = 'alt') => matchAction(input, mod, 'linux');

describe('matchAction: Mod bindings', () => {
  it('matches Mod+key by physical code', () => {
    assert.equal(mac(key('KeyH', { alt: true })), 'focus-column-left');
    assert.equal(mac(key('KeyL', { alt: true })), 'focus-column-right');
    assert.equal(linux(key('BracketLeft', { alt: true })), 'back');
  });

  it('distinguishes Shift variants', () => {
    assert.equal(mac(key('KeyH', { alt: true, shift: true })), 'move-column-left');
    assert.equal(mac(key('KeyR', { alt: true })), 'cycle-width');
    assert.equal(mac(key('KeyR', { alt: true, shift: true })), 'reload');
  });

  it('requires Mod and rejects extra modifiers', () => {
    assert.equal(mac(key('KeyH')), undefined);
    assert.equal(mac(key('KeyH', { alt: true, meta: true })), undefined);
    assert.equal(mac(key('KeyH', { alt: true, control: true })), undefined);
  });

  it('honours a configured Mod', () => {
    assert.equal(mac(key('KeyH', { meta: true }), 'meta'), 'focus-column-left');
    assert.equal(mac(key('KeyH', { alt: true }), 'meta'), undefined);
    assert.equal(linux(key('KeyH', { control: true }), 'ctrl'), 'focus-column-left');
  });

  it('ignores keyUp and unbound keys', () => {
    assert.equal(mac(key('KeyH', { alt: true }, 'keyUp')), undefined);
    assert.equal(mac(key('KeyZ', { alt: true })), undefined);
  });
});

describe('matchAction: browser bindings on the platform modifier', () => {
  it('uses Cmd on macOS and Ctrl elsewhere', () => {
    assert.equal(mac(key('KeyF', { meta: true })), 'find');
    assert.equal(mac(key('KeyF', { control: true })), undefined);
    assert.equal(linux(key('KeyF', { control: true })), 'find');
    assert.equal(linux(key('KeyF', { meta: true })), undefined);
  });

  it('keeps Mod+F (maximize) and Cmd+F (find) apart', () => {
    assert.equal(mac(key('KeyF', { alt: true })), 'toggle-maximize');
    assert.equal(mac(key('KeyF', { meta: true })), 'find');
  });

  it('zooms with =/+, - and 0, including the numpad', () => {
    assert.equal(mac(key('Equal', { meta: true })), 'zoom-in');
    assert.equal(mac(key('Equal', { meta: true, shift: true })), 'zoom-in');
    assert.equal(linux(key('NumpadAdd', { control: true })), 'zoom-in');
    assert.equal(mac(key('Minus', { meta: true })), 'zoom-out');
    assert.equal(mac(key('Digit0', { meta: true })), 'zoom-reset');
    assert.equal(linux(key('Numpad0', { control: true })), 'zoom-reset');
  });

  it("opens devtools with each platform's usual chord", () => {
    assert.equal(mac(key('KeyI', { meta: true, alt: true })), 'devtools');
    assert.equal(mac(key('F12')), undefined);
    assert.equal(linux(key('KeyI', { control: true, shift: true })), 'devtools');
    assert.equal(linux(key('F12')), 'devtools');
    assert.equal(linux(key('KeyI', { control: true, alt: true })), undefined);
  });

  it('lets Mod win when Mod and the platform modifier are the same key', () => {
    assert.equal(mac(key('KeyF', { meta: true }), 'meta'), 'toggle-maximize');
    assert.equal(mac(key('Equal', { meta: true }), 'meta'), 'zoom-in');
  });
});

describe('bindings', () => {
  it('have no conflicts with the default Mod on any platform', () => {
    for (const platform of ['darwin', 'linux', 'win32']) {
      const chords = effectiveChords('alt', platform);
      assert.equal(new Set(chords).size, chords.length, platform);
    }
  });
});
