// Which pages and requests the ad blocker looks at. No Electron imports (unit-tested).
import { getDomain } from 'tldts-experimental';

/**
 * The site a page belongs to for the per-site switch: its registrable domain, so turning the
 * blocker off on www.example.com also covers news.example.com. Private suffixes count as their own
 * sites (alice.github.io ≠ bob.github.io). Hosts without one (localhost, IPs) are their own site.
 * Undefined for anything but http(s).
 */
export function adblockSite(url: string): string | undefined {
  const host = webHost(url);
  if (host === undefined) return undefined;
  return getDomain(host, { allowPrivateDomains: true }) ?? host;
}

/**
 * Sign-in pages the blocker never touches, nor requests to them from other pages: filter lists
 * sometimes catch the scripts and frames of OAuth and SSO flows, and a broken sign-in is worse
 * than an ad. Exact hosts, or a leading dot for any subdomain.
 */
const SIGN_IN_HOSTS: readonly string[] = [
  'accounts.google.com',
  'accounts.youtube.com',
  'login.microsoftonline.com',
  'login.live.com',
  'appleid.apple.com',
  'id.atlassian.com',
  'auth0.com',
  '.auth0.com',
  '.okta.com',
];

/** github.com is a sign-in host only on its login and OAuth pages. */
const GITHUB_SIGN_IN = /^\/(login|session|sessions)(\/|$)/;

export function isSignInUrl(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  const host = parsed.hostname;
  if (host === 'github.com') return GITHUB_SIGN_IN.test(parsed.pathname);
  return SIGN_IN_HOSTS.some((h) => (h.startsWith('.') ? host.endsWith(h) : host === h));
}

/**
 * Whether the blocker works on a page at all: only http(s) pages (never lenta's own pages, which
 * are file: URLs, or devtools), never sign-in pages, never sites the user switched it off for.
 */
export function blocksOnPage(pageUrl: string, isSiteOff: (site: string) => boolean): boolean {
  const site = adblockSite(pageUrl);
  return site !== undefined && !isSignInUrl(pageUrl) && !isSiteOff(site);
}

function webHost(url: string): string | undefined {
  try {
    const parsed = new URL(url);
    return (parsed.protocol === 'https:' || parsed.protocol === 'http:') && parsed.hostname ? parsed.hostname : undefined;
  } catch {
    return undefined;
  }
}
