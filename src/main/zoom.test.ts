import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { nextZoom } from './zoom.ts';

describe('nextZoom', () => {
  it('steps along the ladder from 100%', () => {
    assert.equal(nextZoom(1, 'in'), 1.1);
    assert.equal(nextZoom(1.1, 'in'), 1.25);
    assert.equal(nextZoom(1, 'out'), 0.9);
    assert.equal(nextZoom(0.9, 'out'), 0.8);
  });

  it('snaps an off-ladder factor to the neighbouring step', () => {
    assert.equal(nextZoom(1.2, 'in'), 1.25);
    assert.equal(nextZoom(1.2, 'out'), 1.1);
  });

  it('tolerates float noise on a step', () => {
    assert.equal(nextZoom(1.1000000001, 'in'), 1.25);
    assert.equal(nextZoom(0.6699999, 'out'), 0.5);
  });

  it('stays within 25%–500%', () => {
    assert.equal(nextZoom(5, 'in'), 5);
    assert.equal(nextZoom(0.25, 'out'), 0.25);
    assert.equal(nextZoom(9, 'in'), 5);
  });
});
