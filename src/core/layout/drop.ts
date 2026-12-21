import { findTab, focusTab } from './operations.ts';
import type { Column, Layout, LayoutState, Rect, TabId } from './types.ts';

/**
 * Where a dragged tab goes: a column of its own at `index` (0 = before the first column), or
 * into the stack of `column` at `row` (0 = on top). Indices refer to the strip before the move.
 */
export type DropTarget = { readonly kind: 'column'; readonly index: number } | { readonly kind: 'stack'; readonly column: number; readonly row: number };

/** The outer share of a column's width where a drop makes a column of its own beside it. */
const SIDE_ZONE = 0.25;

/**
 * Where a tab dropped at (`x`, `y`) in strip coordinates (y from the top of the tab area) goes,
 * like niri's interactive move: near a column's left or right edge, or in a gap, it becomes a
 * column of its own there; over the middle of a column it joins that stack, above or below the
 * tab under the pointer.
 */
export function dropTarget(layout: Layout, x: number, y: number): DropTarget {
  const index = layout.columns.findIndex((c) => x >= c.x && x < c.x + c.width);
  if (index === -1) return { kind: 'column', index: layout.columns.filter((c) => c.x + c.width / 2 < x).length };
  const column = layout.columns[index]!;
  const share = (x - column.x) / column.width;
  if (share < SIDE_ZONE) return { kind: 'column', index };
  if (share > 1 - SIDE_ZONE) return { kind: 'column', index: index + 1 };
  const rows = layout.tabs.filter((t) => t.column === index);
  const below = rows.filter((t) => t.y + t.height / 2 < y).length;
  return { kind: 'stack', column: index, row: below };
}

/** The insert hint for a target: a bar in the gap where the tab would go, in strip coordinates. */
export function dropMarker(layout: Layout, target: DropTarget, viewportH: number, gap: number, thickness = 4): Rect {
  if (target.kind === 'column') {
    const next = layout.columns[target.index];
    const last = layout.columns[layout.columns.length - 1];
    const edge = next ? next.x - gap / 2 : last ? last.x + last.width + gap / 2 : gap / 2;
    return { x: edge - thickness / 2, y: gap, width: thickness, height: Math.max(0, viewportH - 2 * gap) };
  }
  const column = layout.columns[target.column]!;
  const rows = layout.tabs.filter((t) => t.column === target.column);
  const tab = rows[target.row];
  const lastTab = rows[rows.length - 1];
  const edge = tab ? tab.y - gap / 2 : lastTab ? lastTab.y + lastTab.height + gap / 2 : gap / 2;
  return { x: column.x, y: edge - thickness / 2, width: column.width, height: thickness };
}

/**
 * Moves `tabId` to `target` and focuses it. A tab alone in its column takes the column (width
 * included) along; one taken out of a stack gets a column of its own at the default width.
 * Dropping a tab where it already is only focuses it.
 */
export function moveTab(state: LayoutState, tabId: TabId, target: DropTarget): LayoutState {
  const pos = findTab(state, tabId);
  if (!pos) return state;
  const source = state.columns[pos.column]!;
  const alone = source.tabs.length === 1;

  if (target.kind === 'column') {
    if (alone && (target.index === pos.column || target.index === pos.column + 1)) return focusTab(state, tabId);
    const rest = without(state, pos.column, pos.row);
    const index = clamp(alone && target.index > pos.column ? target.index - 1 : target.index, 0, rest.length);
    const column: Column = alone ? { ...source, focusedTab: 0 } : { tabs: [tabId], focusedTab: 0, widthIndex: state.defaultWidthIndex, maximized: false };
    return { ...state, columns: [...rest.slice(0, index), column, ...rest.slice(index)], focusedColumn: index };
  }

  if (!state.columns[target.column]) return state;
  if (target.column === pos.column) {
    if (alone) return focusTab(state, tabId);
    const tabs = source.tabs.filter((t) => t !== tabId);
    const row = clamp(pos.row < target.row ? target.row - 1 : target.row, 0, tabs.length);
    const column: Column = { ...source, tabs: [...tabs.slice(0, row), tabId, ...tabs.slice(row)], focusedTab: row };
    return { ...state, columns: state.columns.map((c, i) => (i === pos.column ? column : c)), focusedColumn: pos.column };
  }
  const rest = without(state, pos.column, pos.row);
  const index = alone && target.column > pos.column ? target.column - 1 : target.column;
  const dest = rest[index]!;
  const row = clamp(target.row, 0, dest.tabs.length);
  const column: Column = { ...dest, tabs: [...dest.tabs.slice(0, row), tabId, ...dest.tabs.slice(row)], focusedTab: row };
  return { ...state, columns: rest.map((c, i) => (i === index ? column : c)), focusedColumn: index };
}

/** The columns with the tab at (column, row) taken out; a column left empty is dropped. */
function without(state: LayoutState, column: number, row: number): Column[] {
  const source = state.columns[column]!;
  if (source.tabs.length === 1) return state.columns.filter((_, i) => i !== column);
  const tabs = source.tabs.filter((_, i) => i !== row);
  const focusedTab = row < source.focusedTab ? source.focusedTab - 1 : Math.min(source.focusedTab, tabs.length - 1);
  return state.columns.map((c, i) => (i === column ? { ...source, tabs, focusedTab } : c));
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
