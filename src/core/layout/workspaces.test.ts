import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  activeLayout,
  addTab,
  closeTab,
  closeTabAnywhere,
  consumeIntoColumn,
  createWorkspaces,
  cycleWidth,
  findTabWorkspace,
  focusLeft,
  focusTabAnywhere,
  focusTabOrWorkspaceDown,
  focusTabOrWorkspaceUp,
  focusWorkspace,
  focusWorkspaceDown,
  focusWorkspaceUp,
  focusedTabId,
  mapLayouts,
  moveColumnToWorkspace,
  moveColumnToWorkspaceDown,
  moveColumnToWorkspaceUp,
  moveTabToWorkspace,
  setWorkspaceNames,
  focusWorkspaceByName,
  moveColumnToWorkspaceByName,
  moveWorkspaceDown,
  moveWorkspaceUp,
  restoreWorkspaces,
  setWidthPresets,
  updateActive,
  updateTabWorkspace,
} from './index.ts';
import type { WorkspacesState } from './index.ts';

/** Opens tabs on the active workspace, each as a new column. */
function open(state: WorkspacesState, ...ids: string[]): WorkspacesState {
  return ids.reduce((s, id) => updateActive(s, (layout) => addTab(layout, id)), state);
}

/**
 * Workspaces as their columns' tab ids, e.g. [[['a'], ['b', 'c']], []]; the active one is marked
 * with a leading '*'.
 */
function shape(state: WorkspacesState): (string | string[][])[] {
  return state.workspaces.flatMap((ws, i) => {
    const columns = ws.layout.columns.map((c) => [...c.tabs]);
    return i === state.active ? ['*', columns] : [columns];
  });
}

/** a, b on workspace 0; c on workspace 1; trailing empty workspace 2. Active: 1. */
function threeDeep(): WorkspacesState {
  return open(focusWorkspaceDown(open(createWorkspaces(), 'a', 'b')), 'c');
}

describe('workspaces: dynamic set', () => {
  it('starts with a single empty workspace', () => {
    const s = createWorkspaces();
    assert.deepEqual(shape(s), ['*', []]);
    assert.equal(focusedTabId(activeLayout(s)), undefined);
  });

  it('keeps an empty workspace below the last one in use', () => {
    const s = open(createWorkspaces(), 'a');
    assert.deepEqual(shape(s), ['*', [['a']], []]);
    const down = open(focusWorkspaceDown(s), 'b');
    assert.deepEqual(shape(down), [[['a']], '*', [['b']], []]);
  });

  it('keeps an emptied workspace while active and drops it once left', () => {
    let s = threeDeep();
    s = open(focusWorkspaceDown(s), 'd');
    s = focusWorkspace(s, 1); // c
    s = updateActive(s, (layout) => closeTab(layout, 'c'));
    assert.deepEqual(shape(s), [[['a'], ['b']], '*', [], [['d']], []]);
    s = focusWorkspaceUp(s);
    assert.deepEqual(shape(s), ['*', [['a'], ['b']], [['d']], []]);
  });

  it('never leaves two empty workspaces at the bottom', () => {
    let s = threeDeep();
    s = updateActive(s, (layout) => closeTab(layout, 'c'));
    assert.deepEqual(shape(s), [[['a'], ['b']], '*', []]);
    s = updateActive(createWorkspaces(), (layout) => addTab(layout, 'x'));
    s = updateActive(s, (layout) => closeTab(layout, 'x'));
    assert.deepEqual(shape(s), ['*', []]);
  });

  it('gives new workspaces fresh ids and the active strip’s width presets', () => {
    let s = updateActive(createWorkspaces({ widthPresets: [0.5, 1], defaultWidthIndex: 0 }), (layout) => addTab(layout, 'a'));
    s = focusWorkspaceDown(s);
    s = open(s, 'b');
    assert.deepEqual(
      s.workspaces.map((ws) => ws.id),
      [0, 1, 2],
    );
    assert.deepEqual(s.workspaces[2]!.layout.widthPresets, [0.5, 1]);
    assert.equal(s.workspaces[2]!.layout.defaultWidthIndex, 0);
  });
});

