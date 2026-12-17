import './style.css';
import { FOCUS_RING_WIDTH, TOPBAR_HEIGHT } from '../shared/constants.ts';
import type { ShellApi } from '../shared/shell-api.ts';

declare global {
  interface Window {
    readonly shell: ShellApi;
  }
}

const root = document.documentElement;
root.dataset['platform'] = window.shell.platform;
root.style.setProperty('--topbar-height', `${TOPBAR_HEIGHT}px`);
root.style.setProperty('--ring-width', `${FOCUS_RING_WIDTH}px`);

const ring = document.getElementById('focus-ring')!;

window.shell.onFocusRing((rect) => {
  ring.hidden = rect === null;
  if (!rect) return;
  ring.style.left = `${rect.x - FOCUS_RING_WIDTH}px`;
  ring.style.top = `${rect.y - FOCUS_RING_WIDTH}px`;
  ring.style.width = `${rect.width + 2 * FOCUS_RING_WIDTH}px`;
  ring.style.height = `${rect.height + 2 * FOCUS_RING_WIDTH}px`;
});
