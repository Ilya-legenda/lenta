// Web permission policy. No Electron imports (unit-tested); wired up in main.ts.

/**
 * The only permissions any site gets. Everything else (camera/microphone via "media",
 * geolocation, notifications, MIDI, clipboard read, pointer lock, openExternal, …) is denied
 * until there is a per-site prompt in the top bar.
 */
const ALLOWED: ReadonlySet<string> = new Set(['clipboard-sanitized-write', 'fullscreen']);

export function isPermissionAllowed(permission: string): boolean {
  return ALLOWED.has(permission);
}

/** One log line per denied request (not per check: checks happen constantly). */
export function describeDenial(permission: string, requestingUrl: string): string {
  let origin = requestingUrl;
  try {
    origin = new URL(requestingUrl).origin;
  } catch {
    // keep the raw string
  }
  return `niri-browser: denied "${permission}" permission for ${origin || 'unknown origin'}`;
}
