// Wheel and touchpad gestures, seen from a page (a tab or the shell) and handed to main. Main
// can't intercept the wheel itself: Electron's before-mouse-event never sees it, and input-event
// sees it without deltas. Shared by the tab preload and the shell preload.
import { ipcRenderer } from 'electron';
import { IPC } from '../shared/constants.ts';

/** Wheel events closer together than this are one gesture (main uses the same gap). */
const GESTURE_GAP_MS = 150;

/**
 * - With a modifier held, main decides (synchronously, so the event can still be cancelled):
 *   Mod+wheel bindings and Mod + a sideways swipe are lenta's, and the page doesn't scroll.
 * - Without one, a sideways swipe the page can't use scrolls the strip instead (main ignores
 *   that when it's switched off). That's decided once per gesture, at its first event: a swipe
 *   that starts on something that scrolls sideways (a carousel, a code block, a map handling the
 *   wheel itself) stays the page's to the end.
 * Not passive, so the first event of a scroll can be cancelled; plain scrolling never waits on
 * main.
 */
export function listenForWheel(): void {
  let swipe: { time: number; toStrip: boolean } | undefined;
  window.addEventListener(
    'wheel',
    (event) => {
      const lines = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
        // `wheelDelta` (positive = up / left) counts notches of 120; Chromium reports a touchpad's ~40 px as one.
        const legacy = event as WheelEvent & { wheelDeltaX?: number; wheelDeltaY?: number };
        const ours = ipcRenderer.sendSync(IPC.wheel, {
          deltaX: event.deltaX * lines,
          deltaY: event.deltaY * lines,
          ticksX: -(legacy.wheelDeltaX ?? 0) / 120,
          ticksY: -(legacy.wheelDeltaY ?? 0) / 120,
          alt: event.altKey,
          control: event.ctrlKey,
          meta: event.metaKey,
          shift: event.shiftKey,
          time: event.timeStamp,
        }) as boolean;
        if (ours && event.cancelable) event.preventDefault();
        swipe = undefined;
        return;
      }
      if (!swipe || event.timeStamp - swipe.time > GESTURE_GAP_MS) {
        const sideways = Math.abs(event.deltaX) > Math.abs(event.deltaY);
        swipe = { time: 0, toStrip: sideways && !event.defaultPrevented && !scrollsSideways(event) };
      }
      swipe.time = event.timeStamp;
      if (swipe.toStrip) ipcRenderer.send(IPC.wheelPan, event.deltaX * lines);
    },
    { passive: false },
  );
}

/** Whether anything under the pointer can still scroll in the swipe's sideways direction. */
function scrollsSideways(event: WheelEvent): boolean {
  const right = event.deltaX > 0;
  for (const node of event.composedPath()) {
    if (!(node instanceof Element) || node.scrollWidth <= node.clientWidth + 1) continue;
    const root = node === document.scrollingElement;
    const overflow = getComputedStyle(node).overflowX;
    if (root ? overflow === 'hidden' || overflow === 'clip' : overflow !== 'auto' && overflow !== 'scroll') continue;
    if (right ? node.scrollLeft + node.clientWidth < node.scrollWidth - 1 : node.scrollLeft > 0) return true;
  }
  return false;
}
