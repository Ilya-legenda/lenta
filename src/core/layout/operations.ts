import type { Column, LayoutState, TabId } from './types.ts';

export const DEFAULT_WIDTH_PRESETS: readonly number[] = [1 / 3, 1 / 2, 2 / 3];

export interface LayoutOptions {
  readonly widthPresets?: readonly number[];
  /** Defaults to the 1/2 preset (index 1), like niri. */
  readonly defaultWidthIndex?: number;
}

export function createLayout(options: LayoutOptions = {}): LayoutState {
  const widthPresets = options.widthPresets ?? DEFAULT_WIDTH_PRESETS;
  if (widthPresets.length === 0) throw new Error('widthPresets must not be empty');
  if (widthPresets.some((p) => !(p > 0 && p <= 1))) {
    throw new Error('widthPresets must be fractions in (0, 1]');
  }
  const defaultWidthIndex = options.defaultWidthIndex ?? Math.min(1, widthPresets.length - 1);
  if (!Number.isInteger(defaultWidthIndex) || defaultWidthIndex < 0 || defaultWidthIndex >= widthPresets.length) {
    throw new Error(`defaultWidthIndex ${defaultWidthIndex} is out of range`);
  }
  return { columns: [], focusedColumn: 0, widthPresets, defaultWidthIndex, viewOffset: 0 };
}

// ---------------------------------------------------------------------------------------------
// Queries

export interface TabPosition {
  readonly column: number;
  readonly row: number;
}

export function findTab(state: LayoutState, tabId: TabId): TabPosition | undefined {
  for (let column = 0; column < state.columns.length; column++) {
    const row = state.columns[column]!.tabs.indexOf(tabId);
    if (row !== -1) return { column, row };
  }
  return undefined;
}

export function focusedTabId(state: LayoutState): TabId | undefined {
  const col = state.columns[state.focusedColumn];
  return col?.tabs[col.focusedTab];
}

// ---------------------------------------------------------------------------------------------
// Tabs

/** Inserts `tabId` as a new column right of the focused one and focuses it. */
export function addTab(state: LayoutState, tabId: TabId): LayoutState {
  if (findTab(state, tabId)) throw new Error(`duplicate tab id: ${tabId}`);
  const at = state.columns.length === 0 ? 0 : state.focusedColumn + 1;
  return {
    ...state,
    columns: insertAt(state.columns, at, newColumn(state, tabId)),
    focusedColumn: at,
  };
}

/** Where `insertTab` puts a tab back. */
export interface TabPlacement {
  /** Column index for a column of its own (clamped to the strip). */
  readonly column: number;
  /** Put it back into this tab's column instead, at `row`, if that tab still exists. */
  readonly stackWith?: TabId;
  readonly row?: number;
  /** For a column of its own; out-of-range indices fall back to the default width. */
  readonly widthIndex?: number;
  readonly maximized?: boolean;
}

/**
 * Inserts `tabId` at a remembered place (e.g. reopening a closed tab) and focuses it: back into
 * the stack of `stackWith` at `row` when that tab is still around, otherwise as a column of its
 * own at `column` with the given width.
 */
export function insertTab(state: LayoutState, tabId: TabId, placement: TabPlacement): LayoutState {
  if (findTab(state, tabId)) throw new Error(`duplicate tab id: ${tabId}`);
  const sibling = placement.stackWith === undefined ? undefined : findTab(state, placement.stackWith);
  if (sibling) {
    const col = state.columns[sibling.column]!;
    const row = Math.min(Math.max(placement.row ?? col.tabs.length, 0), col.tabs.length);
    return {
      ...state,
      columns: replaceAt(state.columns, sibling.column, { ...col, tabs: insertAt(col.tabs, row, tabId), focusedTab: row }),
      focusedColumn: sibling.column,
    };
  }
  const at = Math.min(Math.max(placement.column, 0), state.columns.length);
  const widthIndex =
    placement.widthIndex !== undefined && Number.isInteger(placement.widthIndex) && placement.widthIndex >= 0 && placement.widthIndex < state.widthPresets.length
      ? placement.widthIndex
      : state.defaultWidthIndex;
  const column: Column = { tabs: [tabId], focusedTab: 0, widthIndex, maximized: placement.maximized ?? false };
  return { ...state, columns: insertAt(state.columns, at, column), focusedColumn: at };
}

