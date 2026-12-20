// The built-in ad and tracker blocker: @ghostery/adblocker-electron's engine, wired into the
// tabs' session by lenta itself (instead of enableBlockingInSession) so that it can skip sign-in
// flows, lenta's own pages and sites the user switched it off for, and count what it blocked.
import { ipcMain, net, utilityProcess, type IpcMainInvokeEvent, type Session, type WebContents } from 'electron';
import { adsAndTrackingLists, ElectronBlocker, fetchLists, fetchResources } from '@ghostery/adblocker-electron';
import path from 'node:path';
import { EngineCache } from './adblock-cache.ts';
import { adblockSite, blocksOnPage, isSignInUrl } from './adblock-policy.ts';
import type { AdblockSites } from './adblock-sites.ts';
import type { AdblockStatus } from '../shared/shell-api.ts';

/** EasyList, EasyPrivacy and uBlock Origin's filters; not Peter Lowe's list (non-commercial terms). */
export const ADBLOCK_LISTS: readonly string[] = adsAndTrackingLists.filter((url) => !url.includes('/peter-lowe/'));

/** Cosmetic filtering (hiding ad slots) runs from this preload, copied from the library at build time. */
const COSMETIC_PRELOAD = path.join(__dirname, 'adblock-preload.cjs');
/** The preload's IPC channels (fixed by @ghostery/adblocker-electron-preload). */
const INJECT_CHANNEL = '@ghostery/adblocker/inject-cosmetic-filters';
const MUTATION_OBSERVER_CHANNEL = '@ghostery/adblocker/is-mutation-observer-enabled';

/** Let startup (session restore, first page loads) finish before downloading anything. */
const FIRST_REFRESH_DELAY_MS = 10_000;
/** How often to check whether the filters are due for their daily refresh (lenta may run for days). */
const CHECK_EVERY_MS = 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 60_000;
const COMPILE_TIMEOUT_MS = 120_000;

export class Adblock {
  #enabled: boolean;
  #started = false;
  readonly #sites: AdblockSites;
  readonly #cache: EngineCache<ElectronBlocker>;
  /** Requests blocked per tab (webContents id) since its page was loaded. */
  readonly #blocked = new Map<number, number>();
  /** Per tab: the page URL last looked at and whether the blocker works there (requests are hot). */
  readonly #pages = new Map<number, { readonly url: string; readonly on: boolean }>();
  /** Called after a request was blocked in a tab. */
  onBlocked: ((contents: WebContents) => void) | undefined;

