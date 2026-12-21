import type { DropTarget, TabId, WorkspaceId, WorkspacesState } from '../core/layout/index.ts';

/** A rectangle in window content coordinates (CSS pixels of the shell page). */
export interface ScreenRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface MinimapColumn {
  readonly tabs: number;
  readonly focusedTab: number;
  readonly focused: boolean;
  /** Rows of tabs waiting for a permission answer. */
  readonly asking: readonly number[];
}

/** Everything the top bar shows, pushed by main whenever it changes. */
export interface ShellState {
  /** URL of the focused tab; empty for the new-tab page. */
  readonly url: string;
  readonly loading: boolean;
  /** Remembered permission decisions for the focused tab's site; null when there are none. */
  readonly site: SitePermissionsInfo | null;
  /** Page zoom factor of the focused tab (1 = 100%). */
  readonly zoom: number;
  /** The ad blocker on the focused tab's page; null where it doesn't apply (or is off in config). */
  readonly adblock: AdblockStatus | null;
  /** The active workspace (0 = top), how many there are (the trailing empty one included), and its name if it has one. */
  readonly workspace: { readonly index: number; readonly count: number; readonly name: string | null };
  /** Shown in the middle of an empty workspace, e.g. "Empty workspace · ⌥T new tab"; else null. */
  readonly emptyHint: string | null;
  /** Whether the focused tab's page is bookmarked; null where it can't be (lenta's pages, about:). */
  readonly bookmarked: boolean | null;
  readonly columns: readonly MinimapColumn[];
}

export interface OverviewTab {
  readonly title: string;
  readonly url: string;
  /** JPEG data URL, or null if the tab was never captured. */
  readonly snapshot: string | null;
}

/** Everything the shell needs to draw the overview and run selection with the same engine. */
export interface OverviewPayload {
  /** Every workspace; the overview stacks them like niri's and starts on the active one. */
  readonly workspaces: WorkspacesState;
  /** Tab area (below the top bar) the layouts are computed for. */
  readonly viewportW: number;
  readonly viewportH: number;
  readonly gap: number;
  /** The active workspace's current offset (may be mid-animation), the zoom-out starting point. */
  readonly viewOffset: number;
  readonly animationMs: number;
  readonly tabs: Readonly<Record<TabId, OverviewTab>>;
  /** Opened with Mod+/: start with the search field focused. */
  readonly startSearch: boolean;
}

/** A bookmark or history page found by an overview search. */
export interface PageResult {
  readonly url: string;
  readonly title: string;
  readonly bookmarked: boolean;
}

/** A tab drawn from its snapshot while the shell animates a workspace switch. */
export interface SwitchTile {
  readonly tabId: TabId;
  /** Where the tab's view was / will be, relative to the top-left of the tab area. */
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** JPEG data URL, or null for a tab never captured (shown as `label`). */
  readonly snapshot: string | null;
  readonly label: string;
}

/**
 * A workspace switch for the shell to animate: the tab area slides vertically from the old
 * workspace's tabs to the new one's, like niri. Live views are hidden until it ends.
 */
export interface WorkspaceSwitchPayload {
  /** 1 = to the workspace below (content moves up), -1 = to the one above. */
  readonly direction: 1 | -1;
  readonly durationMs: number;
  /** Top of the tab area (top bar plus any bar under it), in px. */
  readonly top: number;
  /** Height of the tab area. */
  readonly height: number;
  /** Space between workspaces as they slide past. */
  readonly gap: number;
  readonly from: readonly SwitchTile[];
  readonly to: readonly SwitchTile[];
}

/** Find-in-page progress for the focused tab. */
export interface FindResult {
  /** 1-based index of the highlighted match; 0 when there are none. */
  readonly active: number;
  readonly matches: number;
}

/** The latest download, for the top bar. */
export interface DownloadInfo {
  readonly id: number;
  /** Name it was saved under in the Downloads folder. */
  readonly filename: string;
  readonly state: 'progressing' | 'completed' | 'cancelled' | 'interrupted';
  /** 0–100, or null when the size is unknown. */
  readonly percent: number | null;
}

export interface AdblockStatus {
  /** on = blocking; off = switched off for this site; unavailable = no filter lists downloaded yet. */
  readonly state: 'on' | 'off' | 'unavailable';
  /** The site the switch applies to (registrable domain, e.g. example.com). */
  readonly site: string;
  /** Requests blocked on the current page. */
  readonly blocked: number;
}

export interface SitePermissionsInfo {
  readonly origin: string;
  /** Shown to the user: host for https, full origin otherwise. */
  readonly site: string;
  /** Keys like "camera", "geolocation", "external:zoommtg:" with their remembered decision. */
  readonly permissions: readonly { readonly key: string; readonly decision: 'allow' | 'block' }[];
}

