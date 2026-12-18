import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  addTab,
  closeTab,
  consumeIntoColumn,
  createLayout,
  cycleWidth,
  expelFromColumn,
  focusDown,
  focusLeft,
  focusRight,
  focusTab,
  focusUp,
  focusedTabId,
  insertTab,
  moveColumnLeft,
  moveColumnRight,
  placementOf,
  restoreLayout,
  setWidthPresets,
  toggleMaximize,
} from './index.ts';
import type { LayoutState } from './index.ts';

/** Strip with one single-tab column per id, focus on the last one. */
function strip(...ids: string[]): LayoutState {
  return ids.reduce(addTab, createLayout());
}

/** Column contents as arrays of tab ids, for compact assertions. */
function shape(state: LayoutState): string[][] {
  return state.columns.map((c) => [...c.tabs]);
}

describe('createLayout', () => {
  it('starts empty with 1/3, 1/2, 2/3 presets and 1/2 as default', () => {
    const s = createLayout();
    assert.deepEqual(s.columns, []);
    assert.deepEqual(s.widthPresets, [1 / 3, 1 / 2, 2 / 3]);
    assert.equal(s.defaultWidthIndex, 1);
    assert.equal(focusedTabId(s), undefined);
  });

  it('rejects invalid options', () => {
    assert.throws(() => createLayout({ widthPresets: [] }));
    assert.throws(() => createLayout({ widthPresets: [0.5, 1.5] }));
    assert.throws(() => createLayout({ defaultWidthIndex: 3 }));
  });
});

describe('addTab', () => {
  it('inserts a new column right of the focused one and focuses it', () => {
    let s = strip('a', 'b', 'c');
    s = focusLeft(focusLeft(s)); // focus a
    s = addTab(s, 'x');
    assert.deepEqual(shape(s), [['a'], ['x'], ['b'], ['c']]);
    assert.equal(focusedTabId(s), 'x');
  });

  it('never changes existing columns', () => {
    let s = strip('a', 'b');
    s = cycleWidth(focusLeft(s)); // a → 2/3
    const before = s.columns;
    s = addTab(s, 'x');
    assert.equal(s.columns[0], before[0]);
    assert.equal(s.columns[2], before[1]);
    assert.equal(s.columns[1]!.widthIndex, s.defaultWidthIndex);
  });

  it('rejects duplicate ids', () => {
    assert.throws(() => addTab(strip('a'), 'a'), /duplicate/);
  });
});

describe('focus movement', () => {
  it('moves left/right and stops at the edges (same state object)', () => {
    let s = strip('a', 'b', 'c');
    assert.equal(focusRight(s), s);
    s = focusLeft(s);
    assert.equal(focusedTabId(s), 'b');
    s = focusLeft(s);
    assert.equal(focusedTabId(s), 'a');
    assert.equal(focusLeft(s), s);
  });

  it('moves up/down within a column and stops at its ends', () => {
    let s = consumeIntoColumn(consumeIntoColumn(focusLeft(focusLeft(strip('a', 'b', 'c')))));
    assert.deepEqual(shape(s), [['a', 'b', 'c']]);
    assert.equal(focusUp(s), s);
    s = focusDown(focusDown(s));
    assert.equal(focusedTabId(s), 'c');
    assert.equal(focusDown(s), s);
    assert.equal(focusedTabId(focusUp(s)), 'b');
  });

  it('remembers the focused tab per column', () => {
    let s = consumeIntoColumn(focusLeft(strip('a', 'b', 'c'))); // [a], [b, c]
    assert.deepEqual(shape(s), [['a'], ['b', 'c']]);
    s = focusDown(s);
    s = focusRight(focusLeft(s));
    assert.equal(focusedTabId(s), 'c');
  });

  it('is a no-op on an empty strip', () => {
    const s = createLayout();
    for (const op of [focusLeft, focusRight, focusUp, focusDown]) assert.equal(op(s), s);
  });

  it('focusTab jumps to any tab', () => {
    let s = consumeIntoColumn(focusLeft(strip('a', 'b', 'c')));
    s = focusTab(s, 'c');
    assert.equal(focusedTabId(s), 'c');
    assert.equal(s.focusedColumn, 1);
    assert.equal(focusTab(s, 'nope'), s);
  });
});

