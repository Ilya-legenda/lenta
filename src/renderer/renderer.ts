import './style.css';
import { FOCUS_RING_WIDTH, PROMPT_BAR_HEIGHT, TOPBAR_HEIGHT } from '../shared/constants.ts';
import type { Bar, NoticeChoice, PermissionChoice, ShellApi, ShellState } from '../shared/shell-api.ts';
import { Overview } from './overview.ts';
import { WorkspaceSwitch } from './workspace-switch.ts';

declare global {
  interface Window {
    readonly shell: ShellApi;
  }
}

const root = document.documentElement;
root.dataset['platform'] = window.shell.platform;
root.classList.toggle('demo', window.shell.demo);
root.style.setProperty('--topbar-height', `${TOPBAR_HEIGHT}px`);
root.style.setProperty('--ring-width', `${FOCUS_RING_WIDTH}px`);
root.style.setProperty('--prompt-height', `${PROMPT_BAR_HEIGHT}px`);

const ring = document.getElementById('focus-ring')!;
const urlField = document.getElementById('url') as HTMLInputElement;
const minimap = document.getElementById('minimap')!;
const topbar = document.getElementById('topbar')!;
const zoomBadge = document.getElementById('zoom')!;

const emptyHint = document.getElementById('empty-hint')!;
const workspaceName = document.getElementById('workspace-name')!;

let current: ShellState = { url: '', loading: false, site: null, zoom: 1, adblock: null, workspace: { index: 0, count: 1, name: null }, emptyHint: null, bookmarked: null, columns: [] };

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
  renderAdblock(state);
  renderBookmark(state);
  renderSitePermissions(state);
  zoomBadge.hidden = state.zoom === 1;
  zoomBadge.textContent = `${Math.round(state.zoom * 100)}%`;
  renderMinimap(state);
  workspaceName.hidden = state.workspace.name === null;
  workspaceName.textContent = state.workspace.name ?? '';
  emptyHint.hidden = state.emptyHint === null;
  emptyHint.textContent = state.emptyHint ?? '';
});

