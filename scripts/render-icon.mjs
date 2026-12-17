// Renders build/icon.svg to build/icon.png (1024×1024, transparent) with Electron itself, so no
// image tooling is needed. electron-builder derives .icns/.ico from the PNG. Run: npm run icon
import { app, BrowserWindow } from 'electron';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const SIZE = 1024;
const buildDir = path.join(import.meta.dirname, '..', 'build');

app.disableHardwareAcceleration(); // offscreen software rendering: deterministic, works headless
setTimeout(() => {
  console.error('render-icon: timed out');
  app.exit(1);
}, 20_000);

app.whenReady().then(() => {
  const win = new BrowserWindow({
    width: SIZE,
    height: SIZE,
    show: false,
    transparent: true,
    frame: false,
    backgroundColor: '#00000000',
    webPreferences: { offscreen: true },
  });
  win.webContents.setFrameRate(5);
  let ready = false;
  win.webContents.on('paint', (_event, _dirty, image) => {
    const { width, height } = image.getSize();
    if (!ready || width < SIZE || height < SIZE) return;
    // Sanity check: transparent corner, accent-blue center. Frames before the SVG lands fail it.
    const pixel = (x, y) => [...image.toBitmap().subarray((y * width + x) * 4, (y * width + x) * 4 + 4)];
    const [, , , cornerAlpha] = pixel(4, 4);
    const [b, , r] = pixel(width / 2, Math.round(height * 0.36)); // BGRA
    if (cornerAlpha !== 0 || b < 200 || r > 160) return;
    writeFileSync(path.join(buildDir, 'icon.png'), image.resize({ width: SIZE, height: SIZE, quality: 'best' }).toPNG());
    console.log(`render-icon: wrote build/icon.png from a ${width}×${height} frame`);
    app.exit(0);
  });
  const svg = readFileSync(path.join(buildDir, 'icon.svg'), 'utf8');
  const html = `<html><body style="margin:0;background:transparent;overflow:hidden">${svg}</body></html>`;
  win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`).then(() => {
    ready = true;
    win.webContents.invalidate();
  });
});
