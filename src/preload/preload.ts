import { contextBridge, ipcRenderer } from 'electron';
import { IPC } from '../shared/constants.ts';
import { listenForWheel } from './wheel.ts';
import type { TabId } from '../core/layout/index.ts';
import type { Bar, DownloadInfo, FindResult, OverviewPayload, PageResult, ScreenRect, ShellApi, ShellState, WorkspaceSwitchPayload } from '../shared/shell-api.ts';

const api: ShellApi = {
  platform: process.platform,
  demo: process.argv.includes('--lenta-demo'),
  onFocusRing(listener) {
    ipcRenderer.on(IPC.focusRing, (_event, rect: ScreenRect | null) => listener(rect));
  },
  onState(listener) {
    ipcRenderer.on(IPC.state, (_event, state: ShellState) => listener(state));
  },
  onDropMarker(listener) {
    ipcRenderer.on(IPC.dropMarker, (_event, rect: ScreenRect | null) => listener(rect));
  },
  onFocusShell(listener) {
    ipcRenderer.on(IPC.focusShell, () => listener());
  },
  onFocusUrl(listener) {
    ipcRenderer.on(IPC.focusUrl, () => listener());
  },
  onOverviewOpen(listener) {
    ipcRenderer.on(IPC.overviewOpen, (_event, payload: OverviewPayload) => listener(payload));
  },
  onWorkspaceSwitch(listener) {
    ipcRenderer.on(IPC.workspaceSwitch, (_event, payload: WorkspaceSwitchPayload) => listener(payload));
  },
  onWorkspaceSwitchEnd(listener) {
    ipcRenderer.on(IPC.workspaceSwitchEnd, () => listener());
  },
  onOverviewClose(listener) {
    ipcRenderer.on(IPC.overviewClose, () => listener());
  },
  onOverviewSearch(listener) {
    ipcRenderer.on(IPC.overviewSearch, () => listener());
  },
  onOverviewUpdate(listener) {
    ipcRenderer.on(IPC.overviewUpdate, (_event, payload: OverviewPayload, tabId: TabId | null) => listener(payload, tabId));
  },
  overviewMove(tabId, workspaceId, target) {
    ipcRenderer.send(IPC.overviewMove, tabId, workspaceId, target);
  },
  overviewCloseTab(tabId) {
    ipcRenderer.send(IPC.overviewCloseTab, tabId);
  },
  overviewPick(workspaceId, tabId) {
    ipcRenderer.send(IPC.overviewPick, workspaceId, tabId);
  },
  onFindOpen(listener) {
    ipcRenderer.on(IPC.findOpen, () => listener());
  },
  onFindClose(listener) {
    ipcRenderer.on(IPC.findClose, () => listener());
  },
  onFindResult(listener) {
    ipcRenderer.on(IPC.findResult, (_event, result: FindResult) => listener(result));
  },
  find(text, forward, newSearch) {
    ipcRenderer.send(IPC.find, text, forward, newSearch);
  },
  stopFind() {
    ipcRenderer.send(IPC.findStop);
  },
  onDownload(listener) {
    ipcRenderer.on(IPC.download, (_event, info: DownloadInfo) => listener(info));
  },
  revealDownload(id) {
    ipcRenderer.send(IPC.downloadReveal, id);
  },
  onBar(listener) {
    ipcRenderer.on(IPC.bar, (_event, bar: Bar | null) => listener(bar));
  },
  decidePermission(id, choice) {
    ipcRenderer.send(IPC.permissionDecision, id, choice);
  },
  answerNotice(id, choice) {
    ipcRenderer.send(IPC.noticeAnswer, id, choice);
  },
  resetSitePermissions(origin) {
    ipcRenderer.send(IPC.sitePermissionsReset, origin);
  },
  toggleAdblock() {
    ipcRenderer.send(IPC.adblockToggle);
  },
  toggleBookmark() {
    ipcRenderer.send(IPC.bookmarkToggle);
  },
  searchPages(query) {
    return ipcRenderer.invoke(IPC.searchPages, query) as Promise<PageResult[]>;
  },
  completeUrl(typed) {
    return ipcRenderer.invoke(IPC.completeUrl, typed) as Promise<string>;
  },
  openUrl(url) {
    ipcRenderer.send(IPC.openUrl, url);
  },
  navigate(text) {
    ipcRenderer.send(IPC.navigate, text);
  },
  cancelEdit() {
    ipcRenderer.send(IPC.cancelEdit);
  },
};

contextBridge.exposeInMainWorld('shell', api);

// Mod+wheel and swipes over the top bar and the gaps between tabs.
listenForWheel();
