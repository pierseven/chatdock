'use strict';

const { CHAT_ORIGIN } = require('./unread.cjs');

const MEET_ORIGIN = 'https://meet.google.com';
const SYSTEM_PICKER = Symbol('system-picker');
const MEDIA = Object.freeze({ audio: 'microphone', video: 'camera' });
const callPopups = new WeakMap();

function isCallPage(address) {
  if (!URL.canParse(address)) return false;
  const { origin } = new URL(address);
  return origin === CHAT_ORIGIN || origin === MEET_ORIGIN;
}

function isMeetingLink(address) {
  if (!URL.canParse(address)) return false;
  const { origin, pathname } = new URL(address);
  return origin === MEET_ORIGIN
    && /^\/(?:(?:u\/\d+)\/)?(?:new|lookup\/[^/]+|[a-z]{3}-[a-z]{4}-[a-z]{3})\/?$/i.test(pathname);
}

function callContext(contents) {
  if (!contents || contents.isDestroyed()) return undefined;
  const url = contents.getURL();
  if (url !== 'about:blank' && url !== '') return url;
  const origin = contents.mainFrame.origin;
  // The committed origin may be unavailable while the call's empty window opens.
  return origin && origin !== 'null' ? origin : callPopups.get(contents);
}

function registerCallPopup(contents, opener) {
  const origin = callContext(opener);
  if (!isCallPage(origin)) return;
  callPopups.set(contents, new URL(origin).origin);
  contents.on('did-navigate', function forgetOpener(_event, address) {
    if (!address || address === 'about:blank') return;
    callPopups.delete(contents);
    contents.removeListener('did-navigate', forgetOpener);
  });
}

function mediaTypes(details) {
  return details.mediaTypes ?? (details.mediaType && details.mediaType !== 'unknown'
    ? [details.mediaType] : ['audio', 'video']);
}

function allowsPermission(values, permission, origin, embedding, details = {}) {
  if (!isCallPage(origin) || (embedding && !isCallPage(embedding))) return false;
  switch (permission) {
    case 'notifications': return new URL(origin).origin === CHAT_ORIGIN;
    case 'media': {
      const requested = mediaTypes(details);
      return requested.length > 0 && requested.every(type => Object.hasOwn(MEDIA, type) && values[MEDIA[type]]);
    }
    case 'display-capture': return values.screenShare;
    case 'speaker-selection': return values.microphone || values.bluetooth;
    case 'fullscreen': return true;
    default: return false;
  }
}

