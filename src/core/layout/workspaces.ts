import { moveTab, type DropTarget } from './drop.ts';
import { closeTab, createLayout, findTab, focusDown, focusTab, focusUp, insertTab, type LayoutOptions } from './operations.ts';
import { restoreLayout, type ColumnSpec } from './restore.ts';
import type { LayoutState, TabId } from './types.ts';

/** Stable workspace identifier, assigned by `WorkspacesState.nextId`. */
export type WorkspaceId = number;

/** One horizontal strip of columns, with its own focus and scroll position. */
export interface Workspace {
  readonly id: WorkspaceId;
  readonly layout: LayoutState;
  /** A named workspace (niri's `workspace "chat"` in the config) stays even when empty. */
  readonly name?: string;
}

/**
 * Workspaces stacked vertically, top to bottom, like niri's dynamic workspaces: the last one is
 * always an empty unnamed one (opening a tab there makes a new empty one appear below), and an
 * emptied unnamed workspace disappears once it's no longer the active one; named ones stay. Every operation returns a state that keeps these
 * invariants (see `normalize`).
 */
export interface WorkspacesState {
  readonly workspaces: readonly Workspace[];
  /** Index into `workspaces`. */
  readonly active: number;
  /** Id for the next workspace created. */
  readonly nextId: WorkspaceId;
}

/** A single empty workspace (the strip of a fresh start). */
export function createWorkspaces(options: LayoutOptions = {}): WorkspacesState {
  return { workspaces: [{ id: 0, layout: createLayout(options) }], active: 0, nextId: 1 };
}

// ---------------------------------------------------------------------------------------------
// Queries

export function activeLayout(state: WorkspacesState): LayoutState {
  return state.workspaces[state.active]!.layout;
}

/** Index of the workspace holding `tabId`, or undefined. */
export function findTabWorkspace(state: WorkspacesState, tabId: TabId): number | undefined {
  const index = state.workspaces.findIndex((ws) => findTab(ws.layout, tabId) !== undefined);
  return index === -1 ? undefined : index;
}

// ---------------------------------------------------------------------------------------------
// Applying strip operations

/** Applies a strip operation (focus, move, close, add, …) to the active workspace. */
export function updateActive(state: WorkspacesState, op: (layout: LayoutState) => LayoutState): WorkspacesState {
  const layout = activeLayout(state);
  const next = op(layout);
  if (next === layout) return state;
  return normalize(replaceLayout(state.workspaces, state.active, next), state.workspaces[state.active]!.id, state.nextId);
}

/**
 * Applies an operation to the workspace holding `tabId`, active or not (e.g. a background tab
 * closed by its page). No-op for unknown ids.
 */
export function updateTabWorkspace(state: WorkspacesState, tabId: TabId, op: (layout: LayoutState) => LayoutState): WorkspacesState {
  const index = findTabWorkspace(state, tabId);
  if (index === undefined) return state;
  const layout = state.workspaces[index]!.layout;
  const next = op(layout);
  if (next === layout) return state;
  return normalize(replaceLayout(state.workspaces, index, next), state.workspaces[state.active]!.id, state.nextId);
}

/** Closes `tabId` wherever it is. */
export function closeTabAnywhere(state: WorkspacesState, tabId: TabId): WorkspacesState {
  return updateTabWorkspace(state, tabId, (layout) => closeTab(layout, tabId));
}

/** Focuses `tabId` and switches to its workspace (tab search, overview pick). */
export function focusTabAnywhere(state: WorkspacesState, tabId: TabId): WorkspacesState {
  const index = findTabWorkspace(state, tabId);
  if (index === undefined) return state;
  const workspaces = replaceLayout(state.workspaces, index, focusTab(state.workspaces[index]!.layout, tabId));
  return normalize(workspaces, workspaces[index]!.id, state.nextId);
}

/** Applies `op` to every workspace's strip (e.g. new width presets from the config). */
export function mapLayouts(state: WorkspacesState, op: (layout: LayoutState) => LayoutState): WorkspacesState {
  let changed = false;
  const workspaces = state.workspaces.map((ws) => {
    const layout = op(ws.layout);
    if (layout === ws.layout) return ws;
    changed = true;
    return { ...ws, layout };
  });
  return changed ? { ...state, workspaces } : state;
}

// ---------------------------------------------------------------------------------------------
// Switching workspaces (clamped at the top and at the trailing empty workspace, like niri)

/** Switches to the workspace at `index` (clamped); 0 is the top one. */
export function focusWorkspace(state: WorkspacesState, index: number): WorkspacesState {
  const to = clamp(index, state.workspaces.length);
  if (to === state.active) return state;
  return normalize(state.workspaces, state.workspaces[to]!.id, state.nextId);
}

export function focusWorkspaceDown(state: WorkspacesState): WorkspacesState {
  return focusWorkspace(state, state.active + 1);
}

