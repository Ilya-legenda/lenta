import { shell as electronShell, screen, WebContentsView, type BrowserWindow, type Rectangle, type WebContents } from 'electron';
import path from 'node:path';
import * as layout from '../core/layout/index.ts';
import type { ColumnSpec, Layout, LayoutState, TabId, WorkspaceId, WorkspaceSpec, WorkspacesState } from '../core/layout/index.ts';
import { IPC, PROMPT_BAR_HEIGHT, TOPBAR_HEIGHT } from '../shared/constants.ts';
import type { Bar, NoticeChoice, OverviewPayload, OverviewTab, PageResult, PermissionChoice, ScreenRect, ShellState, SwitchTile, WorkspaceSwitchPayload } from '../shared/shell-api.ts';
import type { Adblock } from './adblock.ts';
import type { Bookmarks } from './bookmarks.ts';
import { isHistoryUrl, type History } from './history.ts';
import { Animator } from './animator.ts';
import { nearestIndex, type Config } from './config.ts';
import { discardCheckIntervalMs, shouldDiscard } from './discard.ts';
import { googleSignInBlockTarget } from './google-signin.ts';
import { CRASHED_URL, NEW_TAB_URL } from './pages.ts';
import { describeKeys, originOf, type SiteKey } from './permissions.ts';
import type { SitePermissions } from './site-permissions.ts';
import { chordLabel } from './binds.ts';
import { matchAction, workspaceNumberAction, type Action } from './keybindings.ts';
import { GESTURE_GAP_MS, WheelGestures, type WheelInput } from './wheel.ts';
import { trimHistory, type Session, type SessionColumn, type SessionTab, type SessionWorkspace, type TabHistory } from './session.ts';
import { SnapshotStore } from './snapshots.ts';
import { resolveInput } from './url-input.ts';
import { nextZoom } from './zoom.ts';


/** Closed tabs remembered for Mod+Shift+T. */
const MAX_CLOSED_TABS = 25;

/** How long a config.kdl reload error stays in the bar. */
const CONFIG_ERROR_MS = 8_000;

/** Visible tabs are re-captured this often, so the overview never shows very stale pages. */
const SNAPSHOT_INTERVAL_MS = 10_000;
/** Opening the overview waits at most this long for fresh captures of on-screen tabs. */
const OVERVIEW_CAPTURE_BUDGET_MS = 400;
/** A workspace switch waits at most this long for full-size captures of the outgoing tabs. */
const SWITCH_CAPTURE_BUDGET_MS = 150;
/** At most this many bookmarks and history pages are listed under an overview search. */
const SEARCH_RESULTS = 8;
/** A Mod+press becomes a drag once the pointer moves this far (else it was a click). */
const DRAG_THRESHOLD_PX = 5;
/** How often a drag follows the pointer. */
const DRAG_TICK_MS = 16;
/** Dragging within this distance of the window's side scrolls the strip that way, this fast per tick. */
const DRAG_EDGE_PX = 48;
const DRAG_EDGE_SPEED_PX = 14;
/** A swipe shorter than this settles on the nearest column; a longer one on the next one its way. */
const PAN_MIN_TRAVEL_PX = 8;
/** LENTA_DEBUG_WHEEL=1 logs every wheel event pages hand over and what main made of it. */
const DEBUG_WHEEL = process.env['LENTA_DEBUG_WHEEL'] === '1';
/** The shield's blocked count is pushed to the top bar at most this often. */
const ADBLOCK_COUNT_INTERVAL_MS = 250;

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

/** Actions that switch or rearrange workspaces. */
const WORKSPACE_ACTIONS: Partial<Record<Action, (state: WorkspacesState) => WorkspacesState>> = {
  'focus-workspace-down': layout.focusWorkspaceDown,
  'focus-workspace-up': layout.focusWorkspaceUp,
  'focus-tab-or-workspace-down': layout.focusTabOrWorkspaceDown,
  'focus-tab-or-workspace-up': layout.focusTabOrWorkspaceUp,
  'move-column-to-workspace-down': layout.moveColumnToWorkspaceDown,
  'move-column-to-workspace-up': layout.moveColumnToWorkspaceUp,
  'move-workspace-down': layout.moveWorkspaceDown,
  'move-workspace-up': layout.moveWorkspaceUp,
};

/** The engine operation for a workspace action (including `focus-workspace-3` and the like). */
function workspaceOp(action: Action): ((state: WorkspacesState) => WorkspacesState) | undefined {
  const target = workspaceNumberAction(action);
  if (!target) return WORKSPACE_ACTIONS[action];
  if (target.name !== undefined) {
    const name = target.name;
    return target.kind === 'focus' ? (state) => layout.focusWorkspaceByName(state, name) : (state) => layout.moveColumnToWorkspaceByName(state, name);
  }
  const index = (target.number ?? 1) - 1;
  return target.kind === 'focus' ? (state) => layout.focusWorkspace(state, index) : (state) => layout.moveColumnToWorkspace(state, index);
}

/** How a tab's view comes to life. */
interface TabInit {
  /** Restored but not loaded: stays hidden and loads the first time it becomes visible. */
  readonly lazy?: SessionTab;
  /** A popup's contents created by Chromium (keeps `window.opener`), adopted into the view. */
  readonly adopt?: WebContents;
}

const TAB_WEB_PREFERENCES = {
  sandbox: true,
  contextIsolation: true,
  nodeIntegration: false,
  backgroundThrottling: true,
  // Only corrects how undecided permissions read; exposes nothing to pages (see tab-preload.ts).
  preload: path.join(__dirname, 'tab-preload.cjs'),
};

interface Tab {
  readonly id: TabId;
  readonly view: WebContentsView;
  /** Last bounds passed to setBounds, to skip no-op calls. */
  bounds: Rectangle | undefined;
  visible: boolean;
  /** Restored but not loaded yet: loaded the first time the view becomes visible ('' = new tab). */
  pendingUrl: string | undefined;
  /** With `pendingUrl`: the back/forward list to restore instead of a plain load. */
  pendingHistory: TabHistory | undefined;
  /** Title from the saved session, shown until the page loads. */
  savedTitle: string;
  /** When the view was last hidden (for discarding); undefined while visible. */
  hiddenSince: number | undefined;
  /** Showing the crash page: the URL that crashed (shown, saved, and loaded by Mod+Shift+R). */
  crashedUrl: string | undefined;
  /** When the user last typed into the page; such tabs aren't discarded for a while. */
  lastTypedAt: number | undefined;
  /** Permission requests waiting for an answer, oldest first; shown while the tab is focused. */
  prompts: PendingPrompt[];
  /** Google refused to sign in on this page: offer to open `url` in the default browser. */
  notice: { readonly id: number; readonly url: string } | undefined;
}

interface PendingPrompt {
  readonly id: number;
  readonly origin: string;
  readonly keys: readonly SiteKey[];
  readonly resolve: (granted: boolean) => void;
}

/**
 * Owns the workspaces and the tab views of one window: applies engine operations, animates the
 * view offset, positions/shows/hides views (only the active workspace's are ever shown),
 * snapshots tabs for the overview and keeps the shell (focus ring, URL bar, minimap, overview)
 * in sync.
 */
export class Strip {
  readonly #win: BrowserWindow;
  #config: Config;
  readonly #tabs = new Map<TabId, Tab>();
  readonly #animator: Animator;
  #workspaces: WorkspacesState;
  /** Computed for the active workspace. */
  #layout: Layout;
  #nextId = 1;
  #lastRing: ScreenRect | null = null;
  #lastShellState = '';
  readonly #snapshots = new SnapshotStore();
  /** Tabs whose column intersects the viewport (not counting pre-warmed neighbours). */
  #inViewport = new Set<TabId>();
  readonly #snapshotTimer: ReturnType<typeof setInterval>;
  #discardTimer: ReturnType<typeof setInterval> | undefined;
  /** A new lenta version: offered in the bar until answered. */
  #updateOffer: { readonly id: number; readonly version: string; readonly ready: boolean; readonly answer: (act: boolean) => void } | undefined;
  /** Keys a newer lenta added that config.kdl's binds lack: offered in the bar until answered. */
  #bindsOffer: { readonly id: number; readonly summary: string; readonly answer: (add: boolean) => void } | undefined;
  /** A config.kdl that failed to reload; shown in the bar for a few seconds. */
  #configError: { readonly id: number; readonly message: string } | undefined;
  #configErrorTimer: ReturnType<typeof setTimeout> | undefined;
  /** While true, every view is hidden and the shell draws the overview from snapshots. */
  #overview = false;
  /**
   * A workspace switch the shell is animating from snapshots; every live view is hidden until
   * `timer` ends it. `toTiles` is what the shell shows at the end (the start of a chained switch).
   */
  #switch: { readonly toId: WorkspaceId; readonly toTiles: readonly SwitchTile[]; readonly timer: ReturnType<typeof setTimeout> } | undefined;
  /** A switch capturing the outgoing tabs: the live views stay exactly as they are meanwhile. */
  #switchFrom: { readonly fromId: WorkspaceId; readonly tiles: Promise<SwitchTile[]> } | undefined;
  /** Increments per switch; a newer switch supersedes an older one still capturing. */
  #switchToken = 0;
  readonly #wheel = new WheelGestures();
  /** While a swipe scrolls the strip: where the view started, where it is, and how far the fingers went. */
  #panStart: number | undefined;
  #panOffset: number | undefined;
  #panTravel = 0;
  /**
   * A tab being dragged with Mod + left button (niri's interactive move): its view follows the
   * pointer, a marker shows where it would land, and the drop moves it there.
   */
  #drag:
    | {
        readonly tabId: TabId;
        readonly contents: WebContents;
        /** Pointer and view bounds when the button went down, in window content coordinates. */
        readonly start: { readonly x: number; readonly y: number };
        readonly bounds: Rectangle;
        readonly timer: ReturnType<typeof setInterval>;
        moved: boolean;
        target: layout.DropTarget | undefined;
      }
    | undefined;
  #panTimer: ReturnType<typeof setTimeout> | undefined;
  /** Recently closed tabs, newest last: where they were and what to restore. */
  #closed: { readonly placement: layout.TabPlacement; readonly saved: SessionTab }[] = [];
  /** Tab the find bar is searching; undefined while find is closed. */
  #findTabId: TabId | undefined;
  /** Called after anything that belongs in the saved session changed (debounced by the caller). */
  onSessionChange: (() => void) | undefined;

