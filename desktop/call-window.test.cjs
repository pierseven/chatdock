'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const test = require('node:test');
const vm = require('node:vm');
const { FRAME_NAME, installCallWindow } = require('./call-window.cjs');
const { callContext, allowsPermission, isMeetingLink, registerCallPopup } = require('./calls.cjs');
const { mediaAuthorization } = require('./permissions.cjs');
const { usesDarkIcon } = require('./dock-appearance.cjs');

function fixture(showOpener) {
  const opens = [];
  const navigator = { userActivation: { isActive: true } };
  const window = {
    documentPictureInPicture: new EventTarget(),
    chatDockShowCallOpener: showOpener,
    open(url, name, features) {
      const popup = Object.assign(new EventTarget(), {
        closed: false,
        document: { body: {} },
        opener: window,
        close() {
          this.closed = true;
          this.dispatchEvent(new Event('pagehide'));
        },
      });
      opens.push({ url, name, features, popup });
      return popup;
    },
  };
  vm.runInNewContext(`(${installCallWindow.toString()})(name)`, {
    window, navigator, EventTarget, Event, DOMException, name: FRAME_NAME,
  });
  return { window, navigator, opens, pip: window.documentPictureInPicture };
}

test('opens the call’s native popup with an inherited document and keeps its opener', async () => {
  const { window, pip, opens } = fixture();
  const entered = [];
  pip.addEventListener('enter', event => entered.push(event.window));
  const call = await pip.requestWindow({ width: 410, height: 325 });
  assert.equal(pip.window, call);
  assert.equal(call.opener, window);
  assert.ok(call.document.body);
  assert.deepEqual(entered, [call]);
  assert.deepEqual(opens, [{ url: '', name: FRAME_NAME, features: 'popup,width=410,height=325', popup: call }]);

  const next = await pip.requestWindow();
  assert.equal(call.closed, true);
  assert.equal(pip.window, next);
  next.close();
  assert.equal(pip.window, null);
});

test('focuses the native opener on request from an active meeting only', async () => {
  let shows = 0;
  const { pip, window } = fixture(() => { shows++; });
  window.focus();
  assert.equal(shows, 0);
  const call = await pip.requestWindow();
  call.opener.focus();
  assert.equal(shows, 1);
  call.close();
  window.focus();
  assert.equal(shows, 1);
});

test('requires a user gesture and restricts a call popup to practical dimensions', async () => {
  const { pip, opens, navigator } = fixture();
  navigator.userActivation.isActive = false;
  await assert.rejects(pip.requestWindow(), { name: 'NotAllowedError' });
  assert.equal(opens.length, 0);
  navigator.userActivation.isActive = true;
  await pip.requestWindow({ width: 1, height: 5000 });
  assert.equal(opens[0].features, 'popup,width=260,height=900');
});

test('exposes the call window to Chat while the original click is active', async () => {
  const { pip, opens } = fixture();
  const entered = [];
  pip.addEventListener('enter', event => entered.push(event.window));
  const opening = pip.requestWindow();
  assert.equal(opens.length, 1);
  assert.deepEqual(entered, [opens[0].popup]);
  const popup = await opening;
  assert.deepEqual(entered, [popup]);
});

test('routes meeting rooms and meeting creation separately from Chat call frames', () => {
  assert.equal(isMeetingLink('https://meet.google.com/u/0/abc-defg-hij?authuser=0'), true);
  assert.equal(isMeetingLink('https://meet.google.com/new'), true);
  assert.equal(isMeetingLink('https://meet.google.com/lookup/wintermeeting'), true);
  assert.equal(isMeetingLink('https://meet.google.com/call?cb=pip_frame'), false);
  assert.equal(isMeetingLink('https://another.example/abc-defg-hij'), false);
});

test('recognizes the inherited origin of a blank call popup for media permissions', () => {
  const popup = {
    isDestroyed: () => false,
    getURL: () => 'about:blank',
    mainFrame: { origin: 'https://chat.google.com' },
  };
  const meet = 'https://meet.google.com';
  const values = { camera: true, microphone: true };
  assert.equal(allowsPermission(values, 'media', meet, callContext(popup), { mediaTypes: ['audio', 'video'] }), true);
  popup.mainFrame.origin = 'https://example.org';
  assert.equal(allowsPermission(values, 'media', meet, callContext(popup), { mediaType: 'audio' }), false);
  assert.equal(allowsPermission({ ...values, microphone: false }, 'media', meet, meet, { mediaType: 'audio' }), false);
});

test('attributes an initializing popup only to its verified opener and forgets it on navigation', () => {
  const popup = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    getURL: () => 'about:blank',
    mainFrame: { origin: 'null' },
  });
  const chat = 'https://chat.google.com';
  const opener = { isDestroyed: () => false, getURL: () => 'https://example.org' };
  registerCallPopup(popup, opener);
  assert.equal(callContext(popup), undefined);
  opener.getURL = () => chat + '/u/0/';
  registerCallPopup(popup, opener);
  popup.emit('did-navigate', {}, 'about:blank');
  assert.equal(callContext(popup), chat);
  popup.emit('did-navigate', {}, 'https://example.org');
  assert.equal(callContext(popup), undefined);
});

test('serializes native prompts and allows the camera when the microphone was denied', async () => {
  const { promise, resolve } = Promise.withResolvers();
  const status = { microphone: 'not-determined', camera: 'not-determined' };
  const prompts = [];
  const authorize = mediaAuthorization({
    getMediaAccessStatus: device => status[device],
    async askForMediaAccess(device) {
      prompts.push(device);
      const granted = device === 'camera' || await promise;
      status[device] = granted ? 'granted' : 'denied';
      return granted;
    },
  });
  const first = authorize(['microphone', 'camera'], () => true);
  const second = authorize(['camera'], () => true);
  await Promise.resolve();
  assert.deepEqual(prompts, ['microphone']);
  resolve(false);
  assert.deepEqual(await first, ['microphone']);
  assert.deepEqual(await second, []);
  assert.deepEqual(await authorize(['microphone'], () => true), ['microphone']);
  assert.deepEqual(prompts, ['microphone', 'camera']);
});

test('the Dock icon follows the icon style separately from the macOS window appearance', () => {
  assert.equal(usesDarkIcon('RegularDark', false), true);
  assert.equal(usesDarkIcon('RegularLight', true), false);
  assert.equal(usesDarkIcon('RegularAuto', true), true);
  assert.equal(usesDarkIcon('RegularAuto', false), false);
  assert.equal(usesDarkIcon('TintedDark', true), false);
  assert.equal(usesDarkIcon(undefined, true), false);
});
