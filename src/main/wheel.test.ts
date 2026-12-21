import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseConfigKdl } from './config-kdl.ts';
import { BINDINGS } from './keybindings.ts';
import { GESTURE_GAP_MS, WheelGestures, type WheelInput, type WheelResult } from './wheel.ts';

type Mods = Partial<Pick<WheelInput, 'alt' | 'control' | 'meta' | 'shift'>>;
const NO_MODS = { alt: false, control: false, meta: false, shift: false };

/** A mouse notch (DOM signs: positive = down / right; one notch = one tick = 40 px here). */
const notch = (direction: 'down' | 'up' | 'right' | 'left', mods: Mods, time: number): WheelInput => {
  const x = direction === 'right' ? 1 : direction === 'left' ? -1 : 0;
  const y = direction === 'down' ? 1 : direction === 'up' ? -1 : 0;
  return { deltaX: 40 * x, deltaY: 40 * y, ticksX: x, ticksY: y, ...NO_MODS, ...mods, time };
};
/** A touchpad event: ~40 px per tick, like Chromium on macOS. */
const touch = (deltaX: number, deltaY: number, mods: Mods, time: number): WheelInput => ({ deltaX, deltaY, ticksX: deltaX / 40, ticksY: deltaY / 40, ...NO_MODS, ...mods, time });

const run = (gestures: WheelGestures, input: WheelInput, binds = BINDINGS): WheelResult => gestures.handle(input, binds, 'alt', 'darwin');
const alt = { alt: true };

describe('WheelGestures: wheel bindings', () => {
  it('leaves plain scrolling to the page', () => {
    const g = new WheelGestures();
    assert.deepEqual(run(g, notch('down', {}, 0)), { kind: 'pass' });
    assert.deepEqual(run(g, notch('right', {}, 1000)), { kind: 'pass' });
    assert.deepEqual(run(g, notch('down', { shift: true }, 2000)), { kind: 'pass' });
    assert.deepEqual(run(g, touch(0, 3, { control: true }, 3000)), { kind: 'pass' }, 'pinch zoom');
  });

  it("runs niri's Mod+wheel bindings", () => {
    const g = new WheelGestures();
    assert.deepEqual(run(g, notch('down', alt, 0)), { kind: 'action', action: 'focus-workspace-down' });
    assert.deepEqual(run(g, notch('up', alt, 1000)), { kind: 'action', action: 'focus-workspace-up' });
    assert.deepEqual(run(g, notch('down', { alt: true, shift: true }, 2000)), { kind: 'action', action: 'focus-column-right' });
    assert.deepEqual(run(g, notch('down', { alt: true, control: true }, 3000)), { kind: 'action', action: 'move-column-to-workspace-down' });
    assert.deepEqual(run(g, notch('up', { alt: true, control: true, shift: true }, 4000)), { kind: 'action', action: 'move-column-left' });
    assert.deepEqual(run(g, notch('right', { alt: true, control: true }, 5000)), { kind: 'action', action: 'move-column-right' });
  });

  it('switches one workspace per gesture: a spin of the wheel or a whole swipe', () => {
    const g = new WheelGestures();
    const spin = [0, 30, 60, 90].map((t) => run(g, notch('down', alt, t)));
    assert.deepEqual(spin.filter((r) => r.kind === 'action').length, 1);
    assert.equal(run(g, notch('down', alt, 90 + GESTURE_GAP_MS)).kind, 'action', 'after a pause');
    const swipe = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => run(g, touch(0, 25, alt, 10_000 + i * 16)));
    assert.deepEqual(swipe.filter((r) => r.kind === 'action'), [{ kind: 'action', action: 'focus-workspace-down' }]);
    assert.ok(swipe.every((r) => r.kind !== 'pass'), 'the page never scrolls');
  });

  it('ignores a touch too small to mean anything, but keeps it from the page', () => {
    const g = new WheelGestures();
    assert.deepEqual(run(g, touch(0, 2, alt, 0)), { kind: 'swallow' });
    assert.equal(run(g, touch(0, 3, alt, 16)).kind, 'action');
  });

  it('steps every notch for bindings without a cooldown', () => {
    const g = new WheelGestures();
    const notches = [0, 20, 40].map((t) => run(g, notch('down', { alt: true, shift: true }, t)));
    assert.equal(notches.filter((r) => r.kind === 'action').length, 3);
    const swipe = [0, 1, 2, 3, 4, 5].map((i) => run(g, touch(0, 20, { alt: true, shift: true }, 1000 + i * 16)));
    assert.equal(swipe.filter((r) => r.kind === 'action').length, 3, '120 px = 3 notches');
  });

  it('reads Shift + a mouse wheel turned sideways by macOS as the wheel', () => {
    const g = new WheelGestures();
    assert.deepEqual(run(g, notch('right', { alt: true, shift: true }, 0)), { kind: 'action', action: 'focus-column-right' });
  });

  it('uses the configured binds', () => {
    const binds = parseConfigKdl('binds { Super+WheelScrollDown cooldown-ms=300 { reload; } }').config.binds;
    const g = new WheelGestures();
    assert.deepEqual(run(g, notch('down', { meta: true }, 0), binds), { kind: 'action', action: 'reload' });
    assert.deepEqual(run(g, notch('down', { meta: true }, 200), binds), { kind: 'swallow' });
    assert.deepEqual(run(g, notch('down', { meta: true }, 200 + GESTURE_GAP_MS), binds), { kind: 'action', action: 'reload' }, 'cooldown over, new gesture');
    assert.deepEqual(run(g, notch('down', alt, 1000), binds), { kind: 'pass' }, 'the built-in Mod+wheel is gone');
  });
});

describe('WheelGestures: Mod + sideways', () => {
  it('scrolls the strip, following the fingers (or a sideways wheel)', () => {
    const g = new WheelGestures();
    assert.deepEqual(run(g, touch(30, 4, alt, 0)), { kind: 'pan', delta: 30 });
    assert.deepEqual(run(g, touch(-12, 20, alt, 16)), { kind: 'pan', delta: -12 }, 'the whole swipe, even if it drifts');
    assert.deepEqual(run(g, notch('left', alt, 1000)), { kind: 'pan', delta: -40 });
  });

  it('keeps a gesture as it started: a swipe begun without Mod stays the page’s', () => {
    const g = new WheelGestures();
    assert.deepEqual(run(g, touch(30, 0, {}, 0)), { kind: 'pass' });
    assert.deepEqual(run(g, touch(30, 0, alt, 16)), { kind: 'pass' });
    assert.deepEqual(run(g, touch(30, 0, alt, 16 + GESTURE_GAP_MS)), { kind: 'pan', delta: 30 });
  });
});
