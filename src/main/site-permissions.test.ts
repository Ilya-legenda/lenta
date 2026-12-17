import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parsePermissions, PERMISSIONS_FILE, SitePermissions } from './site-permissions.ts';

const MEET = 'https://meet.google.com';

describe('parsePermissions', () => {
  it('keeps valid entries and drops malformed ones', () => {
    const sites = parsePermissions({
      version: 1,
      sites: {
        [MEET]: { camera: 'allow', microphone: 'block', 'external:zoommtg:': 'allow', bogus: 'allow', geolocation: 'maybe' },
        'https://meet.google.com/path': { camera: 'allow' },
        'not a url': { camera: 'allow' },
        'https://empty.example': {},
      },
    });
    assert.deepEqual([...sites.keys()], [MEET]);
    assert.deepEqual(Object.fromEntries(sites.get(MEET)!), { camera: 'allow', microphone: 'block', 'external:zoommtg:': 'allow' });
  });

  it('returns nothing for unusable input', () => {
    for (const bad of [null, [], {}, { version: 2, sites: {} }, { version: 1, sites: [] }]) {
      assert.equal(parsePermissions(bad).size, 0, JSON.stringify(bad));
    }
  });
});

describe('SitePermissions', () => {
  it('resolves to ask, allow or block', () => {
    const store = new SitePermissions();
    assert.equal(store.resolve(MEET, ['camera', 'microphone']), 'ask');
    store.remember(MEET, ['camera'], 'allow');
    assert.equal(store.resolve(MEET, ['camera']), 'allow');
    assert.equal(store.resolve(MEET, ['camera', 'microphone']), 'ask');
    store.remember(MEET, ['microphone'], 'block');
    assert.equal(store.resolve(MEET, ['camera', 'microphone']), 'block');
  });

  it('keeps sites apart and forgets a whole site', () => {
    const store = new SitePermissions();
    store.remember(MEET, ['camera'], 'allow');
    store.remember('https://maps.example', ['geolocation'], 'block');
    assert.equal(store.get('https://evil.example', 'camera'), undefined);
    store.forget(MEET);
    assert.deepEqual(store.list(MEET), []);
    assert.deepEqual(store.list('https://maps.example'), [{ key: 'geolocation', decision: 'block' }]);
  });

  it('persists every change and reloads it', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'lenta-perms-'));
    const store = new SitePermissions(dir);
    store.remember(MEET, ['camera', 'microphone'], 'allow');
    store.remember('https://zoom.example', ['external:zoommtg:'], 'allow');
    const reloaded = new SitePermissions(dir);
    assert.equal(reloaded.resolve(MEET, ['camera', 'microphone']), 'allow');
    assert.equal(reloaded.get('https://zoom.example', 'external:zoommtg:'), 'allow');
    reloaded.forget(MEET);
    assert.equal(new SitePermissions(dir).get(MEET, 'camera'), undefined);
  });

  it('starts empty from a corrupt file without overwriting it until something changes', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'lenta-perms-'));
    writeFileSync(path.join(dir, PERMISSIONS_FILE), '{"version":1,');
    const store = new SitePermissions(dir);
    assert.deepEqual(store.list(MEET), []);
    assert.equal(readFileSync(path.join(dir, PERMISSIONS_FILE), 'utf8'), '{"version":1,');
  });
});
