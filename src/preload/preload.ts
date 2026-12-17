import { contextBridge, ipcRenderer } from 'electron';
import { IPC } from '../shared/constants.ts';
import type { OverviewPayload, ScreenRect, ShellApi, ShellState } from '../shared/shell-api.ts';

const api: ShellApi = {
  platform: process.platform,
  onFocusRing(listener) {
    ipcRenderer.on(IPC.focusRing, (_event, rect: ScreenRect | null) => listener(rect));
  },
  onState(listener) {
    ipcRenderer.on(IPC.state, (_event, state: ShellState) => listener(state));
  },
  onFocusUrl(listener) {
    ipcRenderer.on(IPC.focusUrl, () => listener());
  },
  onOverviewOpen(listener) {
    ipcRenderer.on(IPC.overviewOpen, (_event, payload: OverviewPayload) => listener(payload));
  },
  onOverviewClose(listener) {
    ipcRenderer.on(IPC.overviewClose, () => listener());
  },
  overviewPick(tabId) {
    ipcRenderer.send(IPC.overviewPick, tabId);
  },
  navigate(text) {
    ipcRenderer.send(IPC.navigate, text);
  },
  cancelEdit() {
    ipcRenderer.send(IPC.cancelEdit);
  },
};

contextBridge.exposeInMainWorld('shell', api);
