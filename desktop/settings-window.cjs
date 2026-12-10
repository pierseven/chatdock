'use strict';

const { app, BrowserWindow } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { PANES } = require('./permissions.cjs');

const page = path.join(__dirname, 'settings.html');

function settingsWindow(preferences, permissions, getLocalization, updateLanguage) {
  let window;

  function read() {
    const login = app.getLoginItemSettings();
    const state = permissions.settingsState(preferences.current);
    state.values.openAtLogin = login.openAtLogin || login.status === 'requires-approval';
    return {
      ...state,
      locale: getLocalization(),
      useSystemPicker: permissions.useSystemPicker,
      loginNeedsApproval: login.status === 'requires-approval',
    };
  }

  return async function open(inactive = false) {
    if (window && !window.isDestroyed()) {
      if (!inactive) window.show();
      return window;
    }

    const current = new BrowserWindow({
      show: false,
      width: 555,
      height: 650,
      minWidth: 380,
      minHeight: 420,
      title: getLocalization().strings.settingsTitle,
      webPreferences: {
        preload: path.join(__dirname, 'settings-preload.cjs'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: !inactive,
      },
    });
    window = current;
    const contents = current.webContents;
    current.on('closed', () => { window = null; });
    contents.on('will-navigate', event => event.preventDefault());
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));

    function checkSender(event) {
      if (!event.senderFrame || event.senderFrame.frameTreeNodeId !== contents.mainFrame.frameTreeNodeId
          || event.senderFrame.url !== pathToFileURL(page).href) {
        throw new Error('Cette page ne peut pas modifier les réglages.');
      }
    }

    contents.ipc.handle('settings:read', event => {
      checkSender(event);
      return read();
    });
    contents.ipc.handle('settings:authorize', async (event, key) => {
      checkSender(event);
      if (!Object.hasOwn(PANES, key) || !preferences.current[key]) throw new TypeError('Invalid permission.');
      if (key === 'screenShare') {
        const previewCounts = await permissions.checkScreenPreviews();
        return { ...read(), previewCounts };
      }
      await permissions.request(key);
      return read();
    });
    contents.ipc.handle('settings:screen-privacy', event => {
      checkSender(event);
      if (preferences.current.screenShare) return permissions.openSettings('screenShare');
    });
    contents.ipc.handle('settings:write', async (event, key, value) => {
      checkSender(event);
      if (key === 'language') {
        preferences.set(key, value);
        updateLanguage();
        if (!current.isDestroyed()) current.setTitle(getLocalization().strings.settingsTitle);
        return read();
      }
      if (typeof value !== 'boolean') throw new TypeError('Invalid setting.');
      if (key === 'openAtLogin') {
        app.setLoginItemSettings({ openAtLogin: value });
        const state = read();
        if (state.values.openAtLogin !== value) throw new Error('Could not update the login item.');
        return state;
      }
      preferences.set(key, value);
      if (value && Object.hasOwn(PANES, key)) await permissions.request(key);
      return read();
    });

    await contents.loadFile(page);
    if (!current.isDestroyed()) {
      if (inactive) current.showInactive();
      else current.show();
    }
    return current;
  };
}

module.exports = { settingsWindow };
