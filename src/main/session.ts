// Session file in userData. Node fs only, no Electron imports (unit-tested).
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const SESSION_FILE = 'session.json';
/** v2 added per-tab back/forward history, v3 workspaces; v1 and v2 files are still read. */
const VERSION = 3;

/** Back/forward entries kept per tab: enough to be useful, small enough for a readable file. */
export const MAX_HISTORY = 50;
/** Of those, at most this many are forward entries (the rest is back history). */
const MAX_FORWARD = 10;

export interface HistoryEntry {
  /** Empty string = new-tab page. */
  readonly url: string;
  readonly title: string;
}

/** A tab's back/forward list; `index` is the entry being shown. */
export interface TabHistory {
  readonly entries: readonly HistoryEntry[];
  readonly index: number;
}

export interface SessionTab {
  /** Empty string = new-tab page. */
  readonly url: string;
  /** Last known title; shown before a lazily restored tab has loaded. */
  readonly title: string;
  /** Back/forward history (URLs and titles only), when the tab has more than one entry. */
  readonly history?: TabHistory;
}

export interface SessionColumn {
  readonly tabs: readonly SessionTab[];
  readonly focusedTab: number;
  /** Width as a fraction (not a preset index), so editing presets doesn't scramble sessions. */
  readonly width: number;
  readonly maximized: boolean;
}

/** One workspace's strip. */
export interface SessionWorkspace {
  readonly focusedColumn: number;
  readonly columns: readonly SessionColumn[];
  /** A named workspace's name (config.kdl's `workspace "chat"`). */
  readonly name?: string;
}

export interface Session {
  readonly version: typeof VERSION;
  /** Workspaces top to bottom, without empty ones. */
  readonly workspaces: readonly SessionWorkspace[];
  /** Index into `workspaces`. */
  readonly activeWorkspace: number;
}

/**
 * Keeps at most `max` entries around `index`: up to MAX_FORWARD forward entries, the rest back
 * history (what "back" needs most). Returns undefined when there's no history worth keeping.
 */
export function trimHistory(entries: readonly HistoryEntry[], index: number, max: number = MAX_HISTORY): TabHistory | undefined {
  if (entries.length <= 1 || !Number.isInteger(index) || index < 0 || index >= entries.length) return undefined;
  const forward = Math.min(entries.length - 1 - index, MAX_FORWARD, max - 1);
  const start = Math.max(0, index - (max - 1 - forward));
  const end = Math.min(entries.length, start + max);
  return { entries: entries.slice(start, end), index: index - start };
}

/** Validates a saved history: bad entries are dropped; if the shown one is bad, all of it is. */
function parseHistory(raw: unknown): TabHistory | undefined {
  if (!isRecord(raw) || !Array.isArray(raw['entries'])) return undefined;
  const index = integer(raw['index']);
  const entries: HistoryEntry[] = [];
  let shown = -1;
  raw['entries'].forEach((entry, i) => {
    if (!isRecord(entry) || typeof entry['url'] !== 'string' || !isLoadableUrl(entry['url'])) return;
    if (i === index) shown = entries.length;
    entries.push({ url: entry['url'], title: typeof entry['title'] === 'string' ? entry['title'] : '' });
  });
  return shown === -1 ? undefined : trimHistory(entries, shown);
}

/**
 * Validates a parsed session.json; returns undefined if it is unusable. Bad tabs are dropped,
 * then empty columns and workspaces (the active one follows the workspace it pointed at, or the
 * one above). A v1/v2 file, from before workspaces, becomes a single workspace.
 */
export function parseSession(raw: unknown): Session | undefined {
  if (!isRecord(raw)) return undefined;
  if (raw['version'] === 1 || raw['version'] === 2) {
    const workspace = parseWorkspace(raw);
    return workspace ? { version: VERSION, workspaces: [workspace], activeWorkspace: 0 } : undefined;
  }
  if (raw['version'] !== VERSION || !Array.isArray(raw['workspaces'])) return undefined;
  const active = integer(raw['activeWorkspace']);
  const workspaces: SessionWorkspace[] = [];
  let activeWorkspace = 0;
  raw['workspaces'].forEach((entry, index) => {
    const workspace = parseWorkspace(entry);
    if (!workspace) return;
    if (index <= active) activeWorkspace = workspaces.length;
    workspaces.push(workspace);
  });
  return workspaces.length === 0 ? undefined : { version: VERSION, workspaces, activeWorkspace };
}

/** One workspace (or a whole v1/v2 file): undefined when no tab in it is usable. */
function parseWorkspace(raw: unknown): SessionWorkspace | undefined {
  if (!isRecord(raw) || !Array.isArray(raw['columns'])) return undefined;
  const columns: SessionColumn[] = [];
  for (const col of raw['columns']) {
    if (!isRecord(col) || !Array.isArray(col['tabs'])) continue;
    const tabs = col['tabs'].flatMap((tab): SessionTab[] => {
      if (!isRecord(tab) || typeof tab['url'] !== 'string' || !isLoadableUrl(tab['url'])) return [];
      const history = parseHistory(tab['history']);
      return [{ url: tab['url'], title: typeof tab['title'] === 'string' ? tab['title'] : '', ...(history ? { history } : {}) }];
    });
    if (tabs.length === 0) continue;
    columns.push({
      tabs,
      focusedTab: integer(col['focusedTab']),
      width: typeof col['width'] === 'number' && col['width'] > 0 && col['width'] <= 1 ? col['width'] : 0.5,
      maximized: col['maximized'] === true,
    });
  }
  if (columns.length === 0) return undefined;
  const name = typeof raw['name'] === 'string' && raw['name'] !== '' ? raw['name'] : undefined;
  return { focusedColumn: integer(raw['focusedColumn']), columns, ...(name !== undefined ? { name } : {}) };
}

export function loadSession(dir: string): Session | undefined {
  try {
    return parseSession(JSON.parse(readFileSync(path.join(dir, SESSION_FILE), 'utf8')));
  } catch {
    return undefined; // missing or corrupt: start fresh
  }
}

/** Debounced, atomic (write temp + rename) session writer. */
export class SessionWriter {
  readonly #file: string;
  readonly #debounceMs: number;
  #pending: (() => Session) | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(dir: string, debounceMs = 1000) {
    this.#file = path.join(dir, SESSION_FILE);
    this.#debounceMs = debounceMs;
  }

  /** Schedules a write; `read` is called at write time so only the latest state is saved. */
  schedule(read: () => Session): void {
    this.#pending = read;
    if (this.#timer === undefined) this.#timer = setTimeout(() => this.flush(), this.#debounceMs);
  }

  /** Writes any pending session now (call on quit). */
  flush(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    const read = this.#pending;
    this.#pending = undefined;
    if (!read) return;
    const tmp = `${this.#file}.tmp`;
    try {
      writeFileSync(tmp, JSON.stringify(read(), null, 2));
      renameSync(tmp, this.#file);
    } catch (error) {
      console.error(`lenta: could not save session: ${String(error)}`);
    }
  }
}

/** Only restore what we would load ourselves; never javascript: or other odd schemes. */
function isLoadableUrl(url: string): boolean {
  return url === '' || /^(https?|file|about|data):/i.test(url);
}

function integer(value: unknown): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
