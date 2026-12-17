import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { describeDenial, isPermissionAllowed } from './permissions.ts';

describe('isPermissionAllowed', () => {
  it('allows only sanitized clipboard writes and fullscreen', () => {
    assert.equal(isPermissionAllowed('clipboard-sanitized-write'), true);
    assert.equal(isPermissionAllowed('fullscreen'), true);
  });

  it('denies everything else, including unknown permissions', () => {
    for (const p of ['media', 'geolocation', 'notifications', 'midi', 'midiSysex', 'clipboard-read', 'pointerLock', 'display-capture', 'something-new']) {
      assert.equal(isPermissionAllowed(p), false, p);
    }
  });

  it('allows openExternal only for mailto: and tel: links', () => {
    assert.equal(isPermissionAllowed('openExternal', 'mailto:someone@example.com'), true);
    assert.equal(isPermissionAllowed('openExternal', 'MAILTO:someone@example.com'), true);
    assert.equal(isPermissionAllowed('openExternal', 'tel:+15551234567'), true);
    for (const url of ['zoommtg://zoom.us/join', 'file:///etc/passwd', 'https://example.com', 'smb://host/share', 'not a url', '', undefined]) {
      assert.equal(isPermissionAllowed('openExternal', url), false, String(url));
    }
  });

  it('never lets an externalURL widen other permissions', () => {
    assert.equal(isPermissionAllowed('geolocation', 'mailto:a@b.c'), false);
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

  it('logs only the scheme of a denied external link', () => {
    assert.equal(
      describeDenial('openExternal', 'https://app.example.com/meeting/123', 'zoommtg://zoom.us/join?pwd=secret'),
      'niri-browser: denied "openExternal" permission for https://app.example.com (link scheme "zoommtg:")',
    );
  });
});
