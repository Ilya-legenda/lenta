import './style.css';
import type { ShellApi } from '../shared/shell-api.ts';

declare global {
  interface Window {
    readonly shell: ShellApi;
  }
}

document.documentElement.dataset['platform'] = window.shell.platform;
