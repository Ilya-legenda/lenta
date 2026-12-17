// Tab discarding policy. No Electron imports (unit-tested).

export interface DiscardCandidate {
  /** When the view was last hidden; undefined while visible. */
  readonly hiddenSince: number | undefined;
  /** Has live page contents (false for a restored or already-discarded tab). */
  readonly loaded: boolean;
  readonly focused: boolean;
  /** Playing audio right now. */
  readonly audible: boolean;
}

/** A tab is discarded once it has been hidden for `thresholdMs`, unless it is focused or audible. */
export function shouldDiscard(tab: DiscardCandidate, now: number, thresholdMs: number): boolean {
  if (thresholdMs <= 0 || !tab.loaded || tab.focused || tab.audible) return false;
  return tab.hiddenSince !== undefined && now - tab.hiddenSince >= thresholdMs;
}

/** How often to look for discardable tabs: a quarter of the threshold, between 1 s and 30 s. */
export function discardCheckIntervalMs(thresholdMs: number): number {
  return Math.min(30_000, Math.max(1_000, Math.round(thresholdMs / 4)));
}
