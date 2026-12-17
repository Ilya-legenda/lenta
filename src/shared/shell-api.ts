import type { LayoutState, TabId } from '../core/layout/index.ts';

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
}

/** Everything the top bar shows, pushed by main whenever it changes. */
export interface ShellState {
  /** URL of the focused tab; empty for the new-tab page. */
  readonly url: string;
  readonly loading: boolean;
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
  readonly state: LayoutState;
  /** Tab area (below the top bar) the layout was computed for. */
  readonly viewportW: number;
  readonly viewportH: number;
  readonly gap: number;
  /** Current on-screen offset (may be mid-animation), the zoom-out starting point. */
  readonly viewOffset: number;
  readonly animationMs: number;
  readonly tabs: Readonly<Record<TabId, OverviewTab>>;
}

/** API the preload exposes to the shell renderer as `window.shell`. Grows with each step. */
export interface ShellApi {
  readonly platform: string;
  /** Called whenever the focused tab's on-screen rect changes; null when nothing is focused. */
  onFocusRing(listener: (rect: ScreenRect | null) => void): void;
  onState(listener: (state: ShellState) => void): void;
  /** Main asks the URL field to take focus (Mod+T / Mod+E). */
  onFocusUrl(listener: () => void): void;
  onOverviewOpen(listener: (payload: OverviewPayload) => void): void;
  /** Main asks the overview to close, committing the current selection (Mod+O). */
  onOverviewClose(listener: () => void): void;
  /** The overview finished zooming back in on `tabId`: focus it and show live views again. */
  overviewPick(tabId: TabId): void;
  /** Load what the user typed into the focused tab. */
  navigate(text: string): void;
  /** User left the URL field (Escape): give keyboard focus back to the focused tab. */
  cancelEdit(): void;
}
