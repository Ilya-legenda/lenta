import { app, BrowserWindow, crashReporter, ipcMain, Menu, session, type WebContents } from 'electron';
import { mkdirSync, readFileSync, renameSync, watch, writeFileSync } from 'node:fs';
import path from 'node:path';
import { IPC } from '../shared/constants.ts';
import { Adblock } from './adblock.ts';
import { AdblockSites } from './adblock-sites.ts';
import type { Config } from './config.ts';
import { cheatSheet } from './binds.ts';
import { loadConfig, readConfigFile, reloadErrorMessage } from './config-file.ts';
import { DEMO, runDemo, useDemoProfile } from './demo.ts';
import { Bookmarks } from './bookmarks.ts';
import { History } from './history.ts';
import { BINDINGS } from './keybindings.ts';
import { appendBinds, missingNewBinds, OfferedBinds } from './new-binds.ts';
import { Updater } from './updater.ts';
import { Downloads } from './downloads.ts';
import { carryOverLegacyFiles, LEGACY_APP_NAME } from './legacy.ts';
import { canPrompt, classifyCheck, classifyRequest, describeDenial, originOf, queryNameToKey, reportedState, type SiteKey } from './permissions.ts';
import { NEW_TAB_URL } from './pages.ts';
import { loadSession, SessionWriter } from './session.ts';
import { SitePermissions } from './site-permissions.ts';
import { chromeUserAgent } from './user-agent.ts';
import { Strip } from './strip.ts';

const BACKGROUND = '#121212';

// Lets tests and experiments run against a throwaway profile instead of the real session.
const userDataOverride = process.env['LENTA_USER_DATA'];
if (userDataOverride) app.setPath('userData', userDataOverride);
// Demo mode (LENTA_DEMO=1, for recording docs/demo.gif) always runs on a throwaway profile.
else if (DEMO) useDemoProfile();

// Crash reports stay on this machine (never uploaded), next to the config: if lenta crashes,
// a minidump lands in <userData>/Crashpad to look at. Started as early as possible.
app.setPath('crashDumps', path.join(app.getPath('userData'), 'Crashpad'));
crashReporter.start({ uploadToServer: false });

// Chromium logs routine network noise (e.g. TLS handshakes aborted by sites or proxies) as
// ERROR on stderr. Keep only fatal ones; our own warnings go through console and still show.
app.commandLine.appendSwitch('log-level', '3');

// Look like regular Chrome to sites: drop the "Electron/x" and "lenta/x" UA tokens.
app.userAgentFallback = chromeUserAgent(app.userAgentFallback, app.getName());

// One lenta per profile: a second instance would race the first over session.json,
// permissions.json and config.kdl and overwrite its tabs. A second launch brings the running
// window forward and quits. (The lock is per userData folder, so LENTA_USER_DATA profiles don't
// collide.)
const isPrimaryInstance = app.requestSingleInstanceLock();
if (!isPrimaryInstance) {
  console.warn('lenta: already running with this profile; switching to that window');
  app.quit();
} else {
  app.on('second-instance', () => {
    const win = BrowserWindow.getAllWindows()[0];
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });
}

function installMenu(): void {
  if (process.platform === 'darwin') {
    // Edit roles are required for Cmd+C/V/X/Z/A to work inside web content on macOS.
    Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]));
  } else {
    // No menu at all: with autoHideMenuBar, pressing Alt (our Mod) would still toggle it.
    Menu.setApplicationMenu(null);
  }
}

/** Asks the user about `keys` for `origin` in the tab showing `contents`; resolves to granted or not. */
type AskPermission = (contents: WebContents, origin: string, keys: readonly SiteKey[]) => Promise<boolean>;

/**
 * Web permissions for every tab (they all use the default session): a few are always granted,
 * dangerous ones always denied, the rest come from remembered per-site decisions or `ask`.
 */
