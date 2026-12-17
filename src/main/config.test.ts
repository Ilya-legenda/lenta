import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CONFIG_FILE, DEFAULT_CONFIG, loadConfig, nearestIndex, parseConfig, parseFraction } from './config.ts';

describe('parseFraction', () => {
  it('accepts numbers, decimal strings and a/b strings in (0, 1]', () => {
    assert.equal(parseFraction(0.5), 0.5);
    assert.equal(parseFraction('0.25'), 0.25);
    assert.equal(parseFraction('2/3'), 2 / 3);
    assert.equal(parseFraction(' 1 / 1 '), 1);
  });

  it('rejects anything else', () => {
    for (const bad of [0, 1.5, '3/2', '1/0', 'half', '', null, [], -0.5]) {
      assert.equal(parseFraction(bad), undefined, JSON.stringify(bad));
    }
  });
});

describe('parseConfig', () => {
  it('returns defaults for an empty object', () => {
    assert.deepEqual(parseConfig({}), { config: DEFAULT_CONFIG, warnings: [] });
  });

  it('reads every setting', () => {
    const { config, warnings } = parseConfig({
      mod: 'meta',
      gap: 12,
      widthPresets: ['1/4', 0.5, '3/4', 1],
      defaultWidth: '3/4',
      searchUrl: 'https://www.google.com/search?q=%s',
      animationMs: 0,
      discardAfterMinutes: 0.5,
    });
    assert.deepEqual(warnings, []);
    assert.deepEqual(config, {
      mod: 'meta',
      gap: 12,
      widthPresets: [0.25, 0.5, 0.75, 1],
      defaultWidthIndex: 2,
      searchUrl: 'https://www.google.com/search?q=%s',
      animationMs: 0,
      discardAfterMinutes: 0.5,
    });
  });

  it('falls back per setting and explains why', () => {
    const { config, warnings } = parseConfig({
      mod: 'super',
      gap: -1,
      widthPresets: ['1/2', 'big'],
      searchUrl: 'ddg',
      animationMs: 1.5,
      discardAfterMinutes: -1,
    });
    assert.deepEqual(config, DEFAULT_CONFIG);
    assert.equal(warnings.length, 6);
    assert.match(warnings[0]!, /^mod: expected/);
  });

  it('snaps defaultWidth to the nearest preset', () => {
    assert.equal(parseConfig({ defaultWidth: 0.6 }).config.defaultWidthIndex, 2);
    assert.equal(nearestIndex([0.25, 0.5], 0.3), 0);
  });

  it('rejects a non-object', () => {
    assert.equal(parseConfig([1, 2]).warnings.length, 1);
  });
});

describe('loadConfig', () => {
  it('creates an editable default file when missing', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'niri-config-'));
    assert.deepEqual(loadConfig(dir), { config: DEFAULT_CONFIG, warnings: [] });
    const written = JSON.parse(readFileSync(path.join(dir, CONFIG_FILE), 'utf8'));
    assert.deepEqual(written.widthPresets, ['1/3', '1/2', '2/3']);
    assert.deepEqual(parseConfig(written), { config: DEFAULT_CONFIG, warnings: [] });
  });

  it('keeps a broken file untouched and uses defaults', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'niri-config-'));
    const file = path.join(dir, CONFIG_FILE);
    writeFileSync(file, '{ "gap": 4, ');
    const result = loadConfig(dir);
    assert.deepEqual(result.config, DEFAULT_CONFIG);
    assert.match(result.warnings[0]!, /could not read/);
    assert.equal(readFileSync(file, 'utf8'), '{ "gap": 4, ');
  });
});
