// Where a download is saved. No Electron imports (unit-tested).
import path from 'node:path';

/**
 * Makes a server-suggested filename safe to use as a single path component: no directories,
 * no control or reserved characters, never empty or "." / "..".
 */
export function safeFilename(suggested: string): string {
  const base = suggested.split(/[/\\]/).pop() ?? '';
  const cleaned = base
    .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '_')
    .replace(/^[.\s]+$/, '')
    .trim();
  return cleaned || 'download';
}

/**
 * A path in `dir` for `filename` that neither exists nor is `taken` (in-flight downloads):
 * "report.pdf", then "report (1).pdf", "report (2).pdf", …
 */
export function uniqueDownloadPath(dir: string, filename: string, taken: (candidate: string) => boolean): string {
  const name = safeFilename(filename);
  const dot = name.lastIndexOf('.');
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  for (let n = 0; ; n++) {
    const candidate = path.join(dir, n === 0 ? name : `${stem} (${n})${ext}`);
    if (!taken(candidate)) return candidate;
  }
}
