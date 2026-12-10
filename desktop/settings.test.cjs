'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { allowsPermission } = require('./calls.cjs');
const { externalDestination } = require('./links.cjs');
const { macPermissions } = require('./permissions.cjs');
const { LANGUAGES, localization } = require('./localization.cjs');
const { loadPreferences, unreadDock } = require('./preferences.cjs');

const CHAT = 'https://chat.google.com';
const MEET = 'https://meet.google.com';

test('opens the destination from Google redirect links and preserves destination parameters', () => {
  const destination = 'https://example.com/a?lang=fr&sort=new#message';
  const redirect = 'https://www.google.com/url?q=' + encodeURIComponent(destination) + '&source=hangouts';
  assert.equal(externalDestination(redirect), destination);
  assert.equal(externalDestination('https://www.google.fr/url?url=' + encodeURIComponent(redirect)), destination);
  assert.equal(externalDestination(destination), destination);
  assert.equal(externalDestination('mailto:noreply@example.com'), 'mailto:noreply@example.com');
});

test('leaves unsafe or unrecognized wrappers intact and rejects unsafe external protocols', () => {
  const unsafe = 'https://www.google.com/url?q=file%3A%2F%2F%2Fetc%2Fpasswd';
  const spoofed = 'https://www.google.com.example.org/url?q=https%3A%2F%2Fexample.org';
  assert.equal(externalDestination(unsafe), unsafe);
  assert.equal(externalDestination(spoofed), spoofed);
  assert.equal(externalDestination('file:///etc/passwd'), null);
});

