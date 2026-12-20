// The ad blocker's compiled engine, cached in the profile and refreshed at most once a day.
// Node fs only, no Electron imports: downloading, compiling and loading are injected (unit-tested
// without network).
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isRecord, readJsonFile, writeJsonFile } from './json-file.ts';

export const ADBLOCK_DIR = 'adblock';
const ENGINE_FILE = 'engine.bin';
const META_FILE = 'meta.json';

/** A cached engine older than this is refreshed in the background. */
export const REFRESH_AFTER_MS = 24 * 60 * 60 * 1000;
/** After a failed download, wait this long before trying again. */
export const RETRY_AFTER_MS = 60 * 60 * 1000;

/** What the cached engine was built from, and when. */
interface EngineMeta {
  readonly fetchedAt: number;
  readonly lists: readonly string[];
}

export interface EngineCacheDeps<E> {
  /** The profile folder; the cache lives in its `adblock` subfolder. */
  readonly dir: string;
  /** Filter list URLs; a cache built from other lists is refreshed at once. */
  readonly lists: readonly string[];
  /** Downloads the lists and compiles them into a serialized engine. */
  build(): Promise<Uint8Array>;
  /** Turns a serialized engine into a usable one; throws if it's corrupt or from another version. */
  load(bytes: Uint8Array): E;
  now(): number;
  warn(message: string): void;
}

export class EngineCache<E> {
  readonly #deps: EngineCacheDeps<E>;
  readonly #folder: string;
  #engine: E | undefined;
  #meta: EngineMeta | undefined;
  #refreshing: Promise<boolean> | undefined;
  #failedAt: number | undefined;
  /** Called with each freshly downloaded engine. */
  onEngine: ((engine: E) => void) | undefined;

  constructor(deps: EngineCacheDeps<E>) {
    this.#deps = deps;
    this.#folder = path.join(deps.dir, ADBLOCK_DIR);
  }

  /** The engine in use; undefined until one was loaded or downloaded (blocking is off meanwhile). */
  get engine(): E | undefined {
    return this.#engine;
  }

  /** Loads the cached engine, if there's a usable one. Synchronous: it's fast (a few ms). */
  loadCached(): E | undefined {
    const meta = parseMeta(readJsonFile(path.join(this.#folder, META_FILE)));
    if (!meta) return undefined;
    try {
      this.#engine = this.#deps.load(readFileSync(path.join(this.#folder, ENGINE_FILE)));
      this.#meta = meta;
    } catch (error) {
      // Missing, corrupt, or written by another version of the blocker: download a new one.
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') this.#deps.warn(`ad blocker: ignoring the cached filters (${String(error)})`);
    }
    return this.#engine;
  }

  /** Whether a refresh is due: no engine, other lists, or older than a day. */
  isStale(): boolean {
    const meta = this.#meta;
    if (this.#engine === undefined || meta === undefined) return true;
    if (meta.lists.length !== this.#deps.lists.length || meta.lists.some((url, i) => url !== this.#deps.lists[i])) return true;
    return this.#deps.now() - meta.fetchedAt >= REFRESH_AFTER_MS;
  }

  /**
   * Downloads and swaps in a fresh engine when one is due, unless a refresh is already running or
   * the last one failed less than an hour ago. On failure the current engine (if any) stays.
   * Resolves to whether a new engine is in use.
   */
  refresh(): Promise<boolean> {
    if (this.#refreshing) return this.#refreshing;
    if (!this.isStale()) return Promise.resolve(false);
    if (this.#failedAt !== undefined && this.#deps.now() - this.#failedAt < RETRY_AFTER_MS) return Promise.resolve(false);
    this.#refreshing = this.#download().finally(() => {
      this.#refreshing = undefined;
    });
    return this.#refreshing;
  }

  async #download(): Promise<boolean> {
    try {
      const bytes = await this.#deps.build();
      const engine = this.#deps.load(bytes); // proves it loads before replacing the cache
      const meta: EngineMeta = { fetchedAt: this.#deps.now(), lists: [...this.#deps.lists] };
      this.#write(bytes, meta);
      this.#engine = engine;
      this.#meta = meta;
      this.#failedAt = undefined;
      this.onEngine?.(engine);
      return true;
    } catch (error) {
      this.#failedAt = this.#deps.now();
      const keeping = this.#engine === undefined ? 'blocking stays off until a download succeeds' : 'keeping the cached filters';
      this.#deps.warn(`ad blocker: could not update the filter lists (${String(error)}); ${keeping}`);
      return false;
    }
  }

  /** Engine first, then the meta that vouches for it, each written atomically. */
  #write(bytes: Uint8Array, meta: EngineMeta): void {
    try {
      mkdirSync(this.#folder, { recursive: true });
      const engineFile = path.join(this.#folder, ENGINE_FILE);
      writeFileSync(`${engineFile}.tmp`, bytes);
      renameSync(`${engineFile}.tmp`, engineFile);
      writeJsonFile(path.join(this.#folder, META_FILE), meta, 'ad blocker cache');
    } catch (error) {
      // Still use the new engine for this run; the next launch downloads again.
      this.#deps.warn(`ad blocker: could not cache the filters (${String(error)})`);
    }
  }
}

function parseMeta(raw: unknown): EngineMeta | undefined {
  if (!isRecord(raw) || typeof raw['fetchedAt'] !== 'number' || !Array.isArray(raw['lists'])) return undefined;
  const lists = raw['lists'];
  return lists.every((url): url is string => typeof url === 'string') ? { fetchedAt: raw['fetchedAt'], lists } : undefined;
}
