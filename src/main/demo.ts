// Demo mode (LENTA_DEMO=1, off by default): a reproducible setup for recording the README demo
// with scripts/record-demo.mjs. Throwaway profile, a fixed set of tabs, a fixed window on top of
// everything, no mouse cursor, and a key overlay showing what each scripted action "pressed".
// Driven over stdin with one JSON command per line; reports on stdout as `LENTA_DEMO {json}`.
import { app, screen, WebContentsView, type BrowserWindow, type WebContents } from 'electron';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { chordLabel } from './binds.ts';
import type { Config } from './config.ts';
import type { Action } from './keybindings.ts';
import type { Strip } from './strip.ts';

export const DEMO = process.env['LENTA_DEMO'] === '1';

export const DEMO_URLS = [
  'https://github.com/YaLTeR/niri',
  'https://en.wikipedia.org/wiki/Tiling_window_manager',
  'https://doc.rust-lang.org/book/',
  'https://github.com/YaLTeR/niri/wiki',
  'https://github.com/Ilya-legenda/lenta',
];

const WINDOW = { width: 1280, height: 800 };
const OVERLAY = { width: 260, height: 72, margin: 20 };
/** Pages still loading after this long don't hold up the recording. */
const LOAD_TIMEOUT_MS = 30_000;
/** Extra settle time after loading, for images and fonts. */
const SETTLE_MS = 1_500;
/** After asking to move the mouse away, wait this long before checking where it is. */
const POINTER_GRACE_MS = 3_000;
const POINTER_TIMEOUT_MS = 60_000;

/**
 * Hidden in demo mode: Wikipedia's fundraising banners (CentralNotice, and Wikimedia
 * Deutschland's `wmde-banner` shown in some regions) would take over the second column.
 */
const WIKIPEDIA_BANNERS =
  '#siteNotice, #centralNotice, .cn-fundraising, [id^="frb-"], [class*="frb-"], #wmde-banner-app, .wmde-banner { display: none !important; }';

type Command =
  | { cmd: 'action'; action: Action }
  | { cmd: 'key'; key: string; label: string }
  | { cmd: 'type'; text: string }
  | { cmd: 'quit' };

/** Before the app is ready: never touch the user's profile. */
export function useDemoProfile(): void {
  app.setPath('userData', mkdtempSync(path.join(os.tmpdir(), 'lenta-demo-')));
}

function report(event: string, data: Record<string, unknown> = {}): void {
  process.stdout.write(`LENTA_DEMO ${JSON.stringify({ event, ...data })}\n`);
}

/** "⌥L" → "⌥ L", "⌥⇧H" → "⌥ ⇧ H": the overlay reads better with spaced symbols. */
function spaced(label: string): string {
  return label.replace(/([⌃⌥⇧⌘])/g, '$1 ').trim();
}

