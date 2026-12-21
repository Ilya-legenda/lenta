// Bookmarks: pages kept on purpose (Primary+D, the star in the top bar). Node fs only, no
// Electron imports (unit-tested). Saved at once, in the order they were added.
import path from 'node:path';
import { isHistoryUrl, matchesWords } from './history.ts';
import { isRecord, readJsonFile, writeJsonFile } from './json-file.ts';

export const BOOKMARKS_FILE = 'bookmarks.json';
const VERSION = 1;

export interface Bookmark {
  readonly url: string;
  readonly title: string;
  /** When it was added, ms since the epoch. */
  readonly added: number;
}

export class Bookmarks {
  readonly #file: string | undefined;
  readonly #bookmarks = new Map<string, Bookmark>();

  /** Without a directory nothing is persisted (tests). */
  constructor(dir?: string) {
    this.#file = dir === undefined ? undefined : path.join(dir, BOOKMARKS_FILE);
    const raw = this.#file ? readJsonFile(this.#file) : undefined;
    if (!isRecord(raw) || raw['version'] !== VERSION || !Array.isArray(raw['bookmarks'])) return;
    for (const b of raw['bookmarks']) {
      if (!isRecord(b) || typeof b['url'] !== 'string' || !isHistoryUrl(b['url'])) continue;
      this.#bookmarks.set(b['url'], { url: b['url'], title: typeof b['title'] === 'string' ? b['title'] : '', added: typeof b['added'] === 'number' ? b['added'] : 0 });
    }
  }

  has(url: string): boolean {
    return this.#bookmarks.has(url);
  }

  /** Adds or removes `url`; returns whether it's bookmarked now. Only web pages can be. */
  toggle(url: string, title: string, now: number = Date.now()): boolean {
    if (!isHistoryUrl(url)) return false;
    const added = !this.#bookmarks.delete(url);
    if (added) this.#bookmarks.set(url, { url, title, added: now });
    if (this.#file) writeJsonFile(this.#file, this, 'bookmarks');
    return added;
  }

  /** Bookmarks matching every word of `query`, newest first. */
  search(query: string, limit: number): Bookmark[] {
    return [...this.#bookmarks.values()]
      .filter((b) => matchesWords(query, b.title, b.url))
      .sort((a, b) => b.added - a.added)
      .slice(0, limit);
  }

  toJSON(): { version: typeof VERSION; bookmarks: Bookmark[] } {
    return { version: VERSION, bookmarks: [...this.#bookmarks.values()] };
  }
}
