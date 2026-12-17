import type { WebContents } from 'electron';
import type { TabId } from '../core/layout/index.ts';

/** Snapshots are downscaled to this width: plenty for the zoomed-out overview. */
const MAX_WIDTH = 640;
const JPEG_QUALITY = 70;

/** Latest downscaled JPEG of each tab, as data URLs ready for an <img>. */
export class SnapshotStore {
  readonly #images = new Map<TabId, string>();

  /** Captures `contents` now. Never throws; a failed or empty capture keeps the old image. */
  async capture(id: TabId, contents: WebContents): Promise<void> {
    if (contents.isDestroyed()) return;
    try {
      const image = await contents.capturePage();
      if (image.isEmpty() || contents.isDestroyed()) return;
      const scaled = image.getSize().width > MAX_WIDTH ? image.resize({ width: MAX_WIDTH, quality: 'good' }) : image;
      this.#images.set(id, `data:image/jpeg;base64,${scaled.toJPEG(JPEG_QUALITY).toString('base64')}`);
    } catch {
      // Contents navigated/crashed mid-capture: keep the previous snapshot.
    }
  }

  get(id: TabId): string | null {
    return this.#images.get(id) ?? null;
  }

  delete(id: TabId): void {
    this.#images.delete(id);
  }
}
