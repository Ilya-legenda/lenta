import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { addTab, computeLayout, consumeIntoColumn, createLayout, cycleWidth, dropMarker, dropTarget, focusLeft, focusedTabId, moveTab } from './index.ts';
import type { LayoutState } from './index.ts';

const W = 1000;
const H = 600;
const GAP = 8;

function strip(...ids: string[]): LayoutState {
  return ids.reduce(addTab, createLayout());
}

/** Column contents as arrays of tab ids, for compact assertions. */
function shape(state: LayoutState): string[][] {
  return state.columns.map((c) => [...c.tabs]);
}

/** a | b+c | d: half-width columns at x = 8, 504, 1000; b above c in the middle one. */
function stacked(): LayoutState {
  let s = strip('a', 'b', 'c', 'd');
  s = focusLeft(focusLeft(s)); // b
  return consumeIntoColumn(s); // b+c
}

describe('dropTarget', () => {
  const layout = computeLayout(stacked(), W, H, GAP);

  it('makes a column of its own near a column edge or in a gap', () => {
    assert.deepEqual(dropTarget(layout, 20, 300), { kind: 'column', index: 0 });
    assert.deepEqual(dropTarget(layout, 480, 300), { kind: 'column', index: 1 });
    assert.deepEqual(dropTarget(layout, 500, 300), { kind: 'column', index: 1 }, 'in the gap');
    assert.deepEqual(dropTarget(layout, 1495, 300), { kind: 'column', index: 3 }, 'past the last column');
    assert.deepEqual(dropTarget(layout, -40, 300), { kind: 'column', index: 0 });
  });

  it('joins a stack over the middle of a column, above or below the tab under the pointer', () => {
    assert.deepEqual(dropTarget(layout, 750, 50), { kind: 'stack', column: 1, row: 0 });
    assert.deepEqual(dropTarget(layout, 750, 250), { kind: 'stack', column: 1, row: 1 });
    assert.deepEqual(dropTarget(layout, 750, 580), { kind: 'stack', column: 1, row: 2 });
    assert.deepEqual(dropTarget(layout, 250, 100), { kind: 'stack', column: 0, row: 0 });
  });

  it('puts the insert hint in the gap where the tab would go', () => {
    assert.deepEqual(dropMarker(layout, { kind: 'column', index: 1 }, H, GAP), { x: 498, y: 8, width: 4, height: 584 });
    assert.deepEqual(dropMarker(layout, { kind: 'column', index: 3 }, H, GAP), { x: 1490, y: 8, width: 4, height: 584 });
    const middle = layout.tabs.filter((t) => t.column === 1);
    const between = dropMarker(layout, { kind: 'stack', column: 1, row: 1 }, H, GAP);
    assert.equal(between.x, 504);
    assert.equal(between.width, 488);
    assert.equal(between.y + between.height / 2, middle[1]!.y - GAP / 2);
  });
});

describe('moveTab', () => {
  it('moves a lone tab, column and width along, and focuses it', () => {
    let s = cycleWidth(strip('a', 'b', 'c')); // c at 2/3
    s = moveTab(s, 'c', { kind: 'column', index: 0 });
    assert.deepEqual(shape(s), [['c'], ['a'], ['b']]);
    assert.equal(s.columns[0]!.widthIndex, 2);
    assert.equal(focusedTabId(s), 'c');
    s = moveTab(s, 'c', { kind: 'column', index: 3 });
    assert.deepEqual(shape(s), [['a'], ['b'], ['c']]);
  });

  it('only focuses a tab dropped where it already is', () => {
    const s = strip('a', 'b', 'c');
    for (const index of [1, 2]) assert.deepEqual(shape(moveTab(s, 'b', { kind: 'column', index })), [['a'], ['b'], ['c']]);
    assert.equal(focusedTabId(moveTab(s, 'b', { kind: 'column', index: 1 })), 'b');
    assert.deepEqual(shape(moveTab(s, 'b', { kind: 'stack', column: 1, row: 0 })), [['a'], ['b'], ['c']]);
  });

  it('stacks a tab into another column, and takes a tab out of a stack at the default width', () => {
    let s = moveTab(stacked(), 'a', { kind: 'stack', column: 1, row: 1 });
    assert.deepEqual(shape(s), [['b', 'a', 'c'], ['d']]);
    assert.equal(focusedTabId(s), 'a');
    s = cycleWidth(s);
    s = moveTab(s, 'c', { kind: 'column', index: 2 });
    assert.deepEqual(shape(s), [['b', 'a'], ['d'], ['c']]);
    assert.equal(s.columns[2]!.widthIndex, s.defaultWidthIndex);
  });

  it('reorders within a stack', () => {
    let s = moveTab(stacked(), 'b', { kind: 'stack', column: 1, row: 2 });
    assert.deepEqual(shape(s), [['a'], ['c', 'b'], ['d']]);
    s = moveTab(s, 'b', { kind: 'stack', column: 1, row: 0 });
    assert.deepEqual(shape(s), [['a'], ['b', 'c'], ['d']]);
  });

  it('keeps indices right when the source column disappears', () => {
    const s = moveTab(stacked(), 'a', { kind: 'stack', column: 2, row: 1 });
    assert.deepEqual(shape(s), [['b', 'c'], ['d', 'a']]);
    assert.equal(s.focusedColumn, 1);
  });

  it('ignores unknown tabs and columns', () => {
    const s = strip('a', 'b');
    assert.equal(moveTab(s, 'zz', { kind: 'column', index: 0 }), s);
    assert.equal(moveTab(s, 'a', { kind: 'stack', column: 7, row: 0 }), s);
  });
});
