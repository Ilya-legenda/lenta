import { screen, WebContentsView, type BrowserWindow, type Rectangle, type WebContents } from 'electron';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import * as layout from '../core/layout/index.ts';
import type { Layout, LayoutState, TabId } from '../core/layout/index.ts';
import { IPC, TOPBAR_HEIGHT } from '../shared/constants.ts';
import type { OverviewPayload, OverviewTab, ScreenRect, ShellState } from '../shared/shell-api.ts';
import { Animator } from './animator.ts';
import type { Config } from './config.ts';
import { matchAction, type Action } from './keybindings.ts';
import { SnapshotStore } from './snapshots.ts';
import { resolveInput } from './url-input.ts';

const NEW_TAB_URL = pathToFileURL(path.join(__dirname, 'renderer', 'newtab.html')).href;

/** Visible tabs are re-captured this often, so the overview never shows very stale pages. */
const SNAPSHOT_INTERVAL_MS = 10_000;
/** Opening the overview waits at most this long for fresh captures of on-screen tabs. */
const OVERVIEW_CAPTURE_BUDGET_MS = 400;

/** Actions that are a single pure layout-engine operation. */
const LAYOUT_ACTIONS: Partial<Record<Action, (state: LayoutState) => LayoutState>> = {
  'focus-column-left': layout.focusLeft,
  'focus-column-right': layout.focusRight,
  'focus-tab-down': layout.focusDown,
  'focus-tab-up': layout.focusUp,
  'move-column-left': layout.moveColumnLeft,
  'move-column-right': layout.moveColumnRight,
  'consume-into-column': layout.consumeIntoColumn,
  'expel-from-column': layout.expelFromColumn,
  'cycle-width': layout.cycleWidth,
  'toggle-maximize': layout.toggleMaximize,
};

interface Tab {
  readonly id: TabId;
  readonly view: WebContentsView;
  /** Last bounds passed to setBounds, to skip no-op calls. */
  bounds: Rectangle | undefined;
  visible: boolean;
}

/**
 * Owns the layout state and the tab views of one window: applies engine operations, animates
 * the view offset, positions/shows/hides views, snapshots tabs for the overview and keeps the
 * shell (focus ring, URL bar, minimap, overview) in sync.
 */
export class Strip {
  readonly #win: BrowserWindow;
  readonly #config: Config;
  readonly #tabs = new Map<TabId, Tab>();
  readonly #animator: Animator;
  #state: LayoutState = layout.createLayout();
  #layout: Layout = layout.computeLayout(this.#state, 0, 0, 0);
  #nextId = 1;
  #lastRing: ScreenRect | null = null;
  #lastShellState = '';
  readonly #snapshots = new SnapshotStore();
  /** Tabs whose column intersects the viewport (not counting pre-warmed neighbours). */
  #inViewport = new Set<TabId>();
  readonly #snapshotTimer: ReturnType<typeof setInterval>;
  /** While true, every view is hidden and the shell draws the overview from snapshots. */
  #overview = false;

