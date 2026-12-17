// Site checks shared by main and the tab preload. Pure; unit-tested.

/**
 * Google's sign-in pages refuse browsers they consider "embedded" (any Electron app), even with
 * a clean Chrome user agent. There, and only there, lenta presents itself as Firefox.
 */
export function isGoogleSignIn(url: string): boolean {
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === 'https:' && hostname === 'accounts.google.com';
  } catch {
    return false;
  }
}
