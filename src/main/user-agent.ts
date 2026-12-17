// No Electron imports (unit-tested); applied via app.userAgentFallback in main.ts.

/**
 * Removes the `Electron/x.y.z` and `<appName>/x.y.z` (e.g. `lenta/0.0.1`) tokens from Electron's
 * default user agent so sites see a regular Chrome UA (some refuse or degrade "Electron" clients).
 */
export function chromeUserAgent(userAgent: string, appName: string): string {
  const escaped = appName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return userAgent
    .replace(/\sElectron\/\S+/g, '')
    .replace(new RegExp(`\\s${escaped}/\\S+`, 'g'), '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** Recent Firefox (checked 2026-12); an outdated version can itself be refused. */
export const FIREFOX_VERSION = '162.0';

/** The Firefox user agent for this platform, used only on Google's sign-in pages. */
export function firefoxUserAgent(platform: string): string {
  const os =
    platform === 'darwin' ? 'Macintosh; Intel Mac OS X 10.15' : platform === 'win32' ? 'Windows NT 10.0; Win64; x64' : 'X11; Linux x86_64';
  return `Mozilla/5.0 (${os}; rv:${FIREFOX_VERSION}) Gecko/20100101 Firefox/${FIREFOX_VERSION}`;
}

/** Drops Chromium's User-Agent Client Hints (`Sec-CH-UA*`), which Firefox never sends. */
export function withoutClientHints(headers: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(headers).filter(([name]) => !name.toLowerCase().startsWith('sec-ch-ua')));
}
