import { contextBridge, ipcRenderer } from 'electron';
import { IPC } from '../shared/constants.ts';
import type { ScreenRect, ShellApi } from '../shared/shell-api.ts';

const api: ShellApi = {
  platform: process.platform,
  onFocusRing(listener) {
    ipcRenderer.on(IPC.focusRing, (_event, rect: ScreenRect | null) => listener(rect));
  },
};

contextBridge.exposeInMainWorld('shell', api);
