import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  addTab,
  computeLayout,
  consumeIntoColumn,
  createLayout,
  cycleWidth,
  focusLeft,
  setViewOffset,
  snapView,
  toggleMaximize,
} from './index.ts';
import type { LayoutState } from './index.ts';

const W = 1000;
const H = 600;
const GAP = 8;
const HALF = 488; // (1000 - 8) / 2 - 8

function strip(...ids: string[]): LayoutState {
  return ids.reduce(addTab, createLayout());
}

/** Applies the layout's scroll target back to the state, as the app does after every op. */
function settle(state: LayoutState): LayoutState {
  return setViewOffset(state, computeLayout(state, W, H, GAP).scrollOffset);
}

describe('column widths', () => {
  it('two 1/2 columns exactly fill the viewport with three gaps', () => {
    const layout = computeLayout(settle(focusLeft(strip('a', 'b'))), W, H, GAP);
    assert.deepEqual(layout.columns, [
      { x: GAP, width: HALF },
      { x: GAP + HALF + GAP, width: HALF },
    ]);
    assert.equal(layout.scrollOffset, 0);
    assert.equal(layout.stripWidth, W);
  });

  it('three 1/3 columns fit in the viewport', () => {
    let s = strip('a', 'b', 'c');
    for (const _ of [0, 1, 2]) {
      s = focusLeft(cycleWidth(cycleWidth(s))); // 1/2 → 2/3 → 1/3
    }
    const { columns } = computeLayout(s, W, H, GAP);
    const last = columns[2]!;
    assert.ok(last.x + last.width + GAP <= W);
  });

  it('a maximized column is the viewport minus both outer gaps', () => {
    const { columns } = computeLayout(toggleMaximize(strip('a')), W, H, GAP);
    assert.equal(columns[0]!.width, W - 2 * GAP);
  });

  it('adding a tab does not resize existing columns', () => {
    const s = cycleWidth(strip('a'));
    const before = computeLayout(s, W, H, GAP).columns[0]!;
    const after = computeLayout(addTab(s, 'b'), W, H, GAP).columns[0]!;
    assert.deepEqual(after, before);
  });
});

describe('stacked tabs', () => {
  it('split the column height equally and fill it exactly', () => {
    const s = consumeIntoColumn(consumeIntoColumn(focusLeft(focusLeft(strip('a', 'b', 'c')))));
    const tabs = computeLayout(s, W, H, GAP).tabs;
    assert.deepEqual(
      tabs.map((t) => [t.tabId, t.y, t.height]),
      [
        ['a', 8, 189],
        ['b', 205, 189],
        ['c', 402, 190],
      ],
    );
    const last = tabs[2]!;
    assert.equal(last.y + last.height + GAP, H);
    assert.ok(tabs.every((t) => t.x === GAP && t.width === HALF));
  });

  it('marks exactly the focused tab', () => {
    const s = consumeIntoColumn(focusLeft(strip('a', 'b', 'c')));
    const focused = computeLayout(s, W, H, GAP).tabs.filter((t) => t.focused);
    assert.deepEqual(focused.map((t) => t.tabId), ['b']);
  });
});

describe('minimal scrolling', () => {
  it('does not scroll while the focused column is fully visible', () => {
    const s = settle(strip('a', 'b'));
    assert.equal(s.viewOffset, 0);
    assert.equal(computeLayout(focusLeft(s), W, H, GAP).scrollOffset, 0);
  });

  it('scrolls just enough to reveal a column off the right edge', () => {
    const s = settle(strip('a', 'b', 'c'));
    // c spans [1000, 1488]; its right edge + gap must land on the viewport's right edge.
    assert.equal(s.viewOffset, 1488 + GAP - W);
  });

  it('does not scroll back when moving to a column that is still visible', () => {
    const s = settle(focusLeft(settle(strip('a', 'b', 'c'))));
    assert.equal(s.viewOffset, 496); // b spans [504, 992]: already visible
  });

  it('scrolls just enough to reveal a column off the left edge', () => {
    const s = settle(focusLeft(settle(focusLeft(settle(strip('a', 'b', 'c'))))));
    assert.equal(s.viewOffset, 0);
  });

  it('keeps an arbitrary offset if the focused column is inside it', () => {
    // b spans [504, 992]: any offset in [0, 496] shows it with both gaps.
    const s = setViewOffset(focusLeft(strip('a', 'b', 'c')), 250);
    assert.equal(computeLayout(s, W, H, GAP).scrollOffset, 250);
  });

  it('reveals a newly added column without moving more than needed', () => {
    let s = settle(focusLeft(strip('a', 'b'))); // offset 0, focus a
    s = settle(addTab(s, 'x')); // x inserted at index 1, fully visible
    assert.equal(s.viewOffset, 0);
  });
});

describe('empty strip', () => {
  it('lays out nothing and keeps the offset', () => {
    const layout = computeLayout(setViewOffset(createLayout(), 42), W, H, GAP);
    assert.deepEqual(layout.tabs, []);
    assert.deepEqual(layout.columns, []);
    assert.equal(layout.scrollOffset, 42);
    assert.equal(layout.stripWidth, 0);
  });
});

describe('snapView (where a touchpad swipe settles)', () => {
  // Four half-width columns at x = 8, 504, 1000, 1496; the strip is 1992 wide.
  const four = computeLayout(strip('a', 'b', 'c', 'd'), W, H, GAP);

  it('settles on the nearest column edge and focuses the visible column nearest the centre', () => {
    assert.deepEqual(snapView(four, 300, W, GAP), { offset: 496, column: 1 });
    assert.deepEqual(snapView(four, 200, W, GAP), { offset: 0, column: 0 });
    assert.deepEqual(snapView(four, 700, W, GAP), { offset: 496, column: 1 });
    assert.deepEqual(snapView(four, 800, W, GAP), { offset: 992, column: 2 });
  });

  it('moves on to the next column edge in the direction of the scroll, however short', () => {
    assert.deepEqual(snapView(four, 40, W, GAP, 1), { offset: 496, column: 1 });
    assert.deepEqual(snapView(four, 900, W, GAP, 1), { offset: 992, column: 2 });
    assert.deepEqual(snapView(four, 950, W, GAP, -1), { offset: 496, column: 1 });
    assert.deepEqual(snapView(four, 992, W, GAP, 1), { offset: 992, column: 2 }, 'at the end: nowhere further');
  });

  it('stays within the strip', () => {
    assert.deepEqual(snapView(four, -50, W, GAP), { offset: 0, column: 0 });
    assert.deepEqual(snapView(four, 5000, W, GAP), { offset: 992, column: 2 });
  });

  it('keeps a strip narrower than the viewport at 0', () => {
    assert.deepEqual(snapView(computeLayout(strip('a'), W, H, GAP), 120, W, GAP), { offset: 0, column: 0 });
    assert.deepEqual(snapView(computeLayout(createLayout(), W, H, GAP), 120, W, GAP), { offset: 0, column: 0 });
  });
});