export function focusWorkspaceUp(state: WorkspacesState): WorkspacesState {
  return state.active === 0 ? state : focusWorkspace(state, state.active - 1);
}

/** Next tab down in the column, or the workspace below from the column's bottom tab. */
export function focusTabOrWorkspaceDown(state: WorkspacesState): WorkspacesState {
  const next = updateActive(state, focusDown);
  return next !== state ? next : focusWorkspaceDown(state);
}

/** Next tab up in the column, or the workspace above from the column's top tab. */
export function focusTabOrWorkspaceUp(state: WorkspacesState): WorkspacesState {
  const next = updateActive(state, focusUp);
  return next !== state ? next : focusWorkspaceUp(state);
}

// ---------------------------------------------------------------------------------------------
// Moving columns and workspaces

/**
 * Moves the focused column to the workspace at `index` (clamped), right of that workspace's
 * focused column, and follows it there. Moving into the trailing empty workspace makes a new
 * empty one appear below; a workspace left empty disappears.
 */
export function moveColumnToWorkspace(state: WorkspacesState, index: number): WorkspacesState {
  const to = clamp(index, state.workspaces.length);
  const source = activeLayout(state);
  const column = source.columns[source.focusedColumn];
  if (!column || to === state.active) return state;

  const remaining = column.tabs.reduce((layout, tabId) => closeTab(layout, tabId), source);
  const target = state.workspaces[to]!.layout;
  const at = target.columns.length === 0 ? 0 : target.focusedColumn + 1;
  const columns = [...target.columns.slice(0, at), column, ...target.columns.slice(at)];
  const workspaces = replaceLayout(replaceLayout(state.workspaces, state.active, remaining), to, { ...target, columns, focusedColumn: at });
  return normalize(workspaces, workspaces[to]!.id, state.nextId);
}

export function moveColumnToWorkspaceDown(state: WorkspacesState): WorkspacesState {
  return moveColumnToWorkspace(state, state.active + 1);
}

export function moveColumnToWorkspaceUp(state: WorkspacesState): WorkspacesState {
  return state.active === 0 ? state : moveColumnToWorkspace(state, state.active - 1);
}

/** Swaps the active workspace with the one below; never past the trailing empty workspace. */
export function moveWorkspaceDown(state: WorkspacesState): WorkspacesState {
  return swapActiveWorkspace(state, 1);
}

/** Swaps the active workspace with the one above. */
export function moveWorkspaceUp(state: WorkspacesState): WorkspacesState {
  return swapActiveWorkspace(state, -1);
}

function swapActiveWorkspace(state: WorkspacesState, delta: number): WorkspacesState {
  const from = state.active;
  const to = from + delta;
  const trailing = state.workspaces.length - 1;
  // The trailing empty workspace stays at the bottom: it can't move, and nothing moves below it.
  if (from === trailing || to < 0 || to >= trailing) return state;
  const workspaces = [...state.workspaces];
  [workspaces[from], workspaces[to]] = [workspaces[to]!, workspaces[from]!];
  return { ...state, workspaces, active: to };
}

/**
 * Moves `tabId` to `target` on the workspace `workspaceId` (a drag in the overview) and focuses
 * it there; the active workspace stays the same. Like `moveTab`, a tab alone in its column takes
 * the column along, one taken out of a stack gets the default width. A workspace left empty
 * disappears (unless active); dropping onto the trailing empty one makes a new one below it.
 */
export function moveTabToWorkspace(state: WorkspacesState, tabId: TabId, workspaceId: WorkspaceId, target: DropTarget): WorkspacesState {
  const from = findTabWorkspace(state, tabId);
  const to = state.workspaces.findIndex((ws) => ws.id === workspaceId);
  if (from === undefined || to === -1) return state;
  if (from === to) return updateTabWorkspace(state, tabId, (layout) => moveTab(layout, tabId, target));

  const source = state.workspaces[from]!.layout;
  const pos = findTab(source, tabId)!;
  const column = source.columns[pos.column]!;
  const alone = column.tabs.length === 1;
  const dest = state.workspaces[to]!.layout;
  const stackWith = target.kind === 'stack' ? dest.columns[target.column]?.tabs[0] : undefined;
  const placed = insertTab(dest, tabId, {
    column: target.kind === 'column' ? target.index : dest.columns.length,
    ...(stackWith !== undefined && target.kind === 'stack' ? { stackWith, row: target.row } : {}),
    ...(alone ? { widthIndex: column.widthIndex, maximized: column.maximized } : {}),
  });
  const workspaces = replaceLayout(replaceLayout(state.workspaces, from, closeTab(source, tabId)), to, placed);
  return normalize(workspaces, state.workspaces[state.active]!.id, state.nextId);
}

// ---------------------------------------------------------------------------------------------
// Named workspaces

