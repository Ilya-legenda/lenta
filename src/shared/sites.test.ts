import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isGoogleSignIn } from './sites.ts';

describe('isGoogleSignIn', () => {
  it('matches only https://accounts.google.com', () => {
    assert.equal(isGoogleSignIn('https://accounts.google.com/v3/signin/identifier?continue=x'), true);
    assert.equal(isGoogleSignIn('https://mail.google.com/mail/'), false);
    assert.equal(isGoogleSignIn('http://accounts.google.com/'), false);
    assert.equal(isGoogleSignIn('https://accounts.google.com.evil.example/'), false);
    assert.equal(isGoogleSignIn('not a url'), false);
  });
});
