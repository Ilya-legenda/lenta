// Web permission policy. No Electron imports (unit-tested); wired up in main.ts.

/**
 * The only permissions any site gets. Everything else (camera/microphone via "media",
 * geolocation, notifications, MIDI, clipboard read, pointer lock, …) is denied until there is
 * a per-site prompt in the top bar.
 */
const ALLOWED: ReadonlySet<string> = new Set(['clipboard-sanitized-write', 'fullscreen']);

/** `openExternal` (handing a link to another app) is allowed only for these schemes. */
const EXTERNAL_SCHEMES: ReadonlySet<string> = new Set(['mailto:', 'tel:']);

/** `externalURL` is only present for `openExternal` requests. */
export function isPermissionAllowed(permission: string, externalURL?: string): boolean {
  if (permission === 'openExternal') {
    const scheme = schemeOf(externalURL);
    return scheme !== undefined && EXTERNAL_SCHEMES.has(scheme);
  }
  return ALLOWED.has(permission);
}

/**
 * One log line per denied request (not per check: checks happen constantly). Only origins and
 * schemes are logged, never full URLs (paths, queries, mail addresses, phone numbers).
 */
export function describeDenial(permission: string, requestingUrl: string, externalURL?: string): string {
  let origin = requestingUrl;
  try {
    origin = new URL(requestingUrl).origin;
  } catch {
    // keep the raw string
  }
  const target = permission === 'openExternal' ? ` (link scheme "${schemeOf(externalURL) ?? 'unknown'}")` : '';
  return `niri-browser: denied "${permission}" permission for ${origin || 'unknown origin'}${target}`;
}

function schemeOf(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    return new URL(url).protocol.toLowerCase();
  } catch {
    return undefined;
  }
}
