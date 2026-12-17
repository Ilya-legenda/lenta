import { shell, type DownloadItem, type Session } from 'electron';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { DownloadInfo } from '../shared/shell-api.ts';
import { uniqueDownloadPath } from './download-path.ts';

/** Progress updates are coalesced to at most one per this interval (state changes always go out). */
const PROGRESS_INTERVAL_MS = 200;

/**
 * Saves every download straight into the Downloads folder (no dialog, never overwriting) and
 * reports progress for the top bar. A full downloads UI is out of scope for now.
 */
export class Downloads {
  readonly #dir: () => string;
  readonly #report: (info: DownloadInfo) => void;
  /** Saved files by download id, for "show in folder". */
  readonly #files = new Map<number, string>();
  /** Paths of downloads still in progress: reserved so two downloads never pick the same name. */
  readonly #inFlight = new Set<string>();
  #nextId = 1;

  constructor(session: Session, dir: () => string, report: (info: DownloadInfo) => void) {
    this.#dir = dir;
    this.#report = report;
    session.on('will-download', (_event, item) => this.#start(item));
  }

  /** Reveals a finished download in Finder / Explorer / the file manager. */
  reveal(id: number): void {
    const file = this.#files.get(id);
    if (file && existsSync(file)) shell.showItemInFolder(file);
  }

  #start(item: DownloadItem): void {
    const id = this.#nextId++;
    const target = uniqueDownloadPath(this.#dir(), item.getFilename(), (p) => existsSync(p) || this.#inFlight.has(p));
    item.setSavePath(target); // must happen synchronously, before Chromium asks for a location
    this.#inFlight.add(target);

    let lastSent = 0;
    const send = (state: DownloadInfo['state']): void => {
      const total = item.getTotalBytes();
      lastSent = Date.now();
      this.#report({
        id,
        filename: path.basename(target),
        state,
        percent: total > 0 ? Math.min(100, Math.round((item.getReceivedBytes() / total) * 100)) : null,
      });
    };

    send('progressing');
    item.on('updated', (_event, state) => {
      if (state === 'interrupted') send('interrupted');
      else if (Date.now() - lastSent >= PROGRESS_INTERVAL_MS) send('progressing');
    });
    item.once('done', (_event, state) => {
      this.#inFlight.delete(target);
      if (state === 'completed') this.#files.set(id, target);
      send(state);
    });
  }
}
