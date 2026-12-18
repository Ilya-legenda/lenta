import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { matchesQuery } from './tab-search.ts';

describe('matchesQuery', () => {
  const title = 'niri: A scrollable-tiling Wayland compositor';
  const url = 'https://github.com/YaLTeR/niri';

  it('matches every word anywhere in title or URL, ignoring case', () => {
    assert.equal(matchesQuery('niri', title, url), true);
    assert.equal(matchesQuery('GITHUB wayland', title, url), true);
    assert.equal(matchesQuery('yalter scroll', title, url), true);
  });

  it('needs all words', () => {
    assert.equal(matchesQuery('niri firefox', title, url), false);
  });

  it('matches everything for an empty or blank query', () => {
    assert.equal(matchesQuery('', title, url), true);
    assert.equal(matchesQuery('   ', '', ''), true);
  });
});