/**
 * Where `tabId` sits now, as a placement `insertTab` can put it back to: its stack (next to a
 * neighbour) if it shares a column, otherwise its column index and width. Undefined if unknown.
 */
export function placementOf(state: LayoutState, tabId: TabId): TabPlacement | undefined {
  const pos = findTab(state, tabId);
  if (!pos) return undefined;
  const col = state.columns[pos.column]!;
  if (col.tabs.length > 1) {
    const neighbour = col.tabs[pos.row === 0 ? 1 : pos.row - 1]!;
    return { column: pos.column, stackWith: neighbour, row: pos.row, widthIndex: col.widthIndex, maximized: col.maximized };
  }
  return { column: pos.column, widthIndex: col.widthIndex, maximized: col.maximized };
}

/**
 * Closes `tabId` (default: the focused tab). A column left empty is removed; focus then goes
 * to the column that slides into its place (the right neighbour), or the left one at the end.
 */
export function closeTab(state: LayoutState, tabId: TabId | undefined = focusedTabId(state)): LayoutState {
  if (tabId === undefined) return state;
  const pos = findTab(state, tabId);
  if (!pos) return state;
  const col = state.columns[pos.column]!;

  if (col.tabs.length > 1) {
    const tabs = removeAt(col.tabs, pos.row);
    const focusedTab = pos.row < col.focusedTab ? col.focusedTab - 1 : Math.min(col.focusedTab, tabs.length - 1);
    return { ...state, columns: replaceAt(state.columns, pos.column, { ...col, tabs, focusedTab }) };
  }

  const columns = removeAt(state.columns, pos.column);
  let focusedColumn = state.focusedColumn;
  if (pos.column < focusedColumn) focusedColumn--;
  else if (pos.column === focusedColumn) focusedColumn = Math.min(focusedColumn, columns.length - 1);
  return { ...state, columns, focusedColumn: Math.max(0, focusedColumn) };
}

/** Focuses `tabId` wherever it is (overview pick, click). No-op for unknown ids. */
export function focusTab(state: LayoutState, tabId: TabId): LayoutState {
  const pos = findTab(state, tabId);
  if (!pos) return state;
  const col = state.columns[pos.column]!;
  return {
    ...state,
    columns: col.focusedTab === pos.row ? state.columns : replaceAt(state.columns, pos.column, { ...col, focusedTab: pos.row }),
    focusedColumn: pos.column,
  };
}

// ---------------------------------------------------------------------------------------------
// Focus movement (clamped at the edges: no wrap-around, like niri)

export function focusLeft(state: LayoutState): LayoutState {
  return focusColumn(state, state.focusedColumn - 1);
}

export function focusRight(state: LayoutState): LayoutState {
  return focusColumn(state, state.focusedColumn + 1);
}

export function focusUp(state: LayoutState): LayoutState {
  return focusRow(state, -1);
}

export function focusDown(state: LayoutState): LayoutState {
  return focusRow(state, 1);
}

/** Focuses the column at `index` (its remembered tab); no-op out of range. */
export function focusColumn(state: LayoutState, index: number): LayoutState {
  if (index < 0 || index >= state.columns.length || index === state.focusedColumn) return state;
  return { ...state, focusedColumn: index };
}

function focusRow(state: LayoutState, delta: number): LayoutState {
  const col = state.columns[state.focusedColumn];
  if (!col) return state;
  const focusedTab = col.focusedTab + delta;
  if (focusedTab < 0 || focusedTab >= col.tabs.length) return state;
  return { ...state, columns: replaceAt(state.columns, state.focusedColumn, { ...col, focusedTab }) };
}

// ---------------------------------------------------------------------------------------------
// Column movement

export function moveColumnLeft(state: LayoutState): LayoutState {
  return swapFocusedColumn(state, -1);
}

export function moveColumnRight(state: LayoutState): LayoutState {
  return swapFocusedColumn(state, 1);
}

function swapFocusedColumn(state: LayoutState, delta: number): LayoutState {
  const from = state.focusedColumn;
  const to = from + delta;
  if (to < 0 || to >= state.columns.length) return state;
  const columns = [...state.columns];
  [columns[from], columns[to]] = [columns[to]!, columns[from]!];
  return { ...state, columns, focusedColumn: to };
}

// ---------------------------------------------------------------------------------------------
// Stacking

