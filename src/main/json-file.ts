// Small JSON files in the profile (permissions, blocker exceptions). Node fs only (unit-tested).
import { readFileSync, renameSync, writeFileSync } from 'node:fs';

/** The parsed file, or undefined when it's missing or corrupt (callers start empty). */
export function readJsonFile(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return undefined;
  }
}

/** Writes atomically (temp file + rename), so a crash never leaves half a file. Logs on failure. */
export function writeJsonFile(file: string, value: unknown, what: string): void {
  const tmp = `${file}.tmp`;
  try {
    writeFileSync(tmp, JSON.stringify(value, null, 2));
    renameSync(tmp, file);
  } catch (error) {
    console.error(`lenta: could not save ${what}: ${String(error)}`);
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
