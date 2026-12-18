import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DEFAULT_CONFIG } from './config.ts';
import { CONFIG_FILE, LEGACY_JSON_FILE, loadConfig, reloadErrorMessage } from './config-file.ts';

function tempDir(): string {
  return mkdtempSync(path.join(tmpdir(), 'lenta-config-'));
}

describe('loadConfig', () => {
  it('creates a commented config.kdl with the defaults on a fresh install', () => {
    const dir = tempDir();
    const { config, warnings, file } = loadConfig(dir);
    assert.equal(file, path.join(dir, CONFIG_FILE));
    assert.deepEqual(warnings, []);
    assert.equal(config.gap, DEFAULT_CONFIG.gap);
    const text = readFileSync(file, 'utf8');
    assert.match(text, /^\/\/ lenta configuration/);
    assert.match(text, /mod-key "Alt"/);
    // A second start reads the file it created, with the same result.
    assert.deepEqual(loadConfig(dir).warnings, []);
  });

  it('converts a legacy config.json once and keeps it as .bak', () => {
    const dir = tempDir();
    writeFileSync(path.join(dir, LEGACY_JSON_FILE), JSON.stringify({ mod: 'meta', gap: 16, widthPresets: ['1/3', '1/2', '2/3', '1'], discardAfterMinutes: 5 }));
    const { config, warnings } = loadConfig(dir);
    assert.equal(config.mod, 'meta');
    assert.equal(config.gap, 16);
    assert.equal(config.widthPresets.length, 4);
    assert.equal(config.discardAfterMinutes, 5);
    assert.match(warnings.at(-1)!, /converted config\.json to config\.kdl/);
    assert.equal(existsSync(path.join(dir, LEGACY_JSON_FILE)), false);
    assert.equal(existsSync(path.join(dir, `${LEGACY_JSON_FILE}.bak`)), true);
    const again = loadConfig(dir);
    assert.deepEqual(again.warnings, []);
    assert.equal(again.config.gap, 16);
  });

  it('leaves a broken legacy config.json alone and uses defaults', () => {
    const dir = tempDir();
    writeFileSync(path.join(dir, LEGACY_JSON_FILE), '{ "gap": 4, ');
    const { config, warnings } = loadConfig(dir);
    assert.deepEqual(config, DEFAULT_CONFIG);
    assert.match(warnings[0]!, /could not read config\.json/);
    assert.equal(existsSync(path.join(dir, CONFIG_FILE)), false);
    assert.equal(readFileSync(path.join(dir, LEGACY_JSON_FILE), 'utf8'), '{ "gap": 4, ');
  });

  it('never overwrites a config.kdl with errors', () => {
    const dir = tempDir();
    const file = path.join(dir, CONFIG_FILE);
    writeFileSync(file, 'layout { gaps "wide"; }\n');
    const { config, warnings } = loadConfig(dir);
    assert.equal(config.gap, DEFAULT_CONFIG.gap);
    assert.match(warnings[0]!, /^layout\.gaps: expected/);
    assert.equal(readFileSync(file, 'utf8'), 'layout { gaps "wide"; }\n');
  });
});

describe('reloadErrorMessage', () => {
  it('drops the startup fallback wording and names the file once', () => {
    assert.equal(reloadErrorMessage('layout.gaps: expected an integer in [0, 64], got "wide"; using default'), 'config.kdl: layout.gaps: expected an integer in [0, 64], got "wide"');
    assert.equal(reloadErrorMessage('config.kdl is not valid KDL (line 2, column 1: Unexpected end); using defaults'), 'config.kdl is not valid KDL (line 2, column 1: Unexpected end)');
    assert.equal(reloadErrorMessage('could not read config.kdl: ENOENT'), 'config.kdl: could not read config.kdl: ENOENT');
  });
});