function installPermissionPolicy(sites: SitePermissions, ask: AskPermission): void {
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((contents, permission, callback, details) => {
    // For openExternal, Electron hands the link to the OS once granted.
    const externalURL = 'externalURL' in details ? details.externalURL : undefined;
    const mediaTypes = 'mediaTypes' in details ? details.mediaTypes : undefined;
    const deny = (): void => {
      console.warn(describeDenial(permission, details.requestingUrl, externalURL));
      callback(false);
    };
    const verdict = classifyRequest(permission, { externalURL, ...(mediaTypes ? { mediaTypes } : {}) });
    if (verdict.kind === 'allow') return callback(true);
    const origin = originOf(details.requestingUrl);
    if (verdict.kind === 'deny' || origin === undefined) return deny();
    const remembered = sites.resolve(origin, verdict.keys);
    if (remembered === 'allow') return callback(true);
    if (remembered === 'block') return deny();
    ask(contents, origin, verdict.keys).then(
      (granted) => (granted ? callback(true) : deny()),
      () => deny(),
    );
  });
  // Checks (permissions.query, notifications, device labels) never prompt: remembered decisions only.
  ses.setPermissionCheckHandler((_contents, permission, requestingOrigin, details) => {
    const key = classifyCheck(permission, 'mediaType' in details ? details.mediaType : undefined);
    if (key === 'allow' || key === 'deny') return key === 'allow';
    const origin = originOf(requestingOrigin);
    return origin !== undefined && sites.get(origin, key) === 'allow';
  });
  // Tab preloads ask how a permission should read; the site is taken from the sending frame,
  // never from the page. Undecided reads as "prompt" instead of Electron's yes/no "denied".
  ipcMain.on(IPC.permissionState, (event, name: unknown) => {
    const url = event.senderFrame?.url ?? '';
    const key = typeof name === 'string' ? queryNameToKey(name) : undefined;
    const origin = originOf(url);
    event.returnValue = key && origin && canPrompt(url) ? reportedState(sites.get(origin, key)) : 'native';
  });
  // WebHID / WebUSB / Web Serial device access.
  ses.setDevicePermissionHandler(() => false);
}

/**
 * Calls `onChange` (debounced) whenever `file` is saved. Watches the folder, not the file: many
 * editors save by writing a new file and renaming it over the old one.
 */
function watchFile(file: string, onChange: () => void): void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    watch(path.dirname(file), (_event, name) => {
      if (name !== path.basename(file)) return;
      clearTimeout(timer);
      timer = setTimeout(onChange, 250);
    });
  } catch (error) {
    console.warn(`lenta: can't watch ${file} for changes (${String(error)}); restart to apply edits`);
  }
}

/** The window's strip, once created: permission questions are routed to it. */
let strip: Strip | undefined;

/** What a window's strip remembers across windows and launches. */
interface Stores {
  readonly sites: SitePermissions;
  readonly adblock: Adblock;
  readonly history: History;
  readonly bookmarks: Bookmarks;
}

function createWindow(config: Config, dataDir: string, downloads: Downloads, stores: Stores): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 480,
    minHeight: 320,
    backgroundColor: BACKGROUND,
    title: 'lenta',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      // Tells the shell to hide the mouse cursor while a demo is recorded.
      additionalArguments: DEMO ? ['--lenta-demo'] : [],
    },
  });
  win.setMenuBarVisibility(false);
  void win.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  win.webContents.ipc.on(IPC.downloadReveal, (_event, id: number) => downloads.reveal(id));

  const windowStrip = new Strip(win, config, stores.sites, stores.adblock, { history: stores.history, bookmarks: stores.bookmarks });
  strip = windowStrip;
  if (DEMO) runDemo(win, windowStrip, config);
  else {
    const session = loadSession(dataDir);
    if (session) windowStrip.restore(session);
    else windowStrip.openTab();
  }

  const writer = new SessionWriter(dataDir);
  windowStrip.onSessionChange = () => writer.schedule(() => windowStrip.toSession());
  // 'close' fires while the tabs still exist: save the final state synchronously.
  win.on('close', () => {
    writer.schedule(() => windowStrip.toSession());
    writer.flush();
    stores.history.flush();
  });
  return win;
}

