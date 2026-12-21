// Pure scrollable-tiling layout engine. No Electron, DOM or Node imports — keep it that way
// (enforced by tsconfig.core.json and purity.test.ts).
export type { Column, ColumnRect, Layout, LayoutState, Rect, TabId, TabRect } from './types.ts';
export {
  DEFAULT_WIDTH_PRESETS,
  addTab,
  closeTab,
  consumeIntoColumn,
  createLayout,
  cycleWidth,
  expelFromColumn,
  findTab,
  focusColumn,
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
  setViewOffset,
  setWidthPresets,
  toggleMaximize,
} from './operations.ts';
export type { LayoutOptions, TabPlacement, TabPosition } from './operations.ts';
export { columnWidth, computeLayout, snapView } from './compute-layout.ts';
export { dropMarker, dropTarget, moveTab } from './drop.ts';
export type { DropTarget } from './drop.ts';
export { restoreLayout } from './restore.ts';
export type { ColumnSpec } from './restore.ts';
export {
  activeLayout,
  closeTabAnywhere,
  createWorkspaces,
  findTabWorkspace,
  focusTabAnywhere,
  focusTabOrWorkspaceDown,
  focusTabOrWorkspaceUp,
  focusWorkspace,
  focusWorkspaceDown,
  focusWorkspaceUp,
  mapLayouts,
  moveColumnToWorkspace,
  moveColumnToWorkspaceDown,
  moveColumnToWorkspaceUp,
  moveTabToWorkspace,
  moveColumnToWorkspaceByName,
  focusWorkspaceByName,
  setWorkspaceNames,
  moveWorkspaceDown,
  moveWorkspaceUp,
  restoreWorkspaces,
  updateActive,
  updateTabWorkspace,
} from './workspaces.ts';
export type { Workspace, WorkspaceId, WorkspaceSpec, WorkspacesState } from './workspaces.ts';
