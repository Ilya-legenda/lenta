import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { loadSession, parseSession, SESSION_FILE, SessionWriter, type Session } from './session.ts';

const SESSION: Session = {
  version: 1,
  focusedColumn: 1,
  columns: [
    { tabs: [{ url: 'https://example.com/', title: 'Example' }], focusedTab: 0, width: 0.5, maximized: false },
    {
      tabs: [
        { url: '', title: 'New tab' },
        { url: 'https://github.com/YaLTeR/niri', title: 'niri' },
      ],
      focusedTab: 1,
      width: 2 / 3,
      maximized: true,
    },
  ],
};

function tempDir(): string {
  return mkdtempSync(path.join(tmpdir(), 'niri-session-'));
}

describe('parseSession', () => {
  it('round-trips through JSON', () => {
    assert.deepEqual(parseSession(JSON.parse(JSON.stringify(SESSION))), SESSION);
  });

  it('rejects unusable input', () => {
    for (const bad of [null, [], {}, { version: 2, columns: [] }, { version: 1, columns: 'x' }, { version: 1, columns: [] }]) {
      assert.equal(parseSession(bad), undefined, JSON.stringify(bad));
    }
  });

  it('drops bad tabs and then empty columns, and repairs bad fields', () => {
    const session = parseSession({
      version: 1,
      focusedColumn: -3,
      columns: [
        { tabs: [{ url: 'javascript:alert(1)' }, { nope: true }] },
        { tabs: [{ url: 'https://a.example/' }], width: 7, focusedTab: 'x', maximized: 'yes' },
      ],
    });
    assert.deepEqual(session, {
      version: 1,
      focusedColumn: 0,
      columns: [{ tabs: [{ url: 'https://a.example/', title: '' }], focusedTab: 0, width: 0.5, maximized: false }],
    });
  });
});

describe('loadSession', () => {
  it('returns undefined for a missing or corrupt file', () => {
    const dir = tempDir();
    assert.equal(loadSession(dir), undefined);
    writeFileSync(path.join(dir, SESSION_FILE), '{"version":1,');
    assert.equal(loadSession(dir), undefined);
  });
});

describe('SessionWriter', () => {
  it('coalesces scheduled writes and saves the latest state after the debounce', () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      const dir = tempDir();
      const writer = new SessionWriter(dir, 1000);
      let reads = 0;
      writer.schedule(() => (reads++, { ...SESSION, focusedColumn: 0 }));
      writer.schedule(() => (reads++, SESSION));
      mock.timers.tick(999);
      assert.equal(existsSync(path.join(dir, SESSION_FILE)), false);
      mock.timers.tick(1);
      assert.equal(reads, 1);
      assert.deepEqual(loadSession(dir), SESSION);
      assert.equal(existsSync(path.join(dir, `${SESSION_FILE}.tmp`)), false);
    } finally {
      mock.timers.reset();
    }
  });

  it('flush writes immediately, and is a no-op with nothing pending', () => {
    const dir = tempDir();
    const writer = new SessionWriter(dir, 60_000);
    writer.flush();
    assert.equal(existsSync(path.join(dir, SESSION_FILE)), false);
    writer.schedule(() => SESSION);
    writer.flush();
    assert.deepEqual(JSON.parse(readFileSync(path.join(dir, SESSION_FILE), 'utf8')), SESSION);
  });
});
