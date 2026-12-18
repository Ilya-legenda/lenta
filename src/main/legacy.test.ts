import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { carryOverLegacyFiles } from './legacy.ts';

function dirs(): { oldDir: string; newDir: string } {
  const root = mkdtempSync(path.join(tmpdir(), 'lenta-legacy-'));
  const oldDir = path.join(root, 'niri-browser');
  const newDir = path.join(root, 'lenta');
  mkdirSync(oldDir);
  mkdirSync(newDir);
  return { oldDir, newDir };
}

describe('carryOverLegacyFiles', () => {
  it('copies config and session into an empty new folder', () => {
    const { oldDir, newDir } = dirs();
    writeFileSync(path.join(oldDir, 'config.json'), '{"gap":4}');
    writeFileSync(path.join(oldDir, 'session.json'), '{"version":1}');
    writeFileSync(path.join(oldDir, 'Cookies'), 'chromium data');
    assert.deepEqual(carryOverLegacyFiles(oldDir, newDir), ['config.json', 'session.json']);
    assert.equal(readFileSync(path.join(newDir, 'config.json'), 'utf8'), '{"gap":4}');
    assert.equal(readFileSync(path.join(newDir, 'session.json'), 'utf8'), '{"version":1}');
  });

  it('never overwrites files already in the new folder, so it runs only once in effect', () => {
    const { oldDir, newDir } = dirs();
    writeFileSync(path.join(oldDir, 'session.json'), 'old');
    writeFileSync(path.join(newDir, 'session.json'), 'new');
    assert.deepEqual(carryOverLegacyFiles(oldDir, newDir), []);
    assert.equal(readFileSync(path.join(newDir, 'session.json'), 'utf8'), 'new');
  });

  it('does not bring config.json back once it has been converted to config.kdl', () => {
    const { oldDir, newDir } = dirs();
    writeFileSync(path.join(oldDir, 'config.json'), '{"gap":4}');
    writeFileSync(path.join(oldDir, 'session.json'), '{"version":1}');
    writeFileSync(path.join(newDir, 'config.kdl'), 'layout { gaps 8; }');
    assert.deepEqual(carryOverLegacyFiles(oldDir, newDir), ['session.json']);
  });

  it('does nothing without an old folder, or when both are the same folder', () => {
    const { oldDir, newDir } = dirs();
    assert.deepEqual(carryOverLegacyFiles(path.join(oldDir, 'missing'), newDir), []);
    writeFileSync(path.join(newDir, 'config.json'), '{}');
    assert.deepEqual(carryOverLegacyFiles(newDir, newDir), []);
  });
});
