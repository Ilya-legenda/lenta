// Config file in userData. Node fs only, no Electron imports (unit-tested).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DEFAULT_MOD, type ModKey } from './keybindings.ts';

export const CONFIG_FILE = 'config.json';

export interface Config {
  readonly mod: ModKey;
  /** Gap between columns/tabs and around the strip, in px. */
  readonly gap: number;
  /** Column widths cycled by Mod+R, as fractions of the viewport. */
  readonly widthPresets: readonly number[];
  /** Index into `widthPresets` for new columns. */
  readonly defaultWidthIndex: number;
  /** Search URL template; `%s` is replaced by the URI-encoded query. */
  readonly searchUrl: string;
  readonly animationMs: number;
  /** Hidden tabs are discarded (unloaded, reloaded when shown) after this long; 0 = never. */
  readonly discardAfterMinutes: number;
}

export const DEFAULT_CONFIG: Config = {
  mod: DEFAULT_MOD,
  gap: 8,
  widthPresets: [1 / 3, 1 / 2, 2 / 3],
  defaultWidthIndex: 1,
  searchUrl: 'https://duckduckgo.com/?q=%s',
  animationMs: 200,
  discardAfterMinutes: 30,
};

/** What a fresh config.json contains: human-friendly fractions, like niri's proportions. */
const DEFAULT_FILE = {
  mod: 'alt',
  gap: 8,
  widthPresets: ['1/3', '1/2', '2/3'],
  defaultWidth: '1/2',
  searchUrl: 'https://duckduckgo.com/?q=%s',
  animationMs: 200,
  discardAfterMinutes: 30,
};

export interface ConfigResult {
  readonly config: Config;
  /** One line per ignored or invalid setting; the default is used instead. */
  readonly warnings: readonly string[];
}

/** Validates a parsed config.json. Unknown keys are ignored; invalid values fall back to defaults. */
export function parseConfig(raw: unknown): ConfigResult {
  const warnings: string[] = [];
  if (!isRecord(raw)) {
    return { config: DEFAULT_CONFIG, warnings: ['config is not a JSON object; using defaults'] };
  }
  const invalid = (key: string, expected: string): void => {
    warnings.push(`${key}: expected ${expected}, got ${JSON.stringify(raw[key])}; using default`);
  };

  let mod = DEFAULT_CONFIG.mod;
  if (raw['mod'] !== undefined) {
    if (raw['mod'] === 'alt' || raw['mod'] === 'ctrl' || raw['mod'] === 'meta') mod = raw['mod'];
    else invalid('mod', '"alt", "ctrl" or "meta"');
  }

  const gap = intInRange(raw, 'gap', 0, 64, DEFAULT_CONFIG.gap, invalid);
  const animationMs = intInRange(raw, 'animationMs', 0, 2000, DEFAULT_CONFIG.animationMs, invalid);

  let discardAfterMinutes = DEFAULT_CONFIG.discardAfterMinutes;
  if (raw['discardAfterMinutes'] !== undefined) {
    const value = raw['discardAfterMinutes'];
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1440) discardAfterMinutes = value;
    else invalid('discardAfterMinutes', 'a number of minutes in [0, 1440] (0 = never)');
  }

  let searchUrl = DEFAULT_CONFIG.searchUrl;
  if (raw['searchUrl'] !== undefined) {
    const value = raw['searchUrl'];
    if (typeof value === 'string' && /^https?:\/\//.test(value) && value.includes('%s')) searchUrl = value;
    else invalid('searchUrl', 'an http(s) URL containing %s');
  }

  let widthPresets = DEFAULT_CONFIG.widthPresets;
  if (raw['widthPresets'] !== undefined) {
    const value = raw['widthPresets'];
    const parsed = Array.isArray(value) ? value.map(parseFraction) : [];
    if (parsed.length > 0 && parsed.every((p): p is number => p !== undefined)) widthPresets = parsed;
    else invalid('widthPresets', 'a non-empty list of fractions in (0, 1] like "1/2" or 0.5');
  }

  let defaultWidthIndex = nearestIndex(widthPresets, DEFAULT_CONFIG.widthPresets[DEFAULT_CONFIG.defaultWidthIndex]!);
  if (raw['defaultWidth'] !== undefined) {
    const fraction = parseFraction(raw['defaultWidth']);
    if (fraction !== undefined) defaultWidthIndex = nearestIndex(widthPresets, fraction);
    else invalid('defaultWidth', 'a fraction in (0, 1] like "1/2" or 0.5');
  }

  return { config: { mod, gap, widthPresets, defaultWidthIndex, searchUrl, animationMs, discardAfterMinutes }, warnings };
}

/**
 * Reads `config.json` from `dir`. A missing file is created with the defaults so it can be
 * edited; an unreadable or invalid file is left untouched and defaults are used.
 */
export function loadConfig(dir: string): ConfigResult {
  const file = path.join(dir, CONFIG_FILE);
  if (!existsSync(file)) {
    try {
      writeFileSync(file, `${JSON.stringify(DEFAULT_FILE, null, 2)}\n`);
    } catch (error) {
      return { config: DEFAULT_CONFIG, warnings: [`could not create ${file}: ${String(error)}`] };
    }
    return { config: DEFAULT_CONFIG, warnings: [] };
  }
  try {
    return parseConfig(JSON.parse(readFileSync(file, 'utf8')));
  } catch (error) {
    return { config: DEFAULT_CONFIG, warnings: [`could not read ${file}: ${String(error)}; using defaults`] };
  }
}

/** Accepts 0.5, "0.5" or "1/2"; returns a fraction in (0, 1] or undefined. */
export function parseFraction(value: unknown): number | undefined {
  let n: number | undefined;
  if (typeof value === 'number') n = value;
  else if (typeof value === 'string') {
    const match = /^\s*(\d+(?:\.\d+)?)\s*(?:\/\s*(\d+(?:\.\d+)?)\s*)?$/.exec(value);
    if (match) n = match[2] === undefined ? Number(match[1]) : Number(match[1]) / Number(match[2]);
  }
  return n !== undefined && Number.isFinite(n) && n > 0 && n <= 1 ? n : undefined;
}

/** Index of the preset closest to `fraction`. */
export function nearestIndex(presets: readonly number[], fraction: number): number {
  let best = 0;
  presets.forEach((p, i) => {
    if (Math.abs(p - fraction) < Math.abs(presets[best]! - fraction)) best = i;
  });
  return best;
}

function intInRange(
  raw: Record<string, unknown>,
  key: string,
  min: number,
  max: number,
  fallback: number,
  invalid: (key: string, expected: string) => void,
): number {
  const value = raw[key];
  if (value === undefined) return fallback;
  if (typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max) return value;
  invalid(key, `an integer in [${min}, ${max}]`);
  return fallback;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