/** What the bar under the top bar shows for the focused tab. */
export type Bar =
  /** A site asking for a permission. */
  | {
      readonly kind: 'permission';
      readonly id: number;
      /** Shown to the user: host for https, full origin otherwise. */
      readonly site: string;
      /** "use your camera and microphone", … */
      readonly request: string;
    }
  /** Google refused to sign in here: offer to continue in the default browser. */
  | { readonly kind: 'signin-elsewhere'; readonly id: number }
  /** A saved config.kdl couldn't be applied; the previous config stays in effect. */
  | { readonly kind: 'config-error'; readonly id: number; readonly message: string }
  /** config.kdl's own binds lack keys added in a newer lenta: offer to add them. */
  | { readonly kind: 'new-binds'; readonly id: number; readonly summary: string }
  /** A new version: downloaded and ready to install on restart, or out (with a release page to open). */
  | { readonly kind: 'update'; readonly id: number; readonly version: string; readonly ready: boolean };

/** open = continue in the default browser; add = add the new keys to config.kdl; dismiss = hide the notice. */
export type NoticeChoice = 'open' | 'add' | 'dismiss';

/** once = this request only; always / block = remembered for the site; dismiss = no, not remembered. */
export type PermissionChoice = 'once' | 'always' | 'block' | 'dismiss';

/** API the preload exposes to the shell renderer as `window.shell`. Grows with each step. */
export interface ShellApi {
  readonly platform: string;
  /** Demo mode (recording docs/demo.gif): the shell hides the mouse cursor. */
  readonly demo: boolean;
  /** Called whenever the focused tab's on-screen rect changes; null when nothing is focused. */
  onFocusRing(listener: (rect: ScreenRect | null) => void): void;
  onState(listener: (state: ShellState) => void): void;
  /** Main asks the URL field to take focus (Mod+T / Mod+E). */
  onFocusUrl(listener: () => void): void;
  /** Where a dragged tab would go (a bar in a gap), or null when there's no drag. */
  onDropMarker(listener: (rect: ScreenRect | null) => void): void;
  /** Keyboard focus is on the shell only to catch keys (empty workspace, a switch): not for editing. */
  onFocusShell(listener: () => void): void;
  onOverviewOpen(listener: (payload: OverviewPayload) => void): void;
  /** The workspaces changed while the overview is open (a tile dragged or closed): redraw in place, selecting `tabId`. */
  onOverviewUpdate(listener: (payload: OverviewPayload, tabId: TabId | null) => void): void;
  /** Main starts a workspace switch animation; it runs until `onWorkspaceSwitchEnd`. */
  onWorkspaceSwitch(listener: (payload: WorkspaceSwitchPayload) => void): void;
  /** The live views of the new workspace are back: drop the animation. */
  onWorkspaceSwitchEnd(listener: () => void): void;
  /** Main asks the overview to close, committing the current selection (Mod+O). */
  onOverviewClose(listener: () => void): void;
  /** Mod+/ while the overview is already open: focus its search field. */
  onOverviewSearch(listener: () => void): void;
  /**
   * The overview finished zooming back in on a tab (or an empty workspace, `tabId` null): switch
   * to its workspace, focus it and show live views again.
   */
  overviewPick(workspaceId: WorkspaceId, tabId: TabId | null): void;
  /** A tile was dragged to `target` on workspace `workspaceId`. */
  overviewMove(tabId: TabId, workspaceId: WorkspaceId, target: DropTarget): void;
  /** A tile was middle-clicked: close that tab. */
  overviewCloseTab(tabId: TabId): void;
  /** Main asks the find bar to open and take focus (Cmd/Ctrl+F). */
  onFindOpen(listener: () => void): void;
  /** Main closed find (e.g. focus moved to another tab). */
  onFindClose(listener: () => void): void;
  onFindResult(listener: (result: FindResult) => void): void;
  /** Search the find tab. `newSearch` starts over (text changed); otherwise steps to the next match. */
  find(text: string, forward: boolean, newSearch: boolean): void;
  /** User closed the find bar: clear it and give focus back to the page. */
  stopFind(): void;
  onDownload(listener: (info: DownloadInfo) => void): void;
  /** Show a finished download in Finder / Explorer / the file manager. */
  revealDownload(id: number): void;
  /** What the bar under the top bar shows for the focused tab, or null to hide it. */
  onBar(listener: (bar: Bar | null) => void): void;
  decidePermission(id: number, choice: PermissionChoice): void;
  answerNotice(id: number, choice: NoticeChoice): void;
  /** Forget every remembered permission decision for a site. */
  resetSitePermissions(origin: string): void;
  /** The shield in the top bar: switch the ad blocker off / on for the focused tab's site. */
  toggleAdblock(): void;
  /** The star in the top bar: bookmark the focused tab's page, or remove the bookmark. */
  toggleBookmark(): void;
  /** Bookmarks and history pages matching an overview search, not open in a tab. */
  searchPages(query: string): Promise<PageResult[]>;
  /** What to add after text typed into the address bar (from history), or ''. */
  completeUrl(typed: string): Promise<string>;
  /** Opens a found page in a new column. */
  openUrl(url: string): void;
  /** Load what the user typed into the focused tab. */
  navigate(text: string): void;
  /** User left the URL field (Escape): give keyboard focus back to the focused tab. */
  cancelEdit(): void;
}
