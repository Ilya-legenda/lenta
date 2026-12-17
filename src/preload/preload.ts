import { contextBridge } from 'electron';
import type { ShellApi } from '../shared/shell-api.ts';

const api: ShellApi = {
  platform: process.platform,
};

contextBridge.exposeInMainWorld('shell', api);
