// Checks for new lenta versions and offers them in the bar (see updates.ts for which kind of
// update each build gets). Talks to GitHub only: electron-updater reads the release's
// latest*.yml (install builds), the others ask the releases API for the latest version.
import { app, net, shell } from 'electron';
import { autoUpdater } from 'electron-updater';
import { CHECK_EVERY_MS, compareVersions, DismissedUpdate, FIRST_CHECK_DELAY_MS, parseLatestRelease, RELEASES_API, updateMode, type UpdateMode } from './updates.ts';

/** What the bar offers: a downloaded update to restart into, or a new version to go and get. */
export interface UpdateOffer {
  readonly kind: 'ready' | 'available';
  readonly version: string;
}

/** `act` = restart now / open the release page; `later` = install on quit / not now for this version. */
export type UpdateChoice = 'act' | 'later';

/**
 * LENTA_UPDATE_AS_VERSION=0.0.1 makes a build from source check as if it were that version
 * (notify mode), to try the bar without packaging.
 */
const TEST_VERSION = process.env['LENTA_UPDATE_AS_VERSION'];

export class Updater {
  readonly #dismissed: DismissedUpdate;
  readonly #offer: (offer: UpdateOffer, answer: (choice: UpdateChoice) => void) => void;
  #mode: UpdateMode = 'off';
  #timers: ReturnType<typeof setTimeout>[] = [];
  /** The release page of the newest version found (notify mode). */
  #releaseUrl: string | undefined;
  #offered: string | undefined;

  constructor(dataDir: string, enabled: boolean, offer: (offer: UpdateOffer, answer: (choice: UpdateChoice) => void) => void) {
    this.#dismissed = new DismissedUpdate(dataDir);
    this.#offer = offer;
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true; // "later" still gets it, on the next quit
    autoUpdater.logger = null;
    autoUpdater.on('error', (error) => console.warn(`lenta: update check failed: ${String(error)}`));
    autoUpdater.on('update-downloaded', (info) => this.#show({ kind: 'ready', version: info.version }));
    this.setEnabled(enabled);
  }

  /** config.kdl's `updates { check }`, applied on save. */
  setEnabled(enabled: boolean): void {
    const packaged = app.isPackaged || TEST_VERSION !== undefined;
    const mode = TEST_VERSION !== undefined && enabled ? 'notify' : updateMode({ packaged, platform: process.platform, appImage: Boolean(process.env['APPIMAGE']), enabled });
    if (mode === this.#mode) return;
    this.#mode = mode;
    for (const timer of this.#timers) clearTimeout(timer);
    this.#timers = [];
    if (mode === 'off') return;
    this.#timers.push(setTimeout(() => void this.#check(), FIRST_CHECK_DELAY_MS));
    this.#timers.push(setInterval(() => void this.#check(), CHECK_EVERY_MS));
  }

  async #check(): Promise<void> {
    try {
      if (this.#mode === 'install') await autoUpdater.checkForUpdates();
      else if (this.#mode === 'notify') await this.#checkRelease();
    } catch (error) {
      console.warn(`lenta: update check failed: ${String(error)}`);
    }
  }

  /** Asks GitHub for the latest published release and offers it if it's newer. */
  async #checkRelease(): Promise<void> {
    const response = await net.fetch(RELEASES_API, { headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error(`${RELEASES_API}: HTTP ${response.status}`);
    const latest = parseLatestRelease(await response.json());
    const current = TEST_VERSION ?? app.getVersion();
    if (!latest || compareVersions(latest.version, current) <= 0 || !this.#dismissed.wants(latest.version)) return;
    this.#releaseUrl = latest.url;
    this.#show({ kind: 'available', version: latest.version });
  }

  #show(offer: UpdateOffer): void {
    if (this.#offered === `${offer.kind}:${offer.version}`) return; // already in the bar
    this.#offered = `${offer.kind}:${offer.version}`;
    this.#offer(offer, (choice) => {
      if (offer.kind === 'ready') {
        if (choice === 'act') autoUpdater.quitAndInstall();
        return; // later: installs on quit
      }
      // Only ever GitHub's release page (parseLatestRelease checks it).
      if (choice === 'act' && this.#releaseUrl) void shell.openExternal(this.#releaseUrl);
      this.#dismissed.dismiss(offer.version);
    });
  }
}
