// Web permission policy. No Electron imports (unit-tested); wired up in main.ts.

/**
 * What a site can be asked for and remembered per origin. Electron's "media" splits into camera
 * and microphone; "midi"/"midiSysex" are one; links into other apps are per scheme.
 */
export type SiteKey = 'camera' | 'microphone' | 'geolocation' | 'notifications' | 'midi' | 'clipboard-read' | `external:${string}`;

export type Decision = 'allow' | 'block';

export type Classification =
  | { readonly kind: 'allow' }
  | { readonly kind: 'deny' }
  /** Ask the user (unless every key already has a remembered decision). */
  | { readonly kind: 'ask'; readonly keys: readonly SiteKey[] };

/** Granted to every site without asking. */
const ALWAYS_ALLOWED: ReadonlySet<string> = new Set(['clipboard-sanitized-write', 'fullscreen']);

/** Links any site may hand to the OS without asking (mail and phone apps). */
const EXTERNAL_ALWAYS: ReadonlySet<string> = new Set(['mailto:', 'tel:']);

/**
 * Schemes never handed to the OS, whatever the user says: file system and network shares, the
 * browser's own schemes, and Windows handlers with a history of remote-code-execution abuse.
 */
const EXTERNAL_NEVER: ReadonlySet<string> = new Set([
  'file:', 'smb:', 'afp:', 'nfs:', 'cifs:', 'ftp:', 'sftp:', 'webdav:', 'dav:',
  'http:', 'https:', 'javascript:', 'vbscript:', 'data:', 'blob:', 'about:', 'chrome:', 'devtools:', 'view-source:',
  'ms-msdt:', 'search-ms:', 'search:', 'ms-officecmd:', 'ms-word:', 'ms-excel:', 'ms-powerpoint:',
]);

const SIMPLE_KEYS: ReadonlySet<string> = new Set(['geolocation', 'notifications', 'clipboard-read']);

export interface RequestDetails {
  /** For "media": which devices the page wants. */
  readonly mediaTypes?: readonly string[];
  /** For "openExternal": the link being opened. */
  readonly externalURL?: string;
}

/** Decides what a permission *request* needs: nothing, a hard no, or asking for these keys. */
export function classifyRequest(permission: string, details: RequestDetails = {}): Classification {
  if (ALWAYS_ALLOWED.has(permission)) return { kind: 'allow' };
  if (SIMPLE_KEYS.has(permission)) return { kind: 'ask', keys: [permission as SiteKey] };
  if (permission === 'midi' || permission === 'midiSysex') return { kind: 'ask', keys: ['midi'] };
  if (permission === 'media') {
    const types = details.mediaTypes ?? [];
    const keys: SiteKey[] = [];
    if (types.includes('video')) keys.push('camera');
    if (types.includes('audio')) keys.push('microphone');
    return keys.length > 0 ? { kind: 'ask', keys } : { kind: 'deny' };
  }
  if (permission === 'openExternal') {
    const scheme = schemeOf(details.externalURL);
    if (scheme === undefined || EXTERNAL_NEVER.has(scheme)) return { kind: 'deny' };
    if (EXTERNAL_ALWAYS.has(scheme)) return { kind: 'allow' };
    return { kind: 'ask', keys: [`external:${scheme}`] };
  }
  return { kind: 'deny' };
}

/**
 * What a permission *check* (navigator.permissions.query, notifications, device labels) is
 * about. Checks never prompt: they're answered from remembered decisions only.
 */
export function classifyCheck(permission: string, mediaType?: string): 'allow' | 'deny' | SiteKey {
  if (ALWAYS_ALLOWED.has(permission)) return 'allow';
  if (SIMPLE_KEYS.has(permission)) return permission as SiteKey;
  if (permission === 'midi' || permission === 'midiSysex') return 'midi';
  if (permission === 'media') return mediaType === 'video' ? 'camera' : mediaType === 'audio' ? 'microphone' : 'deny';
  return 'deny';
}

export function isSiteKey(value: string): value is SiteKey {
  return ['camera', 'microphone', 'midi', ...SIMPLE_KEYS].includes(value) || /^external:[a-z][a-z0-9+.-]*:$/.test(value);
}

const PHRASES: Record<string, string> = {
  camera: 'use your camera',
  microphone: 'use your microphone',
  geolocation: 'know your location',
  notifications: 'show notifications',
  midi: 'use your MIDI devices',
  'clipboard-read': 'read your clipboard',
};

/** "use your camera and microphone", "open zoommtg: links in another app", … */
export function describeKeys(keys: readonly SiteKey[]): string {
  if (keys.length === 2 && keys.includes('camera') && keys.includes('microphone')) return 'use your camera and microphone';
  const phrases = keys.map((key) => (key.startsWith('external:') ? `open ${key.slice('external:'.length)} links in another app` : PHRASES[key] ?? key));
  return phrases.length <= 1 ? (phrases[0] ?? '') : `${phrases.slice(0, -1).join(', ')} and ${phrases.at(-1)}`;
}

/**
 * What a page is told when it reads a permission's state (`Notification.permission`,
 * `navigator.permissions.query`). Electron's checks are yes/no, so without this an undecided
 * permission would read as "denied" and some sites would never offer to ask.
 */
export type ReportedState = 'granted' | 'denied' | 'prompt';

/** Names pages query that map to a site key (others keep the browser's own answer). */
export function queryNameToKey(name: string): SiteKey | undefined {
  return ['notifications', 'geolocation', 'camera', 'microphone', 'midi', 'clipboard-read'].includes(name) ? (name as SiteKey) : undefined;
}

export function reportedState(decision: Decision | undefined): ReportedState {
  return decision === 'allow' ? 'granted' : decision === 'block' ? 'denied' : 'prompt';
}

/** Pages that can actually be asked: secure contexts (https, and http only on localhost). */
export function canPrompt(url: string): boolean {
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === 'https:' || (protocol === 'http:' && (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]'));
  } catch {
    return false;
  }
}

/** The origin a permission is remembered for, or undefined for opaque/unusable URLs. */
export function originOf(url: string): string | undefined {
  try {
    const origin = new URL(url).origin;
    return origin && origin !== 'null' ? origin : undefined;
  } catch {
    return undefined;
  }
}

/**
 * One log line per denied request (not per check: checks happen constantly). Only origins and
 * schemes are logged, never full URLs (paths, queries, mail addresses, phone numbers).
 */
export function describeDenial(permission: string, requestingUrl: string, externalURL?: string): string {
  const origin = originOf(requestingUrl) ?? (requestingUrl || 'unknown origin');
  const target = permission === 'openExternal' ? ` (link scheme "${schemeOf(externalURL) ?? 'unknown'}")` : '';
  return `lenta: denied "${permission}" permission for ${origin}${target}`;
}

function schemeOf(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    return new URL(url).protocol.toLowerCase();
  } catch {
    return undefined;
  }
}
