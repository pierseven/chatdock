'use strict';

const PANES = Object.freeze({
  camera: 'Privacy_Camera',
  microphone: 'Privacy_Microphone',
  screenShare: 'Privacy_ScreenCapture',
  bluetooth: 'Privacy_Bluetooth',
});

function mediaAuthorization(systemPreferences) {
  let pending = Promise.resolve();
  return (devices, stillNeeded = () => true) => {
    const request = pending.then(async () => {
      const blocked = [];
      for (const device of devices) {
        if (!stillNeeded(device)) continue;
        const status = systemPreferences.getMediaAccessStatus(device);
        const granted = status === 'granted'
          || (status === 'not-determined' && await systemPreferences.askForMediaAccess(device));
        if (!granted) blocked.push(device);
      }
      return blocked;
    });
    // A settings request and a call can ask for access at the same time.
    pending = request.catch(() => {});
    return request;
  };
}

function macPermissions(systemPreferences, shell, native, macOSMajor, getScreenSources = async () => []) {
  const authorizeMedia = mediaAuthorization(systemPreferences);
  const useSystemPicker = macOSMajor >= 15;
  const pane = macOSMajor >= 13
    ? 'com.apple.settings.PrivacySecurity.extension'
    : 'com.apple.preference.security';

  let previewRequested = false;
  let pendingPreviews;
  let pendingSources;
  let previewsAvailable;
  let lastScreenGrant;

  function screenGrant() {
    const granted = native.screenAccess();
    if (granted !== lastScreenGrant) {
      lastScreenGrant = granted;
      previewsAvailable = undefined;
    }
    return granted;
  }

  function screenPreviewState() {
    const granted = screenGrant();
    if (previewsAvailable === true) return granted ? 'granted' : 'preview-available';
    if (previewsAvailable === false) return 'preview-unavailable';
    if (granted) return 'granted';
    return previewRequested ? 'preview-unavailable' : 'not-granted';
  }

  async function screenSources({ verify = false } = {}) {
    const granted = screenGrant();
    if (!verify && !granted && previewsAvailable !== true) return [];
    if (pendingSources) return pendingSources;

    let timeout;
    // On macOS, enumeration can wait for an answer to a system permission dialog.
    const deadline = new Promise(resolve => {
      timeout = setTimeout(() => resolve([]), 5_000);
      timeout.unref();
    });
    const load = Promise.resolve().then(getScreenSources).catch(() => []);
    pendingSources = Promise.race([load, deadline]).then(sources => {
      const withPreviews = sources.filter(source => source.thumbnail && !source.thumbnail.isEmpty());
      const currentGrant = screenGrant();
      previewsAvailable = withPreviews.length > 0;
      return currentGrant ? sources : withPreviews;
    }).finally(() => {
      clearTimeout(timeout);
      pendingSources = undefined;
    });
    return pendingSources;
  }

  function status(key) {
    if (key === 'bluetooth') return native.bluetoothStatus();
    if (key === 'screenShare') return screenPreviewState();
    return systemPreferences.getMediaAccessStatus(key);
  }

  async function checkScreenPreviews() {
    const sources = await screenSources({ verify: true });
    const counts = { screens: 0, windows: 0 };
    for (const source of sources) {
      if (!source.thumbnail || source.thumbnail.isEmpty()) continue;
      if (source.id.startsWith('screen:')) counts.screens++;
      if (source.id.startsWith('window:')) counts.windows++;
    }
    return counts;
  }

  async function openSettings(key) {
    if (!Object.hasOwn(PANES, key)) throw new TypeError('Autorisation inconnue.');
    await shell.openExternal(`x-apple.systempreferences:${pane}?${PANES[key]}`);
  }

  function settingsState(preferences) {
    const system = Object.fromEntries(Object.keys(PANES).map(key => [key, status(key)]));
    return { values: { ...preferences }, system };
  }

  function requestScreenPreviews() {
    if (pendingPreviews) return pendingPreviews;
    if (native.screenAccess()) return Promise.resolve();
    const firstRequest = !previewRequested;
    previewRequested = true;
    pendingPreviews = Promise.resolve().then(async () => {
      if (native.screenAccess()) return;
      if (!firstRequest || !native.requestScreen()) await openSettings('screenShare');
    }).finally(() => { pendingPreviews = undefined; });
    return pendingPreviews;
  }

  async function request(key) {
    if (!Object.hasOwn(PANES, key)) throw new TypeError('Autorisation inconnue.');
    if (status(key) === 'granted') return;
    if (key === 'screenShare') {
      if (!useSystemPicker) await requestScreenPreviews();
      return;
    }

    if (key === 'bluetooth' && status(key) === 'not-determined') await native.requestBluetooth();
    else if (key === 'camera' || key === 'microphone') await authorizeMedia([key]);

    await openSettings(key);
  }

  return { authorizeMedia, checkScreenPreviews, openSettings, request, screenPreviewState, screenSources, settingsState, useSystemPicker };
}

module.exports = { macPermissions, mediaAuthorization, PANES };
