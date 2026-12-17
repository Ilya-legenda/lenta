import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { resolveInput } from './url-input.ts';

const DDG = 'https://duckduckgo.com/?q=%s';
const resolve = (text: string) => resolveInput(text, DDG);

describe('resolveInput', () => {
  it('returns undefined for blank input', () => {
    assert.equal(resolve(''), undefined);
    assert.equal(resolve('   '), undefined);
  });

  it('keeps URLs with an explicit scheme', () => {
    assert.equal(resolve('https://example.com/a?b=c'), 'https://example.com/a?b=c');
    assert.equal(resolve('http://foo'), 'http://foo');
    assert.equal(resolve('file:///tmp/x.html'), 'file:///tmp/x.html');
    assert.equal(resolve('about:blank'), 'about:blank');
  });

  it('adds https:// to anything with a dot and no space', () => {
    assert.equal(resolve('example.com'), 'https://example.com');
    assert.equal(resolve('  github.com/YaLTeR/niri '), 'https://github.com/YaLTeR/niri');
    assert.equal(resolve('example.com:8080/x'), 'https://example.com:8080/x');
    assert.equal(resolve('192.168.1.1'), 'https://192.168.1.1');
  });

  it('treats localhost as an address over http', () => {
    assert.equal(resolve('localhost'), 'http://localhost');
    assert.equal(resolve('localhost:3311/api'), 'http://localhost:3311/api');
  });

  it('searches bare words and anything with a space', () => {
    assert.equal(resolve('niri'), 'https://duckduckgo.com/?q=niri');
    assert.equal(resolve('scrollable tiling'), 'https://duckduckgo.com/?q=scrollable%20tiling');
    assert.equal(resolve('what is niri.wm'), 'https://duckduckgo.com/?q=what%20is%20niri.wm');
    assert.equal(resolve('c++ & rust?'), 'https://duckduckgo.com/?q=c%2B%2B%20%26%20rust%3F');
  });

  it('uses the configured search engine', () => {
    assert.equal(resolveInput('niri', 'https://www.google.com/search?q=%s'), 'https://www.google.com/search?q=niri');
  });
});
