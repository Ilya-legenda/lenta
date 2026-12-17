import { createLayout, type LayoutOptions } from './operations.ts';
import type { Column, LayoutState, TabId } from './types.ts';

/** A column as stored by a caller (e.g. a saved session). Indices are clamped, not trusted. */
export interface ColumnSpec {
  readonly tabs: readonly TabId[];
  readonly focusedTab?: number;
  /** Index into the width presets; defaults to the default width. */
  readonly widthIndex?: number;
  readonly maximized?: boolean;
}

/**
 * Builds a state from stored columns. Empty columns are dropped (focus follows the column it
 * pointed at), out-of-range indices are clamped, duplicate tab ids throw.
 */
export function restoreLayout(columns: readonly ColumnSpec[], focusedColumn: number, options: LayoutOptions = {}): LayoutState {
  const base = createLayout(options);
  const seen = new Set<TabId>();
  const restored: Column[] = [];
  let focused = 0;

  columns.forEach((spec, index) => {
    if (spec.tabs.length === 0) return;
    for (const id of spec.tabs) {
      if (seen.has(id)) throw new Error(`duplicate tab id: ${id}`);
      seen.add(id);
    }
    if (index <= focusedColumn) focused = restored.length;
    restored.push({
      tabs: [...spec.tabs],
      focusedTab: clampIndex(spec.focusedTab ?? 0, spec.tabs.length),
      widthIndex: clampIndex(spec.widthIndex ?? base.defaultWidthIndex, base.widthPresets.length),
      maximized: spec.maximized ?? false,
    });
  });

  return { ...base, columns: restored, focusedColumn: restored.length === 0 ? 0 : focused };
}

function clampIndex(index: number, length: number): number {
  if (!Number.isInteger(index)) return 0;
  return Math.min(Math.max(index, 0), length - 1);
}
