// No Electron imports (unit-tested); applied via app.userAgentFallback in main.ts.

/**
 * Removes the `Electron/x.y.z` and `<appName>/x.y.z` tokens from Electron's default user agent so
 * sites see a regular Chrome UA (some refuse or degrade "Electron" clients).
 */
export function chromeUserAgent(userAgent: string, appName: string): string {
  const escaped = appName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return userAgent
    .replace(/\sElectron\/\S+/g, '')
    .replace(new RegExp(`\\s${escaped}/\\S+`, 'g'), '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}