/**
 * Moves the top tab of the column to the right onto the bottom of the focused column
 * (niri's consume-window-into-column). Focus stays on the current tab. The source column is
 * removed if that was its only tab.
 */
export function consumeIntoColumn(state: LayoutState): LayoutState {
  const targetIndex = state.focusedColumn;
  const sourceIndex = targetIndex + 1;
  const target = state.columns[targetIndex];
  const source = state.columns[sourceIndex];
  if (!target || !source) return state;

  const [taken, ...rest] = source.tabs;
  const columns = [...state.columns];
  columns[targetIndex] = { ...target, tabs: [...target.tabs, taken!] };
  if (rest.length === 0) columns.splice(sourceIndex, 1);
  else columns[sourceIndex] = { ...source, tabs: rest, focusedTab: Math.max(0, source.focusedTab - 1) };
  return { ...state, columns };
}

/**
 * Moves the focused tab out of a stacked column into a new column directly to its right,
 * with the default width, and focuses it. No-op for a single-tab column.
 */
export function expelFromColumn(state: LayoutState): LayoutState {
  const index = state.focusedColumn;
  const col = state.columns[index];
  if (!col || col.tabs.length < 2) return state;

  const tabId = col.tabs[col.focusedTab]!;
  const tabs = removeAt(col.tabs, col.focusedTab);
  const remaining: Column = { ...col, tabs, focusedTab: Math.min(col.focusedTab, tabs.length - 1) };
  const columns = insertAt(replaceAt(state.columns, index, remaining), index + 1, newColumn(state, tabId));
  return { ...state, columns, focusedColumn: index + 1 };
}

// ---------------------------------------------------------------------------------------------
// Width

/** Advances the focused column to the next width preset (wrapping). Un-maximizes it. */
export function cycleWidth(state: LayoutState): LayoutState {
  const col = state.columns[state.focusedColumn];
  if (!col) return state;
  const widthIndex = (col.widthIndex + 1) % state.widthPresets.length;
  return { ...state, columns: replaceAt(state.columns, state.focusedColumn, { ...col, widthIndex, maximized: false }) };
}

/** Toggles full viewport width for the focused column; its preset is kept for un-maximize. */
export function toggleMaximize(state: LayoutState): LayoutState {
  const col = state.columns[state.focusedColumn];
  if (!col) return state;
  return { ...state, columns: replaceAt(state.columns, state.focusedColumn, { ...col, maximized: !col.maximized }) };
}

/**
 * Replaces the width presets (e.g. after a config change). Each column keeps the width closest
 * to the one it had, by fraction; maximized stays maximized. Validated like `createLayout`.
 */
export function setWidthPresets(state: LayoutState, options: LayoutOptions): LayoutState {
  const next = createLayout(options);
  const nearest = (fraction: number): number => {
    let best = 0;
    next.widthPresets.forEach((p, i) => {
      if (Math.abs(p - fraction) < Math.abs(next.widthPresets[best]! - fraction)) best = i;
    });
    return best;
  };
  const columns = state.columns.map((column) => {
    const widthIndex = nearest(state.widthPresets[column.widthIndex] ?? next.widthPresets[next.defaultWidthIndex]!);
    return widthIndex === column.widthIndex ? column : { ...column, widthIndex };
  });
  return { ...state, columns, widthPresets: next.widthPresets, defaultWidthIndex: next.defaultWidthIndex };
}

// ---------------------------------------------------------------------------------------------
// View

export function setViewOffset(state: LayoutState, viewOffset: number): LayoutState {
  return state.viewOffset === viewOffset ? state : { ...state, viewOffset };
}

// ---------------------------------------------------------------------------------------------
// Helpers

function newColumn(state: LayoutState, tabId: TabId): Column {
  return { tabs: [tabId], focusedTab: 0, widthIndex: state.defaultWidthIndex, maximized: false };
}

function insertAt<T>(items: readonly T[], index: number, item: T): T[] {
  return [...items.slice(0, index), item, ...items.slice(index)];
}

function removeAt<T>(items: readonly T[], index: number): T[] {
  return [...items.slice(0, index), ...items.slice(index + 1)];
}

function replaceAt<T>(items: readonly T[], index: number, item: T): T[] {
  const copy = [...items];
  copy[index] = item;
  return copy;
}
