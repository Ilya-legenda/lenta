import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { chromeUserAgent, firefoxUserAgent, withoutClientHints } from './user-agent.ts';

const CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.7444.59 Safari/537.36';

describe('chromeUserAgent', () => {
  it('strips the app and Electron tokens, leaving a plain Chrome UA', () => {
    const electron =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) lenta/0.0.1 Chrome/142.0.7444.59 Electron/45.8.1 Safari/537.36';
    assert.equal(chromeUserAgent(electron, 'lenta'), CHROME);
  });

  it('leaves a UA without those tokens unchanged', () => {
    assert.equal(chromeUserAgent(CHROME, 'lenta'), CHROME);
  });

  it('treats the app name literally', () => {
    const ua = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) my.app/1.0 Chrome/142.0 Electron/45.8.1 Safari/537.36';
    assert.equal(chromeUserAgent(ua, 'my.app'), 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0 Safari/537.36');
    assert.equal(chromeUserAgent(ua.replace('my.app', 'myXapp'), 'my.app').includes('myXapp/1.0'), true);
  });
});

describe('firefoxUserAgent', () => {
  it('builds a current Firefox UA per platform', () => {
    assert.equal(firefoxUserAgent('darwin'), 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:162.0) Gecko/20100101 Firefox/162.0');
    assert.match(firefoxUserAgent('win32'), /^Mozilla\/5\.0 \(Windows NT 10\.0; Win64; x64; rv:162\.0\) Gecko\/20100101 Firefox\/162\.0$/);
    assert.match(firefoxUserAgent('linux'), /X11; Linux x86_64/);
  });
});

describe('withoutClientHints', () => {
  it('removes every Sec-CH-UA header, whatever its case, and keeps the rest', () => {
    assert.deepEqual(
      withoutClientHints({ 'User-Agent': 'x', 'sec-ch-ua': '"Chromium"', 'Sec-CH-UA-Mobile': '?0', 'sec-ch-ua-platform': '"macOS"', 'Sec-CH-Prefers-Color-Scheme': 'dark', Accept: '*/*' }),
      { 'User-Agent': 'x', 'Sec-CH-Prefers-Color-Scheme': 'dark', Accept: '*/*' },
    );
  });
});
