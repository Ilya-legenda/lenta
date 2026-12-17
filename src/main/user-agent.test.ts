import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { chromeUserAgent } from './user-agent.ts';

const CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.7444.59 Safari/537.36';

describe('chromeUserAgent', () => {
  it('strips the app and Electron tokens, leaving a plain Chrome UA', () => {
    const electron =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) niri-browser/0.0.1 Chrome/142.0.7444.59 Electron/45.8.1 Safari/537.36';
    assert.equal(chromeUserAgent(electron, 'niri-browser'), CHROME);
  });

  it('leaves a UA without those tokens unchanged', () => {
    assert.equal(chromeUserAgent(CHROME, 'niri-browser'), CHROME);
  });

  it('treats the app name literally', () => {
    const ua = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) my.app/1.0 Chrome/142.0 Electron/45.8.1 Safari/537.36';
    assert.equal(chromeUserAgent(ua, 'my.app'), 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0 Safari/537.36');
    assert.equal(chromeUserAgent(ua.replace('my.app', 'myXapp'), 'my.app').includes('myXapp/1.0'), true);
  });
});
