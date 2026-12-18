import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Animator, easeOutCubic, type Scheduler } from './animator.ts';

/** Manual clock: `advance(ms)` runs every callback that comes due. */
function fakeScheduler() {
  let time = 0;
  let queue: { at: number; callback: () => void; id: number }[] = [];
  let nextId = 1;
  const scheduler: Scheduler = {
    now: () => time,
    schedule(callback, delayMs) {
      const id = nextId++;
      queue.push({ at: time + delayMs, callback, id });
      return id;
    },
    cancel(handle) {
      queue = queue.filter((q) => q.id !== handle);
    },
  };
  const advance = (ms: number) => {
    const end = time + ms;
    for (;;) {
      queue.sort((a, b) => a.at - b.at);
      const next = queue[0];
      if (!next || next.at > end) break;
      queue.shift();
      time = next.at;
      next.callback();
    }
    time = end;
  };
  return { scheduler, advance, pending: () => queue.length };
}

function setup(durationMs = 200) {
  const fake = fakeScheduler();
  const frames: number[] = [];
  const animator = new Animator({
    initial: 0,
    durationMs,
    frameIntervalMs: () => 10,
    onFrame: (v) => frames.push(v),
    scheduler: fake.scheduler,
  });
  return { ...fake, frames, animator };
}

describe('easeOutCubic', () => {
  it('starts at 0, ends at 1 and front-loads the motion', () => {
    assert.equal(easeOutCubic(0), 0);
    assert.equal(easeOutCubic(1), 1);
    assert.ok(easeOutCubic(0.5) > 0.5);
  });
});

describe('Animator', () => {
  it('reaches the target exactly after the duration, then stops ticking', () => {
    const { animator, advance, frames, pending } = setup();
    animator.animateTo(100);
    advance(250);
    assert.equal(animator.value, 100);
    assert.equal(frames.at(-1), 100);
    assert.equal(animator.running, false);
    assert.equal(pending(), 0);
  });

  it('moves monotonically with ease-out', () => {
    const { animator, advance, frames } = setup();
    animator.animateTo(100);
    advance(100);
    assert.ok(frames.every((v, i) => i === 0 || v >= frames[i - 1]!));
    assert.ok(animator.value > 50, 'past halfway at half time');
    assert.ok(animator.value < 100);
  });

  it('retargets mid-flight from the current value without jumping', () => {
    const { animator, advance, frames } = setup();
    animator.animateTo(100);
    advance(100);
    const mid = animator.value;
    animator.animateTo(0);
    advance(10);
    assert.ok(animator.value < mid && animator.value > 0);
    advance(300);
    assert.equal(animator.value, 0);
    assert.equal(frames.at(-1), 0);
  });

  it('jumpTo applies immediately and cancels any animation', () => {
    const { animator, advance, frames, pending } = setup();
    animator.animateTo(100);
    animator.jumpTo(40);
    assert.equal(animator.value, 40);
    assert.equal(frames.at(-1), 40);
    assert.equal(pending(), 0);
    advance(300);
    assert.equal(animator.value, 40);
  });

  it('jumps when duration is 0', () => {
    const { animator, pending } = setup(0);
    animator.animateTo(100);
    assert.equal(animator.value, 100);
    assert.equal(pending(), 0);
  });

  it('uses a new duration for later animations', () => {
    const { animator, advance, pending } = setup(200);
    animator.setDuration(0);
    animator.animateTo(100);
    assert.equal(animator.value, 100);
    assert.equal(pending(), 0);
    animator.setDuration(400);
    animator.animateTo(0);
    advance(250);
    assert.ok(animator.value > 0, 'still moving after 250 ms of 400');
    advance(200);
    assert.equal(animator.value, 0);
  });

  it('ignores a repeated target', () => {
    const { animator, advance, frames } = setup();
    animator.animateTo(100);
    advance(250);
    const count = frames.length;
    animator.animateTo(100);
    advance(250);
    assert.equal(frames.length, count);
  });
});
