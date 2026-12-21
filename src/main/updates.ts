// Update checks: which kind of update a build can take, comparing versions, reading GitHub's
// latest release, and the version the user said "not now" to. Node fs only (unit-tested).
import path from 'node:path';
import { isRecord, readJsonFile, writeJsonFile } from './json-file.ts';

export const UPDATES_FILE = 'updates.json';
/** Where releases are published (electron-builder.yml `publish`). */
export const RELEASES_API = 'https://api.github.com/repos/Ilya-legenda/lenta/releases/latest';
/** Let startup settle before the first check. */
export const FIRST_CHECK_DELAY_MS = 30_000;
export const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;

/**
 * - `install`: the update downloads in the background and installs on restart (Windows NSIS,
 *   Linux AppImage: electron-updater can replace those).
 * - `notify`: only say a new version is out, with a link (macOS: an unsigned app can't update
 *   itself; Linux .deb: the package manager owns the files).
 * - `off`: not an installed build (npm start, demo), or checks are switched off.
 */
export type UpdateMode = 'install' | 'notify' | 'off';

export function updateMode(options: { readonly packaged: boolean; readonly platform: string; readonly appImage: boolean; readonly enabled: boolean }): UpdateMode {
  if (!options.packaged || !options.enabled) return 'off';
  if (options.platform === 'win32' || (options.platform === 'linux' && options.appImage)) return 'install';
  return 'notify';
}

/** Compares `x.y.z` versions (a leading `v` and anything after a `-` are ignored): <0, 0, >0. */
export function compareVersions(a: string, b: string): number {
  const parts = (v: string): number[] => v.replace(/^v/, '').split('-')[0]!.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const [pa, pb] = [parts(a), parts(b)];
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/** GitHub's `releases/latest` answer: the published release's version and page, or undefined. */
export function parseLatestRelease(raw: unknown): { readonly version: string; readonly url: string } | undefined {
  if (!isRecord(raw) || raw['draft'] === true || raw['prerelease'] === true) return undefined;
  const tag = raw['tag_name'];
  const url = raw['html_url'];
  if (typeof tag !== 'string' || !/^v?\d+\.\d+\.\d+/.test(tag) || typeof url !== 'string' || !url.startsWith('https://github.com/')) return undefined;
  return { version: tag.replace(/^v/, ''), url };
}

/** The newest version the user answered "not now" to; it isn't offered again (newer ones are). */
export class DismissedUpdate {
  readonly #file: string | undefined;
  #version: string | undefined;

  /** Without a directory nothing is persisted (tests). */
  constructor(dir?: string) {
    this.#file = dir === undefined ? undefined : path.join(dir, UPDATES_FILE);
    const raw = this.#file ? readJsonFile(this.#file) : undefined;
    if (isRecord(raw) && typeof raw['dismissed'] === 'string') this.#version = raw['dismissed'];
  }

  /** Whether `version` should be offered: not the dismissed one or older. */
  wants(version: string): boolean {
    return this.#version === undefined || compareVersions(version, this.#version) > 0;
  }

  dismiss(version: string): void {
    this.#version = version;
    if (this.#file) writeJsonFile(this.#file, { version: 1, dismissed: version }, 'update choice');
  }
}
