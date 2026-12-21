// Mod + left button on a page starts lenta's drag of its tab (niri's interactive move), seen
// from the tab's page and handed to main. Main follows the pointer itself (it polls where the
// cursor is), so the page only reports the press and the release, and keeps the page out of it.
import { ipcRenderer } from 'electron';
import { IPC } from '../shared/constants.ts';

/** While true, the page gets no pointer or mouse events (they belong to the drag). */
let dragging = false;

const swallow = (event: Event): void => {
  event.preventDefault();
  event.stopImmediatePropagation();
};

/**
 * Pointer events, not mouse events: they come first, so a page with its own pointer dragging
 * (maps, canvases) never starts it. Cancelling pointerdown also cancels the mouse events that
 * would follow; the click after the release is swallowed separately (Option+click on a link
 * would download it).
 */
export function listenForDrag(): void {
  window.addEventListener(
    'pointerdown',
    (event) => {
      if (event.pointerType !== 'mouse' || event.button !== 0 || !(event.altKey || event.ctrlKey || event.metaKey)) return;
      const keys = { alt: event.altKey, control: event.ctrlKey, meta: event.metaKey, shift: event.shiftKey };
      if (!(ipcRenderer.sendSync(IPC.dragStart, keys) as boolean)) return;
      dragging = true;
      swallow(event);
    },
    { capture: true },
  );
  for (const type of ['pointermove', 'mousedown', 'mousemove', 'mouseup', 'click', 'auxclick', 'dragstart', 'selectstart', 'contextmenu']) {
    window.addEventListener(type, (event) => dragging && swallow(event), { capture: true });
  }
  window.addEventListener(
    'pointerup',
    (event) => {
      if (!dragging || event.button !== 0) return;
      swallow(event);
      ipcRenderer.send(IPC.dragEnd);
      // The click that follows this release still belongs to the drag.
      setTimeout(() => {
        dragging = false;
      }, 0);
    },
    { capture: true },
  );
  // A drag main cancelled (Escape, the window losing focus) shouldn't keep the page deaf.
  ipcRenderer.on(IPC.dragCancelled, () => {
    dragging = false;
  });
}
