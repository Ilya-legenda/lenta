import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { focusedTabId, restoreLayout } from './index.ts';

describe('restoreLayout', () => {
  it('rebuilds columns, stacks, widths and focus', () => {
    const s = restoreLayout(
      [
        { tabs: ['a'], widthIndex: 0 },
        { tabs: ['b', 'c'], focusedTab: 1, widthIndex: 2, maximized: true },
      ],
      1,
    );
    assert.deepEqual(
      s.columns.map((c) => [c.tabs, c.focusedTab, c.widthIndex, c.maximized]),
      [
        [['a'], 0, 0, false],
        [['b', 'c'], 1, 2, true],
      ],
    );
    assert.equal(focusedTabId(s), 'c');
  });

  it('uses the default width and first tab when unspecified', () => {
    const s = restoreLayout([{ tabs: ['a', 'b'] }], 0, { defaultWidthIndex: 2 });
    assert.equal(s.columns[0]!.widthIndex, 2);
    assert.equal(s.columns[0]!.focusedTab, 0);
  });

  it('clamps out-of-range indices', () => {
    const s = restoreLayout([{ tabs: ['a', 'b'], focusedTab: 9, widthIndex: 7 }], 5);
    assert.equal(s.columns[0]!.focusedTab, 1);
    assert.equal(s.columns[0]!.widthIndex, 2);
    assert.equal(s.focusedColumn, 0);
  });

  it('drops empty columns and keeps focus on the same column', () => {
    const s = restoreLayout([{ tabs: [] }, { tabs: ['a'] }, { tabs: [] }, { tabs: ['b'] }], 3);
    assert.equal(s.columns.length, 2);
    assert.equal(focusedTabId(s), 'b');
  });

  it('handles an empty session', () => {
    const s = restoreLayout([], 3);
    assert.deepEqual(s.columns, []);
    assert.equal(s.focusedColumn, 0);
  });

  it('rejects duplicate tab ids', () => {
    assert.throws(() => restoreLayout([{ tabs: ['a'] }, { tabs: ['a'] }], 0), /duplicate/);
  });
});
