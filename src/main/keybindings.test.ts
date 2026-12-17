import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { BINDINGS, matchAction, type KeyInput } from './keybindings.ts';

function key(code: string, mods: Partial<Omit<KeyInput, 'code' | 'type'>> = {}, type = 'keyDown'): KeyInput {
  return { type, code, alt: false, control: false, meta: false, shift: false, ...mods };
}

describe('matchAction', () => {
  it('matches Mod+key by physical code', () => {
    assert.equal(matchAction(key('KeyH', { alt: true }), 'alt'), 'focus-column-left');
    assert.equal(matchAction(key('KeyL', { alt: true }), 'alt'), 'focus-column-right');
    assert.equal(matchAction(key('BracketLeft', { alt: true }), 'alt'), 'back');
  });

  it('distinguishes Shift variants', () => {
    assert.equal(matchAction(key('KeyH', { alt: true, shift: true }), 'alt'), 'move-column-left');
    assert.equal(matchAction(key('KeyR', { alt: true }), 'alt'), 'cycle-width');
    assert.equal(matchAction(key('KeyR', { alt: true, shift: true }), 'alt'), 'reload');
  });

  it('requires Mod and rejects extra modifiers', () => {
    assert.equal(matchAction(key('KeyH'), 'alt'), undefined);
    assert.equal(matchAction(key('KeyH', { alt: true, meta: true }), 'alt'), undefined);
    assert.equal(matchAction(key('KeyH', { alt: true, control: true }), 'alt'), undefined);
  });

  it('honours a configured Mod', () => {
    assert.equal(matchAction(key('KeyH', { meta: true }), 'meta'), 'focus-column-left');
    assert.equal(matchAction(key('KeyH', { alt: true }), 'meta'), undefined);
    assert.equal(matchAction(key('KeyH', { control: true }), 'ctrl'), 'focus-column-left');
  });

  it('ignores keyUp and unbound keys', () => {
    assert.equal(matchAction(key('KeyH', { alt: true }, 'keyUp'), 'alt'), undefined);
    assert.equal(matchAction(key('KeyZ', { alt: true }), 'alt'), undefined);
  });

  it('has no conflicting bindings', () => {
    const keys = BINDINGS.map((b) => `${b.code}+${b.shift}`);
    assert.equal(new Set(keys).size, keys.length);
  });
});
