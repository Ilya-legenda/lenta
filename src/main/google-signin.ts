// Google sign-in fallback. No Electron imports (unit-tested).

/**
 * Google refuses to sign in to its accounts from Electron-based browsers ("This browser or app
 * may not be secure"). lenta doesn't spoof its way around that; instead, when that page shows
 * up, it offers to finish in the default browser. Returns the URL to open there — the page the
 * user was signing in to (`continue`), else Google's sign-in — or undefined for any other page.
 */
export function googleSignInBlockTarget(url: string): string | undefined {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'accounts.google.com' || !/\/signin\/rejected\/?$/.test(parsed.pathname)) {
    return undefined;
  }
  const next = parsed.searchParams.get('continue');
  if (next) {
    try {
      const target = new URL(next);
      if (target.protocol === 'https:' || target.protocol === 'http:') return target.href;
    } catch {
      // fall through
    }
  }
  return 'https://accounts.google.com/';
}