app.whenReady().then(() => {
  if (!isPrimaryInstance) return;
  const dataDir = app.getPath('userData');
  mkdirSync(dataDir, { recursive: true });
  // Never for demo mode: its throwaway profile must not read the user's real data.
  if (!userDataOverride && !DEMO) {
    const copied = carryOverLegacyFiles(path.join(app.getPath('appData'), LEGACY_APP_NAME), dataDir);
    if (copied.length > 0) console.warn(`lenta: carried over ${copied.join(', ')} from the old "${LEGACY_APP_NAME}" folder`);
  }
  const loaded = loadConfig(dataDir);
  let config = loaded.config;
  for (const warning of loaded.warnings) console.warn(`lenta config: ${warning}`);

  const sitePermissions = new SitePermissions(dataDir);
  installPermissionPolicy(sitePermissions, (contents, origin, keys) => strip?.askPermission(contents, origin, keys) ?? Promise.resolve(false));
  installMenu();
  // Before the first window, so its tabs are filtered from the first request.
  const adblock = new Adblock(session.defaultSession, dataDir, new AdblockSites(dataDir), config.adblock);
  const downloads = new Downloads(
    session.defaultSession,
    () => app.getPath('downloads'),
    (info) => BrowserWindow.getAllWindows()[0]?.webContents.send(IPC.download, info),
  );
  const stores: Stores = { sites: sitePermissions, adblock, history: new History(dataDir, config.historyKeepDays), bookmarks: new Bookmarks(dataDir) };
  createWindow(config, dataDir, downloads, stores);

  // The new-tab page's preload fills its cheat sheet from the bindings in effect. Only that page
  // (identified by the sending frame's URL) gets an answer.
  ipcMain.on(IPC.cheatSheet, (event) => {
    event.returnValue = event.senderFrame?.url === NEW_TAB_URL ? cheatSheet(config.binds, config.mod, process.platform) : [];
  });

  // A config.kdl with its own binds (which replace the built-in ones) doesn't get keys added in
  // later versions: offer them once, and add them only if the user says so.
  const offered = new OfferedBinds(dataDir);
  const missing = config.binds === BINDINGS ? undefined : missingNewBinds(config.binds, config.mod, process.platform, offered.keys);
  if (missing && missing.binds.length > 0) {
    strip?.offerNewBinds(missing.summary, (add) => {
      offered.add(missing.keys);
      if (!add) return;
      try {
        const text = appendBinds(readFileSync(loaded.file, 'utf8'), missing.binds, `Added by lenta ${app.getVersion()}: ${missing.names}`);
        writeFileSync(`${loaded.file}.tmp`, text);
        renameSync(`${loaded.file}.tmp`, loaded.file); // the watcher below applies it
      } catch (error) {
        console.warn(`lenta: could not add the new keys to ${loaded.file}: ${String(error)}`);
      }
    });
  }

  // New versions, offered in the bar (never from source or in demo mode; see updater.ts).
  const updater = DEMO
    ? undefined
    : new Updater(dataDir, config.updatesCheck, (offer, answer) => strip?.offerUpdate(offer.version, offer.kind === 'ready', (act) => answer(act ? 'act' : 'later')));

  // Live reload, like niri: a valid save applies at once; a broken one keeps the current config
  // and says why in the bar.
  watchFile(loaded.file, () => {
    const result = readConfigFile(loaded.file);
    for (const warning of result.warnings) console.warn(`lenta config: ${warning}`);
    if (result.errors.length > 0) {
      strip?.showConfigError(reloadErrorMessage(result.errors[0]!));
      return;
    }
    config = result.config;
    adblock.setEnabled(config.adblock);
    stores.history.setKeepDays(config.historyKeepDays);
    updater?.setEnabled(config.updatesCheck);
    strip?.applyConfig(config);
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow(config, dataDir, downloads, stores);
  });
});

// Single-window browser: closing the window quits, on macOS too.
app.on('window-all-closed', () => app.quit());