describe('workspaces: switching', () => {
  it('moves between workspaces, clamped at the top and at the trailing empty one', () => {
    const s = threeDeep();
    assert.equal(focusWorkspaceUp(focusWorkspaceUp(s)).active, 0);
    assert.equal(focusWorkspaceDown(s).active, 2);
    const bottom = focusWorkspaceDown(s);
    assert.equal(focusWorkspaceDown(bottom), bottom);
    assert.equal(focusWorkspace(s, 99).active, 2);
    assert.equal(focusWorkspace(s, -3).active, 0);
    assert.equal(focusWorkspace(s, 1), s);
  });

  it('remembers each workspace’s own focus', () => {
    let s = threeDeep();
    s = focusWorkspaceUp(s);
    s = updateActive(s, focusLeft);
    s = focusWorkspaceDown(focusWorkspaceUp(focusWorkspaceDown(s)));
    assert.equal(focusedTabId(activeLayout(s)), 'c');
    assert.equal(focusedTabId(activeLayout(focusWorkspaceUp(s))), 'a');
  });

  it('applies strip operations to the active workspace only', () => {
    const s = updateActive(threeDeep(), cycleWidth);
    assert.equal(s.workspaces[1]!.layout.columns[0]!.widthIndex, 2);
    assert.equal(s.workspaces[0]!.layout.columns[1]!.widthIndex, 1);
  });

  it('returns the same state for no-op operations', () => {
    const s = threeDeep();
    assert.equal(updateActive(s, consumeIntoColumn), s);
    assert.equal(updateTabWorkspace(s, 'nope', (layout) => closeTab(layout, 'nope')), s);
    assert.equal(focusTabAnywhere(s, 'nope'), s);
  });

  it('focus-tab-or-workspace walks down the column, then to the next workspace', () => {
    let s = open(createWorkspaces(), 'a', 'b');
    s = updateActive(s, consumeIntoColumn); // no column right of b: no-op
    s = updateActive(s, focusLeft);
    s = updateActive(s, consumeIntoColumn); // a above b
    assert.deepEqual(shape(s), ['*', [['a', 'b']], []]);
    s = open(focusWorkspaceDown(s), 'c');
    s = focusWorkspaceUp(s);
    assert.equal(focusedTabId(activeLayout(s)), 'a');
    s = focusTabOrWorkspaceDown(s);
    assert.equal(focusedTabId(activeLayout(s)), 'b');
    s = focusTabOrWorkspaceDown(s);
    assert.equal(s.active, 1);
    assert.equal(focusedTabId(activeLayout(s)), 'c');
    s = focusTabOrWorkspaceUp(s);
    assert.equal(s.active, 0);
    assert.equal(focusedTabId(activeLayout(s)), 'b');
    s = focusTabOrWorkspaceUp(s);
    assert.equal(focusedTabId(activeLayout(s)), 'a');
    assert.equal(focusTabOrWorkspaceUp(s), s);
  });
});

describe('workspaces: tabs anywhere', () => {
  it('finds and focuses a tab on another workspace', () => {
    const s = threeDeep();
    assert.equal(findTabWorkspace(s, 'a'), 0);
    assert.equal(findTabWorkspace(s, 'c'), 1);
    assert.equal(findTabWorkspace(s, 'zzz'), undefined);
    const picked = focusTabAnywhere(s, 'a');
    assert.equal(picked.active, 0);
    assert.equal(focusedTabId(activeLayout(picked)), 'a');
  });

  it('closes a background tab; its emptied workspace disappears', () => {
    let s = threeDeep(); // active: c
    s = focusWorkspaceUp(s); // active: a, b
    s = closeTabAnywhere(s, 'c');
    assert.deepEqual(shape(s), ['*', [['a'], ['b']], []]);
    assert.equal(focusedTabId(activeLayout(s)), 'b');
  });

  it('applies config changes to every workspace', () => {
    const s = mapLayouts(threeDeep(), (layout) => setWidthPresets(layout, { widthPresets: [0.25, 0.5, 0.75, 1] }));
    for (const ws of s.workspaces) assert.deepEqual(ws.layout.widthPresets, [0.25, 0.5, 0.75, 1]);
    assert.equal(
      mapLayouts(s, (layout) => layout),
      s,
    );
  });
});