test('persists user settings across launches and preserves defaults for older settings', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'chatdock-preferences-'));
  try {
    fs.writeFileSync(path.join(directory, 'preferences.json'), '{"camera":false,"screenShare":"old-value"}');
    const preferences = loadPreferences(directory);
    assert.equal(preferences.current.camera, false);
    assert.equal(preferences.current.screenShare, true);
    assert.equal(preferences.current.bounceOnMessage, false);
    preferences.set('bounceOnMessage', true);
    preferences.set('microphone', false);
    assert.throws(() => preferences.set('unknown', true));
    const reloaded = loadPreferences(directory);
    assert.equal(reloaded.current.bounceOnMessage, true);
    assert.equal(reloaded.current.microphone, false);
    assert.equal(reloaded.current.bluetooth, true);
    assert.equal(reloaded.current.language, 'system');
    assert.equal(reloaded.current.meetingSize, null);
    reloaded.set('language', 'it');
    reloaded.set('meetingSize', { width: 1030, height: 680 });
    const customized = loadPreferences(directory).current;
    assert.equal(customized.language, 'it');
    assert.deepEqual(customized.meetingSize, { width: 1030, height: 680 });
    assert.throws(() => reloaded.set('language', 'de'), TypeError);
    assert.throws(() => reloaded.set('meetingSize', { width: 950, height: 0 }), TypeError);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('uses the first supported macOS language by default and respects a saved language', () => {
  assert.equal(localization('system', ['de-DE', 'fr-CA', 'en-US']).language, 'fr');
  assert.equal(localization('system', ['es-MX']).strings.share, 'Compartir');
  assert.equal(localization('system', ['de-DE']).language, 'en');
  assert.equal(localization('it', ['fr-FR']).strings.settings, 'Impostazioni');
  const expected = Object.keys(localization('en').strings);
  for (const language of LANGUAGES.filter(value => value !== 'system')) {
    const { strings } = localization(language);
    assert.deepEqual(Object.keys(strings), expected);
    assert.ok(Object.values(strings).every(value => typeof value === 'string' && value.trim()));
  }
});

test('bounces only for an increase after the current unread count is known', () => {
  let enabled = false;
  const actions = [];
  const dock = unreadDock({
    bounce: type => actions.push(['bounce', type]),
    setBadge: count => actions.push(['badge', count]),
  }, () => enabled);
  dock.observe(2);
  dock.observe(3);
  enabled = true;
  dock.observe(4);
  dock.observe(4);
  dock.observe(1);
  dock.newPage(true);
  dock.observe(10);
  dock.observe(0);
  assert.deepEqual(actions, [
    ['badge', '2'], ['badge', '3'], ['bounce', 'informational'], ['badge', '4'],
    ['badge', '1'], ['badge', '10'], ['badge', ''],
  ]);
});

test('camera, microphone and screen sharing follow their switches and the call’s origin', () => {
  const values = { camera: false, microphone: true, screenShare: false, bluetooth: true };
  assert.equal(allowsPermission(values, 'media', MEET, CHAT, { mediaType: 'audio' }), true);
  assert.equal(allowsPermission(values, 'media', MEET, CHAT, { mediaType: 'video' }), false);
  assert.equal(allowsPermission(values, 'media', MEET, CHAT, { mediaTypes: ['audio', 'video'] }), false);
  assert.equal(allowsPermission(values, 'display-capture', CHAT, CHAT), false);
  values.screenShare = true;
  values.camera = true;
  assert.equal(allowsPermission(values, 'media', MEET, CHAT, { mediaTypes: ['audio', 'video'] }), true);
  assert.equal(allowsPermission(values, 'display-capture', MEET, CHAT), true);
  assert.equal(allowsPermission(values, 'display-capture', 'https://meet.google.com.example.com', CHAT), false);
  assert.equal(allowsPermission(values, 'media', MEET, 'https://example.com', { mediaType: 'audio' }), false);
  assert.equal(allowsPermission(values, 'speaker-selection', MEET, CHAT), true);
});

test('settings preserve the saved switches independently of macOS permission changes', () => {
  const media = { microphone: 'denied', camera: 'granted' };
  const values = { microphone: true, camera: false, screenShare: true, bluetooth: true, bounceOnMessage: true };
  const permissions = macPermissions({ getMediaAccessStatus: key => media[key] }, {}, {
    screenAccess: () => false,
    bluetoothStatus: () => 'restricted',
  }, 14);
  assert.deepEqual(permissions.settingsState(values), {
    values,
    system: { microphone: 'denied', camera: 'granted', screenShare: 'not-granted', bluetooth: 'restricted' },
  });
  media.microphone = 'granted';
  const updated = permissions.settingsState(values);
  assert.deepEqual(updated.values, values);
  assert.equal(updated.system.microphone, 'granted');
});

test('modern screen sharing can use the system picker without global preview permission', async () => {
  const unexpected = () => assert.fail('The native picker asks for consent when sharing.');
  const permissions = macPermissions({ getMediaAccessStatus: () => 'granted' }, {
    openExternal: unexpected,
  }, {
    screenAccess: () => false,
    requestScreen: unexpected,
    bluetoothStatus: () => 'granted',
  }, 27);
  assert.equal(permissions.useSystemPicker, true);
  assert.equal(permissions.settingsState({ screenShare: true }).system.screenShare, 'not-granted');
  await permissions.request('screenShare');
});

test('reports available previews from real thumbnails even while the screen preflight says no', async () => {
  let granted = false;
  const screenshot = { id: 'window:1:0', thumbnail: { isEmpty: () => false } };
  let sources = [{ id: 'window:2:0', thumbnail: { isEmpty: () => true } }];
  const preferences = { screenShare: true };
  const permissions = macPermissions({ getMediaAccessStatus: () => 'granted' }, {}, {
    screenAccess: () => granted,
    bluetoothStatus: () => 'granted',
  }, 27, async () => sources);
  assert.equal(permissions.settingsState(preferences).system.screenShare, 'not-granted');
  assert.deepEqual(await permissions.screenSources(), []);
  assert.deepEqual(await permissions.screenSources({ verify: true }), []);
  assert.equal(permissions.settingsState(preferences).system.screenShare, 'preview-unavailable');
  sources.push(screenshot);
  assert.deepEqual(await permissions.screenSources({ verify: true }), [screenshot]);
  assert.equal(permissions.settingsState(preferences).system.screenShare, 'preview-available');
  granted = true;
  assert.equal(permissions.settingsState(preferences).system.screenShare, 'granted');
  assert.deepEqual(await permissions.screenSources(), sources);
  granted = false;
  assert.equal(permissions.settingsState(preferences).system.screenShare, 'not-granted');
  assert.deepEqual(await permissions.screenSources(), []);
});

test('checking previews counts nonempty images even after macOS has granted access', async () => {
  const sources = [];
  const permissions = macPermissions({}, {}, { screenAccess: () => true }, 27, async () => sources);
  assert.deepEqual(await permissions.checkScreenPreviews(), { screens: 0, windows: 0 });
  const thumbnail = { isEmpty: () => false };
  sources.push({ id: 'screen:0:0', thumbnail }, { id: 'window:1:0', thumbnail },
    { id: 'window:2:0', thumbnail }, { id: 'window:3:0', thumbnail: { isEmpty: () => true } },
    { id: 'screen:4:0' });
  assert.deepEqual(await permissions.checkScreenPreviews(), { screens: 1, windows: 2 });
});

test('requests missing permissions before opening the matching macOS pane', async () => {
  const events = [];
  const media = { microphone: 'not-determined', camera: 'denied' };
  const permissions = macPermissions({
    getMediaAccessStatus: key => media[key],
    async askForMediaAccess(key) {
      events.push(key);
      media[key] = 'granted';
      return true;
    },
  }, {
    async openExternal(url) { events.push(url); },
  }, {
    screenAccess: () => false,
    requestScreen: () => { events.push('screenShare'); return false; },
    bluetoothStatus: () => 'not-determined',
    requestBluetooth: () => events.push('bluetooth'),
  }, 14);

  await permissions.request('microphone');
  await permissions.request('microphone');
  await permissions.request('camera');
  await permissions.request('screenShare');
  await permissions.request('bluetooth');
  await assert.rejects(permissions.request('aDifferentPane'), TypeError);
  const prefix = 'x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?';
  assert.deepEqual(events, [
    'microphone', prefix + 'Privacy_Microphone',
    prefix + 'Privacy_Camera',
    'screenShare', prefix + 'Privacy_ScreenCapture',
    'bluetooth', prefix + 'Privacy_Bluetooth',
  ]);
});
