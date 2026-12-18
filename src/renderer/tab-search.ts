// Matching tabs against an overview search query. Pure; unit-tested.

/** True if every word of `query` appears in the tab's title or URL (case-insensitive). */
export function matchesQuery(query: string, title: string, url: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const haystack = `${title}\n${url}`.toLowerCase();
  return words.every((word) => haystack.includes(word));
}
