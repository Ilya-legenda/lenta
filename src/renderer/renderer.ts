import './style.css';
import { FOCUS_RING_WIDTH, TOPBAR_HEIGHT } from '../shared/constants.ts';
import type { ShellApi, ShellState } from '../shared/shell-api.ts';
import { Overview } from './overview.ts';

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
const urlField = document.getElementById('url') as HTMLInputElement;
const minimap = document.getElementById('minimap')!;
const topbar = document.getElementById('topbar')!;
const zoomBadge = document.getElementById('zoom')!;

let current: ShellState = { url: '', loading: false, zoom: 1, columns: [] };

// ---------------------------------------------------------------------------------------------
// Focus ring

window.shell.onFocusRing((rect) => {
  ring.hidden = rect === null;
  if (!rect) return;
  ring.style.left = `${rect.x - FOCUS_RING_WIDTH}px`;
  ring.style.top = `${rect.y - FOCUS_RING_WIDTH}px`;
  ring.style.width = `${rect.width + 2 * FOCUS_RING_WIDTH}px`;
  ring.style.height = `${rect.height + 2 * FOCUS_RING_WIDTH}px`;
});

// ---------------------------------------------------------------------------------------------
// URL field: shows the focused tab's URL unless the user is editing it.

/** True while the user is typing in the URL field. activeElement alone isn't enough: it stays on
 * the field after keyboard focus moves into a tab view (the shell document just loses focus). */
function editingUrl(): boolean {
  return document.hasFocus() && document.activeElement === urlField;
}

window.shell.onState((state) => {
  current = state;
  if (!editingUrl()) urlField.value = state.url;
  topbar.classList.toggle('loading', state.loading);
  zoomBadge.hidden = state.zoom === 1;
  zoomBadge.textContent = `${Math.round(state.zoom * 100)}%`;
  renderMinimap(state);
});

window.shell.onFocusUrl(() => {
  urlField.value = current.url;
  urlField.focus();
  urlField.select();
});

urlField.addEventListener('keydown', (event) => {
  if (event.isComposing) return;
  if (event.key === 'Enter') {
    event.preventDefault();
    const text = urlField.value;
    urlField.blur();
    window.shell.navigate(text);
  } else if (event.key === 'Escape') {
    event.preventDefault();
    urlField.blur();
    window.shell.cancelEdit();
  }
});

// Leaving the field (Escape, Enter, Mod+H, a click on a tab) discards unsubmitted edits. The
// window-level blur covers focus moving into a tab view, where the input itself keeps focus.
const discardEdit = (): void => {
  urlField.value = current.url;
};
urlField.addEventListener('blur', discardEdit);
window.addEventListener('blur', discardEdit);

// ---------------------------------------------------------------------------------------------
// Find in page: Enter / Shift+Enter step through matches, Escape closes.

const findBar = document.getElementById('find')!;
const findInput = document.getElementById('find-input') as HTMLInputElement;
const findCount = document.getElementById('find-count')!;

function hideFind(): void {
  findBar.hidden = true;
  findCount.textContent = '';
}

window.shell.onFindOpen(() => {
  findBar.hidden = false;
  findInput.focus();
  findInput.select();
  // Reopening keeps the last query (like other browsers): search it again right away.
  if (findInput.value) window.shell.find(findInput.value, true, true);
});
window.shell.onFindClose(hideFind);
window.shell.onFindResult(({ active, matches }) => {
  if (!findInput.value) findCount.textContent = '';
  else findCount.textContent = matches === 0 ? 'No results' : `${active}/${matches}`;
});

findInput.addEventListener('input', () => {
  if (!findInput.value) findCount.textContent = '';
  window.shell.find(findInput.value, true, true);
});

findInput.addEventListener('keydown', (event) => {
  if (event.isComposing) return;
  if (event.key === 'Enter') {
    event.preventDefault();
    if (findInput.value) window.shell.find(findInput.value, !event.shiftKey, false);
  } else if (event.key === 'Escape') {
    event.preventDefault();
    hideFind();
    window.shell.stopFind();
  }
});

// ---------------------------------------------------------------------------------------------
// Minimap: one group of dots per column, one dot per tab.

function renderMinimap(state: ShellState): void {
  minimap.replaceChildren(
    ...state.columns.map((column) => {
      const group = document.createElement('div');
      group.className = column.focused ? 'column focused' : 'column';
      for (let i = 0; i < column.tabs; i++) {
        const dot = document.createElement('span');
        dot.className = column.focused && i === column.focusedTab ? 'dot focused' : 'dot';
        group.append(dot);
      }
      return group;
    }),
  );
  revealFocusedColumn();
}

/** With many columns the minimap overflows; scroll it minimally to keep the focused dot in view. */
function revealFocusedColumn(): void {
  const focused = minimap.querySelector<HTMLElement>('.column.focused');
  if (!focused) return;
  const left = focused.offsetLeft - minimap.offsetLeft;
  const right = left + focused.offsetWidth;
  if (left < minimap.scrollLeft) minimap.scrollLeft = left;
  else if (right > minimap.scrollLeft + minimap.clientWidth) minimap.scrollLeft = right - minimap.clientWidth;
}

// ---------------------------------------------------------------------------------------------
// Overview

const overview = new Overview(document.getElementById('overview')!, (id) => window.shell.overviewPick(id));

window.shell.onOverviewOpen((payload) => {
  urlField.blur();
  overview.open(payload);
});
window.shell.onOverviewClose(() => overview.close());

document.addEventListener('keydown', (event) => {
  if (overview.isOpen && overview.handleKey(event)) event.preventDefault();
});
