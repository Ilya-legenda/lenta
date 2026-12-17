// Page zoom steps. No Electron imports (unit-tested).

/** Chrome's zoom ladder. */
export const ZOOM_FACTORS: readonly number[] = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];

const EPSILON = 0.001;

/** The next step up (`in`) or down (`out`) from `current`; stays put at either end of the ladder. */
export function nextZoom(current: number, direction: 'in' | 'out'): number {
  if (direction === 'in') return ZOOM_FACTORS.find((f) => f > current + EPSILON) ?? ZOOM_FACTORS.at(-1)!;
  return ZOOM_FACTORS.findLast((f) => f < current - EPSILON) ?? ZOOM_FACTORS[0]!;
}
