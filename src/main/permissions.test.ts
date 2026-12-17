import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { canPrompt, classifyCheck, classifyRequest, describeDenial, describeKeys, isSiteKey, originOf, queryNameToKey, reportedState } from './permissions.ts';

describe('classifyRequest', () => {
  it('grants sanitized clipboard writes and fullscreen without asking', () => {
    assert.deepEqual(classifyRequest('clipboard-sanitized-write'), { kind: 'allow' });
    assert.deepEqual(classifyRequest('fullscreen'), { kind: 'allow' });
  });

  it('asks for camera and/or microphone depending on the media types', () => {
    assert.deepEqual(classifyRequest('media', { mediaTypes: ['video', 'audio'] }), { kind: 'ask', keys: ['camera', 'microphone'] });
    assert.deepEqual(classifyRequest('media', { mediaTypes: ['audio'] }), { kind: 'ask', keys: ['microphone'] });
    assert.deepEqual(classifyRequest('media', { mediaTypes: [] }), { kind: 'deny' });
  });

  it('asks for location, notifications, MIDI and clipboard reads', () => {
    assert.deepEqual(classifyRequest('geolocation'), { kind: 'ask', keys: ['geolocation'] });
    assert.deepEqual(classifyRequest('notifications'), { kind: 'ask', keys: ['notifications'] });
    assert.deepEqual(classifyRequest('midiSysex'), { kind: 'ask', keys: ['midi'] });
    assert.deepEqual(classifyRequest('clipboard-read'), { kind: 'ask', keys: ['clipboard-read'] });
  });

  it('opens mail and phone links, asks for other apps, refuses dangerous schemes', () => {
    assert.deepEqual(classifyRequest('openExternal', { externalURL: 'mailto:a@b.c' }), { kind: 'allow' });
    assert.deepEqual(classifyRequest('openExternal', { externalURL: 'TEL:+1555' }), { kind: 'allow' });
    assert.deepEqual(classifyRequest('openExternal', { externalURL: 'zoommtg://zoom.us/join?pwd=x' }), { kind: 'ask', keys: ['external:zoommtg:'] });
    for (const url of ['file:///etc/passwd', 'smb://host/share', 'ms-msdt:/id', 'search-ms:query=x', 'javascript:alert(1)', 'https://x.example', 'not a url', undefined]) {
      assert.deepEqual(classifyRequest('openExternal', { externalURL: url }), { kind: 'deny' }, String(url));
    }
  });

  it('denies everything else, including unknown permissions', () => {
    for (const p of ['pointerLock', 'display-capture', 'hid', 'usb', 'serial', 'something-new']) {
      assert.deepEqual(classifyRequest(p), { kind: 'deny' }, p);
    }
  });
});

describe('classifyCheck', () => {
  it('maps checks to the same keys as requests', () => {
    assert.equal(classifyCheck('fullscreen'), 'allow');
    assert.equal(classifyCheck('notifications'), 'notifications');
    assert.equal(classifyCheck('midi'), 'midi');
    assert.equal(classifyCheck('media', 'video'), 'camera');
    assert.equal(classifyCheck('media', 'audio'), 'microphone');
    assert.equal(classifyCheck('media', 'unknown'), 'deny');
    assert.equal(classifyCheck('openExternal'), 'deny');
  });
});

describe('describeKeys', () => {
  it('phrases requests for the prompt', () => {
    assert.equal(describeKeys(['camera', 'microphone']), 'use your camera and microphone');
    assert.equal(describeKeys(['geolocation']), 'know your location');
    assert.equal(describeKeys(['external:zoommtg:']), 'open zoommtg: links in another app');
    assert.equal(describeKeys(['notifications', 'midi', 'clipboard-read']), 'show notifications, use your MIDI devices and read your clipboard');
  });
});

describe('isSiteKey / originOf', () => {
  it('accepts only known keys and well-formed external schemes', () => {
    assert.equal(isSiteKey('camera'), true);
    assert.equal(isSiteKey('external:zoommtg:'), true);
    assert.equal(isSiteKey('external:Zoom Mtg:'), false);
    assert.equal(isSiteKey('media'), false);
  });

  it('extracts origins and rejects opaque ones', () => {
    assert.equal(originOf('https://meet.google.com/abc-defg?x=1'), 'https://meet.google.com');
    assert.equal(originOf('http://localhost:3000/'), 'http://localhost:3000');
    assert.equal(originOf('data:text/html,hi'), undefined);
    assert.equal(originOf('nonsense'), undefined);
  });
});

describe('reported states', () => {
  it('maps queryable names to site keys', () => {
    assert.equal(queryNameToKey('notifications'), 'notifications');
    assert.equal(queryNameToKey('camera'), 'camera');
    assert.equal(queryNameToKey('persistent-storage'), undefined);
    assert.equal(queryNameToKey('media'), undefined);
  });

  it('reports undecided as prompt, like Chrome', () => {
    assert.equal(reportedState(undefined), 'prompt');
    assert.equal(reportedState('allow'), 'granted');
    assert.equal(reportedState('block'), 'denied');
  });

  it('only corrects pages that can actually ask', () => {
    assert.equal(canPrompt('https://mail.example.com/inbox'), true);
    assert.equal(canPrompt('http://localhost:3000/'), true);
    assert.equal(canPrompt('http://insecure.example/'), false);
    assert.equal(canPrompt('file:///tmp/x.html'), false);
    assert.equal(canPrompt('not a url'), false);
  });
});

describe('describeDenial', () => {
  it('names the permission and the origin only', () => {
    assert.equal(
      describeDenial('geolocation', 'https://maps.example.com/place?q=secret'),
      'lenta: denied "geolocation" permission for https://maps.example.com',
    );
    assert.equal(describeDenial('media', ''), 'lenta: denied "media" permission for unknown origin');
  });

  it('logs only the scheme of a denied external link', () => {
    assert.equal(
      describeDenial('openExternal', 'https://app.example.com/meeting/123', 'zoommtg://zoom.us/join?pwd=secret'),
      'lenta: denied "openExternal" permission for https://app.example.com (link scheme "zoommtg:")',
    );
  });
});
