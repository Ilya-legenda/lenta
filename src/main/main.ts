import { app, BrowserWindow, Menu } from 'electron';
import path from 'node:path';

const BACKGROUND = '#121212';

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