describe('closeTab', () => {
  it('closing a middle column focuses the right neighbour', () => {
    const s = closeTab(focusLeft(strip('a', 'b', 'c')));
    assert.deepEqual(shape(s), [['a'], ['c']]);
    assert.equal(focusedTabId(s), 'c');
  });

  it('closing the rightmost column focuses the left neighbour', () => {
    const s = closeTab(strip('a', 'b', 'c'));
    assert.deepEqual(shape(s), [['a'], ['b']]);
    assert.equal(focusedTabId(s), 'b');
  });

  it('closing a column left of focus keeps focus on the same tab', () => {
    const s = closeTab(strip('a', 'b', 'c'), 'a');
    assert.deepEqual(shape(s), [['b'], ['c']]);
    assert.equal(focusedTabId(s), 'c');
  });

  it('closing the last tab leaves an empty strip', () => {
    const s = closeTab(strip('a'));
    assert.deepEqual(s.columns, []);
    assert.equal(s.focusedColumn, 0);
    assert.equal(closeTab(s), s);
  });

  it('closing a tab in a stack keeps the column and focuses the tab below', () => {
    let s = consumeIntoColumn(consumeIntoColumn(focusLeft(focusLeft(strip('a', 'b', 'c')))));
    s = focusDown(s); // b
    s = closeTab(s);
    assert.deepEqual(shape(s), [['a', 'c']]);
    assert.equal(focusedTabId(s), 'c');
    s = closeTab(s); // c was the bottom one → focus moves up
    assert.deepEqual(shape(s), [['a']]);
    assert.equal(focusedTabId(s), 'a');
  });

  it('closing a stacked tab above the focused one keeps focus on the same tab', () => {
    let s = consumeIntoColumn(focusLeft(strip('a', 'b')));
    s = focusDown(s); // b
    s = closeTab(s, 'a');
    assert.equal(focusedTabId(s), 'b');
  });

  it('ignores unknown ids', () => {
    const s = strip('a');
    assert.equal(closeTab(s, 'nope'), s);
  });
});

describe('moveColumnLeft/Right', () => {
  it('swaps the focused column with its neighbour; focus follows', () => {
    let s = moveColumnLeft(strip('a', 'b', 'c'));
    assert.deepEqual(shape(s), [['a'], ['c'], ['b']]);
    assert.equal(focusedTabId(s), 'c');
    s = moveColumnRight(s);
    assert.deepEqual(shape(s), [['a'], ['b'], ['c']]);
  });

  it('is a no-op at the edges', () => {
    const s = strip('a', 'b');
    assert.equal(moveColumnRight(s), s);
    const left = focusLeft(s);
    assert.equal(moveColumnLeft(left), left);
  });
});

describe('consumeIntoColumn', () => {
  it('pulls the right column into the focused column and removes it', () => {
    const s = consumeIntoColumn(focusLeft(strip('a', 'b', 'c')));
    assert.deepEqual(shape(s), [['a'], ['b', 'c']]);
    assert.equal(focusedTabId(s), 'b');
  });

  it('takes only the top tab of a stacked right column', () => {
    let s = consumeIntoColumn(focusLeft(strip('a', 'b', 'c'))); // [a], [b, c]
    s = consumeIntoColumn(focusLeft(s));
    assert.deepEqual(shape(s), [['a', 'b'], ['c']]);
    assert.equal(focusedTabId(s), 'a');
  });

  it('keeps the right column focused tab pointing at the same tab', () => {
    let s = consumeIntoColumn(focusLeft(strip('a', 'b', 'c'))); // [a], [b, c]
    s = focusDown(s); // c
    s = consumeIntoColumn(focusLeft(s));
    assert.equal(focusedTabId(focusRight(s)), 'c');
  });

  it('is a no-op without a right neighbour', () => {
    const s = strip('a', 'b');
    assert.equal(consumeIntoColumn(s), s);
  });
});

describe('expelFromColumn', () => {
  it('moves the focused tab into a new column on the right and focuses it', () => {
    let s = consumeIntoColumn(consumeIntoColumn(focusLeft(focusLeft(strip('a', 'b', 'c', 'd'))))); // [a], [b, c, d]
    s = focusDown(s); // c
    s = expelFromColumn(s);
    assert.deepEqual(shape(s), [['a'], ['b', 'd'], ['c']]);
    assert.equal(focusedTabId(s), 'c');
    assert.equal(s.columns[2]!.widthIndex, s.defaultWidthIndex);
    assert.equal(focusedTabId(focusLeft(s)), 'd');
  });

  it('is a no-op for a single-tab column', () => {
    const s = strip('a', 'b');
    assert.equal(expelFromColumn(s), s);
  });

  it('round-trips with consume', () => {
    const start = focusLeft(strip('a', 'b'));
    const s = expelFromColumn(focusDown(consumeIntoColumn(start)));
    assert.deepEqual(shape(s), shape(start));
  });
});