  constructor(win: BrowserWindow, config: Config) {
    this.#win = win;
    this.#config = config;
    this.#animator = new Animator({
      initial: 0,
      durationMs: config.animationMs,
      frameIntervalMs: () => 1000 / (screen.getDisplayMatching(win.getBounds()).displayFrequency || 60),
      onFrame: (offset) => this.#applyFrame(offset),
    });

    const shell = win.webContents;
    this.attachKeybindings(shell);
    shell.on('did-finish-load', () => {
      this.#sendRing(this.#lastRing, true);
      this.#pushShellState(true);
    });
    shell.ipc.on(IPC.navigate, (_event, text: string) => this.#navigate(text));
    shell.ipc.on(IPC.cancelEdit, () => this.#focusWebContents());
    shell.ipc.on(IPC.overviewPick, (_event, id: TabId) => this.#closeOverview(id));
    this.#snapshotTimer = setInterval(() => this.#captureVisible(), SNAPSHOT_INTERVAL_MS);
    win.on('resize', () => this.#relayout(false));
    win.on('closed', () => this.#dispose());
  }

  /** Opens a tab in a new column right of the focused one. Without a URL: new-tab page + URL bar. */
  openTab(url?: string): TabId {
    const id = `tab-${this.#nextId++}`;
    const view = new WebContentsView({
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: true },
    });
    const contents = view.webContents;

    // Popups and target=_blank links open as tabs, never as native windows.
    contents.setWindowOpenHandler(({ url: popupUrl }) => {
      this.openTab(popupUrl);
      return { action: 'deny' };
    });
    // Only a user click moves layout focus; page-initiated focus (autofocus fields) must not.
    contents.on('input-event', (_event, input) => {
      if (input.type === 'mouseDown') this.#onTabClicked(id);
    });
    // ...and must not steal keyboard focus from the focused tab either. Deferred so a click's
    // mouseDown (which updates layout focus) is processed first.
    contents.on('focus', () => {
      setTimeout(() => {
        if (layout.focusedTabId(this.#state) !== id) this.#focusWebContents();
      }, 0);
    });
    const pushShellState = (): void => this.#pushShellState();
    contents.on('did-navigate', pushShellState);
    contents.on('did-navigate-in-page', pushShellState);
    contents.on('did-start-loading', pushShellState);
    contents.on('did-stop-loading', () => {
      pushShellState();
      // First good snapshot for tabs that loaded while merely pre-warmed (or before scrolling away).
      if (this.#tabs.get(id)?.visible && !this.#overview) void this.#capture(id);
    });
    contents.on('page-title-updated', pushShellState);
    // Covers contents closed by the page itself (window.close()) or crashing for good.
    contents.on('destroyed', () => this.#removeTab(id));
    this.attachKeybindings(contents);

    this.#win.contentView.addChildView(view);
    this.#tabs.set(id, { id, view, bounds: undefined, visible: true });
    this.#state = layout.addTab(this.#state, id);
    this.#relayout(true);
    this.#focusWebContents();
    load(contents, url ?? NEW_TAB_URL);
    if (url === undefined) this.#focusUrlField();
    return id;
  }

  /** Routes Mod-bindings pressed in `contents` (a tab or the shell) to `dispatch`. */
  attachKeybindings(contents: WebContents): void {
    contents.on('before-input-event', (event, input) => {
      const action = matchAction(input, this.#config.mod);
      if (action && this.dispatch(action)) event.preventDefault();
    });
  }

  /** Runs `action`; returns false for actions not implemented yet so the key passes through. */
  dispatch(action: Action): boolean {
    if (action === 'toggle-overview') {
      if (this.#overview) this.#win.webContents.send(IPC.overviewClose);
      else void this.#openOverview();
      return true;
    }
    // The overview owns selection while open; swallow everything else so state can't diverge.
    if (this.#overview) return true;
    const op = LAYOUT_ACTIONS[action];
    if (op) {
      this.#apply(op);
      return true;
    }
    const contents = this.#focusedContents();
    switch (action) {
      case 'new-tab':
        this.openTab();
        return true;
      case 'close-tab': {
        const id = layout.focusedTabId(this.#state);
        if (id !== undefined) this.#removeTab(id);
        return true;
      }
      case 'edit-url':
        this.#focusUrlField();
        return true;
      case 'back':
        if (contents?.navigationHistory.canGoBack()) contents.navigationHistory.goBack();
        return true;
      case 'forward':
        if (contents?.navigationHistory.canGoForward()) contents.navigationHistory.goForward();
        return true;
      case 'reload':
        contents?.reload();
        return true;
      default:
        return false;
    }
  }

  #apply(op: (state: LayoutState) => LayoutState): void {
    const next = op(this.#state);
    if (next === this.#state) return;
    const focusChanged = layout.focusedTabId(next) !== layout.focusedTabId(this.#state);
    this.#state = next;
    this.#relayout(true);
    if (focusChanged) this.#focusWebContents();
  }

  /** A click inside a tab makes it the layout's focused tab (scrolling it fully into view). */
  #onTabClicked(id: TabId): void {
    if (layout.focusedTabId(this.#state) === id) return;
    this.#state = layout.focusTab(this.#state, id);
    this.#relayout(true);
  }

  /** Closes a tab's view (if still open) and drops it from the layout. Never leaves the strip empty. */
  #removeTab(id: TabId): void {
    const tab = this.#tabs.get(id);
    if (!tab) return;
    this.#tabs.delete(id);
    this.#snapshots.delete(id);
    this.#inViewport.delete(id);
    if (!this.#win.isDestroyed()) this.#win.contentView.removeChildView(tab.view);
    if (!tab.view.webContents.isDestroyed()) tab.view.webContents.close();

    this.#state = layout.closeTab(this.#state, id);
    if (this.#win.isDestroyed()) return;
    if (this.#tabs.size === 0) {
      this.openTab();
      return;
    }
    this.#relayout(true);
    this.#focusWebContents();
  }

  #navigate(text: string): void {
    const url = resolveInput(text, this.#config.searchUrl);
    if (url === undefined) return;
    const contents = this.#focusedContents();
    if (!contents) {
      this.openTab(url);
      return;
    }
    load(contents, url);
    this.#focusWebContents();
  }

  async #openOverview(): Promise<void> {
    if (this.#overview || this.#state.columns.length === 0) return;
    this.#overview = true;
    // Fresh shots of every still-visible tab (on screen + pre-warmed neighbours), within budget.
    const visible = [...this.#tabs.values()].filter((tab) => tab.visible).map((tab) => this.#capture(tab.id));
    await Promise.race([Promise.all(visible), delay(OVERVIEW_CAPTURE_BUDGET_MS)]);
    if (!this.#overview || this.#win.isDestroyed()) return;

    this.#applyFrame(this.#animator.value); // hides every view and the ring
    this.#win.webContents.focus();
    const { width, height } = this.#viewport();
    const tabs: Record<TabId, OverviewTab> = {};
    for (const [id, tab] of this.#tabs) {
      const contents = tab.view.webContents;
      const url = contents.isDestroyed() ? '' : contents.getURL();
      tabs[id] = {
        title: contents.isDestroyed() ? '' : contents.getTitle(),
        url: url === NEW_TAB_URL ? '' : url,
        snapshot: this.#snapshots.get(id),
      };
    }
    const payload: OverviewPayload = {
      state: this.#state,
      viewportW: width,
      viewportH: height,
      gap: this.#config.gap,
      viewOffset: this.#animator.value,
      animationMs: this.#config.animationMs,
      tabs,
    };
    this.#win.webContents.send(IPC.overviewOpen, payload);
  }

  /** The shell already animated the zoom-in onto `id`: jump there and bring live views back. */
  #closeOverview(id: TabId): void {
    if (!this.#overview) return;
    this.#overview = false;
    this.#state = layout.focusTab(this.#state, id);
    this.#relayout(false);
    this.#focusWebContents();
  }

  #captureVisible(): Promise<unknown> {
    if (this.#overview || this.#win.isDestroyed() || this.#win.isMinimized() || !this.#win.isVisible()) {
      return Promise.resolve();
    }
    return Promise.all([...this.#inViewport].map((id) => this.#capture(id)));
  }

  #capture(id: TabId): Promise<void> {
    const tab = this.#tabs.get(id);
    return tab ? this.#snapshots.capture(id, tab.view.webContents) : Promise.resolve();
  }

  #focusUrlField(): void {
    this.#win.webContents.focus();
    this.#win.webContents.send(IPC.focusUrl);
  }

  #viewport(): { width: number; height: number } {
    const { width, height } = this.#win.getContentBounds();
    return { width, height: Math.max(0, height - TOPBAR_HEIGHT) };
  }

  /** Recomputes the layout, commits the scroll target and starts (or skips) the animation. */
  #relayout(animate: boolean): void {
    const { width, height } = this.#viewport();
    this.#layout = layout.computeLayout(this.#state, width, height, this.#config.gap);
    this.#state = layout.setViewOffset(this.#state, this.#layout.scrollOffset);
    if (animate) this.#animator.animateTo(this.#layout.scrollOffset);
    else this.#animator.jumpTo(this.#layout.scrollOffset);
    // Rects may have changed even when the offset didn't (e.g. resize, insert).
    this.#applyFrame(this.#animator.value);
    this.#pushShellState();
  }

  #applyFrame(offset: number): void {
    const { width: viewportW } = this.#viewport();
    const { inViewport, visible: visibleColumns } = this.#columnsOnScreen(offset, viewportW);
    let ring: ScreenRect | null = null;
    let visibilityChanged = false;

    // Snapshot tabs leaving the viewport *before* any of them is hidden: they're still visible
    // as pre-warmed neighbours here (or at worst hidden later in this same tick).
    if (!this.#overview) {
      const now = new Set(this.#layout.tabs.filter((r) => inViewport.has(r.column)).map((r) => r.tabId));
      for (const id of this.#inViewport) if (!now.has(id)) void this.#capture(id);
      this.#inViewport = now;
    }

    for (const rect of this.#layout.tabs) {
      const tab = this.#tabs.get(rect.tabId);
      if (!tab) continue;
      const visible = !this.#overview && visibleColumns.has(rect.column);
      if (visible !== tab.visible) {
        tab.visible = visible;
        tab.view.setVisible(visible);
        visibilityChanged = true;
      }
      const bounds = { x: Math.round(rect.x - offset), y: rect.y + TOPBAR_HEIGHT, width: rect.width, height: rect.height };
      if (rect.focused && !this.#overview) ring = bounds;
      if (visible && !sameRect(bounds, tab.bounds)) {
        tab.view.setBounds(bounds);
        tab.bounds = bounds;
      }
    }

    // Toggling a view's visibility can drop keyboard focus entirely (Chromium/macOS), even for
    // an untouched focused view; hand it back to whoever had it.
    if (visibilityChanged) this.#restoreFocusSoon();
    this.#sendRing(ring);
  }

  /** If nothing in the window holds keyboard focus any more, give it to the focused tab. */
  #restoreFocusSoon(): void {
    setTimeout(() => {
      if (this.#win.isDestroyed() || !this.#win.isFocused()) return;
      if (this.#win.webContents.isFocused()) return;
      for (const tab of this.#tabs.values()) {
        if (!tab.view.webContents.isDestroyed() && tab.view.webContents.isFocused()) return;
      }
      this.#focusWebContents();
    }, 0);
  }

  /** Columns intersecting the viewport, and those plus one neighbour each side (pre-warmed). */
  #columnsOnScreen(offset: number, viewportW: number): { inViewport: Set<number>; visible: Set<number> } {
    const inViewport = new Set<number>();
    const visible = new Set<number>();
    this.#layout.columns.forEach((column, index) => {
      if (column.x + column.width > offset && column.x < offset + viewportW) {
        inViewport.add(index);
        visible.add(index - 1).add(index).add(index + 1);
      }
    });
    return { inViewport, visible };
  }

  #sendRing(ring: ScreenRect | null, force = false): void {
    if (!force && sameRect(ring, this.#lastRing)) return;
    this.#lastRing = ring;
    if (!this.#win.webContents.isDestroyed()) this.#win.webContents.send(IPC.focusRing, ring);
  }

  /** Sends URL bar + minimap state (and updates the window title) when anything changed. */
  #pushShellState(force = false): void {
    if (this.#win.isDestroyed()) return;
    const contents = this.#focusedContents();
    const url = contents?.getURL() ?? '';
    const state: ShellState = {
      url: url === NEW_TAB_URL ? '' : url,
      loading: contents?.isLoading() ?? false,
      columns: this.#state.columns.map((column, index) => ({
        tabs: column.tabs.length,
        focusedTab: column.focusedTab,
        focused: index === this.#state.focusedColumn,
      })),
    };
    const title = contents?.getTitle();
    this.#win.setTitle(title ? `${title} — niri-browser` : 'niri-browser');

    const key = JSON.stringify(state);
    if (!force && key === this.#lastShellState) return;
    this.#lastShellState = key;
    this.#win.webContents.send(IPC.state, state);
  }

  #focusedContents(): WebContents | undefined {
    const id = layout.focusedTabId(this.#state);
    const contents = id === undefined ? undefined : this.#tabs.get(id)?.view.webContents;
    return contents && !contents.isDestroyed() ? contents : undefined;
  }

  #focusWebContents(): void {
    this.#focusedContents()?.focus();
  }

  #dispose(): void {
    this.#animator.dispose();
    clearInterval(this.#snapshotTimer);
    // WebContentsView contents are not destroyed with the window. Clear first so the
    // resulting 'destroyed' events are no-ops.
    const tabs = [...this.#tabs.values()];
    this.#tabs.clear();
    for (const tab of tabs) {
      if (!tab.view.webContents.isDestroyed()) tab.view.webContents.close();
    }
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** loadURL rejects on aborted/failed navigations; Chromium already shows its error page. */
function load(contents: WebContents, url: string): void {
  contents.loadURL(url).catch(() => {});
}

function sameRect(a: ScreenRect | null | undefined, b: ScreenRect | null | undefined): boolean {
  if (!a || !b) return a === b;
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}