describe('workspaces: moving columns', () => {
  it('moves the focused column down and follows it; a new empty workspace appears', () => {
    let s = open(createWorkspaces(), 'a', 'b');
    s = moveColumnToWorkspaceDown(s);
    assert.deepEqual(shape(s), [[['a']], '*', [['b']], []]);
    assert.equal(focusedTabId(activeLayout(s)), 'b');
    assert.equal(focusedTabId(s.workspaces[0]!.layout), 'a');
  });

  it('inserts right of the target’s focused column', () => {
    let s = threeDeep(); // ws0: a b (b focused), ws1: c
    s = open(s, 'd'); // ws1: c d
    s = updateActive(s, focusLeft); // c
    s = focusWorkspaceUp(s);
    s = updateActive(s, focusLeft); // a
    s = moveColumnToWorkspaceDown(s);
    assert.deepEqual(shape(s), [[['b']], '*', [['c'], ['a'], ['d']], []]);
    assert.equal(focusedTabId(activeLayout(s)), 'a');
  });

  it('keeps a stacked column whole, with its width and maximized state', () => {
    let s = open(createWorkspaces(), 'a', 'b', 'x');
    s = updateActive(s, focusLeft);
    s = updateActive(s, focusLeft);
    s = updateActive(s, consumeIntoColumn); // a+b
    s = updateActive(s, cycleWidth);
    s = moveColumnToWorkspaceDown(s);
    const moved = activeLayout(s).columns[0]!;
    assert.deepEqual(moved.tabs, ['a', 'b']);
    assert.equal(moved.widthIndex, 2);
  });

  it('removes the workspace a column was the last one of', () => {
    let s = threeDeep(); // ws1: c
    s = moveColumnToWorkspaceUp(s);
    assert.deepEqual(shape(s), ['*', [['a'], ['b'], ['c']], []]);
  });

  it('moves to a workspace by index, clamped; no-ops when there is nothing to move', () => {
    let s = threeDeep();
    s = moveColumnToWorkspace(s, 0);
    assert.deepEqual(shape(s), ['*', [['a'], ['b'], ['c']], []]);
    s = moveColumnToWorkspace(s, 50);
    assert.deepEqual(shape(s), [[['a'], ['b']], '*', [['c']], []]);
    const empty = focusWorkspaceDown(s);
    assert.equal(moveColumnToWorkspaceUp(empty), empty);
    assert.equal(moveColumnToWorkspace(s, 1), s);
    const top = focusWorkspace(s, 0);
    assert.equal(moveColumnToWorkspaceUp(top), top);
  });
});

describe('workspaces: moving workspaces', () => {
  it('swaps the active workspace with its neighbour', () => {
    let s = threeDeep();
    s = moveWorkspaceUp(s);
    assert.deepEqual(shape(s), ['*', [['c']], [['a'], ['b']], []]);
    s = moveWorkspaceDown(s);
    assert.deepEqual(shape(s), [[['a'], ['b']], '*', [['c']], []]);
  });

  it('never moves past the trailing empty workspace, nor moves it', () => {
    const s = threeDeep();
    assert.equal(moveWorkspaceDown(s), s);
    const bottom = focusWorkspaceDown(s);
    assert.equal(moveWorkspaceUp(bottom), bottom);
    const top = focusWorkspace(s, 0);
    assert.equal(moveWorkspaceUp(top), top);
  });
});

