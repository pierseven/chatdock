'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { localization } = require('./localization.cjs');

const chat = 'https://chat.google.com';
const meet = 'https://meet.google.com';
const thumbnail = 'data:image/png;base64,fixture';
const source = { id: 'screen:1:0', name: 'External Display', thumbnail: {
  isEmpty: () => false, toDataURL: () => thumbnail,
} };

function fixture({ sources = [source], useSystemPicker = false, previewAccess = false } = {}) {
  const contents = Object.assign(new EventEmitter(), { getURL: () => chat, isDestroyed: () => false });
  const request = {
    frame: { url: meet + '/calling', origin: meet, detached: false },
    securityOrigin: meet,
    videoRequested: true,
    userGesture: false,
  };
  const events = [];
  const call = {
    isDestroyed: () => false, isMinimized: () => false, isVisible: () => true,
    show: () => events.push('show-call'),
  };
  const preferences = { current: { screenShare: true } };
  const selection = Promise.withResolvers();
  const pickerOpened = Promise.withResolvers();
  const electron = {
    BrowserWindow: { fromWebContents: () => assert.fail('The hidden opener must not host this picker.') },
    webContents: { fromFrame: () => contents },
  };
  let previewState = previewAccess ? 'granted' : 'not-granted';
  const permissions = {
    useSystemPicker,
    async screenSources({ verify } = {}) {
      if (!verify && !['granted', 'preview-available'].includes(previewState)) return [];
      events.push('get-previews');
      previewState = sources.length ? 'preview-available' : 'preview-unavailable';
      return sources;
    },
    screenPreviewState: () => previewState,
    openSettings: async () => events.push('preview-settings'),
  };
  let handler;
  let pickerOptions;
  let requestPermission;
  let pickerChoices;
  let pickerPrompt;
  let pickerHandlers;
  const profile = {
    setPermissionCheckHandler() {},
    setPermissionRequestHandler(value) { requestPermission = value; },
    setDisplayMediaRequestHandler(value, options) { handler = value; pickerOptions = options; },
  };
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, 'calls.cjs'), 'utf8'), {
    module, URL, Intl,
    require(id) {
      if (id === 'electron') return electron;
      if (id === './call-choice.cjs') return { callChoice(parent, prompt, choices, handlers) {
        assert.equal(parent, call);
        assert.equal(prompt.language, 'es');
        assert.equal(prompt.mode, 'screen');
        pickerChoices = choices;
        pickerPrompt = prompt;
        pickerHandlers = handlers;
        events.push('picker');
        pickerOpened.resolve();
        return {
          result: selection.promise,
          close: () => selection.resolve(null),
          update(nextChoices, changes) {
            pickerChoices = nextChoices;
            Object.assign(pickerPrompt, changes);
          },
        };
      } };
      return require(id);
    },
  });
  module.exports.configureCalls(profile, preferences, permissions, {
    callForOpener: () => call, getLocalization: () => localization('es'),
  });
  return {
    request, events, selection, pickerOpened: pickerOpened.promise,
    preferences,
    get pickerOptions() { return pickerOptions; },
    get pickerChoices() { return pickerChoices; },
    get pickerPrompt() { return pickerPrompt; },
    verifyPreviews: () => pickerHandlers.onAction('verify-previews'),
    askPermission: (origin, requester = contents, onReply = () => {}) => new Promise(resolve => {
      requestPermission(requester, 'display-capture', allowed => {
        onReply(pickerOptions.useSystemPicker);
        resolve(allowed);
      }, { securityOrigin: origin });
    }),
    share: () => new Promise(resolve => {
      if (!useSystemPicker) return handler(request, resolve);
      requestPermission(contents, 'display-capture', allowed => {
        if (!allowed) return resolve(null);
        if (pickerOptions.useSystemPicker) return resolve('native');
        return handler(request, resolve);
      }, { securityOrigin: request.securityOrigin, requestingUrl: request.frame.url });
    }),
  };
}

test('offers live preview cards when macOS has granted screen access', async () => {
  const call = fixture({ previewAccess: true });
  const pending = call.share();
  await Promise.race([call.pickerOpened, pending]);
  assert.deepEqual(call.events, ['show-call', 'get-previews', 'picker']);
  assert.equal(call.pickerChoices[0].thumbnail, thumbnail);
  assert.equal(call.pickerChoices[0].kind, 'screen');
  call.selection.resolve(source.id);
  assert.equal((await pending).video, source);
});

test('refreshes actual thumbnails even when the initial permission check said unavailable', async () => {
  const missing = fixture({ useSystemPicker: true });
  const pending = missing.share();
  let replied = false;
  pending.then(() => { replied = true; });
  await Promise.race([missing.pickerOpened, pending]);
  assert.deepEqual(missing.events, ['show-call', 'picker']);
  const { strings } = localization('es');
  assert.equal(missing.pickerPrompt.notice, strings.sharePreviewFallback);
  assert.equal(missing.pickerChoices.length, 0);
  assert.equal(missing.pickerPrompt.actions[0].keepOpen, true);
  await missing.verifyPreviews();
  assert.equal(replied, false);
  assert.equal(missing.events.at(-1), 'get-previews');
  assert.equal(missing.pickerChoices[0].thumbnail, thumbnail);
  assert.equal(missing.pickerPrompt.actions.length, 1);
  assert.equal(missing.pickerPrompt.actions[0].id, 'system-picker');
  assert.equal(replied, false);
  missing.selection.resolve(source.id);
  assert.equal((await pending).video, source);
  assert.equal(missing.pickerOptions.useSystemPicker, false);
});

test('does not open a picker for an untrusted frame', async () => {
  const otherSite = fixture();
  otherSite.request.frame.origin = 'https://example.org';
  assert.equal(await otherSite.share(), null);
  assert.deepEqual(otherSite.events, []);
});

test('uses the system picker on the same display request if real previews are unavailable', async () => {
  const call = fixture({ useSystemPicker: true, sources: [] });
  assert.equal(await call.askPermission('https://another.example'), false);
  assert.equal(await call.askPermission(meet, null), false);
  const pending = call.share();
  await Promise.race([call.pickerOpened, pending]);
  await call.verifyPreviews();
  assert.equal(call.pickerChoices.length, 0);
  assert.equal(call.pickerPrompt.actions.at(-1).id, 'system-picker');
  call.selection.resolve('system-picker');
  assert.equal(await pending, 'native');
  assert.equal(call.pickerOptions.useSystemPicker, false);
  call.preferences.current.screenShare = false;
  assert.equal(await call.askPermission(meet), false);
});

test('drops the selected source when the app permission changes while the picker is open', async () => {
  const call = fixture({ useSystemPicker: true, previewAccess: true });
  const pending = call.share();
  await Promise.race([call.pickerOpened, pending]);
  call.preferences.current.screenShare = false;
  call.selection.resolve(source.id);
  assert.equal(await pending, null);
});
