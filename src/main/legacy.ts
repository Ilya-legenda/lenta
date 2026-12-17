// One-time carry-over from the app's old name. Node fs only, no Electron imports (unit-tested).
import { copyFileSync, existsSync } from 'node:fs';
import path from 'node:path';

/** The app was called "niri-browser" before it became "lenta"; its userData folder had that name. */
export const LEGACY_APP_NAME = 'niri-browser';

const CARRIED_FILES = ['config.json', 'session.json'];

/**
 * Copies our own files (config and session) from the old userData folder into the new one,
 * skipping any that already exist there, so the rename doesn't lose tabs or settings.
 * Chromium's profile data (cookies, storage) is not carried over. Returns the copied names.
 */
export function carryOverLegacyFiles(oldDir: string, newDir: string): string[] {
  if (path.resolve(oldDir) === path.resolve(newDir) || !existsSync(oldDir)) return [];
  const copied: string[] = [];
  for (const name of CARRIED_FILES) {
    const from = path.join(oldDir, name);
    const to = path.join(newDir, name);
    if (!existsSync(from) || existsSync(to)) continue;
    try {
      copyFileSync(from, to);
      copied.push(name);
    } catch {
      // Unreadable old file: start fresh for that file.
    }
  }
  return copied;
}