const dropMarker = document.getElementById('drop-marker')!;
window.shell.onDropMarker((rect) => {
  dropMarker.hidden = rect === null;
  if (!rect) return;
  Object.assign(dropMarker.style, { left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.width}px`, height: `${rect.height}px` });
});

window.shell.onFocusShell(() => {
  if (document.activeElement === urlField) urlField.blur();
});

window.shell.onFocusUrl(() => {
  urlField.value = current.url;
  urlField.focus();
  urlField.select();
});

// Inline completion from history: typed `git` → `git|hub.com/` with the completion selected, so
// typing on replaces it, Backspace removes it, and Tab / → / End accept it.
let completing = 0;
urlField.addEventListener('input', (event) => {
  const typed = urlField.value;
  const atEnd = urlField.selectionStart === typed.length;
  if (!(event as InputEvent).inputType?.startsWith('insert') || !atEnd || typed === '') return;
  const request = ++completing;
  void window.shell.completeUrl(typed).then((rest) => {
    if (request !== completing || !rest || !editingUrl() || urlField.value !== typed) return;
    urlField.value = typed + rest;
    urlField.setSelectionRange(typed.length, urlField.value.length);
  });
});

urlField.addEventListener('keydown', (event) => {
  if (event.isComposing) return;
  const end = urlField.value.length;
  if (event.key === 'Tab' && urlField.selectionStart !== urlField.selectionEnd && urlField.selectionEnd === end) {
    event.preventDefault();
    urlField.setSelectionRange(end, end);
    return;
  }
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
// Downloads: the latest one, with progress; click a finished one to show it in its folder.

const DOWNLOAD_LINGER_MS = 10_000;
const downloadButton = document.getElementById('download') as HTMLButtonElement;
let shownDownload: number | undefined;
let downloadTimer: ReturnType<typeof setTimeout> | undefined;

window.shell.onDownload((info) => {
  shownDownload = info.id;
  clearTimeout(downloadTimer);
  const done = info.state === 'completed';
  const failed = info.state === 'cancelled' || info.state === 'interrupted';
  downloadButton.hidden = false;
  downloadButton.classList.toggle('done', done);
  downloadButton.classList.toggle('failed', failed);
  const progress = info.percent === null ? '' : ` ${info.percent}%`;
  downloadButton.textContent = done ? `✓ ${info.filename}` : failed ? `✗ ${info.filename}` : `↓ ${info.filename}${progress}`;
  downloadButton.title = done ? 'Show in folder' : failed ? 'Download failed' : 'Downloading to your Downloads folder';
  if (done || failed) downloadTimer = setTimeout(() => (downloadButton.hidden = true), DOWNLOAD_LINGER_MS);
});

downloadButton.addEventListener('click', () => {
  if (shownDownload !== undefined && downloadButton.classList.contains('done')) window.shell.revealDownload(shownDownload);
});

// ---------------------------------------------------------------------------------------------
// Bar under the top bar: a permission question or the Google sign-in notice for the focused tab.
// The tab views move down while it's shown.

const bar = document.getElementById('bar')!;
const barText = bar.querySelector<HTMLElement>('.bar-text')!;
const barActions = bar.querySelector<HTMLElement>('.bar-actions')!;
let shownBar: Bar | null = null;

function barButton(label: string, choice: string, className = ''): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  button.dataset['choice'] = choice;
  button.className = className;
  if (choice === 'dismiss') {
    button.title = 'Not now';
    button.setAttribute('aria-label', 'Not now');
  }
  return button;
}

window.shell.onBar((next) => {
  shownBar = next;
  bar.hidden = next === null;
  if (!next) return;
  if (next.kind === 'permission') {
    const site = document.createElement('strong');
    site.textContent = next.site;
    barText.replaceChildren(site, ` wants to ${next.request}`);
    barActions.replaceChildren(
      barButton('Allow once', 'once'),
      barButton('Always allow', 'always', 'primary'),
      barButton('Block', 'block'),
      barButton('×', 'dismiss', 'dismiss'),
    );
  } else if (next.kind === 'config-error') {
    barText.textContent = `${next.message} — keeping the previous settings`;
    barActions.replaceChildren(barButton('×', 'dismiss', 'dismiss'));
  } else if (next.kind === 'update') {
    barText.textContent = next.ready ? `lenta ${next.version} is ready to install` : `lenta ${next.version} is out`;
    barActions.replaceChildren(
      barButton(next.ready ? 'Restart now' : 'Open the release page', 'open', 'primary'),
      barButton(next.ready ? 'Later' : 'Not now', 'dismiss'),
    );
  } else if (next.kind === 'new-binds') {
    barText.textContent = `New keys your config.kdl doesn't bind yet: ${next.summary}`;
    barActions.replaceChildren(barButton('Add to config.kdl', 'add', 'primary'), barButton('Not now', 'dismiss'));
  } else {
    barText.textContent = "Google doesn't allow signing in to lenta yet. Open in your default browser?";
    barActions.replaceChildren(barButton('Open in default browser', 'open', 'primary'), barButton('×', 'dismiss', 'dismiss'));
  }
});

bar.addEventListener('click', (event) => {
  const choice = (event.target as HTMLElement).closest<HTMLButtonElement>('button')?.dataset['choice'];
  if (!shownBar || !choice) return;
  if (shownBar.kind === 'permission') window.shell.decidePermission(shownBar.id, choice as PermissionChoice);
  else window.shell.answerNotice(shownBar.id, choice as NoticeChoice);
});

// ---------------------------------------------------------------------------------------------
// Bookmark star: filled when the page is bookmarked; click (or Primary+D) to toggle.

const bookmarkButton = document.getElementById('bookmark') as HTMLButtonElement;

function renderBookmark(state: ShellState): void {
  bookmarkButton.hidden = state.bookmarked === null;
  bookmarkButton.textContent = state.bookmarked ? '★' : '☆';
  bookmarkButton.classList.toggle('on', state.bookmarked === true);
  bookmarkButton.title = state.bookmarked ? 'Remove bookmark' : 'Bookmark this page';
}

bookmarkButton.addEventListener('click', () => window.shell.toggleBookmark());

// ---------------------------------------------------------------------------------------------
// Ad blocker shield: requests blocked on this page; click (or Mod+B) to switch it for the site.

const adblockButton = document.getElementById('adblock') as HTMLButtonElement;
const adblockCount = document.createElement('span');
adblockButton.innerHTML =
  '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M8 1.2 2.5 3.3v4.2c0 3.4 2.3 6.1 5.5 7.3 3.2-1.2 5.5-3.9 5.5-7.3V3.3z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>';
adblockButton.append(adblockCount);