describe('restoreWorkspaces', () => {
  it('rebuilds workspaces with their focus and adds the trailing empty one', () => {
    const s = restoreWorkspaces(
      [
        { columns: [{ tabs: ['a'] }, { tabs: ['b', 'c'], focusedTab: 1 }], focusedColumn: 1 },
        { columns: [{ tabs: ['d'] }], focusedColumn: 0 },
      ],
      0,
    );
    assert.deepEqual(shape(s), ['*', [['a'], ['b', 'c']], [['d']], []]);
    assert.equal(focusedTabId(activeLayout(s)), 'c');
    assert.deepEqual(
      s.workspaces.map((ws) => ws.id),
      [0, 1, 2],
    );
    assert.equal(s.nextId, 3);
  });

  it('drops empty workspaces; the active one follows', () => {
    const s = restoreWorkspaces(
      [
        { columns: [{ tabs: ['a'] }], focusedColumn: 0 },
        { columns: [], focusedColumn: 0 },
        { columns: [{ tabs: [] }], focusedColumn: 0 },
        { columns: [{ tabs: ['b'] }], focusedColumn: 0 },
      ],
      2,
    );
    assert.deepEqual(shape(s), ['*', [['a']], [['b']], []]);
  });

  it('falls back to a single empty workspace', () => {
    assert.deepEqual(shape(restoreWorkspaces([], 0)), ['*', []]);
  });

  it('rejects a tab id on two workspaces', () => {
    assert.throws(
      () =>
        restoreWorkspaces(
          [
            { columns: [{ tabs: ['a'] }], focusedColumn: 0 },
            { columns: [{ tabs: ['a'] }], focusedColumn: 0 },
          ],
          0,
        ),
      /duplicate tab id: a/,
    );
  });
});

describe('moveTabToWorkspace (a drag in the overview)', () => {
  it('moves a lone tab, column and width along, to another workspace as a column', () => {
    let s = threeDeep(); // ws0: a b, ws1: c (active)
    s = updateActive(s, cycleWidth); // c at 2/3
    s = focusWorkspaceUp(s); // active: ws0
    s = moveTabToWorkspace(s, 'c', s.workspaces[0]!.id, { kind: 'column', index: 0 });
    assert.deepEqual(shape(s), ['*', [['c'], ['a'], ['b']], []], "c's workspace emptied and wasn't active: gone");
    assert.equal(s.workspaces[0]!.layout.columns[0]!.widthIndex, 2);
    assert.equal(focusedTabId(activeLayout(s)), 'c');
  });

  it('stacks a tab into a column on another workspace and focuses it there; the active one stays', () => {
    let s = threeDeep(); // ws0: a b, ws1: c (active)
    s = moveTabToWorkspace(s, 'a', s.workspaces[1]!.id, { kind: 'stack', column: 0, row: 1 });
    assert.deepEqual(shape(s), [[['b']], '*', [['c', 'a']], []]);
    assert.equal(focusedTabId(activeLayout(s)), 'a');
  });

  it('takes a tab out of a stack at the default width', () => {
    let s = open(createWorkspaces(), 'a', 'b');
    s = updateActive(s, focusLeft);
    s = updateActive(s, consumeIntoColumn); // a+b
    s = updateActive(s, cycleWidth);
    s = moveTabToWorkspace(s, 'b', s.workspaces[1]!.id, { kind: 'column', index: 0 });
    assert.deepEqual(shape(s), ['*', [['a']], [['b']], []]);
    assert.equal(s.workspaces[1]!.layout.columns[0]!.widthIndex, s.workspaces[1]!.layout.defaultWidthIndex);
  });

  it('dropping onto the trailing empty workspace makes a new one below it', () => {
    let s = open(createWorkspaces(), 'a', 'b');
    s = moveTabToWorkspace(s, 'b', s.workspaces[1]!.id, { kind: 'column', index: 0 });
    assert.deepEqual(shape(s), ['*', [['a']], [['b']], []]);
  });

  it('removes a workspace the move emptied, unless it is the active one', () => {
    let s = threeDeep(); // ws0: a b, ws1: c (active)
    s = moveTabToWorkspace(s, 'c', s.workspaces[0]!.id, { kind: 'column', index: 2 });
    assert.deepEqual(shape(s), [[['a'], ['b'], ['c']], '*', []], 'the active one stays, empty');
    s = focusWorkspaceUp(open(focusWorkspaceDown(threeDeep()), 'd')); // ws0: a b, ws1: c (active), ws2: d
    s = moveTabToWorkspace(s, 'd', s.workspaces[0]!.id, { kind: 'column', index: 0 });
    assert.deepEqual(shape(s), [[['d'], ['a'], ['b']], '*', [['c']], []]);
  });

  it('moves within a workspace like moveTab, and ignores unknown tabs and workspaces', () => {
    const s = threeDeep();
    assert.deepEqual(shape(moveTabToWorkspace(s, 'b', s.workspaces[0]!.id, { kind: 'column', index: 0 })), [[['b'], ['a']], '*', [['c']], []]);
    assert.equal(moveTabToWorkspace(s, 'zz', s.workspaces[0]!.id, { kind: 'column', index: 0 }), s);
    assert.equal(moveTabToWorkspace(s, 'a', 999, { kind: 'column', index: 0 }), s);
  });
});