  readonly #sites: SitePermissions;
  readonly #adblock: Adblock;
  readonly #history: History;
  readonly #bookmarks: Bookmarks;
  #adblockCountTimer: ReturnType<typeof setTimeout> | undefined;
  /** Ids for bar contents (permission prompts and notices share them). */
  #nextBarId = 1;
  /** What the bar currently shows (also decides the extra top inset). */
  #shownBarId: number | undefined;

  constructor(win: BrowserWindow, config: Config, sites: SitePermissions, adblock: Adblock, pages: { history: History; bookmarks: Bookmarks }) {
    this.#win = win;
    this.#config = config;
    this.#sites = sites;
    this.#adblock = adblock;
    this.#history = pages.history;
    this.#bookmarks = pages.bookmarks;
    // Blocked requests arrive in bursts while a page loads: update the shield at a steady pace.
    adblock.onBlocked = (contents) => {
      if (contents !== this.#focusedContents() || this.#adblockCountTimer !== undefined) return;
      this.#adblockCountTimer = setTimeout(() => {
        this.#adblockCountTimer = undefined;
        this.#pushShellState();
      }, ADBLOCK_COUNT_INTERVAL_MS);
    };
    // A fresh start begins on the top workspace (the first named one, if any), like niri.
    this.#workspaces = layout.focusWorkspace(layout.setWorkspaceNames(layout.createWorkspaces(this.#layoutOptions()), config.workspaces), 0);
    this.#layout = layout.computeLayout(this.#state, 0, 0, 0);
    this.#animator = new Animator({
      initial: 0,
      durationMs: config.animationMs,
      frameIntervalMs: () => 1000 / (screen.getDisplayMatching(win.getBounds()).displayFrequency || 60),
      onFrame: (offset) => this.#applyFrame(offset),
    });

    const shell = win.webContents;
    this.attachKeybindings(shell);
    this.#attachWheel(shell, () => true);
    shell.on('did-finish-load', () => {
      this.#sendRing(this.#lastRing, true);
      this.#pushShellState(true);
    });
    shell.ipc.on(IPC.navigate, (_event, text: string) => this.#navigate(text));
    shell.ipc.on(IPC.cancelEdit, () => this.#focusWebContents());
    shell.ipc.on(IPC.overviewPick, (_event, workspaceId: WorkspaceId, tabId: TabId | null) => this.#closeOverview(workspaceId, tabId));
    shell.ipc.on(IPC.overviewMove, (_event, tabId: unknown, workspaceId: unknown, target: unknown) => {
      if (typeof tabId === 'string' && typeof workspaceId === 'number' && isDropTarget(target)) this.#overviewMove(tabId, workspaceId, target);
    });
    shell.ipc.on(IPC.overviewCloseTab, (_event, tabId: unknown) => {
      if (typeof tabId === 'string') this.#overviewCloseTab(tabId);
    });
    shell.ipc.on(IPC.permissionDecision, (_event, id: number, choice: PermissionChoice) => this.#decide(id, choice));
    shell.ipc.on(IPC.noticeAnswer, (_event, id: number, choice: NoticeChoice) => this.#answerNotice(id, choice));
    shell.ipc.on(IPC.sitePermissionsReset, (_event, origin: string) => {
      this.#sites.forget(origin);
      this.#pushShellState();
    });
    shell.ipc.on(IPC.adblockToggle, () => this.dispatch('toggle-adblock-for-site'));
    shell.ipc.on(IPC.bookmarkToggle, () => this.dispatch('toggle-bookmark'));
    shell.ipc.handle(IPC.searchPages, (_event, query: unknown) => (typeof query === 'string' ? this.#searchPages(query) : []));
    shell.ipc.handle(IPC.completeUrl, (_event, typed: unknown) => (typeof typed === 'string' ? this.#history.complete(typed) : ''));
    shell.ipc.on(IPC.openUrl, (_event, url: unknown) => {
      if (typeof url === 'string' && isHistoryUrl(url)) this.openTab(url);
    });
    shell.ipc.on(IPC.find, (_event, text: string, forward: boolean, newSearch: boolean) => this.#find(text, forward, newSearch));
    shell.ipc.on(IPC.findStop, () => {
      this.#stopFind();
      this.#focusWebContents();
    });
    this.#snapshotTimer = setInterval(() => this.#captureVisible(), SNAPSHOT_INTERVAL_MS);
    this.#startDiscardTimer();
    win.on('resize', () => this.#relayout(false));
    // The release could land in another app: a drag doesn't outlive the window's focus.
    win.on('blur', () => this.#endDrag(false));
    win.on('closed', () => this.#dispose());
  }

  /** The active workspace's strip. */
  get #state(): LayoutState {
    return layout.activeLayout(this.#workspaces);
  }

  /** Applies a strip operation to the active workspace (no relayout). */
  #update(op: (state: LayoutState) => LayoutState): void {
    this.#workspaces = layout.updateActive(this.#workspaces, op);
  }

  /** Opens a tab in a new column right of the focused one. Without a URL: new-tab page + URL bar. */
  openTab(url?: string): TabId {
    const id = this.#newId();
    const tab = this.#createTab(id);
    this.#update((state) => layout.addTab(state, id));
    this.#relayout(true);
    this.#focusWebContents();
    load(tab.view.webContents, url ?? NEW_TAB_URL);
    if (url === undefined) this.#focusUrlField();
    return id;
  }

  /**
   * Rebuilds a saved session into an empty strip. Tabs load lazily, the first time they become
   * visible, so restoring 50 tabs only loads the few on screen.
   */
  restore(session: Session): void {
    const specs: WorkspaceSpec[] = session.workspaces.map((workspace) => ({
      focusedColumn: workspace.focusedColumn,
      ...(workspace.name !== undefined ? { name: workspace.name } : {}),
      columns: workspace.columns.map(
        (column): ColumnSpec => ({
          tabs: column.tabs.map((saved) => {
            const id = this.#newId();
            this.#createTab(id, { lazy: saved });
            return id;
          }),
          focusedTab: column.focusedTab,
          widthIndex: nearestIndex(this.#config.widthPresets, column.width),
          maximized: column.maximized,
        }),
      ),
    }));
    // Named workspaces from the config that the session doesn't have yet are added at the top.
    this.#workspaces = layout.setWorkspaceNames(layout.restoreWorkspaces(specs, session.activeWorkspace, this.#layoutOptions()), this.#config.workspaces);
    this.#relayout(false);
    this.#focusWebContents();
  }

  /** Current workspaces as a session to save (empty ones left out). */
  toSession(): Session {
    const workspaces: SessionWorkspace[] = [];
    let activeWorkspace = 0;
    this.#workspaces.workspaces.forEach(({ layout: strip, name }, index) => {
      if (strip.columns.length === 0) return;
      // An empty active workspace isn't saved: the one above it comes back as active.
      if (index <= this.#workspaces.active) activeWorkspace = workspaces.length;
      const columns: SessionColumn[] = strip.columns.map((column) => ({
        tabs: column.tabs.map((id) => {
          const tab = this.#tabs.get(id);
          return tab ? this.#savedTab(tab) : { url: '', title: '' };
        }),
        focusedTab: column.focusedTab,
        width: strip.widthPresets[column.widthIndex] ?? 0.5,
        maximized: column.maximized,
      }));
      workspaces.push({ focusedColumn: strip.focusedColumn, columns, ...(name !== undefined ? { name } : {}) });
    });
    return { version: 3, workspaces, activeWorkspace };
  }

  #newId(): TabId {
    return `tab-${this.#nextId++}`;
  }

  #layoutOptions(): layout.LayoutOptions {
    return { widthPresets: this.#config.widthPresets, defaultWidthIndex: this.#config.defaultWidthIndex };
  }

  /**
   * Opens a page-requested window as a new column. Chromium's contents are adopted as-is, so a
   * popup keeps `window.opener` (OAuth "Sign in with …" flows postMessage back through it) and
   * any POST body; a noopener link simply has no opener. Never a native window.
   */
  #adoptPopup(contents: WebContents): void {
    const id = this.#newId();
    this.#createTab(id, { adopt: contents });
    this.#update((state) => layout.addTab(state, id));
    this.#relayout(true);
    this.#focusWebContents();
  }

  /** Creates and wires a tab's view (not yet in the layout). */
  #createTab(id: TabId, init: TabInit = {}): Tab {
    const { lazy, adopt } = init;
    const view = new WebContentsView({ webPreferences: TAB_WEB_PREFERENCES, ...(adopt ? { webContents: adopt } : {}) });
    const contents = view.webContents;

    contents.setWindowOpenHandler(() => ({
      action: 'allow',
      // Columns are independent: closing the opener must not close the popup's column.
      outlivesOpener: true,
      overrideBrowserWindowOptions: { webPreferences: TAB_WEB_PREFERENCES },
      createWindow: (options) => {
        // Electron passes the popup's pre-made contents here (missing from the typings).
        const popup = (options as { webContents?: WebContents }).webContents;
        if (popup) {
          this.#adoptPopup(popup);
          return popup;
        }
        const id = this.#newId();
        const tab = this.#createTab(id);
        this.#update((state) => layout.addTab(state, id));
        this.#relayout(true);
        this.#focusWebContents();
        return tab.view.webContents;
      },
    }));
    // Only a user click moves layout focus; page-initiated focus (autofocus fields) must not.
    contents.on('input-event', (_event, input) => {
      if (input.type === 'mouseDown') this.#onTabClicked(id);
      else if (input.type === 'keyDown' || input.type === 'char') {
        const tab = this.#currentTab(id, contents);
        if (tab) tab.lastTypedAt = Date.now();
      }
    });
    // ...and must not steal keyboard focus from the focused tab either. Deferred so a click's
    // mouseDown (which updates layout focus) is processed first.
    contents.on('focus', () => {
      setTimeout(() => {
        if (layout.focusedTabId(this.#state) !== id) this.#focusWebContents();
      }, 0);
    });
    const pushShellState = (): void => this.#pushShellState();
    const pageChanged = (): void => {
      this.#pushShellState();
      this.onSessionChange?.();
    };
    contents.on('did-navigate', (_event, url) => {
      // Any real navigation (reload of the crashed URL, URL bar, back) leaves the crash state.
      const tab = this.#currentTab(id, contents);
      if (tab && url !== CRASHED_URL) tab.crashedUrl = undefined;
      // ...and a new page can't inherit the previous page's pending permission questions.
      this.#adblock.pageChanged(contents);
      if (tab) {
        this.#cancelPrompts(tab);
        this.#updateNotice(tab, url);
      }
      if (this.#config.historyEnabled) this.#history.visit(url, contents.getTitle());
      pageChanged();
    });
    // Google's sign-in is a single-page app: it reaches its block page without a full navigation.
    contents.on('did-navigate-in-page', (_event, url, isMainFrame) => {
      const tab = this.#currentTab(id, contents);
      if (tab && isMainFrame) this.#updateNotice(tab, url);
      // Single-page apps navigate without loading: those are visits too.
      if (isMainFrame && this.#config.historyEnabled) this.#history.visit(url, contents.getTitle());
      pageChanged();
    });
    contents.on('did-start-loading', pushShellState);
    contents.on('did-stop-loading', () => {
      pushShellState();
      // First good snapshot for tabs that loaded while merely pre-warmed (or before scrolling away).
      if (this.#tabs.get(id)?.visible && !this.#overview) void this.#capture(id);
    });
    contents.on('page-title-updated', (_event, title) => {
      if (this.#config.historyEnabled) this.#history.setTitle(contents.getURL(), title);
      pageChanged();
    });
    // Cmd/Ctrl + mouse wheel or trackpad: Electron only reports it; apply the same steps as the keys.
    contents.on('zoom-changed', (_event, direction) => {
      if (this.#currentTab(id, contents)) this.#zoom(contents, direction);
    });
    contents.on('found-in-page', (_event, result) => {
      if (id !== this.#findTabId || !result.finalUpdate || !this.#currentTab(id, contents)) return;
      this.#win.webContents.send(IPC.findResult, { active: result.activeMatchOrdinal, matches: result.matches });
    });
    contents.on('render-process-gone', (_event, details) => {
      const tab = this.#currentTab(id, contents);
      if (!tab || details.reason === 'clean-exit' || contents.isDestroyed()) return;
      tab.crashedUrl ??= this.#tabUrl(tab);
      load(contents, CRASHED_URL);
      this.#pushShellState();
    });
    // Covers contents closed by the page itself (window.close()) or crashing for good. Ignored
    // when the tab has moved on to new contents (discarded and replaced).
    const contentsId = contents.id;
    contents.on('destroyed', () => {
      this.#adblock.forget(contentsId);
      if (this.#currentTab(id, contents)) this.#removeTab(id);
    });
    this.attachKeybindings(contents);
    // Only a tab on screen: a hidden one can't be under the pointer, but its page could still send.
    this.#attachWheel(contents, () => this.#currentTab(id, contents)?.visible === true);
    // Mod + left button: drag the tab (see preload/drag.ts).
    contents.ipc.on(IPC.dragStart, (event, keys: unknown) => {
      event.returnValue = this.#startDrag(id, contents, keys);
    });
    contents.ipc.on(IPC.dragEnd, () => {
      if (this.#drag?.contents === contents) this.#endDrag(true);
    });
    // The mouse's back / forward side buttons (see tab-preload.ts).
    contents.ipc.on(IPC.mouseHistory, (_event, direction: unknown) => {
      if (!this.#currentTab(id, contents)) return;
      if (direction === 'back' && contents.navigationHistory.canGoBack()) contents.navigationHistory.goBack();
      else if (direction === 'forward' && contents.navigationHistory.canGoForward()) contents.navigationHistory.goForward();
    });

    this.#win.contentView.addChildView(view);
    if (lazy) view.setVisible(false);
    const tab: Tab = {
      id,
      view,
      bounds: undefined,
      visible: !lazy,
      pendingUrl: lazy?.url,
      pendingHistory: lazy?.history,
      savedTitle: lazy?.title ?? '',
      hiddenSince: undefined,
      crashedUrl: undefined,
      lastTypedAt: undefined,
      prompts: [],
      notice: undefined,
    };
    this.#tabs.set(id, tab);
    return tab;
  }

  /**
   * Remembers a tab being closed for Mod+Shift+T: its place and URL/title/history. Blank new-tab
   * pages aren't worth reopening; contents the page already destroyed can't be read any more.
   */
  #rememberClosed(tab: Tab): void {
    const index = layout.findTabWorkspace(this.#workspaces, tab.id);
    const placement = index === undefined ? undefined : layout.placementOf(this.#workspaces.workspaces[index]!.layout, tab.id);
    if (!placement || (tab.pendingUrl === undefined && tab.view.webContents.isDestroyed())) return;
    const saved = this.#savedTab(tab);
    if (saved.url === '' && !saved.history) return;
    this.#closed = [...this.#closed.slice(1 - MAX_CLOSED_TABS), { placement, saved }];
  }

  /** Brings back the most recently closed tab where it was (on the active workspace), with its history, and focuses it. */
  #reopenClosedTab(): void {
    const last = this.#closed.at(-1);
    if (!last) return;
    this.#closed = this.#closed.slice(0, -1);
    const id = this.#newId();
    this.#createTab(id, { lazy: last.saved }); // loads (with its history) as soon as it's visible
    this.#update((state) => layout.insertTab(state, id, last.placement));
    this.#relayout(true);
    this.#focusWebContents();
  }

  /** What the session (and a discard or a reopen) keeps of a tab: URL, title, back/forward. */
  #savedTab(tab: Tab): SessionTab {
    const history = this.#tabHistory(tab);
    return { url: this.#tabUrl(tab), title: this.#tabTitle(tab), ...(history ? { history } : {}) };
  }

  /** The tab's back/forward list (lenta's own pages as '' or left out), trimmed for saving. */
  #tabHistory(tab: Tab): TabHistory | undefined {
    if (tab.pendingUrl !== undefined) return tab.pendingHistory;
    const contents = tab.view.webContents;
    if (contents.isDestroyed()) return undefined;
    const all = contents.navigationHistory.getAllEntries();
    const active = contents.navigationHistory.getActiveIndex();
    const entries: { url: string; title: string }[] = [];
    let index = -1;
    all.forEach((entry, i) => {
      if (entry.url === CRASHED_URL) return;
      if (i === active) index = entries.length;
      entries.push({ url: entry.url === NEW_TAB_URL ? '' : entry.url, title: entry.title });
    });
    return index === -1 ? undefined : trimHistory(entries, index);
  }

  /** The tab, if `contents` are still its current contents (not replaced by a discard). */
  #currentTab(id: TabId, contents: WebContents): Tab | undefined {
    const tab = this.#tabs.get(id);
    return tab?.view.webContents === contents ? tab : undefined;
  }

  /**
   * URL to show and save: the pending one for unloaded tabs, the crashed one on the crash page,
   * '' for the new-tab page.
   */
  #tabUrl(tab: Tab): string {
    if (tab.pendingUrl !== undefined) return tab.pendingUrl;
    if (tab.crashedUrl !== undefined) return tab.crashedUrl;
    const contents = tab.view.webContents;
    const url = contents.isDestroyed() ? '' : contents.getURL();
    return url === NEW_TAB_URL ? '' : url;
  }

  #tabTitle(tab: Tab): string {
    const contents = tab.view.webContents;
    if (tab.pendingUrl !== undefined || contents.isDestroyed()) return tab.savedTitle;
    return contents.getTitle() || tab.savedTitle;
  }

  /** Routes Mod-bindings pressed in `contents` (a tab or the shell) to `dispatch`. */
  attachKeybindings(contents: WebContents): void {
    contents.on('before-input-event', (event, input) => {
      // Escape drops a drag where it started.
      if (this.#drag && input.type === 'keyDown' && input.code === 'Escape') {
        event.preventDefault();
        this.#endDrag(false);
        return;
      }
      const action = matchAction(input, this.#config.mod, process.platform, this.#config.binds);
      if (action && this.dispatch(action)) event.preventDefault();
    });
  }

  /**
   * Wheel gestures a page (a tab or the shell) hands over (preload/wheel.ts): with a modifier
   * held, wheel.ts decides synchronously whether they're ours (then the page doesn't scroll) and
   * what to do; plain sideways swipes the page couldn't use scroll the strip.
   */
  #attachWheel(contents: WebContents, isCurrent: () => boolean): void {
    contents.ipc.on(IPC.wheel, (event, raw: unknown) => {
      const input = parseWheelInput(raw);
      const result = input && isCurrent() ? this.#wheel.handle(input, this.#config.binds, this.#config.mod, process.platform) : { kind: 'pass' as const };
      if (DEBUG_WHEEL) console.log(`lenta wheel: ${JSON.stringify({ ...input, result })}`);
      event.returnValue = result.kind !== 'pass';
      if (result.kind === 'action') this.dispatch(result.action);
      else if (result.kind === 'pan') this.#pan(result.delta);
    });
    contents.ipc.on(IPC.wheelPan, (_event, delta: unknown) => {
      if (DEBUG_WHEEL) console.log(`lenta wheel-pan: ${JSON.stringify({ delta })}`);
      if (this.#config.swipeStrip && isCurrent() && typeof delta === 'number' && Number.isFinite(delta)) this.#pan(delta);
    });
  }

  /** Starts a drag of tab `id` if exactly Mod is held over a tab on screen; returns whether it did. */
  #startDrag(id: TabId, contents: WebContents, keys: unknown): boolean {
    if (typeof keys !== 'object' || keys === null) return false;
    const k = keys as Record<string, unknown>;
    const mod = this.#config.mod;
    const exactlyMod = k['alt'] === (mod === 'alt') && k['control'] === (mod === 'ctrl') && k['meta'] === (mod === 'meta') && k['shift'] === false;
    const tab = this.#currentTab(id, contents);
    if (!exactlyMod || !tab?.visible || !tab.bounds || this.#drag || this.#overview || this.#switch || this.#switchFrom) return false;
    if (!this.#layout.tabs.some((rect) => rect.tabId === id)) return false;
    this.#drag = {
      tabId: id,
      contents,
      start: this.#pointer(),
      bounds: tab.bounds,
      timer: setInterval(() => this.#dragTick(), DRAG_TICK_MS),
      moved: false,
      target: undefined,
    };
    return true;
  }

  /** Where the pointer is, in window content coordinates. */
  #pointer(): { x: number; y: number } {
    const cursor = screen.getCursorScreenPoint();
    const content = this.#win.getContentBounds();
    return { x: cursor.x - content.x, y: cursor.y - content.y };
  }

  /** Follows the pointer: moves the dragged view, scrolls at the window's sides, updates the marker. */
  #dragTick(): void {
    const drag = this.#drag;
    if (!drag || this.#win.isDestroyed()) return;
    const tab = this.#tabs.get(drag.tabId);
    if (!tab || tab.view.webContents !== drag.contents) {
      this.#endDrag(false);
      return;
    }
    const pointer = this.#pointer();
    const dx = pointer.x - drag.start.x;
    const dy = pointer.y - drag.start.y;
    if (!drag.moved) {
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
      drag.moved = true;
      this.#win.contentView.addChildView(tab.view); // (re)added last = drawn above the other tabs
      this.#sendRing(null);
    }
    const { width, height } = this.#viewport();
    const top = this.#topInset();
    // Near a side: scroll the strip that way, to reach columns off screen.
    const max = Math.max(0, this.#layout.stripWidth - width);
    const edge = pointer.x < DRAG_EDGE_PX ? -1 : pointer.x > width - DRAG_EDGE_PX ? 1 : 0;
    if (edge !== 0) {
      const offset = Math.min(max, Math.max(0, this.#animator.value + edge * DRAG_EDGE_SPEED_PX));
      if (offset !== this.#animator.value) this.#animator.jumpTo(offset);
    }
    const bounds = { ...drag.bounds, x: Math.round(drag.bounds.x + dx), y: Math.round(Math.max(top, drag.bounds.y + dy)) };
    tab.view.setBounds(bounds);
    tab.bounds = bounds;
    drag.target = layout.dropTarget(this.#layout, pointer.x + this.#animator.value, pointer.y - top);
    const marker = layout.dropMarker(this.#layout, drag.target, height, this.#config.gap);
    this.#win.webContents.send(IPC.dropMarker, { x: Math.round(marker.x - this.#animator.value), y: Math.round(marker.y + top), width: marker.width, height: marker.height });
  }

  /** Ends the drag: drops the tab at its target, or (cancelled, or never moved) leaves it where it was. */
  #endDrag(drop: boolean): void {
    const drag = this.#drag;
    if (!drag) return;
    clearInterval(drag.timer);
    this.#drag = undefined;
    if (this.#win.isDestroyed()) return;
    this.#win.webContents.send(IPC.dropMarker, null);
    if (!drag.contents.isDestroyed()) drag.contents.send(IPC.dragCancelled);
    if (!drag.moved) return; // a Mod+click: the press already focused the tab
    const target = drag.target;
    const offset = this.#animator.value;
    const before = this.#workspaces;
    if (drop && target) {
      this.#apply((state) => layout.updateActive(state, (strip) => layout.setViewOffset(layout.moveTab(strip, drag.tabId, target), offset)));
    }
    if (this.#workspaces === before) this.#relayout(true); // nothing moved: the view glides back
    // The dragged view's bounds were set by hand: make sure the next frame puts it in place.
    const tab = this.#tabs.get(drag.tabId);
    if (tab) tab.bounds = undefined;
    this.#applyFrame(this.#animator.value);
  }

  /** Scrolls the strip with the fingers; when the swipe ends, it settles on a column (#endPan). */
  #pan(delta: number): void {
    if (this.#overview || this.#switch || this.#switchFrom || this.#state.columns.length === 0) return;
    const max = Math.max(0, this.#layout.stripWidth - this.#viewport().width);
    this.#panStart ??= this.#animator.value;
    this.#panTravel += delta;
    this.#panOffset = Math.min(max, Math.max(0, (this.#panOffset ?? this.#animator.value) + delta));
    this.#animator.jumpTo(this.#panOffset);
    clearTimeout(this.#panTimer);
    if (this.#drag) clearInterval(this.#drag.timer);
    this.#panTimer = setTimeout(() => this.#endPan(), GESTURE_GAP_MS);
  }

  /** The swipe (and its momentum) is over: glide to the nearest column edge and focus a column there. */
  #endPan(): void {
    const offset = this.#panOffset;
    const start = this.#panStart ?? offset;
    const travelled = this.#panTravel;
    this.#panOffset = this.#panStart = undefined;
    this.#panTravel = 0;
    if (offset === undefined || start === undefined || this.#overview || this.#switch || this.#switchFrom || this.#win.isDestroyed()) return;
    // Moved on by more than a jitter: settle on the next column that way, not back where it came from.
    const direction = Math.abs(travelled) < PAN_MIN_TRAVEL_PX ? 0 : travelled > 0 ? 1 : -1;
    const snap = layout.snapView(this.#layout, offset, this.#viewport().width, this.#config.gap, direction);
    // Nowhere to scroll (everything fits, or at the end): the swipe moves focus instead, so it never does nothing.
    if (direction !== 0 && Math.abs(snap.offset - start) < 0.5) {
      const before = this.#workspaces;
      this.#apply((state) => layout.updateActive(state, direction > 0 ? layout.focusRight : layout.focusLeft));
      if (this.#workspaces === before) this.#relayout(true); // at the last column: just glide back
      return;
    }
    const before = this.#workspaces;
    this.#apply((state) => layout.updateActive(state, (strip) => layout.setViewOffset(layout.focusColumn(strip, snap.column), snap.offset)));
    if (this.#workspaces === before) this.#relayout(true); // same column and offset as before: still glide back
  }

  /** Runs `action`; returns false for actions not implemented yet so the key passes through. */
  dispatch(action: Action): boolean {
    if (action === 'toggle-overview') {
      if (this.#overview) this.#win.webContents.send(IPC.overviewClose);
      else void this.#openOverview();
      return true;
    }
    if (action === 'search-tabs') {
      if (this.#overview) this.#win.webContents.send(IPC.overviewSearch);
      else void this.#openOverview(true);
      return true;
    }
    // The overview owns selection while open; swallow everything else so state can't diverge.
    if (this.#overview) return true;
    const op = LAYOUT_ACTIONS[action];
    if (op) {
      this.#apply((state) => layout.updateActive(state, op));
      return true;
    }
    const wsOp = workspaceOp(action);
    if (wsOp) {
      this.#apply(wsOp);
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
      case 'reopen-closed-tab':
        this.#reopenClosedTab();
        return true;
      case 'edit-url':
        this.#focusUrlField();
        return true;
      case 'find': {
        const id = layout.focusedTabId(this.#state);
        if (id === undefined || !contents) return true;
        if (this.#findTabId !== undefined && this.#findTabId !== id) this.#stopFind();
        this.#findTabId = id;
        this.#win.webContents.focus();
        this.#win.webContents.send(IPC.findOpen);
        return true;
      }
      case 'zoom-in':
      case 'zoom-out':
        if (contents) this.#zoom(contents, action === 'zoom-in' ? 'in' : 'out');
        return true;
      case 'zoom-reset':
        if (contents) {
          contents.setZoomFactor(1);
          this.#pushShellState();
        }
        return true;
      case 'devtools':
        if (contents) this.#toggleDevTools(contents);
        return true;
      case 'back':
        if (contents?.navigationHistory.canGoBack()) contents.navigationHistory.goBack();
        return true;
      case 'forward':
        if (contents?.navigationHistory.canGoForward()) contents.navigationHistory.goForward();
        return true;
      case 'toggle-adblock-for-site':
        // Reloads so the page is filtered (or not) from the start, as the shield now says.
        if (contents && this.#adblock.toggleSite(contents)) {
          contents.reload();
          this.#pushShellState();
        }
        return true;
      case 'toggle-bookmark': {
        const url = contents?.getURL() ?? '';
        if (contents && isHistoryUrl(url)) {
          this.#bookmarks.toggle(url, contents.getTitle());
          this.#pushShellState();
        }
        return true;
      }
      case 'clear-history':
        this.#history.clear();
        return true;
      case 'reload': {
        const id = layout.focusedTabId(this.#state);
        const crashedUrl = id === undefined ? undefined : this.#tabs.get(id)?.crashedUrl;
        if (contents && crashedUrl !== undefined) load(contents, crashedUrl || NEW_TAB_URL);
        else contents?.reload();
        return true;
      }
      default:
        return false;
    }
  }

  /**
   * Applies an engine operation. Scrolling animates within a workspace; switching workspaces
   * jumps straight to the other workspace's own scroll position.
   */
  #apply(op: (state: WorkspacesState) => WorkspacesState): void {
    const before = this.#workspaces;
    const next = op(before);
    if (next === before) return;
    const switched = activeId(before) !== activeId(next);
    if (switched && this.#config.animationMs > 0 && !this.#win.isMinimized() && this.#win.isVisible()) {
      void this.#animateSwitch(before, next);
      return;
    }
    const focusChanged = layout.focusedTabId(layout.activeLayout(next)) !== layout.focusedTabId(this.#state);
    this.#workspaces = next;
    this.#relayout(!switched);
    if (focusChanged || switched) this.#focusWebContents();
  }

  /**
   * Switches to `next`'s active workspace with a vertical slide, like niri. Live views can't
   * slide (they'd cover the top bar), so the shell animates snapshots: full-size captures of the
   * outgoing tabs, taken while they're still on screen, and the incoming tabs' last snapshots.
   * The state changes at once; the live views of the new workspace come back when it ends.
   */
  async #animateSwitch(before: WorkspacesState, next: WorkspacesState): Promise<void> {
    const token = ++this.#switchToken;
    const toId = activeId(next);
    // What's on screen right now: a previous switch's end, outgoing tabs being captured, or live views.
    let from: { readonly fromId: WorkspaceId; readonly tiles: Promise<SwitchTile[]> };
    if (this.#switch) {
      clearTimeout(this.#switch.timer);
      from = { fromId: this.#switch.toId, tiles: Promise.resolve([...this.#switch.toTiles]) };
    } else if (this.#switchFrom) {
      from = this.#switchFrom;
    } else {
      from = { fromId: activeId(before), tiles: this.#captureScreen() };
      this.#switchFrom = from;
    }
    const indexOf = (id: WorkspaceId): number => before.workspaces.findIndex((ws) => ws.id === id);
    const fromIndex = indexOf(from.fromId) === -1 ? before.active : indexOf(from.fromId);
    const direction: 1 | -1 = indexOf(toId) >= fromIndex ? 1 : -1;

    this.#workspaces = next;
    this.#relayout(false); // views are frozen (capturing) or hidden (switching) meanwhile
    const fromTiles = await from.tiles;
    if (token !== this.#switchToken || this.#win.isDestroyed()) return; // a newer switch took over

    this.#switchFrom = undefined;
    const toTiles = this.#screenTiles();
    const incoming = new Set(this.#layout.tabs.map((rect) => rect.tabId));
    this.#switch = { toId, toTiles, timer: setTimeout(() => this.#endSwitch(token), this.#config.animationMs + 30) };
    this.#inViewport = new Set(); // the outgoing tabs were just captured, at full size
    this.#hideOtherWorkspaces(false);
    this.#applyFrame(this.#animator.value); // hides the new workspace's views too, and the ring
    const { height } = this.#viewport();
    const payload: WorkspaceSwitchPayload = {
      direction,
      durationMs: this.#config.animationMs,
      top: this.#topInset(),
      height,
      gap: this.#config.gap,
      // A column that moved along (move-column-to-workspace) is only drawn where it's going.
      from: fromTiles.filter((tile) => !incoming.has(tile.tabId)),
      to: toTiles,
    };
    this.#win.webContents.send(IPC.workspaceSwitch, payload);
    this.#focusWebContents();
  }

  /** The switch's slide is over: bring back the live views and drop the snapshots. */
  #endSwitch(token: number): void {
    if (token !== this.#switchToken || !this.#switch) return;
    clearTimeout(this.#switch.timer);
    this.#switch = undefined;
    if (this.#win.isDestroyed()) return;
    this.#applyFrame(this.#animator.value);
    this.#win.webContents.send(IPC.workspaceSwitchEnd);
    this.#focusWebContents();
  }

  /** Captures the tabs on screen at full size (within a budget); resolves to their tiles. */
  async #captureScreen(): Promise<SwitchTile[]> {
    const rects = this.#onScreenRects();
    const captures = rects.map((rect) => {
      const contents = this.#tabs.get(rect.tabId)?.view.webContents;
      return contents && this.#tabs.get(rect.tabId)?.visible ? this.#snapshots.capture(rect.tabId, contents, true) : Promise.resolve();
    });
    const offset = this.#animator.value;
    await Promise.race([Promise.all(captures), delay(SWITCH_CAPTURE_BUDGET_MS)]);
    return rects.map((rect) => this.#tile(rect, offset));
  }

  /** The active workspace's on-screen tabs as tiles, from their latest snapshots. */
  #screenTiles(): SwitchTile[] {
    const offset = this.#animator.value;
    return this.#onScreenRects().map((rect) => this.#tile(rect, offset));
  }

  /** Rects of the active workspace's tabs that intersect the viewport. */
  #onScreenRects(): layout.TabRect[] {
    const { inViewport } = this.#columnsOnScreen(this.#animator.value, this.#viewport().width);
    return this.#layout.tabs.filter((rect) => inViewport.has(rect.column));
  }

  #tile(rect: layout.TabRect, offset: number): SwitchTile {
    const tab = this.#tabs.get(rect.tabId);
    const url = tab ? this.#tabUrl(tab) : '';
    let label = (tab && this.#tabTitle(tab)) || 'New tab';
    try {
      label = new URL(url).hostname || label;
    } catch {
      // not a URL: keep the title
    }
    return { tabId: rect.tabId, x: Math.round(rect.x - offset), y: rect.y, width: rect.width, height: rect.height, snapshot: this.#snapshots.getSharp(rect.tabId), label };
  }

  /** A click inside a tab makes it the layout's focused tab (scrolling it fully into view). */
  #onTabClicked(id: TabId): void {
    if (layout.focusedTabId(this.#state) === id) return;
    this.#update((state) => layout.focusTab(state, id));
    this.#relayout(true);
  }

  /**
   * Closes a tab's view (if still open) and drops it from its workspace. A workspace left empty
   * stays while it's the active one; closing the very last tab of all opens a new one.
   */
  #removeTab(id: TabId): void {
    const tab = this.#tabs.get(id);
    if (!tab) return;
    this.#rememberClosed(tab);
    this.#cancelPrompts(tab);
    this.#tabs.delete(id);
    this.#snapshots.delete(id);
    this.#inViewport.delete(id);
    if (!this.#win.isDestroyed()) this.#win.contentView.removeChildView(tab.view);
    if (!tab.view.webContents.isDestroyed()) tab.view.webContents.close();

    this.#workspaces = layout.closeTabAnywhere(this.#workspaces, id);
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

  async #openOverview(startSearch = false): Promise<void> {
    if (this.#overview || this.#tabs.size === 0 || this.#switchFrom) return;
    if (this.#switch) this.#endSwitch(this.#switchToken);
    this.#overview = true;
    // Fresh shots of every still-visible tab (on screen + pre-warmed neighbours), within budget.
    const visible = [...this.#tabs.values()].filter((tab) => tab.visible).map((tab) => this.#capture(tab.id));
    await Promise.race([Promise.all(visible), delay(OVERVIEW_CAPTURE_BUDGET_MS)]);
    if (!this.#overview || this.#win.isDestroyed()) return;

    this.#syncBar(); // no bar over the overview
    this.#applyFrame(this.#animator.value); // hides every view and the ring
    this.#win.webContents.focus();
    this.#win.webContents.send(IPC.overviewOpen, this.#overviewPayload(startSearch));
  }

  /** Everything the shell needs to draw the overview: every workspace, with each tab's snapshot. */
  #overviewPayload(startSearch: boolean): OverviewPayload {
    const { width, height } = this.#viewport();
    const tabs: Record<TabId, OverviewTab> = {};
    for (const [id, tab] of this.#tabs) {
      tabs[id] = { title: this.#tabTitle(tab), url: this.#tabUrl(tab), snapshot: this.#snapshots.get(id) };
    }
    return {
      workspaces: this.#workspaces,
      viewportW: width,
      viewportH: height,
      gap: this.#config.gap,
      viewOffset: this.#animator.value,
      animationMs: this.#config.animationMs,
      tabs,
      startSearch,
    };
  }

  /** A tile dragged in the overview: move the tab there, and redraw the overview with it selected. */
  #overviewMove(tabId: TabId, workspaceId: WorkspaceId, target: layout.DropTarget): void {
    if (!this.#overview) return;
    const next = layout.moveTabToWorkspace(this.#workspaces, tabId, workspaceId, target);
    if (next === this.#workspaces) return;
    this.#workspaces = next;
    this.onSessionChange?.();
    this.#win.webContents.send(IPC.overviewUpdate, this.#overviewPayload(false), tabId);
  }

  /** A tile middle-clicked in the overview: close it (not the last tab of all) and redraw. */
  #overviewCloseTab(tabId: TabId): void {
    if (!this.#overview || !this.#tabs.has(tabId) || this.#tabs.size <= 1) return;
    this.#removeTab(tabId);
    this.#win.webContents.focus(); // the overview keeps the keyboard
    this.#win.webContents.send(IPC.overviewUpdate, this.#overviewPayload(false), null);
  }

  /** The shell already animated the zoom-in onto `id`: jump there and bring live views back. */
  #closeOverview(workspaceId: WorkspaceId, tabId: TabId | null): void {
    if (!this.#overview) return;
    this.#overview = false;
    // The shell already zoomed in on that workspace: switch to it without another animation.
    if (tabId !== null) this.#workspaces = layout.focusTabAnywhere(this.#workspaces, tabId);
    else {
      const index = this.#workspaces.workspaces.findIndex((ws) => ws.id === workspaceId);
      if (index !== -1) this.#workspaces = layout.focusWorkspace(this.#workspaces, index);
    }
    this.#relayout(false);
    this.#focusWebContents();
  }

  /** Unloads tabs hidden for too long (except focused or audible ones); they reload when shown. */
  #discardStale(thresholdMs: number): void {
    if (this.#overview || this.#win.isDestroyed()) return;
    const focused = layout.focusedTabId(this.#state);
    const now = Date.now();
    for (const tab of [...this.#tabs.values()]) {
      const contents = tab.view.webContents;
      const candidate = {
        hiddenSince: tab.hiddenSince,
        loaded: tab.pendingUrl === undefined && !contents.isDestroyed(),
        focused: tab.id === focused,
        audible: !contents.isDestroyed() && contents.isCurrentlyAudible(),
        lastTypedAt: tab.lastTypedAt,
      };
      // Discarding would also close the tab's DevTools window under the user's hands.
      const inspected = !contents.isDestroyed() && contents.isDevToolsOpened();
      if (!inspected && shouldDiscard(candidate, now, thresholdMs)) this.#discard(tab);
    }
  }

  /**
   * Replaces a tab's view with a fresh, unloaded one (same id, URL, title and snapshot) and
   * closes the old contents. The lazy-restore path reloads it the next time it becomes visible.
   * Back/forward history and page state are lost, as in other browsers' discarding.
   */
  #discard(tab: Tab): void {
    this.#cancelPrompts(tab);
    const lazy = this.#savedTab(tab);
    this.#createTab(tab.id, { lazy }); // replaces the map entry before the old contents die
    this.#win.contentView.removeChildView(tab.view);
    if (!tab.view.webContents.isDestroyed()) tab.view.webContents.close();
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

  /**
   * Steps page zoom. Chromium keeps zoom per site, so other tabs of the same site follow and a
   * new site starts at 100%.
   */
  #zoom(contents: WebContents, direction: 'in' | 'out'): void {
    contents.setZoomFactor(nextZoom(contents.getZoomFactor(), direction));
    this.#pushShellState();
  }

  /** DevTools open in their own window: a column (often 1/2 or 1/3 wide) is too narrow to dock them. */
  #toggleDevTools(contents: WebContents): void {
    if (contents.isDevToolsOpened()) {
      contents.closeDevTools();
      return;
    }
    let site = contents.getURL();
    try {
      site = new URL(site).host || site;
    } catch {
      // keep the raw URL
    }
    contents.openDevTools({ mode: 'detach', activate: true, title: `DevTools — ${site}` });
  }

  /** Runs a search in the find tab; empty text just clears the highlights. */
  #find(text: string, forward: boolean, newSearch: boolean): void {
    const id = this.#findTabId;
    const contents = id === undefined ? undefined : this.#tabs.get(id)?.view.webContents;
    if (!contents || contents.isDestroyed()) return;
    if (text === '') {
      contents.stopFindInPage('clearSelection');
      this.#win.webContents.send(IPC.findResult, { active: 0, matches: 0 });
      return;
    }
    // Electron's `findNext: true` means "start a new find session" (initial request).
    contents.findInPage(text, { forward, findNext: newSearch });
  }

  /** Ends find in its tab, keeping the current match selected (like other browsers). */
  #stopFind(): void {
    const id = this.#findTabId;
    this.#findTabId = undefined;
    const contents = id === undefined ? undefined : this.#tabs.get(id)?.view.webContents;
    if (contents && !contents.isDestroyed()) contents.stopFindInPage('keepSelection');
  }

  /**
   * Queues a permission question for the tab showing `contents`; it's shown in the permission
   * bar whenever that tab is focused. Resolves when answered, or false if the tab navigates
   * away, closes, is discarded or crashes first.
   */
  askPermission(contents: WebContents, origin: string, keys: readonly SiteKey[]): Promise<boolean> {
    const tab = [...this.#tabs.values()].find((t) => t.view.webContents === contents);
    if (!tab) return Promise.resolve(false);
    return new Promise((resolve) => {
      tab.prompts.push({ id: this.#nextBarId++, origin, keys, resolve });
      this.#pushShellState(); // minimap marker + permission bar if this tab is focused
    });
  }

  #decide(id: number, choice: PermissionChoice): void {
    for (const tab of this.#tabs.values()) {
      const index = tab.prompts.findIndex((p) => p.id === id);
      if (index === -1) continue;
      const [prompt] = tab.prompts.splice(index, 1);
      if (choice === 'always' || choice === 'block') {
        this.#sites.remember(prompt!.origin, prompt!.keys, choice === 'always' ? 'allow' : 'block');
      }
      prompt!.resolve(choice === 'once' || choice === 'always');
      // A remembered answer may settle other questions waiting in this tab.
      tab.prompts = tab.prompts.filter((p) => {
        const remembered = this.#sites.resolve(p.origin, p.keys);
        if (remembered === 'ask') return true;
        p.resolve(remembered === 'allow');
        return false;
      });
      this.#pushShellState();
      if (this.#shownBarId === undefined) this.#focusWebContents();
      return;
    }
  }

  #cancelPrompts(tab: Tab): void {
    if (tab.prompts.length === 0) return;
    const pending = tab.prompts;
    tab.prompts = [];
    for (const prompt of pending) prompt.resolve(false);
    this.#pushShellState();
  }

  /** Shows the "continue in the default browser" notice on Google's sign-in block page. */
  #updateNotice(tab: Tab, url: string): void {
    const target = googleSignInBlockTarget(url);
    if (target === undefined) tab.notice = undefined;
    else if (tab.notice?.url !== target) tab.notice = { id: this.#nextBarId++, url: target };
  }

  /**
   * Applies a reloaded config without a restart (like niri): Mod and search take effect on the
   * next key / navigation, gaps and widths relayout now (columns keep their nearest width),
   * animation and discarding use the new values from here on.
   */
  applyConfig(config: Config): void {
    const previous = this.#config;
    this.#config = config;
    this.#clearConfigError();
    this.#animator.setDuration(config.animationMs);
    if (
      previous.defaultWidthIndex !== config.defaultWidthIndex ||
      previous.widthPresets.length !== config.widthPresets.length ||
      previous.widthPresets.some((p, i) => p !== config.widthPresets[i])
    ) {
      this.#workspaces = layout.mapLayouts(this.#workspaces, (state) => layout.setWidthPresets(state, this.#layoutOptions()));
    }
    this.#workspaces = layout.setWorkspaceNames(this.#workspaces, config.workspaces);
    if (previous.discardAfterMinutes !== config.discardAfterMinutes) this.#startDiscardTimer();
    this.#relayout(false);
    this.#pushShellState(); // e.g. the shield, if the ad blocker was switched in config
  }

  /** A reload failed: say why for a few seconds; the current config stays as it is. */
  showConfigError(message: string): void {
    clearTimeout(this.#configErrorTimer);
    this.#configError = { id: this.#nextBarId++, message };
    this.#configErrorTimer = setTimeout(() => this.#clearConfigError(), CONFIG_ERROR_MS);
    this.#pushShellState();
  }

  #clearConfigError(): void {
    clearTimeout(this.#configErrorTimer);
    if (this.#configError === undefined) return;
    this.#configError = undefined;
    this.#pushShellState();
  }

  #startDiscardTimer(): void {
    clearInterval(this.#discardTimer);
    clearTimeout(this.#configErrorTimer);
    this.#discardTimer = undefined;
    const discardAfterMs = this.#config.discardAfterMinutes * 60_000;
    if (discardAfterMs > 0) {
      this.#discardTimer = setInterval(() => this.#discardStale(discardAfterMs), discardCheckIntervalMs(discardAfterMs));
    }
  }

  /** Offers keys that config.kdl's binds lack (see new-binds.ts); `answer` gets whether to add them. */
  offerNewBinds(summary: string, answer: (add: boolean) => void): void {
    this.#bindsOffer = { id: this.#nextBarId++, summary, answer };
    this.#pushShellState();
  }

  /** Offers a new lenta version in the bar (see updater.ts); `answer` gets whether to act on it. */
  offerUpdate(version: string, ready: boolean, answer: (act: boolean) => void): void {
    this.#updateOffer = { id: this.#nextBarId++, version, ready, answer };
    this.#pushShellState();
  }

  #answerNotice(id: number, choice: NoticeChoice): void {
    if (this.#configError?.id === id) {
      this.#clearConfigError();
      return;
    }
    if (this.#updateOffer?.id === id) {
      const { answer } = this.#updateOffer;
      this.#updateOffer = undefined;
      answer(choice === 'open');
      this.#pushShellState();
      this.#focusWebContents();
      return;
    }
    if (this.#bindsOffer?.id === id) {
      const { answer } = this.#bindsOffer;
      this.#bindsOffer = undefined;
      answer(choice === 'add');
      this.#pushShellState();
      this.#focusWebContents();
      return;
    }
    const tab = [...this.#tabs.values()].find((t) => t.notice?.id === id);
    if (!tab?.notice) return;
    const { url } = tab.notice;
    tab.notice = undefined;
    // Only ever http(s) (see googleSignInBlockTarget); the default browser finishes the sign-in.
    if (choice === 'open' && /^https?:/.test(url)) void electronShell.openExternal(url);
    this.#pushShellState();
    this.#focusWebContents();
  }

  /**
   * Shows the focused tab's oldest permission question, else a config reload error, else the
   * offer of new keys, else the tab's sign-in notice, else nothing, and makes room for the bar.
   * `force` resends it even if unchanged.
   */
  #syncBar(force = false): void {
    const id = layout.focusedTabId(this.#state);
    const tab = this.#overview || id === undefined ? undefined : this.#tabs.get(id);
    const prompt = tab?.prompts[0];
    let bar: Bar | null = null;
    if (prompt) bar = { kind: 'permission', id: prompt.id, site: displaySite(prompt.origin), request: describeKeys(prompt.keys) };
    else if (this.#configError && !this.#overview) bar = { kind: 'config-error', ...this.#configError };
    else if (this.#bindsOffer && !this.#overview) bar = { kind: 'new-binds', id: this.#bindsOffer.id, summary: this.#bindsOffer.summary };
    else if (this.#updateOffer && !this.#overview) bar = { kind: 'update', id: this.#updateOffer.id, version: this.#updateOffer.version, ready: this.#updateOffer.ready };
    else if (tab?.notice) bar = { kind: 'signin-elsewhere', id: tab.notice.id };
    // `force`: the shell (re)loaded and has no bar yet, e.g. one queued before it was ready.
    if (bar?.id === this.#shownBarId && !force) return;
    const hadBar = this.#shownBarId !== undefined;
    this.#shownBarId = bar?.id;
    this.#win.webContents.send(IPC.bar, bar);
    if (hadBar !== (bar !== null)) this.#relayout(false);
  }

  /** Remembered decisions for the tab's site (http/https only), for the top-bar indicator. */
  #siteInfo(tab: Tab | undefined): ShellState['site'] {
    const url = tab ? this.#tabUrl(tab) : '';
    const origin = /^https?:/.test(url) ? originOf(url) : undefined;
    const permissions = origin === undefined ? [] : this.#sites.list(origin);
    return origin === undefined || permissions.length === 0 ? null : { origin, site: displaySite(origin), permissions };
  }

  #topInset(): number {
    return TOPBAR_HEIGHT + (this.#shownBarId !== undefined ? PROMPT_BAR_HEIGHT : 0);
  }

  #focusUrlField(): void {
    this.#win.webContents.focus();
    this.#win.webContents.send(IPC.focusUrl);
  }

  #viewport(): { width: number; height: number } {
    const { width, height } = this.#win.getContentBounds();
    return { width, height: Math.max(0, height - this.#topInset()) };
  }

  /** Recomputes the layout, commits the scroll target and starts (or skips) the animation. */
  #relayout(animate: boolean): void {
    const { width, height } = this.#viewport();
    this.#layout = layout.computeLayout(this.#state, width, height, this.#config.gap);
    this.#update((state) => layout.setViewOffset(state, this.#layout.scrollOffset));
    if (!this.#switchFrom) this.#hideOtherWorkspaces();
    if (animate) this.#animator.animateTo(this.#layout.scrollOffset);
    else this.#animator.jumpTo(this.#layout.scrollOffset);
    // Rects may have changed even when the offset didn't (e.g. resize, insert).
    this.#applyFrame(this.#animator.value);
    this.#pushShellState();
    this.onSessionChange?.();
  }

  /** Hides the views of tabs not on the active workspace (after a switch or a column move). */
  #hideOtherWorkspaces(capture = true): void {
    const active = new Set(this.#layout.tabs.map((rect) => rect.tabId));
    let hidden = false;
    for (const tab of this.#tabs.values()) {
      if (!tab.visible || active.has(tab.id)) continue;
      if (capture) void this.#capture(tab.id); // its last look, for the overview
      tab.visible = false;
      tab.view.setVisible(false);
      tab.hiddenSince = Date.now();
      hidden = true;
    }
    if (hidden) this.#restoreFocusSoon();
  }

  #applyFrame(offset: number): void {
    // A switch is capturing what's on screen: leave every view exactly as it is until it's done.
    if (this.#switchFrom) return;
    const { width: viewportW } = this.#viewport();
    const { inViewport, visible: visibleColumns } = this.#columnsOnScreen(offset, viewportW);
    let ring: ScreenRect | null = null;
    let visibilityChanged = false;

    // Snapshot tabs leaving the viewport *before* any of them is hidden: they're still visible
    // as pre-warmed neighbours here (or at worst hidden later in this same tick).
    if (!this.#overview && !this.#switch) {
      const now = new Set(this.#layout.tabs.filter((r) => inViewport.has(r.column)).map((r) => r.tabId));
      for (const id of this.#inViewport) if (!now.has(id)) void this.#capture(id);
      this.#inViewport = now;
    }

    for (const rect of this.#layout.tabs) {
      const tab = this.#tabs.get(rect.tabId);
      if (!tab) continue;
      const visible = !this.#overview && !this.#switch && visibleColumns.has(rect.column);
      if (visible !== tab.visible) {
        tab.visible = visible;
        tab.view.setVisible(visible);
        tab.hiddenSince = visible ? undefined : Date.now();
        visibilityChanged = true;
        if (visible && tab.pendingUrl !== undefined) {
          if (tab.pendingHistory) restoreHistory(tab.view.webContents, tab.pendingHistory);
          else load(tab.view.webContents, tab.pendingUrl || NEW_TAB_URL);
          tab.pendingUrl = undefined;
          tab.pendingHistory = undefined;
        }
      }
      const bounds = { x: Math.round(rect.x - offset), y: rect.y + this.#topInset(), width: rect.width, height: rect.height };
      const dragged = this.#drag?.moved === true && this.#drag.tabId === rect.tabId;
      if (rect.focused && !this.#overview && !this.#switch && !this.#drag?.moved) ring = bounds;
      if (visible && !dragged && !sameRect(bounds, tab.bounds)) {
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
    const id = layout.focusedTabId(this.#state);
    // Find belongs to one tab: moving focus elsewhere (keys, click, close, overview) ends it.
    if (this.#findTabId !== undefined && this.#findTabId !== id) {
      this.#stopFind();
      this.#win.webContents.send(IPC.findClose);
    }
    const tab = id === undefined ? undefined : this.#tabs.get(id);
    const contents = this.#focusedContents();
    const state: ShellState = {
      url: tab ? this.#tabUrl(tab) : '',
      loading: contents?.isLoading() ?? false,
      zoom: contents ? Math.round(contents.getZoomFactor() * 100) / 100 : 1,
      site: this.#siteInfo(tab),
      adblock: contents ? this.#adblock.status(contents) : null,
      workspace: { index: this.#workspaces.active, count: this.#workspaces.workspaces.length, name: this.#workspaces.workspaces[this.#workspaces.active]!.name ?? null },
      emptyHint: this.#state.columns.length === 0 ? this.#emptyHint() : null,
      bookmarked: contents && isHistoryUrl(contents.getURL()) ? this.#bookmarks.has(contents.getURL()) : null,
      columns: this.#state.columns.map((column, index) => ({
        tabs: column.tabs.length,
        focusedTab: column.focusedTab,
        focused: index === this.#state.focusedColumn,
        asking: column.tabs.flatMap((tabId, row) => ((this.#tabs.get(tabId)?.prompts.length ?? 0) > 0 ? [row] : [])),
      })),
    };
    const title = tab ? this.#tabTitle(tab) : '';
    this.#win.setTitle(title ? `${title} — lenta` : 'lenta');

    const key = JSON.stringify(state);
    if (force || key !== this.#lastShellState) {
      this.#lastShellState = key;
      this.#win.webContents.send(IPC.state, state);
    }
    this.#syncBar(force);
  }

  /**
   * Pages matching a search in the overview (Mod+/) that aren't open in a tab (those are tiles):
   * bookmarks first, then history, most likely first.
   */
  #searchPages(query: string): PageResult[] {
    const open = new Set([...this.#tabs.values()].map((tab) => this.#tabUrl(tab)));
    const results: PageResult[] = [];
    const seen = new Set<string>();
    const add = (url: string, title: string, bookmarked: boolean): void => {
      if (results.length >= SEARCH_RESULTS || open.has(url) || seen.has(url)) return;
      seen.add(url);
      results.push({ url, title, bookmarked });
    };
    for (const b of this.#bookmarks.search(query, SEARCH_RESULTS)) add(b.url, b.title, true);
    for (const h of this.#history.search(query, SEARCH_RESULTS * 2)) add(h.url, h.title, this.#bookmarks.has(h.url));
    return results;
  }

  /** "Empty workspace · ⌥T new tab", with the keys actually bound. */
  #emptyHint(): string {
    const binding = this.#config.binds.find((b) => b.action === 'new-tab' && (!b.platform || (b.platform === 'mac') === (process.platform === 'darwin')));
    const keys = binding ? ` · ${chordLabel(binding, this.#config.mod, process.platform)} new tab` : '';
    const name = this.#workspaces.workspaces[this.#workspaces.active]!.name;
    return `${name === undefined ? 'Empty workspace' : `${name} — empty`}${keys}`;
  }

  #focusedContents(): WebContents | undefined {
    const id = layout.focusedTabId(this.#state);
    const contents = id === undefined ? undefined : this.#tabs.get(id)?.view.webContents;
    return contents && !contents.isDestroyed() ? contents : undefined;
  }

  /**
   * Keyboard focus to the focused tab; on an empty workspace or while a switch hides the views,
   * to the shell (so keys, e.g. a second Mod+U, keep working).
   */
  #focusWebContents(): void {
    const contents = this.#switch || this.#switchFrom ? undefined : this.#focusedContents();
    if (contents) contents.focus();
    else if (!this.#win.isDestroyed()) {
      this.#win.webContents.focus();
      this.#win.webContents.send(IPC.focusShell); // not into the URL field, if it last had focus
    }
  }

  #dispose(): void {
    this.#animator.dispose();
    clearInterval(this.#snapshotTimer);
    clearInterval(this.#discardTimer);
    clearTimeout(this.#adblockCountTimer);
    clearTimeout(this.#switch?.timer);
    clearTimeout(this.#panTimer);
    // WebContentsView contents are not destroyed with the window. Clear first so the
    // resulting 'destroyed' events are no-ops.
    const tabs = [...this.#tabs.values()];
    this.#tabs.clear();
    for (const tab of tabs) {
      if (!tab.view.webContents.isDestroyed()) tab.view.webContents.close();
    }
  }
}

function isDropTarget(value: unknown): value is layout.DropTarget {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  const index = (n: unknown): boolean => typeof n === 'number' && Number.isInteger(n) && n >= 0;
  return (v['kind'] === 'column' && index(v['index'])) || (v['kind'] === 'stack' && index(v['column']) && index(v['row']));
}

/** A wheel event from a preload (preload/wheel.ts), checked field by field. */
function parseWheelInput(raw: unknown): WheelInput | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const r = raw as Record<string, unknown>;
  const numbers = ['deltaX', 'deltaY', 'ticksX', 'ticksY', 'time'] as const;
  const flags = ['alt', 'control', 'meta', 'shift'] as const;
  if (!numbers.every((k) => typeof r[k] === 'number' && Number.isFinite(r[k])) || !flags.every((k) => typeof r[k] === 'boolean')) return undefined;
  return r as unknown as WheelInput;
}

function activeId(state: WorkspacesState): WorkspaceId {
  return state.workspaces[state.active]!.id;
}

/** "meet.google.com" for https sites; the full origin otherwise, so http:// stays visible. */
function displaySite(origin: string): string {
  return origin.startsWith('https://') ? origin.slice('https://'.length) : origin;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Rebuilds a tab's back/forward list and loads its shown entry; falls back to a plain load. */
function restoreHistory(contents: WebContents, history: TabHistory): void {
  const entries = history.entries.map((entry) => ({ url: entry.url || NEW_TAB_URL, title: entry.title }));
  contents.navigationHistory.restore({ entries, index: history.index }).catch(() => {
    load(contents, entries[history.index]?.url ?? NEW_TAB_URL);
  });
}

/** loadURL rejects on aborted/failed navigations; Chromium already shows its error page. */
function load(contents: WebContents, url: string): void {
  contents.loadURL(url).catch(() => {});
}

function sameRect(a: ScreenRect | null | undefined, b: ScreenRect | null | undefined): boolean {
  if (!a || !b) return a === b;
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}
