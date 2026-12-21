import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { compareVersions, DismissedUpdate, parseLatestRelease, updateMode } from './updates.ts';

describe('updateMode', () => {
  const mode = (platform: string, appImage = false, packaged = true, enabled = true) => updateMode({ packaged, platform, appImage, enabled });

  it('installs where the app can replace itself, else only tells', () => {
    assert.equal(mode('win32'), 'install');
    assert.equal(mode('linux', true), 'install');
    assert.equal(mode('linux'), 'notify', '.deb');
    assert.equal(mode('darwin'), 'notify', 'unsigned');
  });

  it('never checks from source, or when switched off', () => {
    assert.equal(mode('win32', false, false), 'off');
    assert.equal(mode('darwin', false, true, false), 'off');
  });
});

describe('compareVersions', () => {
  it('compares numerically, part by part', () => {
    assert.ok(compareVersions('0.10.0', '0.9.3') > 0);
    assert.ok(compareVersions('v0.5.0', '0.5.1') < 0);
    assert.equal(compareVersions('1.2.3', 'v1.2.3'), 0);
    assert.equal(compareVersions('1.2', '1.2.0'), 0);
    assert.equal(compareVersions('0.6.0-beta.1', '0.6.0'), 0);
  });
});

describe('parseLatestRelease', () => {
  it("reads GitHub's latest release", () => {
    assert.deepEqual(parseLatestRelease({ tag_name: 'v0.6.0', html_url: 'https://github.com/Ilya-legenda/lenta/releases/tag/v0.6.0', draft: false, prerelease: false }), {
      version: '0.6.0',
      url: 'https://github.com/Ilya-legenda/lenta/releases/tag/v0.6.0',
    });
  });

  it('ignores drafts, prereleases and anything odd', () => {
    for (const raw of [
      { tag_name: 'v0.6.0', html_url: 'https://github.com/x', draft: true },
      { tag_name: 'v0.6.0', html_url: 'https://github.com/x', prerelease: true },
      { tag_name: 'nightly', html_url: 'https://github.com/x' },
      { tag_name: 'v0.6.0', html_url: 'https://evil.example/' },
      { message: 'API rate limit exceeded' },
      null,
    ]) {
      assert.equal(parseLatestRelease(raw), undefined, JSON.stringify(raw));
    }
  });
});

describe('DismissedUpdate', () => {
  it('offers a version until dismissed, and newer ones again; remembered across launches', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'lenta-updates-'));
    const d = new DismissedUpdate(dir);
    assert.equal(d.wants('0.6.0'), true);
    d.dismiss('0.6.0');
    const again = new DismissedUpdate(dir);
    assert.equal(again.wants('0.6.0'), false);
    assert.equal(again.wants('0.5.9'), false);
    assert.equal(again.wants('0.6.1'), true);
  });
});
