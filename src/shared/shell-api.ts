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

/** API the preload exposes to the shell renderer as `window.shell`. Grows with each step. */
export interface ShellApi {
  readonly platform: string;
  /** Called whenever the focused tab's on-screen rect changes; null when nothing is focused. */
  onFocusRing(listener: (rect: ScreenRect | null) => void): void;
  onState(listener: (state: ShellState) => void): void;
  /** Main asks the URL field to take focus (Mod+T / Mod+E). */
  onFocusUrl(listener: () => void): void;
  /** Load what the user typed into the focused tab. */
  navigate(text: string): void;
  /** User left the URL field (Escape): give keyboard focus back to the focused tab. */
  cancelEdit(): void;
}
