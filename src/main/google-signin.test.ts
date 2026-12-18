import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { googleSignInBlockTarget } from './google-signin.ts';

describe('googleSignInBlockTarget', () => {
  it("recognizes Google's block page and returns where the user was going", () => {
    const blocked =
      'https://accounts.google.com/v3/signin/rejected?continue=https%3A%2F%2Fmail.google.com%2Fmail%2F&dsh=S1596325344%3A1797&epd=AcP4LV';
    assert.equal(googleSignInBlockTarget(blocked), 'https://mail.google.com/mail/');
  });

  it("falls back to Google's sign-in when there is no usable continue URL", () => {
    assert.equal(googleSignInBlockTarget('https://accounts.google.com/v3/signin/rejected'), 'https://accounts.google.com/');
    assert.equal(googleSignInBlockTarget('https://accounts.google.com/signin/rejected?continue=javascript%3Aalert(1)'), 'https://accounts.google.com/');
    assert.equal(googleSignInBlockTarget('https://accounts.google.com/v3/signin/rejected?continue=not%20a%20url'), 'https://accounts.google.com/');
  });

  it('ignores every other page', () => {
    for (const url of [
      'https://accounts.google.com/v3/signin/identifier?continue=https%3A%2F%2Fmail.google.com',
      'https://mail.google.com/mail/',
      'https://accounts.google.com.evil.example/v3/signin/rejected',
      'http://accounts.google.com/v3/signin/rejected',
      'https://accounts.google.com/v3/signin/rejectedness',
      'not a url',
    ]) {
      assert.equal(googleSignInBlockTarget(url), undefined, url);
    }
  });
});
