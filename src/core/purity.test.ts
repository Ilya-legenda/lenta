// Guards the "zero platform imports" rule for src/core: every non-test module may only import
// other modules inside src/core via relative paths.
import { it } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const coreDir = dirname(fileURLToPath(import.meta.url));

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [path] : [];
  });
}

it('src/core imports nothing outside src/core', () => {
  const specifier = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)['"]([^'"]+)['"]/g;
  const offenders: string[] = [];
  for (const file of sourceFiles(coreDir)) {
    for (const [, spec] of readFileSync(file, 'utf8').matchAll(specifier)) {
      const inside = spec!.startsWith('.') && !relative(coreDir, resolve(dirname(file), spec!)).startsWith('..');
      if (!inside) offenders.push(`${relative(coreDir, file)}: ${spec}`);
    }
  }
  assert.deepEqual(offenders, []);
});
