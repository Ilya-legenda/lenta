import { app, BrowserWindow, ipcMain, Menu, session, type WebContents } from 'electron';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { IPC } from '../shared/constants.ts';
import { loadConfig, type Config } from './config.ts';
import { Downloads } from './downloads.ts';
import { carryOverLegacyFiles, LEGACY_APP_NAME } from './legacy.ts';
import { canPrompt, classifyCheck, classifyRequest, describeDenial, originOf, queryNameToKey, reportedState, type SiteKey } from './permissions.ts';
import { loadSession, SessionWriter } from './session.ts';
import { SitePermissions } from './site-permissions.ts';
import { chromeUserAgent, firefoxUserAgent, withoutClientHints } from './user-agent.ts';
import { Strip } from './strip.ts';

const BACKGROUND = '#121212';

// Lets tests and experiments run against a throwaway profile instead of the real session.
const userDataOverride = process.env['LENTA_USER_DATA'];
if (userDataOverride) app.setPath('userData', userDataOverride);

// Chromium logs routine network noise (e.g. TLS handshakes aborted by sites or proxies) as
// ERROR on stderr. Keep only fatal ones; our own warnings go through console and still show.
app.commandLine.appendSwitch('log-level', '3');

// Look like regular Chrome to sites: drop the "Electron/x" and "lenta/x" UA tokens.
app.userAgentFallback = chromeUserAgent(app.userAgentFallback, app.getName());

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
 * Google's sign-in pages refuse embedded browsers. There only, requests go out as Firefox, with
 * no Client Hints giving Chromium away (the tab's own navigator UA is switched in Strip).
 */
function installGoogleSignInCompat(): void {
  const firefox = firefoxUserAgent(process.platform);
  session.defaultSession.webRequest.onBeforeSendHeaders({ urls: ['https://accounts.google.com/*'] }, (details, callback) => {
    callback({ requestHeaders: { ...withoutClientHints(details.requestHeaders), 'User-Agent': firefox } });
  });
}

/** The window's strip, once created: permission questions are routed to it. */
let strip: Strip | undefined;

function createWindow(config: Config, dataDir: string, downloads: Downloads, sites: SitePermissions): BrowserWindow {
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
    },
  });
  win.setMenuBarVisibility(false);
  void win.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  win.webContents.ipc.on(IPC.downloadReveal, (_event, id: number) => downloads.reveal(id));

  const windowStrip = new Strip(win, config, sites);
  strip = windowStrip;
  const session = loadSession(dataDir);
  if (session) windowStrip.restore(session);
  else windowStrip.openTab();

  const writer = new SessionWriter(dataDir);
  windowStrip.onSessionChange = () => writer.schedule(() => windowStrip.toSession());
  // 'close' fires while the tabs still exist: save the final state synchronously.
  win.on('close', () => {
    writer.schedule(() => windowStrip.toSession());
    writer.flush();
  });
  return win;
}

app.whenReady().then(() => {
  const dataDir = app.getPath('userData');
  mkdirSync(dataDir, { recursive: true });
  if (!userDataOverride) {
    const copied = carryOverLegacyFiles(path.join(app.getPath('appData'), LEGACY_APP_NAME), dataDir);
    if (copied.length > 0) console.warn(`lenta: carried over ${copied.join(', ')} from the old "${LEGACY_APP_NAME}" folder`);
  }
  const { config, warnings } = loadConfig(dataDir);
  for (const warning of warnings) console.warn(`lenta config: ${warning}`);

  const sitePermissions = new SitePermissions(dataDir);
  installGoogleSignInCompat();
  installPermissionPolicy(sitePermissions, (contents, origin, keys) => strip?.askPermission(contents, origin, keys) ?? Promise.resolve(false));
  installMenu();
  const downloads = new Downloads(
    session.defaultSession,
    () => app.getPath('downloads'),
    (info) => BrowserWindow.getAllWindows()[0]?.webContents.send(IPC.download, info),
  );
  createWindow(config, dataDir, downloads, sitePermissions);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow(config, dataDir, downloads, sitePermissions);
  });
});

// Single-window browser: closing the window quits, on macOS too.
app.on('window-all-closed', () => app.quit());
