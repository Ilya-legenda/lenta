// Sites the user switched the ad blocker off for. Node fs only, no Electron imports (unit-tested).
import path from 'node:path';
import { adblockSite } from './adblock-policy.ts';
import { isRecord, readJsonFile, writeJsonFile } from './json-file.ts';

export const ADBLOCK_SITES_FILE = 'adblock-sites.json';
const VERSION = 1;

/** On-disk shape: `{ "version": 1, "off": ["example.com"] }`. */
interface AdblockSitesFile {
  readonly version: typeof VERSION;
  readonly off: readonly string[];
}

/** Validates a parsed adblock-sites.json; anything malformed is dropped entry by entry. */
export function parseAdblockSites(raw: unknown): Set<string> {
  const off = new Set<string>();
  if (!isRecord(raw) || raw['version'] !== VERSION || !Array.isArray(raw['off'])) return off;
  for (const site of raw['off']) {
    // A site must be what adblockSite() makes of it, so hand edits can't sneak in URLs.
    if (typeof site === 'string' && adblockSite(`https://${site}/`) === site) off.add(site);
  }
  return off;
}

export class AdblockSites {
  readonly #file: string | undefined;
  readonly #off: Set<string>;

  /** Without a directory nothing is persisted (tests). */
  constructor(dir?: string) {
    this.#file = dir === undefined ? undefined : path.join(dir, ADBLOCK_SITES_FILE);
    this.#off = parseAdblockSites(this.#file ? readJsonFile(this.#file) : undefined);
  }

  isOff(site: string): boolean {
    return this.#off.has(site);
  }

  /** Flips the blocker for `site`; returns whether it is now off there. */
  toggle(site: string): boolean {
    const off = !this.#off.delete(site);
    if (off) this.#off.add(site);
    if (this.#file) writeJsonFile(this.#file, this, 'ad blocker exceptions');
    return off;
  }

  toJSON(): AdblockSitesFile {
    return { version: VERSION, off: [...this.#off].sort() };
  }
}
