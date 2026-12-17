/** A rectangle in window content coordinates (CSS pixels of the shell page). */
export interface ScreenRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** API the preload exposes to the shell renderer as `window.shell`. Grows with each step. */
export interface ShellApi {
  readonly platform: string;
  /** Called whenever the focused tab's on-screen rect changes; null when nothing is focused. */
  onFocusRing(listener: (rect: ScreenRect | null) => void): void;
}
