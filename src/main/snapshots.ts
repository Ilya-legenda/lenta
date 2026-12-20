import type { WebContents } from 'electron';
import type { TabId } from '../core/layout/index.ts';

/** Snapshots are downscaled to this width: plenty for the zoomed-out overview. */
const MAX_WIDTH = 640;
const JPEG_QUALITY = 70;

/** Full-size snapshots, shown at 1:1 while switching workspaces, are kept a little sharper. */
const SHARP_JPEG_QUALITY = 85;

/**
 * Latest JPEG of each tab, as data URLs ready for an <img>: a downscaled one for the overview,
 * and a full-size one for tabs captured as they left the screen on a workspace switch.
 */
export class SnapshotStore {
  readonly #images = new Map<TabId, string>();
  readonly #sharp = new Map<TabId, string>();

  /**
   * Captures `contents` now; `sharp` also keeps it at full size. Never throws; a failed or empty
   * capture keeps the old images.
   */
  async capture(id: TabId, contents: WebContents, sharp = false): Promise<void> {
    if (contents.isDestroyed()) return;
    try {
      const image = await contents.capturePage();
      if (image.isEmpty() || contents.isDestroyed()) return;
      const scaled = image.getSize().width > MAX_WIDTH ? image.resize({ width: MAX_WIDTH, quality: 'good' }) : image;
      this.#images.set(id, `data:image/jpeg;base64,${scaled.toJPEG(JPEG_QUALITY).toString('base64')}`);
      if (sharp) this.#sharp.set(id, `data:image/jpeg;base64,${image.toJPEG(SHARP_JPEG_QUALITY).toString('base64')}`);
      // A newer small snapshot means the page moved on: an older full-size one would be stale.
      else this.#sharp.delete(id);
    } catch {
      // Contents navigated/crashed mid-capture: keep the previous snapshot.
    }
  }

  get(id: TabId): string | null {
    return this.#images.get(id) ?? null;
  }

  /** The full-size snapshot if there is one, else the downscaled one. */
  getSharp(id: TabId): string | null {
    return this.#sharp.get(id) ?? this.get(id);
  }

  delete(id: TabId): void {
    this.#images.delete(id);
    this.#sharp.delete(id);
  }
}