function renderAdblock(state: ShellState): void {
  const status = state.adblock;
  adblockButton.hidden = status === null;
  if (!status) return;
  adblockButton.dataset['state'] = status.state;
  adblockCount.textContent = status.state === 'on' && status.blocked > 0 ? String(status.blocked) : '';
  adblockButton.title =
    status.state === 'off'
      ? `Ad blocker is off for ${status.site}. Click to turn it on (reloads the page).`
      : status.state === 'unavailable'
        ? `Ad blocker: filter lists not downloaded yet. Click to turn it off for ${status.site}.`
        : `Ad blocker: ${status.blocked} request${status.blocked === 1 ? '' : 's'} blocked on this page. Click to turn it off for ${status.site} (reloads the page).`;
}

adblockButton.addEventListener('click', () => window.shell.toggleAdblock());

// ---------------------------------------------------------------------------------------------
// Site permissions indicator: what's remembered for the focused site; click to forget it all.

const sitePerms = document.getElementById('site-perms') as HTMLButtonElement;
const PERMISSION_ICONS: Record<string, [icon: string, name: string]> = {
  camera: ['📷', 'camera'],
  microphone: ['🎙', 'microphone'],
  geolocation: ['📍', 'location'],
  notifications: ['🔔', 'notifications'],
  midi: ['🎹', 'MIDI'],
  'clipboard-read': ['📋', 'clipboard'],
};

function permissionLabel(key: string): [icon: string, name: string] {
  return PERMISSION_ICONS[key] ?? ['↗', `${key.replace(/^external:/, '')} links`];
}

function renderSitePermissions(state: ShellState): void {
  sitePerms.hidden = state.site === null;
  if (!state.site) return;
  sitePerms.replaceChildren(
    ...state.site.permissions.map(({ key, decision }) => {
      const icon = document.createElement('span');
      icon.textContent = permissionLabel(key)[0];
      if (decision === 'block') icon.className = 'blocked';
      return icon;
    }),
  );
  const summary = state.site.permissions.map(({ key, decision }) => `${permissionLabel(key)[1]}: ${decision === 'allow' ? 'allowed' : 'blocked'}`).join(', ');
  sitePerms.title = `${state.site.site} — ${summary}. Click to forget these decisions.`;
}

sitePerms.addEventListener('click', () => {
  if (current.site) window.shell.resetSitePermissions(current.site.origin);
});

// ---------------------------------------------------------------------------------------------
// Minimap: one group of dots per column, one dot per tab.

/**
 * One bar per workspace, top to bottom, the active one highlighted and the trailing empty one
 * hollow. Left out while there's only the first workspace (plus the empty one below it).
 */
function renderWorkspaces(state: ShellState): HTMLElement[] {
  const { index, count } = state.workspace;
  if (count <= 2 && index === 0) return [];
  const stack = document.createElement('div');
  stack.className = 'workspaces';
  stack.title = `Workspace ${index + 1} of ${count}${state.workspace.name !== null ? ` — ${state.workspace.name}` : ''}`;
  for (let i = 0; i < count; i++) {
    const bar = document.createElement('span');
    bar.className = i === index ? 'workspace active' : i === count - 1 ? 'workspace empty' : 'workspace';
    stack.append(bar);
  }
  return [stack];
}

function renderMinimap(state: ShellState): void {
  minimap.replaceChildren(
    ...renderWorkspaces(state),
    ...state.columns.map((column) => {
      const group = document.createElement('div');
      group.className = column.focused ? 'column focused' : 'column';
      for (let i = 0; i < column.tabs; i++) {
        const dot = document.createElement('span');
        dot.className = column.focused && i === column.focusedTab ? 'dot focused' : 'dot';
        if (column.asking.includes(i)) dot.classList.add('asking');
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

const overview = new Overview(
  document.getElementById('overview')!,
  (workspaceId, tabId) => window.shell.overviewPick(workspaceId, tabId),
  (tabId, workspaceId, target) => window.shell.overviewMove(tabId, workspaceId, target),
  (tabId) => window.shell.overviewCloseTab(tabId),
  (query) => window.shell.searchPages(query),
  (url) => window.shell.openUrl(url),
);
window.shell.onOverviewUpdate((payload, tabId) => overview.update(payload, tabId));

window.shell.onOverviewOpen((payload) => {
  urlField.blur();
  overview.open(payload);
});
window.shell.onOverviewClose(() => overview.close());

const workspaceSwitch = new WorkspaceSwitch(document.getElementById('workspace-switch')!);
window.shell.onWorkspaceSwitch((payload) => workspaceSwitch.start(payload));
window.shell.onWorkspaceSwitchEnd(() => workspaceSwitch.end());
window.shell.onOverviewSearch(() => overview.startSearch());

document.addEventListener('keydown', (event) => {
  if (overview.isOpen && overview.handleKey(event)) event.preventDefault();
});
