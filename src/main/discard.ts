// Tab discarding policy. No Electron imports (unit-tested).

export interface DiscardCandidate {
  /** When the view was last hidden; undefined while visible. */
  readonly hiddenSince: number | undefined;
  /** Has live page contents (false for a restored or already-discarded tab). */
  readonly loaded: boolean;
  readonly focused: boolean;
  /** Playing audio right now. */
  readonly audible: boolean;
  /** When the user last typed into the page (keyDown/char); undefined if never. */
  readonly lastTypedAt: number | undefined;
}

/** A tab the user typed into this recently may hold unsaved input: never discard it. */
export const TYPING_GRACE_MS = 30 * 60_000;

/**
 * A tab is discarded once it has been hidden for `thresholdMs`, unless it is focused, audible,
 * or was typed into within the last `TYPING_GRACE_MS`.
 */
export function shouldDiscard(tab: DiscardCandidate, now: number, thresholdMs: number): boolean {
  if (thresholdMs <= 0 || !tab.loaded || tab.focused || tab.audible) return false;
  if (tab.lastTypedAt !== undefined && now - tab.lastTypedAt < TYPING_GRACE_MS) return false;
  return tab.hiddenSince !== undefined && now - tab.hiddenSince >= thresholdMs;
}

/** How often to look for discardable tabs: a quarter of the threshold, between 1 s and 30 s. */
export function discardCheckIntervalMs(thresholdMs: number): number {
  return Math.min(30_000, Math.max(1_000, Math.round(thresholdMs / 4)));
}
