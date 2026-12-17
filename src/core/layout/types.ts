/** Opaque tab identifier, supplied by the caller. Must be unique across the strip. */
export type TabId = string;

/** A vertical stack of tabs occupying one slot on the horizontal strip. */
export interface Column {
  /** Tabs top to bottom. Never empty: an emptied column is removed. */
  readonly tabs: readonly TabId[];
  /** Index into `tabs`; remembered while the column is not focused. */
  readonly focusedTab: number;
  /** Index into `LayoutState.widthPresets`. */
  readonly widthIndex: number;
  /** Full viewport width, overriding the preset until toggled off. */
  readonly maximized: boolean;
}

export interface LayoutState {
  /** Columns left to right. */
  readonly columns: readonly Column[];
  /** Index into `columns`. 0 when the strip is empty. */
  readonly focusedColumn: number;
  /** Column widths as fractions of the viewport, cycled by `cycleWidth`. */
  readonly widthPresets: readonly number[];
  /** Preset index given to new columns. */
  readonly defaultWidthIndex: number;
  /**
   * Strip x-coordinate shown at the viewport's left edge. Committed by the caller from
   * `computeLayout(...).scrollOffset` (see `setViewOffset`), since only `computeLayout`
   * knows the viewport size.
   */
  readonly viewOffset: number;
}

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * A tab's rect in strip coordinates: x is relative to the strip (x = 0 is the outer gap left
 * of column 0), not the viewport. Screen x = x - viewOffset.
 */
export interface TabRect extends Rect {
  readonly tabId: TabId;
  readonly column: number;
  readonly row: number;
  readonly focused: boolean;
}

export interface ColumnRect {
  readonly x: number;
  readonly width: number;
}

export interface Layout {
  readonly tabs: readonly TabRect[];
  readonly columns: readonly ColumnRect[];
  /** Target view offset that keeps the focused column visible with minimal movement. */
  readonly scrollOffset: number;
  /** Total strip width including both outer gaps; 0 when empty. */
  readonly stripWidth: number;
}
