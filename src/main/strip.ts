import { screen, WebContentsView, type BrowserWindow, type Rectangle, type WebContents } from 'electron';
import * as layout from '../core/layout/index.ts';
import type { Layout, LayoutState, TabId } from '../core/layout/index.ts';
import { IPC, TOPBAR_HEIGHT } from '../shared/constants.ts';
import type { ScreenRect } from '../shared/shell-api.ts';
import { Animator } from './animator.ts';
import type { Config } from './config.ts';
import { matchAction, type Action } from './keybindings.ts';

interface Tab {
  readonly id: TabId;
  readonly view: WebContentsView;
  /** Last bounds passed to setBounds, to skip no-op calls. */
  bounds: Rectangle | undefined;
  visible: boolean;
}

/**
 * Owns the layout state and the tab views of one window: applies engine operations, animates
 * the view offset, positions/shows/hides views and keeps the shell's focus ring in sync.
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

  constructor(win: BrowserWindow, config: Config) {
    this.#win = win;
    this.#config = config;
    this.#animator = new Animator({
      initial: 0,
      durationMs: config.animationMs,
      frameIntervalMs: () => 1000 / (screen.getDisplayMatching(win.getBounds()).displayFrequency || 60),
      onFrame: (offset) => this.#applyFrame(offset),
    });

    this.attachKeybindings(win.webContents);
    win.webContents.on('did-finish-load', () => this.#sendRing(this.#lastRing, true));
    win.on('resize', () => this.#relayout(false));
    win.on('closed', () => this.#dispose());
  }

  openTab(url: string): TabId {
    const id = `tab-${this.#nextId++}`;
    const view = new WebContentsView({
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: true },
    });
    // Popups become tabs in step 3; until then, never spawn native windows.
    view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    // Only a user click moves layout focus; page-initiated focus (autofocus fields) must not.
    view.webContents.on('input-event', (_event, input) => {
      if (input.type === 'mouseDown') this.#onTabClicked(id);
    });
    // ...and must not steal keyboard focus from the focused tab either. Deferred so a click's
    // mouseDown (which updates layout focus) is processed first.
    view.webContents.on('focus', () => {
      setTimeout(() => {
        if (layout.focusedTabId(this.#state) !== id) this.#focusWebContents();
      }, 0);
    });
    this.attachKeybindings(view.webContents);
    this.#win.contentView.addChildView(view);
    this.#tabs.set(id, { id, view, bounds: undefined, visible: true });

    this.#state = layout.addTab(this.#state, id);
    this.#relayout(true);
    this.#focusWebContents();
    void view.webContents.loadURL(url);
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
    switch (action) {
      case 'focus-column-left':
        this.#apply(layout.focusLeft);
        return true;
      case 'focus-column-right':
        this.#apply(layout.focusRight);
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
  }

  #applyFrame(offset: number): void {
    const { width: viewportW } = this.#viewport();
    const visibleColumns = this.#visibleColumns(offset, viewportW);
    let ring: ScreenRect | null = null;

    for (const rect of this.#layout.tabs) {
      const tab = this.#tabs.get(rect.tabId);
      if (!tab) continue;
      const visible = visibleColumns.has(rect.column);
      if (visible !== tab.visible) {
        tab.visible = visible;
        tab.view.setVisible(visible);
      }
      const bounds = { x: Math.round(rect.x - offset), y: rect.y + TOPBAR_HEIGHT, width: rect.width, height: rect.height };
      if (rect.focused) ring = bounds;
      if (visible && !sameRect(bounds, tab.bounds)) {
        tab.view.setBounds(bounds);
        tab.bounds = bounds;
      }
    }

    this.#sendRing(ring);
  }

  /** Columns intersecting the viewport, plus one neighbour on each side (pre-warmed). */
  #visibleColumns(offset: number, viewportW: number): Set<number> {
    const visible = new Set<number>();
    this.#layout.columns.forEach((column, index) => {
      if (column.x + column.width > offset && column.x < offset + viewportW) {
        visible.add(index - 1).add(index).add(index + 1);
      }
    });
    return visible;
  }

  #sendRing(ring: ScreenRect | null, force = false): void {
    if (!force && sameRect(ring, this.#lastRing)) return;
    this.#lastRing = ring;
    if (!this.#win.webContents.isDestroyed()) this.#win.webContents.send(IPC.focusRing, ring);
  }

  #focusWebContents(): void {
    const id = layout.focusedTabId(this.#state);
    const tab = id === undefined ? undefined : this.#tabs.get(id);
    tab?.view.webContents.focus();
  }

  #dispose(): void {
    this.#animator.dispose();
    // WebContentsView contents are not destroyed with the window.
    for (const tab of this.#tabs.values()) {
      if (!tab.view.webContents.isDestroyed()) tab.view.webContents.close();
    }
    this.#tabs.clear();
  }
}

function sameRect(a: ScreenRect | null | undefined, b: ScreenRect | null | undefined): boolean {
  if (!a || !b) return a === b;
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}
