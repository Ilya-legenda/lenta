// Browsing history: the pages visited, for search and address completion. Node fs only, no
// Electron imports (unit-tested). One entry per URL; old entries expire after `keepDays`.
import path from 'node:path';
import { isRecord, readJsonFile, writeJsonFile } from './json-file.ts';

export const HISTORY_FILE = 'history.json';
const VERSION = 1;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Even within `keepDays`, the history never grows past this many pages (the oldest go). */
const MAX_ENTRIES = 50_000;
/** Visits are saved this long after the last one (and on quit). */
const SAVE_DELAY_MS = 2_000;

export interface HistoryEntry {
  readonly url: string;
  readonly title: string;
  readonly visits: number;
  /** Time of the last visit, ms since the epoch. */
  readonly lastVisit: number;
}

/** Only real web pages are remembered (not lenta's own pages, about:, data:, file: …). */
export function isHistoryUrl(url: string): boolean {
  return /^https?:\/\/[^/]/i.test(url);
}

/**
 * How likely a page is wanted again: visited often and lately. A visit's weight halves every
 * 30 days, so a page visited daily a month ago ranks below one visited daily now.
 */
export function frecency(entry: HistoryEntry, now: number): number {
  const ageDays = Math.max(0, now - entry.lastVisit) / DAY_MS;
  return entry.visits * 0.5 ** (ageDays / 30);
}

/** True if every word of `query` appears in the title or URL (case-insensitive). */
export function matchesWords(query: string, title: string, url: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const haystack = `${title}\n${url}`.toLowerCase();
  return words.length > 0 && words.every((word) => haystack.includes(word));
}

/** A URL without its scheme and a leading `www.`, the way people type it. */
export function typedForm(url: string): string {
  return url.replace(/^https?:\/\//i, '').replace(/^www\./i, '');
}

export class History {
  readonly #file: string | undefined;
  readonly #entries = new Map<string, HistoryEntry>();
  #keepDays: number;
  #timer: ReturnType<typeof setTimeout> | undefined;

  /** Without a directory nothing is persisted (tests). */
  constructor(dir: string | undefined, keepDays: number, now: number = Date.now()) {
    this.#file = dir === undefined ? undefined : path.join(dir, HISTORY_FILE);
    this.#keepDays = keepDays;
    const raw = this.#file ? readJsonFile(this.#file) : undefined;
    if (isRecord(raw) && raw['version'] === VERSION && Array.isArray(raw['entries'])) {
      for (const e of raw['entries']) {
        if (!isRecord(e) || typeof e['url'] !== 'string' || !isHistoryUrl(e['url'])) continue;
        const visits = typeof e['visits'] === 'number' && e['visits'] >= 1 ? Math.floor(e['visits']) : 1;
        const lastVisit = typeof e['lastVisit'] === 'number' ? e['lastVisit'] : 0;
        this.#entries.set(e['url'], { url: e['url'], title: typeof e['title'] === 'string' ? e['title'] : '', visits, lastVisit });
      }
    }
    this.#prune(now);
  }

  get size(): number {
    return this.#entries.size;
  }

  get(url: string): HistoryEntry | undefined {
    return this.#entries.get(url);
  }

  /** Records a visit (a navigation that committed). The same page again right away isn't a new visit. */
  visit(url: string, title: string, now: number = Date.now()): void {
    if (!isHistoryUrl(url)) return;
    const previous = this.#entries.get(url);
    if (previous && now - previous.lastVisit < 1000) return;
    this.#entries.delete(url); // re-inserted last: the Map stays in last-visit order
    this.#entries.set(url, { url, title: title || previous?.title || '', visits: (previous?.visits ?? 0) + 1, lastVisit: now });
    if (this.#entries.size > MAX_ENTRIES) this.#entries.delete(this.#entries.keys().next().value!);
    this.#scheduleSave();
  }

  /** The page's title changed after the visit was recorded. */
  setTitle(url: string, title: string): void {
    const entry = this.#entries.get(url);
    if (!entry || !title || entry.title === title) return;
    this.#entries.set(url, { ...entry, title });
    this.#scheduleSave();
  }

  /** Pages matching every word of `query`, best first (see frecency). */
  search(query: string, limit: number, now: number = Date.now()): HistoryEntry[] {
    const matches = [...this.#entries.values()].filter((e) => matchesWords(query, e.title, e.url));
    return matches.sort((a, b) => frecency(b, now) - frecency(a, now)).slice(0, limit);
  }

  /**
   * Inline completion for text typed into the address bar: what to add after it, or '' for
   * none. Within a host it completes to the host (`git` → `hub.com/`); past it, to the most
   * likely whole address. Matches ignore the scheme and `www.` unless they were typed.
   */
  complete(typed: string, now: number = Date.now()): string {
    if (typed === '' || /\s/.test(typed)) return '';
    const lower = typed.toLowerCase();
    const withScheme = /^https?:/.test(lower);
    let best: { text: string; score: number } | undefined;
    for (const entry of this.#entries.values()) {
      const form = withScheme ? entry.url : typedForm(entry.url);
      if (!form.toLowerCase().startsWith(lower) || form.length <= typed.length) continue;
      const score = frecency(entry, now);
      if (!best || score > best.score) best = { text: form, score };
    }
    if (!best) return '';
    // Still typing the host: offer just the host (the most visited page of a site is rarely the one wanted).
    const hostEnd = best.text.indexOf('/', withScheme ? best.text.indexOf('//') + 2 : 0);
    const target = hostEnd !== -1 && typed.length <= hostEnd ? best.text.slice(0, hostEnd + 1) : best.text;
    return target.length > typed.length ? target.slice(typed.length) : '';
  }

  /** Forgets everything (and saves at once). */
  clear(): void {
    this.#entries.clear();
    clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#save();
  }

  setKeepDays(keepDays: number, now: number = Date.now()): void {
    this.#keepDays = keepDays;
    if (this.#prune(now)) this.#scheduleSave();
  }

  /** Writes any pending visits now (call on quit). */
  flush(): void {
    if (this.#timer === undefined) return;
    clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#save();
  }

  toJSON(): { version: typeof VERSION; entries: HistoryEntry[] } {
    return { version: VERSION, entries: [...this.#entries.values()] };
  }

  /** Drops entries older than `keepDays`; returns whether any went. */
  #prune(now: number): boolean {
    const cutoff = now - this.#keepDays * DAY_MS;
    let pruned = false;
    for (const [url, entry] of this.#entries) {
      if (entry.lastVisit < cutoff) {
        this.#entries.delete(url);
        pruned = true;
      }
    }
    return pruned;
  }

  #scheduleSave(): void {
    if (!this.#file || this.#timer !== undefined) return;
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      this.#save();
    }, SAVE_DELAY_MS);
    this.#timer.unref?.();
  }

  #save(): void {
    if (this.#file) writeJsonFile(this.#file, this, 'history');
  }
}