describe('cycleWidth / toggleMaximize', () => {
  it('cycles 1/2 → 2/3 → 1/3 → 1/2', () => {
    let s = strip('a');
    const fractions: number[] = [];
    for (let i = 0; i < 4; i++) {
      fractions.push(s.widthPresets[s.columns[0]!.widthIndex]!);
      s = cycleWidth(s);
    }
    assert.deepEqual(fractions, [1 / 2, 2 / 3, 1 / 3, 1 / 2]);
  });

  it('only touches the focused column', () => {
    const s = cycleWidth(strip('a', 'b'));
    assert.equal(s.columns[0]!.widthIndex, 1);
    assert.equal(s.columns[1]!.widthIndex, 2);
  });

  it('maximize toggles and keeps the preset; cycling un-maximizes', () => {
    let s = toggleMaximize(strip('a'));
    assert.equal(s.columns[0]!.maximized, true);
    assert.equal(toggleMaximize(s).columns[0]!.maximized, false);
    assert.equal(toggleMaximize(s).columns[0]!.widthIndex, 1);
    s = cycleWidth(s);
    assert.equal(s.columns[0]!.maximized, false);
    assert.equal(s.columns[0]!.widthIndex, 2);
  });

  it('is a no-op on an empty strip', () => {
    const s = createLayout();
    assert.equal(cycleWidth(s), s);
    assert.equal(toggleMaximize(s), s);
  });
});

describe('setWidthPresets', () => {
  it('maps every column to the nearest new preset by fraction, keeping maximize', () => {
    const s = restoreLayout(
      [
        { tabs: ['a'], widthIndex: 0 }, // 1/3
        { tabs: ['b'], widthIndex: 1, maximized: true }, // 1/2, maximized
        { tabs: ['c'], widthIndex: 2 }, // 2/3
      ],
      1,
    );
    const next = setWidthPresets(s, { widthPresets: [0.25, 0.5, 0.75, 1], defaultWidthIndex: 3 });
    assert.deepEqual(next.widthPresets, [0.25, 0.5, 0.75, 1]);
    assert.equal(next.defaultWidthIndex, 3);
    assert.deepEqual(next.columns.map((c) => [next.widthPresets[c.widthIndex], c.maximized]), [
      [0.25, false], // 1/3 → 0.25
      [0.5, true],
      [0.75, false], // 2/3 → 0.75
    ]);
    assert.deepEqual(shape(next), shape(s));
    assert.equal(next.focusedColumn, s.focusedColumn);
  });

  it('keeps columns that already map to the same index untouched', () => {
    const s = strip('a', 'b');
    const next = setWidthPresets(s, { widthPresets: [1 / 3, 1 / 2, 2 / 3] });
    assert.equal(next.columns[0], s.columns[0]);
  });

  it('rejects invalid presets like createLayout', () => {
    assert.throws(() => setWidthPresets(strip('a'), { widthPresets: [] }));
  });
});

describe('placementOf / insertTab (reopening a closed tab)', () => {
  it('puts a single-tab column back where it was, with its width, and focuses it', () => {
    let s = strip('a', 'b', 'c');
    s = cycleWidth(focusLeft(s)); // b: 2/3
    const place = placementOf(s, 'b')!;
    assert.deepEqual(place, { column: 1, widthIndex: 2, maximized: false });
    s = closeTab(s, 'b');
    s = insertTab(s, 'b2', place);
    assert.deepEqual(shape(s), [['a'], ['b2'], ['c']]);
    assert.equal(s.columns[1]!.widthIndex, 2);
    assert.equal(focusedTabId(s), 'b2');
  });

  it('puts a stacked tab back into its stack, next to the same neighbour', () => {
    let s = consumeIntoColumn(consumeIntoColumn(focusLeft(focusLeft(strip('a', 'b', 'c'))))); // [a, b, c]
    s = focusDown(s); // b
    const place = placementOf(s, 'b')!;
    assert.equal(place.stackWith, 'a');
    s = insertTab(closeTab(s, 'b'), 'b2', place);
    assert.deepEqual(shape(s), [['a', 'b2', 'c']]);
    assert.equal(focusedTabId(s), 'b2');
  });

  it('falls back to a column of its own when the stack is gone, clamped to the strip', () => {
    let s = consumeIntoColumn(focusLeft(strip('a', 'b'))); // [a, b]
    s = focusDown(s);
    const place = placementOf(s, 'b')!;
    s = closeTab(closeTab(s, 'b'), 'a');
    s = addTab(s, 'x');
    s = insertTab(s, 'b2', place);
    assert.deepEqual(shape(s), [['b2'], ['x']]);
    assert.equal(focusedTabId(s), 'b2');
  });

  it('clamps a far column index to the end and ignores a stale width', () => {
    const s = insertTab(strip('a'), 'z', { column: 9, widthIndex: 7 });
    assert.deepEqual(shape(s), [['a'], ['z']]);
    assert.equal(s.columns[1]!.widthIndex, s.defaultWidthIndex);
  });

  it('rejects duplicate ids', () => {
    assert.throws(() => insertTab(strip('a'), 'a', { column: 0 }), /duplicate/);
  });
});
