import { app, BrowserWindow, Menu } from 'electron';
import path from 'node:path';
import { DEFAULT_CONFIG } from './config.ts';
import { Strip } from './strip.ts';

const BACKGROUND = '#121212';

// Hard-coded until the URL bar lands (step 3) and sessions are restored (step 6).
const DEMO_URLS = [
  'https://example.com',
  'https://en.wikipedia.org/wiki/Tiling_window_manager',
  'https://github.com/YaLTeR/niri',
  'https://duckduckgo.com',
];

function installMenu(): void {
  if (process.platform === 'darwin') {
    // Edit roles are required for Cmd+C/V/X/Z/A to work inside web content on macOS.
    Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]));
  } else {
    // No menu at all: with autoHideMenuBar, pressing Alt (our Mod) would still toggle it.
    Menu.setApplicationMenu(null);
  }
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 480,
    minHeight: 320,
    backgroundColor: BACKGROUND,
    title: 'niri-browser',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  win.setMenuBarVisibility(false);
  void win.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  const strip = new Strip(win, DEFAULT_CONFIG);
  for (const url of DEMO_URLS) strip.openTab(url);
  return win;
}

app.whenReady().then(() => {
  installMenu();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

// Single-window browser: closing the window quits, on macOS too.
app.on('window-all-closed', () => app.quit());