  constructor(ses: Session, dir: string, sites: AdblockSites, enabled: boolean) {
    this.#enabled = enabled;
    this.#sites = sites;
    this.#cache = new EngineCache({
      dir,
      lists: ADBLOCK_LISTS,
      build: downloadAndCompile,
      load: (bytes) => ElectronBlocker.deserialize(bytes),
      now: Date.now,
      warn: (message) => console.warn(`lenta: ${message}`),
    });
    this.#install(ses);
    if (enabled) this.#start();
  }

  /** config.kdl's `adblock { enabled }`, applied on save. Pages already loaded keep what they got. */
  setEnabled(enabled: boolean): void {
    if (enabled === this.#enabled) return;
    this.#enabled = enabled;
    this.#pages.clear();
    if (enabled) this.#start();
  }

  /** What the top bar's shield shows for a tab; null where the blocker doesn't apply. */
  status(contents: WebContents): AdblockStatus | null {
    if (!this.#enabled) return null;
    const url = contents.getURL();
    const site = adblockSite(url);
    if (site === undefined || isSignInUrl(url)) return null;
    if (this.#sites.isOff(site)) return { state: 'off', site, blocked: 0 };
    return { state: this.#cache.engine ? 'on' : 'unavailable', site, blocked: this.#blocked.get(contents.id) ?? 0 };
  }

  /** Switches the blocker off or back on for the tab's site; false if it doesn't apply there. */
  toggleSite(contents: WebContents): boolean {
    const site = this.status(contents)?.site;
    if (site === undefined) return false;
    this.#sites.toggle(site);
    this.#pages.clear();
    return true;
  }

  /** A tab committed a new page: its count starts over. */
  pageChanged(contents: WebContents): void {
    this.#blocked.delete(contents.id);
  }

  /** A tab's contents are gone. */
  forget(contentsId: number): void {
    this.#blocked.delete(contentsId);
    this.#pages.delete(contentsId);
  }

  #start(): void {
    if (this.#started) return;
    this.#started = true;
    this.#cache.loadCached();
    const refresh = (): void => {
      if (this.#enabled) void this.#cache.refresh();
    };
    setTimeout(refresh, FIRST_REFRESH_DELAY_MS);
    setInterval(refresh, CHECK_EVERY_MS);
  }

  /** The engine to filter a tab's page with, or undefined to leave it alone. */
  #engineFor(contents: WebContents | undefined, pageUrl?: string): ElectronBlocker | undefined {
    const engine = this.#cache.engine;
    // No tab (downloads, service workers, lenta's own fetches): never filtered.
    if (!this.#enabled || !engine || !contents || contents.isDestroyed()) return undefined;
    if (pageUrl !== undefined) return blocksOnPage(pageUrl, (site) => this.#sites.isOff(site)) ? engine : undefined;
    const url = contents.getURL();
    let page = this.#pages.get(contents.id);
    if (page?.url !== url) {
      page = { url, on: blocksOnPage(url, (site) => this.#sites.isOff(site)) };
      this.#pages.set(contents.id, page);
    }
    return page.on ? engine : undefined;
  }

  #count(contents: WebContents): void {
    this.#blocked.set(contents.id, (this.#blocked.get(contents.id) ?? 0) + 1);
    this.onBlocked?.(contents);
  }

  #install(ses: Session): void {
    ses.webRequest.onBeforeRequest((details, callback) => {
      // Page loads themselves are never blocked: that also covers downloads started from a link.
      if (details.resourceType === 'mainFrame' || isSignInUrl(details.url)) return callback({});
      const engine = this.#engineFor(details.webContents);
      if (!engine) return callback({});
      engine.onBeforeRequest(details, (response) => {
        if (response.cancel || response.redirectURL) this.#count(details.webContents!);
        callback(response);
      });
    });
    // Filters may tighten a page's Content-Security-Policy. A main frame's response arrives before
    // the tab shows its URL, so that page is judged by the URL being loaded.
    ses.webRequest.onHeadersReceived((details, callback) => {
      if (details.resourceType !== 'mainFrame' && details.resourceType !== 'subFrame') return callback({});
      const engine = this.#engineFor(details.webContents, details.resourceType === 'mainFrame' ? details.url : undefined);
      if (!engine) return callback({});
      engine.onHeadersReceived(details, callback);
    });
    // Cosmetic filtering: the preload runs in every page (lenta's own too) and asks here what to
    // hide; the page is judged by the tab's URL, not by what the page claims.
    ses.registerPreloadScript({ type: 'frame', filePath: COSMETIC_PRELOAD });
    ipcMain.handle(INJECT_CHANNEL, (event: IpcMainInvokeEvent, url: string, msg: unknown) => {
      const engine = this.#engineFor(event.sender);
      return engine?.onInjectCosmeticFilters(event, url, msg as Parameters<ElectronBlocker['onInjectCosmeticFilters']>[2]);
    });
    ipcMain.handle(MUTATION_OBSERVER_CHANNEL, (event: IpcMainInvokeEvent) => this.#engineFor(event.sender)?.config.enableMutationObserver ?? false);
  }
}

/** Downloads the lists (through Chromium's network stack, so system proxies apply) and compiles them. */
async function downloadAndCompile(): Promise<Uint8Array> {
  const fetchOk = async (input: RequestInfo | URL): Promise<Response> => {
    const url = String(input instanceof Request ? input.url : input);
    const response = await net.fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
    return response;
  };
  const [lists, resources] = await Promise.all([fetchLists(fetchOk, [...ADBLOCK_LISTS]), fetchResources(fetchOk)]);
  return compile(lists, resources);
}

/** Parses the lists in a utility process (see adblock-compile.ts); resolves to the serialized engine. */
function compile(lists: string[], resources: string): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const child = utilityProcess.fork(path.join(__dirname, 'adblock-compile.cjs'), [], { serviceName: 'lenta ad blocker' });
    const timer = setTimeout(() => {
      reject(new Error(`compiling the filter lists took over ${COMPILE_TIMEOUT_MS / 1000} s`));
      child.kill();
    }, COMPILE_TIMEOUT_MS);
    child.once('message', (bytes: Uint8Array) => {
      clearTimeout(timer);
      resolve(new Uint8Array(bytes));
      child.kill();
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`the filter compiler exited (code ${code})`));
    });
    child.postMessage({ lists, resources });
  });
}