/** Sets up the demo in a freshly created window and starts listening for commands. */
export function runDemo(win: BrowserWindow, strip: Strip, config: Config): void {
  const display = screen.getPrimaryDisplay();
  win.setBounds({ x: display.workArea.x + 40, y: display.workArea.y + 40, ...WINDOW });
  win.setAlwaysOnTop(true, 'floating');
  win.setResizable(false);
  app.focus({ steal: true });
  win.focus();

  // Pages: no cursor, and no Wikipedia fundraising banner. (The shell hides its own cursor.)
  const tidy = (contents: WebContents): void => {
    contents.on('dom-ready', () => {
      void contents.insertCSS('* { cursor: none !important; }');
      if (/(^|\.)wikipedia\.org$/.test(new URL(contents.getURL() || 'about:blank').hostname)) void contents.insertCSS(WIKIPEDIA_BANNERS);
    });
  };
  app.on('web-contents-created', (_event, contents) => {
    if (contents !== win.webContents) tidy(contents);
  });

  const overlay = new WebContentsView({ webPreferences: { sandbox: true, contextIsolation: true } });
  overlay.setBackgroundColor('#00000000');
  void overlay.webContents.loadFile(path.join(__dirname, 'renderer', 'demo-overlay.html'));
  const placeOverlay = (): void => {
    const { width, height } = win.getContentBounds();
    overlay.setBounds({ x: width - OVERLAY.width - OVERLAY.margin, y: height - OVERLAY.height - OVERLAY.margin, width: OVERLAY.width, height: OVERLAY.height });
    win.contentView.addChildView(overlay); // (re)added last = drawn above every tab view
  };
  const show = (label: string): void => {
    placeOverlay();
    void overlay.webContents.executeJavaScript(
      `(() => { const k = document.getElementById('k'); k.textContent = ${JSON.stringify(label)}; k.classList.remove('show'); void k.offsetWidth; k.classList.add('show'); })()`,
    );
  };
  const labelFor = (action: Action): string => {
    const binding = config.binds.find((b) => b.action === action && (!b.platform || (b.platform === 'mac') === (process.platform === 'darwin')));
    return binding ? spaced(chordLabel(binding, config.mod, process.platform)) : action;
  };
  const press = (contents: WebContents, key: string): void => {
    for (const type of ['keyDown', 'char', 'keyUp'] as const) contents.sendInputEvent({ type, keyCode: key });
  };

  for (const url of DEMO_URLS) strip.openTab(url);
  for (let i = 1; i < DEMO_URLS.length; i++) strip.dispatch('focus-column-left');
  placeOverlay();

  // Ready once every tab has stopped loading (or the timeout hits), plus a moment to settle.
  const started = Date.now();
  const tabs = (): WebContents[] => win.contentView.children.filter((v) => v !== overlay).map((v) => (v as WebContentsView).webContents);
  const poll = setInterval(() => {
    const loading = tabs().filter((contents) => contents.isLoading());
    const timedOut = Date.now() - started > LOAD_TIMEOUT_MS;
    if (loading.length > 0 && !timedOut) return;
    clearInterval(poll);
    if (timedOut) report('warning', { message: `still loading after ${LOAD_TIMEOUT_MS} ms: ${loading.map((c) => c.getURL()).join(', ')}` });
    setTimeout(() => void waitForPointer().then(() => {
      report('ready', { bounds: win.getBounds(), scaleFactor: display.scaleFactor, display: display.bounds });
      watchPointer();
    }), SETTLE_MS);
  }, 250);

  /** While recording: say (once) if the pointer comes back over the window; the GIF would show it. */
  function watchPointer(): void {
    const timer = setInterval(() => {
      const { x, y } = screen.getCursorScreenPoint();
      const b = win.getBounds();
      if (x < b.x || x >= b.x + b.width || y < b.y || y >= b.y + b.height) return;
      clearInterval(timer);
      report('pointer-entered', { message: 'the mouse moved over the lenta window during the recording; record again, keeping it in a screen corner' });
    }, 100);
  }

  /** The recording must not show the pointer: ask to move it away, then wait until it's off the window. */
  async function waitForPointer(): Promise<void> {
    report('pointer', { message: `move the mouse off the lenta window (e.g. to a screen corner); recording starts in ${POINTER_GRACE_MS / 1000} s` });
    await new Promise((resolve) => setTimeout(resolve, POINTER_GRACE_MS));
    const deadline = Date.now() + POINTER_TIMEOUT_MS;
    for (;;) {
      const { x, y } = screen.getCursorScreenPoint();
      const b = win.getBounds();
      const inside = x >= b.x && x < b.x + b.width && y >= b.y && y < b.y + b.height;
      if (!inside) return;
      if (Date.now() > deadline) {
        report('warning', { message: 'the mouse is still over the window; recording anyway' });
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }

  createInterface({ input: process.stdin }).on('line', (line) => {
    let command: Command;
    try {
      command = JSON.parse(line) as Command;
    } catch {
      report('error', { message: `not JSON: ${line}` });
      return;
    }
    switch (command.cmd) {
      case 'action':
        show(labelFor(command.action));
        strip.dispatch(command.action);
        break;
      case 'key': // keys handled by the shell itself: overview navigation, Enter in the URL field
        show(command.label);
        press(win.webContents, command.key);
        break;
      case 'type':
        show(command.text);
        win.webContents.insertText(command.text);
        break;
      case 'quit':
        app.exit(0);
    }
    report('done', { cmd: command.cmd });
  });
}
