// Session file in userData. Node fs only, no Electron imports (unit-tested).
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const SESSION_FILE = 'session.json';
const VERSION = 1;

export interface SessionTab {
  /** Empty string = new-tab page. */
  readonly url: string;
  /** Last known title; shown before a lazily restored tab has loaded. */
  readonly title: string;
}

export interface SessionColumn {
  readonly tabs: readonly SessionTab[];
  readonly focusedTab: number;
  /** Width as a fraction (not a preset index), so editing presets doesn't scramble sessions. */
  readonly width: number;
  readonly maximized: boolean;
}

export interface Session {
  readonly version: typeof VERSION;
  readonly focusedColumn: number;
  readonly columns: readonly SessionColumn[];
}

/** Validates a parsed session.json; returns undefined if it is unusable. Bad tabs are dropped. */
export function parseSession(raw: unknown): Session | undefined {
  if (!isRecord(raw) || raw['version'] !== VERSION || !Array.isArray(raw['columns'])) return undefined;
  const columns: SessionColumn[] = [];
  for (const col of raw['columns']) {
    if (!isRecord(col) || !Array.isArray(col['tabs'])) continue;
    const tabs = col['tabs'].flatMap((tab): SessionTab[] =>
      isRecord(tab) && typeof tab['url'] === 'string' && isLoadableUrl(tab['url'])
        ? [{ url: tab['url'], title: typeof tab['title'] === 'string' ? tab['title'] : '' }]
        : [],
    );
    if (tabs.length === 0) continue;
    columns.push({
      tabs,
      focusedTab: integer(col['focusedTab']),
      width: typeof col['width'] === 'number' && col['width'] > 0 && col['width'] <= 1 ? col['width'] : 0.5,
      maximized: col['maximized'] === true,
    });
  }
  if (columns.length === 0) return undefined;
  return { version: VERSION, focusedColumn: integer(raw['focusedColumn']), columns };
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
      console.error(`niri-browser: could not save session: ${String(error)}`);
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