function configureCalls(profile, preferences, permissions, {
  callForOpener, getLocalization, useTestDevices = false,
}) {
  const { BrowserWindow, dialog, webContents } = require('electron');
  const { callChoice } = require('./call-choice.cjs');
  const authorizeMedia = useTestDevices ? async () => [] : permissions.authorizeMedia;
  const pendingScreenChoices = new WeakSet();
  const canUseNativePicker = permissions.useSystemPicker && !useTestDevices;
  let showedPrivacyHelp = false;

  function canUse(contents, permission, origin, details) {
    const top = callContext(contents);
    if ((contents || permission === 'display-capture') && !isCallPage(top)) return false;
    const embedding = details.embeddingOrigin;
    const effectiveEmbedding = embedding && embedding !== 'null' && embedding !== 'about:blank' ? embedding : top;
    return allowsPermission(preferences.current, permission, origin, effectiveEmbedding, details);
  }
  profile.setPermissionCheckHandler((contents, permission, origin, details = {}) =>
    canUse(contents, permission, details.securityOrigin || origin, details));

  profile.setPermissionRequestHandler((contents, permission, reply, details = {}) => {
    const origin = details.securityOrigin || details.requestingUrl || callContext(contents);
    if (!canUse(contents, permission, origin, details)) return reply(false);
    if (permission === 'display-capture' && canUseNativePicker) {
      return authorizeScreen(contents, origin, details, reply);
    }
    if (permission !== 'media') return reply(true);

    const stillNeeded = () => !contents?.isDestroyed() && canUse(contents, permission, origin, details);
    authorizeMedia(mediaTypes(details).map(type => MEDIA[type]), stillNeeded)
      .then(blocked => reply(blocked.length === 0 && stillNeeded()), () => reply(false));
  });

  async function prepareCall(window) {
    const stillNeeded = device => !window.isDestroyed()
      && preferences.current[device] && isCallPage(callContext(window.webContents));
    const devices = Object.values(MEDIA).filter(stillNeeded);
    const blocked = (await authorizeMedia(devices, stillNeeded)).filter(stillNeeded);
    if (!blocked.length || showedPrivacyHelp) return;
    showedPrivacyHelp = true;
    const { language, strings: labels } = getLocalization();
    const devicesList = new Intl.ListFormat(language).format(blocked.map(device => labels[device]));
    dialog.showMessageBox(window, {
      type: 'info',
      message: labels.devicesBlocked,
      detail: labels.devicePermissionHelp.replace('{devices}', devicesList),
      buttons: [labels.openSystemSettings, labels.continue],
      cancelId: 1,
    }).then(({ response }) => {
      if (response === 0) return permissions.openSettings(blocked[0]);
    }).catch(() => {});
  }

  function screenParent(contents) {
    const call = callForOpener(contents);
    return call && !call.isDestroyed() ? call : BrowserWindow.fromWebContents(contents);
  }

  async function chooseScreen(contents, parent, canShare) {
    if (!canShare()) return null;
    if (parent.isMinimized()) parent.restore();
    parent.show();

    const { language, strings: labels } = getLocalization();
    let sources = await permissions.screenSources();
    if (!canShare()) return null;

    function previewOptions() {
      const state = permissions.screenPreviewState();
      const missing = state === 'not-granted' || state === 'preview-unavailable';
      const actions = [];
      if (missing) {
        actions.push({ id: 'verify-previews', label: labels.permissionPreviewAction, keepOpen: true });
        actions.push({ id: 'preview-settings', label: labels.previewSettings, keepOpen: true });
      }
      if (canUseNativePicker && (state !== 'granted' || !sources.length)) {
        actions.push({ id: 'system-picker', label: labels.shareSystemPicker });
      }
      return {
        actions,
        description: sources.length ? labels.shareDescription : labels.previewUnavailableForBuild,
        notice: missing ? (canUseNativePicker ? labels.sharePreviewFallback : labels.sharePreviewHelp)
          : !sources.length ? labels.noScreens : '',
      };
    }

    function sourceChoices() {
      return sources.map(source => ({
        id: source.id,
        kind: source.id.startsWith('screen:') ? 'screen' : 'window',
        label: source.name,
        thumbnail: source.thumbnail && !source.thumbnail.isEmpty() ? source.thumbnail.toDataURL() : undefined,
      }));
    }

    let refreshedState = permissions.screenPreviewState();
    let refreshing = false;
    async function refreshPermission(verify = false) {
      if (!canShare()) return;
      if (refreshing || (!verify && refreshedState === permissions.screenPreviewState())) return;
      refreshing = true;
      try {
        const latest = await permissions.screenSources({ verify });
        if (!canShare()) return;
        refreshedState = permissions.screenPreviewState();
        sources = latest;
        picker.update(sourceChoices(), previewOptions());
      } finally {
        refreshing = false;
      }
    }

    const picker = callChoice(parent, {
      mode: 'screen',
      title: labels.shareTitle,
      ...previewOptions(),
      action: labels.share,
      cancel: labels.cancel,
      groups: { window: labels.shareWindows, screen: labels.shareScreens },
      previewUnavailable: labels.previewUnavailable,
      actionError: labels.saveSettingsError,
      language,
    }, sourceChoices(), {
      onFocus: () => refreshPermission().catch(() => {}),
      async onAction(id) {
        if (!canShare()) return;
        if (id === 'verify-previews') await refreshPermission(true);
        else if (id === 'preview-settings') await permissions.openSettings('screenShare');
      },
    });
    const closePicker = () => { picker.close(); };
    contents.once('did-navigate', closePicker);
    contents.once('destroyed', closePicker);
    try {
      const id = await picker.result;
      if (!canShare()) return null;
      if (id === 'system-picker') return canUseNativePicker ? SYSTEM_PICKER : null;
      return sources.find(source => source.id === id) || null;
    } finally {
      if (!contents.isDestroyed()) {
        contents.removeListener('did-navigate', closePicker);
        contents.removeListener('destroyed', closePicker);
      }
    }
  }

  function authorizeScreen(contents, origin, details, reply) {
    const parent = screenParent(contents);
    if (!parent || parent.isDestroyed() || !parent.isVisible() || pendingScreenChoices.has(contents)) {
      return reply(false);
    }

    pendingScreenChoices.add(contents);
    const address = contents.getURL();
    const canShare = () => !parent.isDestroyed() && canUse(contents, 'display-capture', origin, details)
      && contents.getURL() === address;
    chooseScreen(contents, parent, canShare).then(selection => {
      pendingScreenChoices.delete(contents);
      if (!selection || !canShare()) return reply(false);
      const native = selection === SYSTEM_PICKER;
      // Electron reads the picker choice while it handles the permission callback.
      // Apply it to this request only and leave other calls on the normal handler.
      profile.setDisplayMediaRequestHandler((request, respond) => {
        const { frame } = request;
        const matches = frame && request.videoRequested && !frame.detached && isCallPage(frame.origin)
          && frame.origin === new URL(origin).origin && webContents.fromFrame(frame) === contents
          && (!details.requestingUrl || frame.url === details.requestingUrl) && canShare();
        respond(!native && matches ? { video: selection } : null);
      }, { useSystemPicker: native });
      try { reply(true); }
      finally { profile.setDisplayMediaRequestHandler(defaultPicker, { useSystemPicker: false }); }
    }, () => {
      pendingScreenChoices.delete(contents);
      reply(false);
    });
  }

  async function selectScreen(request) {
    const { frame, securityOrigin, userGesture, videoRequested } = request;
    if (!frame || !videoRequested || !isCallPage(securityOrigin)) return null;
    const contents = webContents.fromFrame(frame);
    if (!isCallPage(callContext(contents))) return null;
    // Meet can request capture from the tab that opened its call window.
    const call = callForOpener(contents);
    if (!userGesture && (!call || call.isDestroyed() || !call.isVisible())) return null;
    const parent = screenParent(contents);
    if (!parent || parent.isDestroyed()) return null;

    const address = contents.getURL();
    const frameAddress = frame.url;
    const canShare = () => !parent.isDestroyed() && !frame.isDestroyed?.() && !frame.detached
      && preferences.current.screenShare && isCallPage(frame.origin) && isCallPage(callContext(contents))
      && contents.getURL() === address && frame.url === frameAddress;
    return chooseScreen(contents, parent, canShare);
  }

  function defaultPicker(request, reply) {
    selectScreen(request).then(source => reply(source && source !== SYSTEM_PICKER ? { video: source } : null),
      () => reply(null));
  }
  profile.setDisplayMediaRequestHandler(defaultPicker, { useSystemPicker: false });

  function attachBluetooth(contents) {
    let active;
    contents.on('select-bluetooth-device', (event, devices, reply) => {
      event.preventDefault();
      if (!preferences.current.bluetooth || !isCallPage(callContext(contents))) {
        if (active) {
          active.reply = reply;
          active.picker.close();
        } else reply('');
        return;
      }
      const { language, strings: labels } = getLocalization();
      const choices = devices.map(device => ({
        id: device.deviceId, label: device.deviceName || labels.unnamedDevice,
      }));
      if (active) {
        active.reply = reply;
        active.picker.update(choices);
        return;
      }
      const parent = BrowserWindow.fromWebContents(contents);
      if (!parent || parent.isDestroyed()) return reply('');

      const picker = callChoice(parent, {
        title: labels.bluetoothTitle,
        description: labels.bluetoothDescription,
        action: labels.connect,
        cancel: labels.cancel,
        language,
      }, choices);
      const request = { picker, reply };
      active = request;
      const closePicker = () => picker.close();
      contents.once('did-navigate', closePicker);
      picker.result.then(id => {
        active = undefined;
        if (contents.isDestroyed()) return;
        contents.removeListener('did-navigate', closePicker);
        const allowed = preferences.current.bluetooth && isCallPage(callContext(contents));
        request.reply(allowed && id ? id : '');
      });
    });
  }

  return { attachBluetooth, prepareCall };
}

module.exports = { allowsPermission, callContext, configureCalls, isCallPage, isMeetingLink, registerCallPopup };
