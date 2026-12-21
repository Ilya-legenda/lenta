import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_CONFIG, nearestIndex, parseConfig, parseFraction } from './config.ts';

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
      adblock: false,
      swipeStrip: false,
      historyEnabled: false,
      historyKeepDays: 7,
      updatesCheck: false,
      workspaces: [],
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
      binds: DEFAULT_CONFIG.binds,
      adblock: false,
      swipeStrip: false,
      historyEnabled: false,
      historyKeepDays: 7,
      updatesCheck: false,
      workspaces: [],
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