/** Workspaces as names (or '-' for unnamed) with their tab ids, the active one starred. */
function named(state: WorkspacesState): string[] {
  return state.workspaces.map((ws, i) => `${i === state.active ? '*' : ''}${ws.name ?? '-'}:${ws.layout.columns.flatMap((c) => c.tabs).join(',')}`);
}

describe('named workspaces', () => {
  it('creates the configured ones at the top, in order, keeping an unnamed empty one at the bottom', () => {
    let s = setWorkspaceNames(open(createWorkspaces(), 'a'), ['work', 'chat']);
    assert.deepEqual(named(s), ['work:', 'chat:', '*-:a', '-:']);
    s = setWorkspaceNames(createWorkspaces(), ['chat']);
    assert.deepEqual(named(s), ['chat:', '*-:']);
  });

  it('keeps named workspaces when empty and left', () => {
    let s = setWorkspaceNames(open(createWorkspaces(), 'a'), ['chat']);
    s = focusWorkspaceByName(s, 'chat');
    assert.deepEqual(named(s), ['*chat:', '-:a', '-:']);
    s = focusWorkspaceDown(s);
    assert.deepEqual(named(s), ['chat:', '*-:a', '-:']);
    s = moveColumnToWorkspaceByName(s, 'chat');
    assert.deepEqual(named(s), ['*chat:a', '-:'], 'the emptied unnamed one went');
    s = moveColumnToWorkspaceDown(s);
    assert.deepEqual(named(s), ['chat:', '*-:a', '-:'], 'chat stays, empty');
  });

  it('never ends on a named workspace, nor collapses an empty named one into the bottom', () => {
    let s = setWorkspaceNames(createWorkspaces(), ['chat']);
    s = focusWorkspaceByName(s, 'chat');
    assert.deepEqual(named(s), ['*chat:', '-:']);
    s = open(s, 'x');
    s = updateActive(s, (layout) => closeTab(layout, 'x'));
    assert.deepEqual(named(s), ['*chat:', '-:']);
  });

  it('adds a newly configured name after the previous one, and turns dropped names into plain workspaces', () => {
    let s = setWorkspaceNames(open(createWorkspaces(), 'a'), ['work', 'chat']);
    s = setWorkspaceNames(s, ['work', 'mail', 'chat']);
    assert.deepEqual(named(s), ['work:', 'mail:', 'chat:', '*-:a', '-:']);
    s = setWorkspaceNames(s, ['mail']);
    assert.deepEqual(named(s), ['mail:', '*-:a', '-:'], 'work and chat were empty and not active: gone');
    assert.equal(setWorkspaceNames(s, ['mail']), s, 'no change, same state');
  });

  it('keeps tabs of a workspace whose name was dropped', () => {
    let s = setWorkspaceNames(createWorkspaces(), ['chat']);
    s = focusWorkspaceByName(s, 'chat');
    s = open(s, 'c');
    s = focusWorkspaceDown(s);
    s = setWorkspaceNames(s, []);
    assert.deepEqual(named(s), ['-:c', '*-:']);
  });

  it('ignores unknown names', () => {
    const s = open(createWorkspaces(), 'a');
    assert.equal(focusWorkspaceByName(s, 'nope'), s);
    assert.equal(moveColumnToWorkspaceByName(s, 'nope'), s);
  });

  it('restores named workspaces, even empty ones', () => {
    const s = restoreWorkspaces(
      [
        { name: 'chat', columns: [], focusedColumn: 0 },
        { columns: [{ tabs: ['a'] }], focusedColumn: 0 },
      ],
      1,
    );
    assert.deepEqual(named(s), ['chat:', '*-:a', '-:']);
  });
});