/**
 * Makes the named workspaces match the config's `names` (in order): a missing one is created
 * empty, after the previous name's workspace (at the top for the first); one whose name is no
 * longer configured becomes an ordinary workspace (and goes once empty and left). Existing named
 * workspaces stay where they are, tabs and all.
 */
export function setWorkspaceNames(state: WorkspacesState, names: readonly string[]): WorkspacesState {
  const wanted = new Set(names);
  let changed = false;
  let workspaces: Workspace[] = state.workspaces.map((ws) => {
    if (ws.name === undefined || wanted.has(ws.name)) return ws;
    changed = true;
    return { id: ws.id, layout: ws.layout };
  });
  let nextId = state.nextId;
  const template = workspaces[0]!.layout;
  names.forEach((name, i) => {
    if (workspaces.some((ws) => ws.name === name)) return;
    const at = i === 0 ? 0 : workspaces.findIndex((ws) => ws.name === names[i - 1]) + 1;
    const created: Workspace = { id: nextId++, name, layout: { ...template, columns: [], focusedColumn: 0, viewOffset: 0 } };
    workspaces = [...workspaces.slice(0, at), created, ...workspaces.slice(at)];
    changed = true;
  });
  return changed ? normalize(workspaces, state.workspaces[state.active]!.id, nextId) : state;
}

/** Switches to the workspace named `name`; no-op if there's none. */
export function focusWorkspaceByName(state: WorkspacesState, name: string): WorkspacesState {
  const index = state.workspaces.findIndex((ws) => ws.name === name);
  return index === -1 ? state : focusWorkspace(state, index);
}

/** Moves the focused column to the workspace named `name` (and follows it); no-op if there's none. */
export function moveColumnToWorkspaceByName(state: WorkspacesState, name: string): WorkspacesState {
  const index = state.workspaces.findIndex((ws) => ws.name === name);
  return index === -1 ? state : moveColumnToWorkspace(state, index);
}

// ---------------------------------------------------------------------------------------------
// Restore

/** A workspace as stored by a caller (e.g. a saved session). */
export interface WorkspaceSpec {
  readonly columns: readonly ColumnSpec[];
  readonly focusedColumn: number;
  readonly name?: string;
}

/**
 * Builds a state from stored workspaces. Empty ones are dropped (the active one follows the
 * workspace it pointed at, or the one above), the trailing empty workspace is added, and
 * duplicate tab ids anywhere throw.
 */
export function restoreWorkspaces(specs: readonly WorkspaceSpec[], active: number, options: LayoutOptions = {}): WorkspacesState {
  const seen = new Set<TabId>();
  const workspaces: Workspace[] = [];
  let activeIndex = 0;
  specs.forEach((spec, index) => {
    const layout = restoreLayout(spec.columns, spec.focusedColumn, options);
    if (layout.columns.length === 0 && spec.name === undefined) return;
    for (const column of layout.columns) {
      for (const id of column.tabs) {
        if (seen.has(id)) throw new Error(`duplicate tab id: ${id}`);
        seen.add(id);
      }
    }
    if (index <= active) activeIndex = workspaces.length;
    workspaces.push({ id: workspaces.length, layout, ...(spec.name !== undefined ? { name: spec.name } : {}) });
  });
  if (workspaces.length === 0) return createWorkspaces(options);
  return normalize(workspaces, workspaces[activeIndex]!.id, workspaces.length);
}

// ---------------------------------------------------------------------------------------------
// Helpers

/**
 * Restores the invariants after a change: empty workspaces other than the active one and the
 * last one are removed, and the last one is empty (one is added below if needed). An empty
 * active workspace right above the trailing one takes its place, so two empty workspaces never
 * sit at the bottom. The active workspace is identified by id, since removals shift indices.
 */
function normalize(workspaces: readonly Workspace[], activeId: WorkspaceId, nextId: WorkspaceId): WorkspacesState {
  const last = workspaces.length - 1;
  const kept = workspaces.filter((ws, i) => ws.id === activeId || i === last || ws.layout.columns.length > 0 || ws.name !== undefined);
  const bottom = kept[kept.length - 1]!;
  if (bottom.layout.columns.length > 0 || bottom.name !== undefined) {
    kept.push({ id: nextId++, layout: { ...bottom.layout, columns: [], focusedColumn: 0, viewOffset: 0 } });
  } else if (kept.length >= 2 && bottom.id !== activeId) {
    const aboveBottom = kept[kept.length - 2]!;
    if (aboveBottom.id === activeId && aboveBottom.layout.columns.length === 0 && aboveBottom.name === undefined) kept.pop();
  }
  return { workspaces: kept, active: kept.findIndex((ws) => ws.id === activeId), nextId };
}

function replaceLayout(workspaces: readonly Workspace[], index: number, layout: LayoutState): Workspace[] {
  const copy = [...workspaces];
  copy[index] = { ...copy[index]!, layout };
  return copy;
}

function clamp(index: number, length: number): number {
  return Math.min(Math.max(index, 0), length - 1);
}
