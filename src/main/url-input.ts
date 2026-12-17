// Pure URL-bar input → URL resolution. No Electron imports (unit-tested).

/**
 * Turns what the user typed into a URL to load, or undefined for blank input.
 *
 * - explicit scheme (`https://…`, `file:///…`, `about:blank`, `data:…`) → as is
 * - `localhost[:port][/…]` → http://
 * - contains a space → search
 * - contains a dot → https://
 * - anything else (a bare word) → search
 *
 * `searchUrl` is a template with `%s` for the URI-encoded query.
 */
export function resolveInput(text: string, searchUrl: string): string | undefined {
  const input = text.trim();
  if (input === '') return undefined;

  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(input) || /^(about|data|mailto|view-source|javascript):/i.test(input)) {
    return input;
  }
  if (/^localhost(:\d+)?([/?#]|$)/i.test(input)) return `http://${input}`;
  if (/\s/.test(input) || !input.includes('.')) return search(input, searchUrl);
  return `https://${input}`;
}

export function search(query: string, searchUrl: string): string {
  return searchUrl.replace('%s', encodeURIComponent(query));
}
