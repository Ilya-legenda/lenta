import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { describeDenial, isPermissionAllowed } from './permissions.ts';

describe('isPermissionAllowed', () => {
  it('allows only sanitized clipboard writes and fullscreen', () => {
    assert.equal(isPermissionAllowed('clipboard-sanitized-write'), true);
    assert.equal(isPermissionAllowed('fullscreen'), true);
  });

  it('denies everything else, including unknown permissions', () => {
    for (const p of ['media', 'geolocation', 'notifications', 'midi', 'midiSysex', 'clipboard-read', 'pointerLock', 'openExternal', 'display-capture', 'something-new']) {
      assert.equal(isPermissionAllowed(p), false, p);
    }
  });
});

describe('describeDenial', () => {
  it('names the permission and the origin only', () => {
    assert.equal(
      describeDenial('geolocation', 'https://maps.example.com/place?q=secret'),
      'niri-browser: denied "geolocation" permission for https://maps.example.com',
    );
    assert.equal(describeDenial('media', ''), 'niri-browser: denied "media" permission for unknown origin');
  });
});
