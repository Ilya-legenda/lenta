// lenta's own pages, bundled next to main.cjs.
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const NEW_TAB_URL = pathToFileURL(path.join(__dirname, 'renderer', 'newtab.html')).href;
export const CRASHED_URL = pathToFileURL(path.join(__dirname, 'renderer', 'crashed.html')).href;
