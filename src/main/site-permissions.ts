// Remembered per-site permission decisions. Node fs only, no Electron imports (unit-tested).
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isSiteKey, originOf, type Decision, type SiteKey } from './permissions.ts';

export const PERMISSIONS_FILE = 'permissions.json';
const VERSION = 1;

/** On-disk shape: `{ "version": 1, "sites": { "https://meet.google.com": { "camera": "allow" } } }`. */
interface PermissionsFile {
  readonly version: typeof VERSION;
  readonly sites: Record<string, Record<string, Decision>>;
}

/** Validates a parsed permissions.json; anything malformed is dropped entry by entry. */
export function parsePermissions(raw: unknown): Map<string, Map<SiteKey, Decision>> {
  const sites = new Map<string, Map<SiteKey, Decision>>();
  if (!isRecord(raw) || raw['version'] !== VERSION || !isRecord(raw['sites'])) return sites;
  for (const [origin, entries] of Object.entries(raw['sites'])) {
    if (originOf(origin) !== origin || !isRecord(entries)) continue;
    const decisions = new Map<SiteKey, Decision>();
    for (const [key, decision] of Object.entries(entries)) {
      if (isSiteKey(key) && (decision === 'allow' || decision === 'block')) decisions.set(key, decision);
    }
    if (decisions.size > 0) sites.set(origin, decisions);
  }
  return sites;
}

export class SitePermissions {
  readonly #file: string | undefined;
  readonly #sites: Map<string, Map<SiteKey, Decision>>;

  /** Without a directory nothing is persisted (tests). */
  constructor(dir?: string) {
    this.#file = dir === undefined ? undefined : path.join(dir, PERMISSIONS_FILE);
    let raw: unknown;
    try {
      raw = this.#file ? JSON.parse(readFileSync(this.#file, 'utf8')) : undefined;
    } catch {
      raw = undefined; // missing or corrupt: start with no decisions
    }
    this.#sites = parsePermissions(raw);
  }

  get(origin: string, key: SiteKey): Decision | undefined {
    return this.#sites.get(origin)?.get(key);
  }

  /** `block` if any key is blocked, `allow` if all are allowed, otherwise the user must be asked. */
  resolve(origin: string, keys: readonly SiteKey[]): Decision | 'ask' {
    const decisions = keys.map((key) => this.get(origin, key));
    if (decisions.includes('block')) return 'block';
    return decisions.every((d) => d === 'allow') ? 'allow' : 'ask';
  }

  remember(origin: string, keys: readonly SiteKey[], decision: Decision): void {
    const site = this.#sites.get(origin) ?? new Map<SiteKey, Decision>();
    for (const key of keys) site.set(key, decision);
    this.#sites.set(origin, site);
    this.#save();
  }

  forget(origin: string): void {
    if (this.#sites.delete(origin)) this.#save();
  }

  /** Remembered decisions for one site, in a stable order. */
  list(origin: string): { key: SiteKey; decision: Decision }[] {
    return [...(this.#sites.get(origin) ?? [])].map(([key, decision]) => ({ key, decision })).sort((a, b) => a.key.localeCompare(b.key));
  }

  toJSON(): PermissionsFile {
    const sites: Record<string, Record<string, Decision>> = {};
    for (const [origin, decisions] of this.#sites) sites[origin] = Object.fromEntries(decisions);
    return { version: VERSION, sites };
  }

  #save(): void {
    if (!this.#file) return;
    const tmp = `${this.#file}.tmp`;
    try {
      writeFileSync(tmp, JSON.stringify(this, null, 2));
      renameSync(tmp, this.#file);
    } catch (error) {
      console.error(`lenta: could not save site permissions: ${String(error)}`);
    }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
