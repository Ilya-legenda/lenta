// Finding and creating config.kdl in userData. Node fs only, no Electron imports (unit-tested).
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DEFAULT_CONFIG, parseConfig, type ConfigResult } from './config.ts';
import { parseConfigKdl, renderConfigKdl, type KdlConfigResult } from './config-kdl.ts';

export const CONFIG_FILE = 'config.kdl';
/** The JSON config of lenta ≤ 0.1.1, converted once to config.kdl and kept as `.bak`. */
export const LEGACY_JSON_FILE = 'config.json';

export interface LoadedConfig extends ConfigResult {
  /** The config.kdl path, watched for live reload. */
  readonly file: string;
}

/**
 * Reads config.kdl from `dir`. If it doesn't exist yet, it's created: from a valid legacy
 * config.json (renamed to config.json.bak afterwards), or with the defaults. An invalid file
 * is never overwritten; its problems come back as warnings and defaults are used for them.
 */
export function loadConfig(dir: string): LoadedConfig {
  const file = path.join(dir, CONFIG_FILE);
  if (existsSync(file)) return { file, ...readConfigFile(file) };

  const legacy = path.join(dir, LEGACY_JSON_FILE);
  let result: ConfigResult = { config: DEFAULT_CONFIG, warnings: [] };
  let converted = false;
  if (existsSync(legacy)) {
    try {
      result = parseConfig(JSON.parse(readFileSync(legacy, 'utf8')));
      converted = true;
    } catch (error) {
      return {
        file,
        config: DEFAULT_CONFIG,
        warnings: [`could not read ${LEGACY_JSON_FILE} to convert it to ${CONFIG_FILE} (${String(error)}); fix or remove it. Using defaults`],
      };
    }
  }

  try {
    writeFileSync(file, renderConfigKdl(result.config));
    if (converted) {
      renameSync(legacy, `${legacy}.bak`);
      return { file, config: result.config, warnings: [...result.warnings, `converted ${LEGACY_JSON_FILE} to ${CONFIG_FILE}; the old file is kept as ${LEGACY_JSON_FILE}.bak`] };
    }
  } catch (error) {
    return { file, config: result.config, warnings: [...result.warnings, `could not create ${file}: ${String(error)}`] };
  }
  return { file, ...result };
}

/** Reads and validates an existing config.kdl (also on every live reload). */
export function readConfigFile(file: string): KdlConfigResult {
  try {
    return parseConfigKdl(readFileSync(file, 'utf8'));
  } catch (error) {
    const errors = [`could not read ${path.basename(file)}: ${String(error)}`];
    return { config: DEFAULT_CONFIG, warnings: errors, errors };
  }
}

/**
 * Phrases a config error for the reload bar, where the previous settings stay in effect (so the
 * startup wording "…; using default(s)" would be wrong): "config.kdl: layout.gaps: expected …",
 * "config.kdl is not valid KDL (line 2, column 1: …)".
 */
export function reloadErrorMessage(error: string): string {
  const message = error.replace(/; using defaults?$/, '');
  return message.startsWith('config.kdl ') ? message : `${CONFIG_FILE}: ${message}`;
}
