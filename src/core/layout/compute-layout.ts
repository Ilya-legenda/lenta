import type { Column, ColumnRect, Layout, LayoutState, TabRect } from './types.ts';

/**
 * Pixel width of a column. Same formula as niri, so that N columns of width 1/N exactly fill
 * the viewport including all N+1 gaps: `(viewport - gap) * fraction - gap`. Maximized = 1.
 */
export function columnWidth(column: Column, widthPresets: readonly number[], viewportW: number, gap: number): number {
  const fraction = column.maximized ? 1 : (widthPresets[column.widthIndex] ?? widthPresets[0] ?? 1);
  return Math.max(1, Math.floor((viewportW - gap) * fraction - gap));
}

/**
 * Lays the strip out in strip coordinates. x = 0 is the outer gap left of column 0, so column 0
 * starts at x = gap and a fresh state (viewOffset 0) shows it flush with the leading gap. Each
 * column is followed by `gap`. Tabs in a column split its height equally with `gap` around each one.
 *
 * `scrollOffset` is the view offset that keeps the focused column (plus a gap on each side)
 * fully visible, moving `state.viewOffset` as little as possible: unchanged if the column is
 * already visible, otherwise just far enough to bring its near edge into view.
 */
export function computeLayout(state: LayoutState, viewportW: number, viewportH: number, gap: number): Layout {
  const columns: ColumnRect[] = [];
  const tabs: TabRect[] = [];

  let x = gap;
  state.columns.forEach((column, columnIndex) => {
    const width = columnWidth(column, state.widthPresets, viewportW, gap);
    columns.push({ x, width });

    const count = column.tabs.length;
    const available = Math.max(count, viewportH - gap * (count + 1));
    const base = Math.floor(available / count);
    let y = gap;
    column.tabs.forEach((tabId, row) => {
      // The last tab absorbs the rounding remainder so the stack fills the column exactly.
      const height = row === count - 1 ? available - base * (count - 1) : base;
      tabs.push({
        tabId,
        column: columnIndex,
        row,
        x,
        y,
        width,
        height,
        focused: columnIndex === state.focusedColumn && row === column.focusedTab,
      });
      y += height + gap;
    });

    x += width + gap;
  });

  let scrollOffset = state.viewOffset;
  const focused = columns[state.focusedColumn];
  if (focused) {
    const left = focused.x - gap;
    const right = focused.x + focused.width + gap;
    if (left < scrollOffset) scrollOffset = left;
    else if (right > scrollOffset + viewportW) scrollOffset = right - viewportW;
  }

  return { tabs, columns, scrollOffset, stripWidth: columns.length === 0 ? 0 : x };
}
