import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { discardCheckIntervalMs, shouldDiscard, TYPING_GRACE_MS, type DiscardCandidate } from './discard.ts';

const MIN5 = 5 * 60_000;
const hidden: DiscardCandidate = { hiddenSince: 0, loaded: true, focused: false, audible: false, lastTypedAt: undefined };

describe('shouldDiscard', () => {
  it('discards a loaded tab hidden for at least the threshold', () => {
    assert.equal(shouldDiscard(hidden, MIN5 - 1, MIN5), false);
    assert.equal(shouldDiscard(hidden, MIN5, MIN5), true);
  });

  it('never discards visible, focused, audible or unloaded tabs', () => {
    const late = MIN5 * 10;
    assert.equal(shouldDiscard({ ...hidden, hiddenSince: undefined }, late, MIN5), false);
    assert.equal(shouldDiscard({ ...hidden, focused: true }, late, MIN5), false);
    assert.equal(shouldDiscard({ ...hidden, audible: true }, late, MIN5), false);
    assert.equal(shouldDiscard({ ...hidden, loaded: false }, late, MIN5), false);
  });

  it('keeps a tab typed into within the last 30 minutes, however long it was hidden', () => {
    const typed = { ...hidden, lastTypedAt: 1_000 };
    assert.equal(shouldDiscard(typed, 1_000 + TYPING_GRACE_MS - 1, MIN5), false);
    assert.equal(shouldDiscard(typed, 1_000 + TYPING_GRACE_MS, MIN5), true);
  });

  it('is off when the threshold is 0', () => {
    assert.equal(shouldDiscard(hidden, Number.MAX_SAFE_INTEGER, 0), false);
  });
});

describe('discardCheckIntervalMs', () => {
  it('checks every quarter threshold, clamped to [1 s, 30 s]', () => {
    assert.equal(discardCheckIntervalMs(MIN5), 30_000);
    assert.equal(discardCheckIntervalMs(60_000), 15_000);
    assert.equal(discardCheckIntervalMs(2_000), 1_000);
  });
});
