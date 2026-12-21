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

/**
 * Where a free scroll (a touchpad swipe, a wheel) settles, and which column it focuses. The
 * offset puts some column's edge (plus its gap) flush with a viewport edge, within the strip: the
 * next such offset in the scroll's `direction` (1 = right, -1 = left), so even a short swipe or
 * one notch moves on by a column; the nearest one without a direction. The focused column is
 * the fully visible one closest to the viewport's centre there (or the closest one at all).
 */
export function snapView(layout: Layout, offset: number, viewportW: number, gap: number, direction: -1 | 0 | 1 = 0): { offset: number; column: number } {
  if (layout.columns.length === 0) return { offset: 0, column: 0 };
  const max = Math.max(0, layout.stripWidth - viewportW);
  const clampOffset = (value: number): number => Math.min(max, Math.max(0, value));
  const candidates = layout.columns.flatMap((column) => [column.x - gap, column.x + column.width + gap - viewportW].map(clampOffset));
  const ahead = direction === 0 ? [] : candidates.filter((c) => (direction > 0 ? c > offset + 0.5 : c < offset - 0.5));
  const pool = ahead.length > 0 ? ahead : candidates;
  let target = clampOffset(offset);
  let best = Infinity;
  for (const candidate of pool) {
    if (Math.abs(candidate - offset) < best) {
      best = Math.abs(candidate - offset);
      target = candidate;
    }
  }
  const centre = target + viewportW / 2;
  const distance = (index: number): number => Math.abs(layout.columns[index]!.x + layout.columns[index]!.width / 2 - centre);
  const indices = layout.columns.map((_, index) => index);
  const visible = indices.filter((index) => {
    const column = layout.columns[index]!;
    return column.x - gap >= target - 0.5 && column.x + column.width + gap <= target + viewportW + 0.5;
  });
  const focusable = visible.length > 0 ? visible : indices;
  const column = focusable.reduce((a, b) => (distance(b) < distance(a) ? b : a));
  return { offset: target, column };
}
