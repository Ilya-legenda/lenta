import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { adblockSite, blocksOnPage, isSignInUrl } from './adblock-policy.ts';
import { ADBLOCK_SITES_FILE, AdblockSites, parseAdblockSites } from './adblock-sites.ts';

const tempDir = (): string => mkdtempSync(path.join(os.tmpdir(), 'lenta-adblock-sites-'));

describe('adblockSite', () => {
  it('is the registrable domain, so one switch covers every subdomain', () => {
    assert.equal(adblockSite('https://www.example.com/a?b'), 'example.com');
    assert.equal(adblockSite('https://news.example.com/'), 'example.com');
    assert.equal(adblockSite('https://www.bbc.co.uk/news'), 'bbc.co.uk');
    assert.equal(adblockSite('http://example.com:8080/'), 'example.com');
  });

  it('keeps sites under shared hosting suffixes apart', () => {
    assert.equal(adblockSite('https://alice.github.io/'), 'alice.github.io');
    assert.notEqual(adblockSite('https://alice.github.io/'), adblockSite('https://bob.github.io/'));
  });

  it('uses the host where there is no registrable domain', () => {
    assert.equal(adblockSite('http://localhost:3000/'), 'localhost');
    assert.equal(adblockSite('http://127.0.0.1/'), '127.0.0.1');
  });

  it('is undefined for lenta pages, devtools and anything but http(s)', () => {
    for (const url of ['file:///app/dist/renderer/newtab.html', 'devtools://devtools/bundled/x.html', 'about:blank', 'data:text/html,hi', '', 'not a url']) {
      assert.equal(adblockSite(url), undefined, url);
    }
  });
});

describe('isSignInUrl', () => {
  it('recognizes OAuth and SSO sign-in pages', () => {
    for (const url of [
      'https://accounts.google.com/o/oauth2/v2/auth?client_id=x',
      'https://accounts.google.com/gsi/client',
      'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
      'https://appleid.apple.com/auth/authorize',
      'https://github.com/login/oauth/authorize?client_id=x',
      'https://github.com/login',
      'https://github.com/sessions/two-factor',
      'https://acme.okta.com/oauth2/v1/authorize',
      'https://acme.eu.auth0.com/authorize',
    ]) {
      assert.equal(isSignInUrl(url), true, url);
    }
  });

  it('leaves everything else alone', () => {
    for (const url of ['https://github.com/YaLTeR/niri', 'https://github.com/loginx', 'https://google.com/', 'https://notokta.com/', 'http://accounts.google.com/', 'garbage']) {
      assert.equal(isSignInUrl(url), false, url);
    }
  });
});

describe('blocksOnPage', () => {
  const none = (): boolean => false;

  it('blocks on ordinary web pages', () => {
    assert.equal(blocksOnPage('https://www.example.com/', none), true);
  });

  it('never blocks on lenta pages, sign-in pages, or sites switched off', () => {
    assert.equal(blocksOnPage('file:///app/dist/renderer/newtab.html', none), false);
    assert.equal(blocksOnPage('https://accounts.google.com/signin', none), false);
    assert.equal(blocksOnPage('https://news.example.com/', (site) => site === 'example.com'), false);
    assert.equal(blocksOnPage('https://example.org/', (site) => site === 'example.com'), true);
  });
});

describe('AdblockSites', () => {
  it('toggles a site off and back on', () => {
    const sites = new AdblockSites();
    assert.equal(sites.isOff('example.com'), false);
    assert.equal(sites.toggle('example.com'), true);
    assert.equal(sites.isOff('example.com'), true);
    assert.equal(sites.toggle('example.com'), false);
    assert.equal(sites.isOff('example.com'), false);
  });

  it('remembers switched-off sites across restarts, sorted on disk', () => {
    const dir = tempDir();
    const first = new AdblockSites(dir);
    first.toggle('zeta.com');
    first.toggle('alpha.org');
    assert.deepEqual(JSON.parse(readFileSync(path.join(dir, ADBLOCK_SITES_FILE), 'utf8')), { version: 1, off: ['alpha.org', 'zeta.com'] });
    const second = new AdblockSites(dir);
    assert.equal(second.isOff('alpha.org'), true);
    assert.equal(second.isOff('zeta.com'), true);
    second.toggle('alpha.org');
    assert.equal(new AdblockSites(dir).isOff('alpha.org'), false);
  });

  it('starts empty from a missing or corrupt file', () => {
    const dir = tempDir();
    assert.equal(new AdblockSites(dir).isOff('example.com'), false);
    writeFileSync(path.join(dir, ADBLOCK_SITES_FILE), '{ not json');
    assert.equal(new AdblockSites(dir).isOff('example.com'), false);
  });

  it('drops entries that are not sites', () => {
    const off = parseAdblockSites({ version: 1, off: ['example.com', 'www.example.com', 'https://x.com/', 42, 'localhost'] });
    assert.deepEqual([...off], ['example.com', 'localhost']);
    assert.equal(parseAdblockSites({ version: 2, off: ['example.com'] }).size, 0);
    assert.equal(parseAdblockSites(['example.com']).size, 0);
  });
});
