import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_CONFIG } from './config.ts';
import { parseConfigKdl, renderConfigKdl } from './config-kdl.ts';

const close = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((x, i) => Math.abs(x - b[i]!) < 1e-4);

/** The built-in bindings as written into a config.kdl generated on `platform` (no platform tag). */
const writtenDefaults = (platform: string) =>
  DEFAULT_CONFIG.binds.filter((b) => !b.platform || (b.platform === 'mac') === (platform === 'darwin')).map(({ code, mods, action, cooldownMs }) => ({ mods, code, action, ...(cooldownMs ? { cooldownMs } : {}) }));

describe('parseConfigKdl', () => {
  it('reads every setting from niri-style KDL', () => {
    const { config, warnings } = parseConfigKdl(`
      input { mod-key "Super"; }
      layout {
          gaps 12
          preset-column-widths {
              proportion 0.25
              proportion 0.5
              proportion 0.75
          }
          default-column-width { proportion 0.75; }
      }
      animations { duration-ms 150; }
      search-url "https://www.google.com/search?q=%s"
      tabs { discard-after-minutes 10; }
      adblock { enabled #false; }
      gestures { swipe-strip #false; }
      history { enabled #false; keep-days 7; }
      updates { check #false; }
      workspace "work"
      workspace "chat"
    `);
    assert.deepEqual(warnings, []);
    assert.deepEqual(config, {
      mod: 'meta',
      gap: 12,
      widthPresets: [0.25, 0.5, 0.75],
      defaultWidthIndex: 2,
      searchUrl: 'https://www.google.com/search?q=%s',
      animationMs: 150,
      discardAfterMinutes: 10,
      binds: DEFAULT_CONFIG.binds,
      adblock: false,
      swipeStrip: false,
      historyEnabled: false,
      historyKeepDays: 7,
      updatesCheck: false,
      workspaces: ['work', 'chat'],
    });
  });

  it('wants distinct workspace names', () => {
    assert.deepEqual(parseConfigKdl('workspace "a"\nworkspace "a"').errors, ['workspace: expected distinct names of 1 to 32 characters, got ["a","a"]; using default']);
    assert.deepEqual(parseConfigKdl('workspace ""').config.workspaces, []);
    assert.match(renderConfigKdl({ ...DEFAULT_CONFIG, workspaces: ['chat'] }, 'linux'), /^workspace "chat"$/m);
    assert.match(renderConfigKdl(DEFAULT_CONFIG, 'linux'), /^\/\/ workspace "chat"$/m);
  });

  it('turns the ad blocker on by default and rejects anything but a boolean', () => {
    assert.equal(parseConfigKdl('').config.adblock, true);
    assert.equal(parseConfigKdl('adblock { enabled #true; }').config.adblock, true);
    const { config, errors } = parseConfigKdl('adblock { enabled "no"; }');
    assert.equal(config.adblock, true);
    assert.deepEqual(errors, ['adblock.enabled: expected #true or #false, got "no"; using default']);
    assert.match(parseConfigKdl('adblock { enabled true; }').errors[0] ?? '', /add a leading #/);
  });

  it('accepts Option/Cmd spellings of the modifier and `animations { off }`', () => {
    assert.equal(parseConfigKdl('input { mod-key "Option"; }').config.mod, 'alt');
    assert.equal(parseConfigKdl('input { mod-key "cmd"; }').config.mod, 'meta');
    assert.equal(parseConfigKdl('animations { off; }').config.animationMs, 0);
  });

  it('uses defaults for an empty file', () => {
    assert.deepEqual(parseConfigKdl(''), { config: DEFAULT_CONFIG, warnings: [], errors: [] });
  });

  it('warns in config.kdl terms and keeps the other settings', () => {
    const { config, warnings } = parseConfigKdl(`
      input { mod-key "Hyper"; }
      layout { gaps -3; preset-column-widths { fixed 800; } }
      tabs { discard-after-minutes 15; }
    `);
    assert.equal(config.discardAfterMinutes, 15);
    assert.equal(config.mod, DEFAULT_CONFIG.mod);
    assert.equal(config.gap, DEFAULT_CONFIG.gap);
    assert.match(warnings.join('\n'), /^input\.mod-key: expected/m);
    assert.match(warnings.join('\n'), /^layout\.gaps: expected/m);
    assert.match(warnings.join('\n'), /^layout\.preset-column-widths: expected/m);
  });

  it('separates errors (block a live reload) from warnings about unknown settings', () => {
    assert.deepEqual(parseConfigKdl('layout { gaps 4; center-focused-column "always"; }').errors, []);
    assert.equal(parseConfigKdl('layout { gaps 400; }').errors.length, 1);
    assert.equal(parseConfigKdl('layout {').errors.length, 1);
  });

  it('warns about unknown settings with their line, without failing', () => {
    const { config, warnings } = parseConfigKdl('layout {\n  gaps 4\n  center-focused-column "always"\n}\nprefer-no-csd\n');
    assert.equal(config.gap, 4);
    assert.deepEqual(warnings, [
      'unknown setting "layout.center-focused-column" (line 3); ignored',
      'unknown setting "prefer-no-csd" (line 5); ignored',
    ]);
  });

  it('reports a syntax error with its position and falls back to defaults', () => {
    const { config, warnings } = parseConfigKdl('layout {\n  gaps 8 "\n}');
    assert.deepEqual(config, DEFAULT_CONFIG);
    assert.match(warnings[0]!, /^config\.kdl is not valid KDL \(line 3, column \d+: .+\); using defaults$/);
  });
});

describe('renderConfigKdl', () => {
  it('round-trips the defaults, including every built-in binding for the platform', () => {
    for (const platform of ['darwin', 'linux']) {
      const { config, warnings } = parseConfigKdl(renderConfigKdl(DEFAULT_CONFIG, platform));
      assert.deepEqual(warnings, []);
      assert.ok(close(config.widthPresets, DEFAULT_CONFIG.widthPresets));
      assert.deepEqual({ ...config, widthPresets: [], binds: [] }, { ...DEFAULT_CONFIG, widthPresets: [], binds: [] });
      assert.deepEqual(config.binds, writtenDefaults(platform), platform);
    }
  });

  it('round-trips custom values, including animations off and Super', () => {
    const custom = { ...DEFAULT_CONFIG, mod: 'meta' as const, gap: 0, animationMs: 0, widthPresets: [0.5, 1], defaultWidthIndex: 1, searchUrl: 'https://example.com/?q=%s&x="y"', adblock: false, swipeStrip: false };
    const text = renderConfigKdl(custom, 'linux');
    assert.match(text, /mod-key "Super"/);
    assert.match(text, /^\s+off$/m);
    assert.match(text, /^\s+enabled #false$/m);
    assert.deepEqual(parseConfigKdl(text), { config: { ...custom, binds: writtenDefaults('linux') }, warnings: [], errors: [] });
  });
});
