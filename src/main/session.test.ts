import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { loadSession, MAX_HISTORY, parseSession, SESSION_FILE, SessionWriter, trimHistory, type Session } from './session.ts';

/** The columns of a v2 file (before workspaces). */
const V2_COLUMNS = {
  focusedColumn: 1,
  columns: [
    { tabs: [{ url: 'https://example.com/', title: 'Example' }], focusedTab: 0, width: 0.5, maximized: false },
    {
      tabs: [
        { url: '', title: 'New tab' },
        {
          url: 'https://github.com/YaLTeR/niri',
          title: 'niri',
          history: {
            entries: [
              { url: '', title: 'New tab' },
              { url: 'https://github.com/YaLTeR/niri', title: 'niri' },
              { url: 'https://github.com/YaLTeR/niri/wiki', title: 'Wiki' },
            ],
            index: 1,
          },
        },
      ],
      focusedTab: 1,
      width: 2 / 3,
      maximized: true,
    },
  ],
};

const SESSION: Session = {
  version: 3,
  workspaces: [V2_COLUMNS, { focusedColumn: 0, columns: [{ tabs: [{ url: 'https://kdl.dev/', title: 'KDL' }], focusedTab: 0, width: 0.5, maximized: false }] }],
  activeWorkspace: 1,
};

function tempDir(): string {
  return mkdtempSync(path.join(tmpdir(), 'niri-session-'));
}

describe('parseSession', () => {
  it('round-trips through JSON', () => {
    assert.deepEqual(parseSession(JSON.parse(JSON.stringify(SESSION))), SESSION);
  });

  it('rejects unusable input', () => {
    for (const bad of [
      null,
      [],
      {},
      { version: 4, workspaces: [] },
      { version: 3, columns: [{ tabs: [{ url: '' }] }] },
      { version: 3, workspaces: [{ columns: [] }] },
      { version: 1, columns: 'x' },
      { version: 2, columns: [] },
    ]) {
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
      version: 3,
      workspaces: [{ focusedColumn: 0, columns: [{ tabs: [{ url: 'https://a.example/', title: '' }], focusedTab: 0, width: 0.5, maximized: false }] }],
      activeWorkspace: 0,
    });
  });

  it('reads a version 2 file (before workspaces) as a single workspace', () => {
    assert.deepEqual(parseSession({ version: 2, ...V2_COLUMNS }), { version: 3, workspaces: [V2_COLUMNS], activeWorkspace: 0 });
  });

  it('drops empty workspaces; the active one follows', () => {
    const tab = { tabs: [{ url: 'https://a.example/', title: 'A' }] };
    const session = parseSession({
      version: 3,
      activeWorkspace: 2,
      workspaces: [{ columns: [tab] }, { columns: [{ tabs: [{ url: 'javascript:x' }] }] }, 'junk', { columns: [tab] }],
    });
    assert.equal(session?.workspaces.length, 2);
    assert.equal(session?.activeWorkspace, 0);
    assert.equal(parseSession({ version: 3, activeWorkspace: 7, workspaces: [{ columns: [tab] }, { columns: [tab] }] })?.activeWorkspace, 1);
  });
});

describe('session history', () => {
  it('reads a version 1 file (no history)', () => {
    const columns = { focusedColumn: 0, columns: [{ tabs: [{ url: 'https://a.example/', title: 'A' }], focusedTab: 0, width: 0.5, maximized: false }] };
    assert.deepEqual(parseSession({ version: 1, ...columns }), { version: 3, workspaces: [columns], activeWorkspace: 0 });
  });

  it('drops unsafe entries but keeps the history around the shown one', () => {
    const session = parseSession({
      version: 2,
      columns: [
        {
          tabs: [
            {
              url: 'https://b.example/',
              history: {
                entries: [{ url: 'https://a.example/', title: 'A' }, { url: 'javascript:alert(1)' }, { url: 'https://b.example/', title: 'B' }],
                index: 2,
              },
            },
          ],
        },
      ],
    });
    assert.deepEqual(session?.workspaces[0]?.columns[0]?.tabs[0]?.history, {
      entries: [
        { url: 'https://a.example/', title: 'A' },
        { url: 'https://b.example/', title: 'B' },
      ],
      index: 1,
    });
  });

  it('drops the whole history when the shown entry is unusable', () => {
    const session = parseSession({
      version: 2,
      columns: [{ tabs: [{ url: 'https://a.example/', history: { entries: [{ url: 'https://a.example/' }, { url: 'file:///x' }, { url: 'chrome://settings' }], index: 2 } }] }],
    });
    assert.equal(session?.workspaces[0]?.columns[0]?.tabs[0]?.history, undefined);
  });
});

describe('trimHistory', () => {
  const entries = (n: number) => Array.from({ length: n }, (_, i) => ({ url: `https://e.example/${i}`, title: String(i) }));

  it('keeps short histories whole and drops single entries', () => {
    assert.deepEqual(trimHistory(entries(3), 1), { entries: entries(3), index: 1 });
    assert.equal(trimHistory(entries(1), 0), undefined);
    assert.equal(trimHistory(entries(3), 5), undefined);
  });

  it('keeps the shown entry, mostly back history, and at most MAX_HISTORY entries', () => {
    const trimmed = trimHistory(entries(200), 150)!;
    assert.equal(trimmed.entries.length, MAX_HISTORY);
    assert.equal(trimmed.entries[trimmed.index]!.url, 'https://e.example/150');
    assert.equal(trimmed.entries.length - 1 - trimmed.index, 10, 'ten forward entries');
  });

  it('uses the whole budget for back history at the end of the list', () => {
    const trimmed = trimHistory(entries(80), 79)!;
    assert.equal(trimmed.index, MAX_HISTORY - 1);
    assert.equal(trimmed.entries[0]!.url, 'https://e.example/30');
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
      writer.schedule(() => (reads++, { ...SESSION, activeWorkspace: 0 }));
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
