// One-time carry-over from the app's old name. Node fs only, no Electron imports (unit-tested).
import { copyFileSync, existsSync } from 'node:fs';
import path from 'node:path';

/** The app was called "niri-browser" before it became "lenta"; its userData folder had that name. */
export const LEGACY_APP_NAME = 'niri-browser';

/** Our files to carry over, each skipped if the new folder already has any of `unlessPresent`. */
const CARRIED_FILES: readonly { name: string; unlessPresent: readonly string[] }[] = [
  // config.json is converted to config.kdl on first start; once that exists, never bring it back.
  { name: 'config.json', unlessPresent: ['config.json', 'config.kdl'] },
  { name: 'session.json', unlessPresent: ['session.json'] },
];

/**
 * Copies our own files (config and session) from the old userData folder into the new one,
 * skipping any that already exist there, so the rename doesn't lose tabs or settings.
 * Chromium's profile data (cookies, storage) is not carried over. Returns the copied names.
 */
export function carryOverLegacyFiles(oldDir: string, newDir: string): string[] {
  if (path.resolve(oldDir) === path.resolve(newDir) || !existsSync(oldDir)) return [];
  const copied: string[] = [];
  for (const { name, unlessPresent } of CARRIED_FILES) {
    const from = path.join(oldDir, name);
    const to = path.join(newDir, name);
    if (!existsSync(from) || unlessPresent.some((other) => existsSync(path.join(newDir, other)))) continue;
    try {
      copyFileSync(from, to);
      copied.push(name);
    } catch {
      // Unreadable old file: start fresh for that file.
    }
  }
  return copied;
}
