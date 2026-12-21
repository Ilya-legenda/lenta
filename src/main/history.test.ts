import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Bookmarks, BOOKMARKS_FILE } from './bookmarks.ts';
import { History, HISTORY_FILE, isHistoryUrl, typedForm } from './history.ts';

const DAY = 24 * 60 * 60 * 1000;
const NOW = 1_800_000_000_000;
const tempDir = (): string => mkdtempSync(path.join(os.tmpdir(), 'lenta-history-'));

describe('History', () => {
  it('remembers web pages only, counting visits and keeping the latest title', () => {
    const h = new History(undefined, 90, NOW);
    h.visit('https://github.com/YaLTeR/niri', 'niri', NOW);
    h.visit('https://github.com/YaLTeR/niri', '', NOW + 5000);
    h.setTitle('https://github.com/YaLTeR/niri', 'GitHub - niri');
    for (const url of ['file:///x/newtab.html', 'about:blank', 'data:text/html,hi', 'devtools://x', 'javascript:alert(1)']) h.visit(url, 'x', NOW);
    assert.equal(h.size, 1);
    assert.deepEqual(h.get('https://github.com/YaLTeR/niri'), { url: 'https://github.com/YaLTeR/niri', title: 'GitHub - niri', visits: 2, lastVisit: NOW + 5000 });
  });

  it("doesn't count the same page twice within a second (a reload, a redirect back)", () => {
    const h = new History(undefined, 90, NOW);
    h.visit('https://a.example/', 'A', NOW);
    h.visit('https://a.example/', 'A', NOW + 300);
    assert.equal(h.get('https://a.example/')?.visits, 1);
  });

  it('finds pages by every word, often and lately visited first', () => {
    const h = new History(undefined, 365, NOW);
    h.visit('https://old.example/rust', 'Rust book', NOW - 200 * DAY);
    for (let i = 0; i < 3; i++) h.visit('https://doc.rust-lang.org/book/', 'The Rust Programming Language', NOW - i * 2 * DAY);
    h.visit('https://news.example/', 'News', NOW);
    assert.deepEqual(
      h.search('rust', 10, NOW).map((e) => e.url),
      ['https://doc.rust-lang.org/book/', 'https://old.example/rust'],
    );
    assert.deepEqual(h.search('rust programming', 10, NOW).length, 1);
    assert.deepEqual(h.search('', 10, NOW), []);
    assert.equal(h.search('rust', 1, NOW).length, 1);
  });

  it('completes typed text to a host, then to a whole address', () => {
    const h = new History(undefined, 90, NOW);
    h.visit('https://github.com/YaLTeR/niri', 'niri', NOW);
    h.visit('https://github.com/Ilya-legenda/lenta', 'lenta', NOW - DAY);
    h.visit('https://www.wikipedia.org/', 'Wikipedia', NOW);
    assert.equal(h.complete('git', NOW), 'hub.com/');
    assert.equal(h.complete('GIT', NOW), 'hub.com/', 'case-insensitive');
    assert.equal(h.complete('github.com/', NOW), 'YaLTeR/niri');
    assert.equal(h.complete('github.com/I', NOW), 'lya-legenda/lenta');
    assert.equal(h.complete('wiki', NOW), 'pedia.org/', 'www. is skipped');
    assert.equal(h.complete('https://git', NOW), 'hub.com/');
    assert.equal(h.complete('github.com/YaLTeR/niri', NOW), '', 'nothing left to add');
    assert.equal(h.complete('rust lang', NOW), '', 'no completion for words');
    assert.equal(h.complete('', NOW), '');
  });

  it('forgets pages not visited within keepDays', () => {
    const h = new History(undefined, 30, NOW);
    h.visit('https://old.example/', 'Old', NOW - 31 * DAY);
    h.visit('https://new.example/', 'New', NOW - 29 * DAY);
    h.setKeepDays(30, NOW);
    assert.equal(h.get('https://old.example/'), undefined);
    assert.ok(h.get('https://new.example/'));
  });

  it('saves on flush and reloads, dropping malformed and expired entries', () => {
    const dir = tempDir();
    const h = new History(dir, 90, NOW);
    h.visit('https://a.example/', 'A', NOW);
    h.flush();
    const saved = JSON.parse(readFileSync(path.join(dir, HISTORY_FILE), 'utf8'));
    assert.equal(saved.version, 1);
    assert.equal(saved.entries.length, 1);
    saved.entries.push({ url: 'javascript:x' }, 'junk', { url: 'https://gone.example/', visits: 3, lastVisit: NOW - 400 * DAY });
    writeFileSync(path.join(dir, HISTORY_FILE), JSON.stringify(saved));
    const again = new History(dir, 90, NOW);
    assert.equal(again.size, 1);
    assert.equal(again.get('https://a.example/')?.title, 'A');
  });

  it('clears everything at once', () => {
    const dir = tempDir();
    const h = new History(dir, 90, NOW);
    h.visit('https://a.example/', 'A', NOW);
    h.clear();
    assert.equal(h.size, 0);
    assert.equal(new History(dir, 90, NOW).size, 0);
  });

  it('knows which URLs are pages and how they are typed', () => {
    assert.equal(isHistoryUrl('http://localhost:3000/x'), true);
    assert.equal(isHistoryUrl('https://'), false);
    assert.equal(typedForm('https://www.example.com/a'), 'example.com/a');
  });
});

describe('Bookmarks', () => {
  it('toggles web pages on and off, and saves at once', () => {
    const dir = tempDir();
    const b = new Bookmarks(dir);
    assert.equal(b.toggle('https://kdl.dev/', 'KDL', NOW), true);
    assert.equal(b.has('https://kdl.dev/'), true);
    assert.equal(b.toggle('file:///x/newtab.html', 'New tab', NOW), false);
    assert.deepEqual(JSON.parse(readFileSync(path.join(dir, BOOKMARKS_FILE), 'utf8')), { version: 1, bookmarks: [{ url: 'https://kdl.dev/', title: 'KDL', added: NOW }] });
    assert.equal(new Bookmarks(dir).has('https://kdl.dev/'), true);
    assert.equal(b.toggle('https://kdl.dev/', 'KDL', NOW), false);
    assert.equal(new Bookmarks(dir).has('https://kdl.dev/'), false);
  });

  it('finds bookmarks by every word, newest first', () => {
    const b = new Bookmarks();
    b.toggle('https://doc.rust-lang.org/book/', 'The Rust Book', NOW - DAY);
    b.toggle('https://rust-lang.org/', 'Rust', NOW);
    b.toggle('https://kdl.dev/', 'KDL', NOW);
    assert.deepEqual(
      b.search('rust', 10).map((x) => x.url),
      ['https://rust-lang.org/', 'https://doc.rust-lang.org/book/'],
    );
    assert.deepEqual(b.search('rust book', 10).length, 1);
  });

  it('starts empty from a missing or corrupt file', () => {
    const dir = tempDir();
    writeFileSync(path.join(dir, BOOKMARKS_FILE), '{ nope');
    assert.equal(new Bookmarks(dir).has('https://kdl.dev/'), false);
  });
});
