'use strict';

const { app, autoUpdater, BrowserWindow, desktopCapturer, dialog, ipcMain, Menu, screen, session, shell, systemPreferences } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { CHAT_ORIGIN } = require('./unread.cjs');
const { externalDestination } = require('./links.cjs');
const { loadPreferences, unreadDock } = require('./preferences.cjs');
const { localization } = require('./localization.cjs');
const { macPermissions } = require('./permissions.cjs');
const { callContext, configureCalls, isCallPage, isMeetingLink, registerCallPopup } = require('./calls.cjs');
const { FRAME_NAME } = require('./call-window.cjs');
const { watchEmbeddedCall } = require('./embedded-call.cjs');
const { settingsWindow } = require('./settings-window.cjs');
const { followDockAppearance } = require('./dock-appearance.cjs');
const { startUpdates } = require('./updates.cjs');
const { feedbackMenu } = require('./feedback.cjs');
const feedbackConfig = require('./feedback-config.cjs');
const { contributorBuild, updateRepository } = require('../package.json');

const ACCOUNT_ORIGIN = 'https://accounts.google.com';
const CHAT_ENTRY = CHAT_ORIGIN + '/u/0/';
const SIGN_IN_URL = new URL('/ServiceLogin', ACCOUNT_ORIGIN);
SIGN_IN_URL.searchParams.set('continue', CHAT_ORIGIN + '/?referrer=2');
const WELCOME_FILE = path.join(__dirname, 'welcome.html');
const CONNECTION_TIMEOUT_MS = 15_000;
const FIRST_RETRY_MS = 2_000;
const MAX_RETRY_MS = 30_000;
const TRANSIENT_NETWORK_ERRORS = new Set([
  'ERR_INTERNET_DISCONNECTED', 'ERR_NETWORK_CHANGED', 'ERR_NETWORK_IO_SUSPENDED',
  'ERR_NAME_NOT_RESOLVED', 'ERR_NAME_RESOLUTION_FAILED', 'ERR_DNS_TIMED_OUT',
  'ERR_TIMED_OUT', 'ERR_CONNECTION_TIMED_OUT', 'ERR_CONNECTION_CLOSED', 'ERR_CONNECTION_RESET',
  'ERR_CONNECTION_REFUSED', 'ERR_CONNECTION_ABORTED', 'ERR_CONNECTION_FAILED',
  'ERR_ADDRESS_UNREACHABLE', 'ERR_PROXY_CONNECTION_FAILED', 'ERR_EMPTY_RESPONSE',
]);
const MIN_MEETING = { width: 480, height: 360 };
const args = process.argv.slice(process.defaultApp ? 2 : 1);
const screenshotIndex = args.indexOf('--screenshot');
const screenshotPath = screenshotIndex < 0 ? null : args[screenshotIndex + 1];
const selfTest = args.includes('--self-test');
const checking = screenshotIndex >= 0 || selfTest;

// Electron derives its cookie encryption service from the early application name.
const storageName = contributorBuild ? 'ChatDock Contributor' : 'Fil Chat';
app.setName(storageName);
// Keep Chat's timers running while Chromium still tells it when the window is hidden.
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');

if (checking) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'chatdock-check-'));
  app.setPath('userData', profile);
  app.commandLine.appendSwitch('use-mock-keychain');
  process.on('exit', () => fs.rmSync(profile, { recursive: true, force: true }));
} else app.setPath('userData', path.join(app.getPath('appData'), storageName));
if (selfTest) app.commandLine.appendSwitch('use-fake-device-for-media-stream');

if (screenshotIndex >= 0 && !screenshotPath) {
  console.error('Utilisation : chatdock --screenshot <image.png>');
  app.exit(2);
} else if (!checking && !app.requestSingleInstanceLock()) {
  app.exit(0);
} else {
  start();
}

function isChat(address) {
  return URL.canParse(address) && new URL(address).origin === CHAT_ORIGIN;
}

function isAccount(address) {
  return URL.canParse(address) && new URL(address).origin === ACCOUNT_ORIGIN;
}

function isChatPresentation(address) {
  if (!URL.canParse(address)) return false;
  const url = new URL(address);
  return url.origin === 'https://workspace.google.com' && /\/products\/chat\/?$/.test(url.pathname);
}

function isWelcome(address) {
  return address.split(/[?#]/, 1)[0] === pathToFileURL(WELCOME_FILE).href;
}

function openExternal(address, onOpened, onFailed) {
  const destination = externalDestination(address);
  if (destination) shell.openExternal(destination).then(onOpened, onFailed).catch(() => {});
  else onFailed?.();
}

function start() {
  let window;
  let quitting = false;
  let requested = false;

  function showWindow() {
    if (!window || window.isDestroyed()) return;
    if (window.isMinimized()) window.restore();
    window.show();
  }

  app.on('second-instance', showWindow);
  app.on('activate', (_event, hasVisibleWindows) => {
    if (!hasVisibleWindows) showWindow();
  });
  app.on('before-quit', () => { quitting = true; });

  app.whenReady().then(async () => {
    app.setName('ChatDock');
    app.setAboutPanelOptions({ applicationName: 'ChatDock' });
    if (checking) app.setActivationPolicy('accessory');
    else followDockAppearance();

    const preferences = loadPreferences(app.getPath('userData'));
    const systemLanguages = app.getPreferredSystemLanguages();
    let locale = localization(preferences.current.language, systemLanguages);
    const getLocalization = () => locale;
    const badge = unreadDock(app.dock, () => preferences.current.bounceOnMessage);
    const native = require('./permissions.node');
    const permissions = macPermissions(systemPreferences, shell, native,
      Number(process.getSystemVersion().split('.')[0]), () => desktopCapturer.getSources({
        types: ['window', 'screen'], thumbnailSize: { width: 320, height: 200 },
      }));
    const openSettings = settingsWindow(preferences, permissions, getLocalization, updateLanguage);
    const profile = session.fromPartition('persist:chat');
    profile.setUserAgent(profile.getUserAgent().replace(/\s+(?:Electron|ChatDock|fil-chat)\/[^\s]+/gi, ''));
    const callsByOpener = new WeakMap();
    const meetingWindows = new WeakSet();
    const emptyPopups = new WeakMap();

    function closeEmptyPopup(contents) {
      const entry = emptyPopups.get(contents);
      if (entry && entry.downloads === 0 && !entry.popup.isDestroyed()) entry.popup.close();
    }

    profile.on('will-download', (_event, item, contents) => {
      const entry = emptyPopups.get(contents);
      if (!entry) return;
      entry.downloads++;
      entry.prepareDownload?.(item);
      // Keep the popup alive while Electron uses it for the save dialog and the download.
      item.once('done', () => {
        entry.downloads--;
        closeEmptyPopup(contents);
      });
    });

    const { attachBluetooth, prepareCall } = configureCalls(profile, preferences, permissions, {
      callForOpener: contents => callsByOpener.get(contents),
      getLocalization,
      useTestDevices: selfTest,
    });
    function liveCall(event) {
      const call = callsByOpener.get(event.sender);
      if (!call || call.isDestroyed() || event.sender.isDestroyed() || !event.senderFrame
          || event.senderFrame.frameTreeNodeId !== event.sender.mainFrame.frameTreeNodeId
          || !isCallPage(event.senderFrame.url)) return;
      return call;
    }
    ipcMain.on('call:show-opener', event => {
      if (!liveCall(event)) return;
      const parent = BrowserWindow.fromWebContents(event.sender);
      if (!parent || parent.isDestroyed()) return;
      if (parent.isMinimized()) parent.restore();
      parent.show();
    });
    for (const script of ['welcome.cjs', 'unread.cjs', 'call-window.cjs']) {
      profile.registerPreloadScript({ type: 'frame', filePath: path.join(__dirname, script) });
    }

    const webPreferences = {
      session: profile,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      backgroundThrottling: !screenshotPath,
    };

    function meetingOptions() {
      const bounds = window.getBounds();
      const preferred = preferences.current.meetingSize ?? bounds;
      const area = screen.getDisplayMatching(bounds).workAreaSize;
      const minWidth = Math.min(MIN_MEETING.width, area.width);
      const minHeight = Math.min(MIN_MEETING.height, area.height);
      return {
        title: locale.strings.callTitle,
        width: Math.min(area.width, Math.max(minWidth, preferred.width)),
        height: Math.min(area.height, Math.max(minHeight, preferred.height)),
        minWidth,
        minHeight,
        frame: true,
        titleBarStyle: 'default',
        closable: true,
        minimizable: true,
        maximizable: true,
        fullscreenable: true,
        resizable: true,
        alwaysOnTop: false,
        webPreferences: { ...webPreferences, backgroundThrottling: false },
      };
    }

    function manageMeeting(popup) {
      if (meetingWindows.has(popup)) return;
      meetingWindows.add(popup);
      popup.setTitle(locale.strings.callTitle);
      popup.setClosable(true);
      popup.setResizable(true);
      popup.setMinimizable(true);
      popup.setMaximizable(true);
      popup.webContents.setBackgroundThrottling(false);
      let closing = false;
      let resizing = false;
      function saveSize() {
        if (!resizing || popup.isDestroyed()) return;
        resizing = false;
        if (popup.isFullScreen() || popup.isMaximized()) return;
        const [width, height] = popup.getSize();
        try { preferences.set('meetingSize', { width, height }); }
        catch (error) { console.error(error.message); }
      }
      popup.on('page-title-updated', event => event.preventDefault());
      popup.webContents.on('content-bounds-updated', event => event.preventDefault());
      popup.on('will-resize', () => { resizing = true; });
      popup.on('resized', saveSize);
      popup.on('close', () => {
        closing = true;
        saveSize();
      });
      popup.webContents.on('will-prevent-unload', event => {
        if (closing) event.preventDefault();
      });
    }

    function openServiceWindow(address) {
      const meeting = !isChat(address);
      const popup = new BrowserWindow(meeting ? meetingOptions()
        : { title: 'ChatDock', width: 1000, height: 720, webPreferences });
      if (meeting) manageMeeting(popup);
      wireNavigation(popup.webContents, { initialUrl: address });
      popup.loadURL(address).catch(() => {});
    }

    function rememberCall(opener, popup) {
      callsByOpener.set(opener, popup);
      popup.once('closed', () => {
        if (callsByOpener.get(opener) === popup) callsByOpener.delete(opener);
      });
    }

    function showDialogParent(opener) {
      const parent = (opener.isDestroyed() ? null : BrowserWindow.fromWebContents(opener)) ?? window;
      if (parent.isMinimized()) parent.restore();
      if (!parent.isVisible()) parent.show();
      return parent;
    }

    function trackPopup(popup, opener, deferShowing) {
      const contents = popup.webContents;
      const entry = { popup, downloads: 0 };
      emptyPopups.set(contents, entry);
      contents.on('did-frame-navigate', function forgetPopup(_event, address, _code, _status, mainFrame) {
        if (!address || address === 'about:blank' || (deferShowing && !mainFrame)) return;
        emptyPopups.delete(contents);
        contents.removeListener('did-frame-navigate', forgetPopup);
      });
      if (!deferShowing) return;

      function showPopup() {
        clearTimeout(timeout);
        if (!quitting && !popup.isVisible()) popup.show();
      }

      function reportFailure() {
        if (quitting || entry.downloads || popup.isDestroyed()) return;
        popup.destroy();
        dialog.showMessageBox(showDialogParent(opener), {
          type: 'warning', message: locale.strings.linkOpenError, buttons: [locale.strings.ok],
        }).catch(() => {});
      }

      const timeout = setTimeout(() => {
        if (emptyPopups.has(contents) && !contents.isLoadingMainFrame()) {
          reportFailure();
        } else {
          popup.setTitle(locale.strings.openingLink);
          showPopup();
        }
      }, CONNECTION_TIMEOUT_MS);
      popup.once('closed', () => clearTimeout(timeout));
      contents.on('dom-ready', function showPage() {
        if (emptyPopups.has(contents)) return;
        contents.removeListener('dom-ready', showPage);
        showPopup();
      });
      entry.navigationFailed = reportFailure;
      contents.on('did-fail-load', (_event, _code, description, _address, mainFrame) => {
        if (mainFrame && description !== 'ERR_ABORTED' && emptyPopups.has(contents)) reportFailure();
      });
      contents.on('render-process-gone', () => {
        if (!popup.isVisible() || emptyPopups.has(contents)) reportFailure();
      });
      entry.prepareDownload = item => {
        clearTimeout(timeout);
        if (!popup.isVisible()) {
          // Attach Electron’s native save sheet to the visible window that opened the link.
          item.setSaveDialogOptions({ ...item.getSaveDialogOptions(), window: showDialogParent(opener) });
        }
      };
    }

    function wireNavigation(contents, { primary = false, initialUrl = '' } = {}) {
      let signingIn = isAccount(initialUrl);
      function allowNavigation(event) {
        const address = event.url;
        const target = externalDestination(address);
        if (isCallPage(target) && (!isCallPage(address) || (primary && !isChat(target)))) {
          event.preventDefault();
          if (primary && !isChat(target)) openServiceWindow(target);
          else contents.loadURL(target).catch(() => {});
          return;
        }
        if (isCallPage(address)) return;
        if (isAccount(address)) {
          signingIn = true;
          return;
        }
        if (primary && requested && isChatPresentation(address)) return;
        if (signingIn && URL.canParse(address) && new URL(address).protocol === 'https:') return;
        event.preventDefault();
        openExternal(address, () => closeEmptyPopup(contents), () => emptyPopups.get(contents)?.navigationFailed?.());
      }

      attachBluetooth(contents);
      contents.on('will-navigate', allowNavigation);
      if (primary) {
        contents.on('will-frame-navigate', event => {
          if (event.isMainFrame || event.initiator?.origin !== CHAT_ORIGIN || !isMeetingLink(event.url)) return;
          event.preventDefault();
          openServiceWindow(event.url);
        });
      }
      contents.on('will-redirect', event => {
        if (event.isMainFrame) allowNavigation(event);
      });
      contents.on('did-navigate', (_event, address) => {
        if (isCallPage(address)) signingIn = false;
        if (primary) badge.newPage(isChat(address));
      });
      contents.setWindowOpenHandler(({ url, frameName }) => {
        if ((url === 'about:blank' || url === '') && isCallPage(callContext(contents))) {
          const floating = frameName === FRAME_NAME;
          return {
            action: 'allow',
            outlivesOpener: floating,
            overrideBrowserWindowOptions: floating ? meetingOptions()
              : { title: 'ChatDock', frame: true, closable: true, resizable: true, webPreferences },
          };
        }
        if (isAccount(url) || isCallPage(url)) {
          const meeting = isCallPage(url) && !isChat(url);
          return {
            action: 'allow',
            outlivesOpener: meeting,
            overrideBrowserWindowOptions: meeting ? meetingOptions() : { show: false, title: 'ChatDock', webPreferences },
          };
        }
        const target = externalDestination(url);
        if (isCallPage(target)) openServiceWindow(target);
        else openExternal(url);
        return { action: 'deny' };
      });
      contents.on('did-create-window', (popup, details) => {
        if (details.frameName === FRAME_NAME && (details.url === 'about:blank' || details.url === '')
            && isCallPage(callContext(contents))) {
          manageMeeting(popup);
          registerCallPopup(popup.webContents, contents);
          rememberCall(contents, popup);
          // Ask for media access separately so the Meet frame can start immediately.
          prepareCall(popup).catch(() => {});
        } else if (isCallPage(details.url) && !isChat(details.url)) {
          manageMeeting(popup);
          if (isChat(callContext(contents))) rememberCall(contents, popup);
        }
        const popupContents = popup.webContents;
        if (!meetingWindows.has(popup)) {
          trackPopup(popup, contents, isChat(details.url) || isAccount(details.url));
        }
        popupContents.on('did-navigate', (_event, address) => {
          if (isCallPage(address) && !isChat(address)) manageMeeting(popup);
        });
        wireNavigation(popupContents, { initialUrl: details.url });
      });
      return {
        beginSignIn(value) { signingIn = value; },
      };
    }

    window = new BrowserWindow({
      show: false,
      width: 1100,
      height: 740,
      minWidth: 480,
      minHeight: 450,
      title: 'ChatDock',
      backgroundColor: '#f6f5fb',
      webPreferences,
    });

    const contents = window.webContents;
    const navigation = wireNavigation(contents, { primary: true });
    watchEmbeddedCall(contents, () => !window.isDestroyed() && window.isVisible()
      && !window.isMinimized() && !callsByOpener.has(contents));

    let lastChatAddress = CHAT_ENTRY;
    let recovery;
    let retryTimer;
    let retryDelay = FIRST_RETRY_MS;
    let rendererGone = false;

    function rememberChatAddress(address, mainFrame = true) {
      if (mainFrame && isChat(address)) lastChatAddress = address;
    }
    contents.on('did-navigate', (_event, address) => rememberChatAddress(address));
    contents.on('did-navigate-in-page', (_event, address, mainFrame) => rememberChatAddress(address, mainFrame));
    contents.on('destroyed', () => clearTimeout(retryTimer));

    async function showRecovery(address, automatically) {
      if (quitting || contents.isDestroyed()) return;
      clearTimeout(retryTimer);
      retryTimer = undefined;
      const failure = { address: isChat(address) ? address : lastChatAddress };
      recovery = failure;
      badge.newPage();
      const retry = automatically ? 'automatic' : 'manual';
      try {
        // Keep the fallback in place during retries. A successful navigation replaces it.
        const current = contents.getURL();
        if (contents.isCrashed() || !isWelcome(current) || new URL(current).searchParams.get('retry') !== retry) {
          await contents.loadFile(WELCOME_FILE, { query: { retry } });
        }
      } catch (error) {
        if (error.code !== 'ERR_ABORTED') throw error;
      }
      if (!automatically || recovery !== failure || quitting || contents.isDestroyed()) return;
      retryTimer = setTimeout(() => openChat(failure.address).catch(fail), retryDelay);
      retryDelay = Math.min(retryDelay * 2, MAX_RETRY_MS);
    }

    contents.on('did-fail-load', (_event, _code, description, address, mainFrame) => {
      if (requested || !mainFrame || description === 'ERR_ABORTED'
          || (!isChat(address) && !isAccount(address) && !isChatPresentation(address))) return;
      console.warn('ChatDock navigation failed:', description);
      showRecovery(address, TRANSIENT_NETWORK_ERRORS.has(description)).catch(fail);
    });
    contents.on('render-process-gone', (_event, { reason }) => {
      if (quitting || reason === 'clean-exit') return;
      console.warn('ChatDock renderer exited:', reason);
      rendererGone = true;
      if (!requested) showRecovery(lastChatAddress, false).catch(fail);
    });

    async function openChat(address = CHAT_ENTRY) {
      if (requested || quitting || contents.isDestroyed()) return;
      clearTimeout(retryTimer);
      retryTimer = undefined;
      requested = true;
      rendererGone = false;
      navigation.beginSignIn(false);
      let timedOut = false;
      const timeout = setTimeout(() => {
        timedOut = true;
        if (!contents.isDestroyed()) contents.stop();
      }, CONNECTION_TIMEOUT_MS);
      try {
        await contents.loadURL(address);
        if (isChatPresentation(contents.getURL())) {
          navigation.beginSignIn(true);
          await contents.loadURL(SIGN_IN_URL.href);
        }
        recovery = undefined;
        retryDelay = FIRST_RETRY_MS;
      } catch (error) {
        clearTimeout(timeout);
        if (timedOut || rendererGone || error.code !== 'ERR_ABORTED') {
          console.warn('ChatDock navigation failed:', timedOut ? 'ERR_TIMED_OUT' : error.code);
          await showRecovery(address, !rendererGone && (timedOut || TRANSIENT_NETWORK_ERRORS.has(error.code)));
        }
      } finally {
        clearTimeout(timeout);
        requested = false;
      }
    }

    function reloadChat() {
      if (requested || quitting || contents.isDestroyed()) return;
      const address = contents.getURL();
      if (recovery || !URL.canParse(address) || new URL(address).protocol !== 'https:' || contents.isCrashed()) {
        openChat(recovery?.address ?? lastChatAddress).catch(fail);
      } else {
        contents.reload();
      }
    }

    const windowHandle = window.getNativeWindowHandle();
    native.setReloadButton(windowHandle, locale.strings.reload, reloadChat);

    window.on('page-title-updated', event => event.preventDefault());
    window.on('close', event => {
      if (quitting) return;
      event.preventDefault();
      window.hide();
    });

    function fromMainPage(event) {
      return event.sender === contents
        && event.senderFrame
        && event.senderFrame.frameTreeNodeId === contents.mainFrame.frameTreeNodeId;
    }

    ipcMain.on('welcome:open', event => {
      if (fromMainPage(event) && isWelcome(event.senderFrame.url)) reloadChat();
    });
    ipcMain.on('welcome:online', event => {
      if (retryTimer && fromMainPage(event) && isWelcome(event.senderFrame.url)) reloadChat();
    });
    ipcMain.handle('welcome:language', event => {
      if (fromMainPage(event) && isWelcome(event.senderFrame.url)) return locale;
    });
    ipcMain.on('chat:unread', (event, count) => {
      if (fromMainPage(event) && isChat(event.senderFrame.url)
          && Number.isSafeInteger(count) && count >= 0) badge.observe(count);
    });

    function updateLanguage() {
      locale = localization(preferences.current.language, systemLanguages);
      refreshMenu();
      if (!window.isDestroyed()) native.setReloadButton(windowHandle, locale.strings.reload);
      for (const candidate of BrowserWindow.getAllWindows()) {
        if (meetingWindows.has(candidate)) candidate.setTitle(locale.strings.callTitle);
      }
      if (!contents.isDestroyed() && isWelcome(contents.getURL())) contents.send('welcome:language', locale);
    }

    const checkForUpdates = !checking && !contributorBuild && startUpdates({
      app, autoUpdater, dialog, repository: updateRepository, getStrings: () => locale.strings,
    });
    if (checkForUpdates) {
      // Electron closes windows before the normal app quit event during updates.
      autoUpdater.on('before-quit-for-update', () => { quitting = true; });
    }

    const helpMenu = feedbackMenu(feedbackConfig, {
      getLocalization, getMainWindow: () => window, isQuitting: () => quitting,
    });

    function refreshMenu() {
      const labels = locale.strings;
      Menu.setApplicationMenu(Menu.buildFromTemplate([
        { label: 'ChatDock', submenu: [
          { role: 'about', label: labels.about },
          ...(checkForUpdates ? [{ label: labels.updateCheck, click: checkForUpdates }] : []),
          { type: 'separator' },
          { label: labels.settingsMenu, accelerator: 'Command+,', click: () => {
            openSettings().catch(() => dialog.showErrorBox(locale.strings.settings, locale.strings.settingsError));
          } },
          { type: 'separator' },
          { role: 'hide', label: labels.hide },
          { role: 'quit', label: labels.quit },
        ] },
        { label: labels.edit, submenu: [
          { role: 'undo', label: labels.undo }, { role: 'redo', label: labels.redo },
          { type: 'separator' },
          { role: 'cut', label: labels.cut }, { role: 'copy', label: labels.copy },
          { role: 'paste', label: labels.paste }, { role: 'selectAll', label: labels.selectAll },
        ] },
        { label: labels.window, role: 'window', submenu: [
          { label: labels.show, accelerator: 'Command+Shift+0', click: showWindow },
          { id: 'reload-chat', label: labels.reload, accelerator: 'Command+R', click: reloadChat },
          { type: 'separator' },
          { role: 'togglefullscreen', label: labels.fullscreen },
          { role: 'minimize', label: labels.minimize }, { role: 'close', label: labels.close },
        ] },
        helpMenu(labels),
      ]));
    }
    refreshMenu();

    if (selfTest) {
      const { runSelfTest } = require('./self-test.cjs');
      await runSelfTest({
        window, profile, showWindow, openChat, chatEntry: CHAT_ENTRY, accountOrigin: ACCOUNT_ORIGIN,
      });
      return app.exit(0);
    }
    await contents.loadFile(WELCOME_FILE);
    if (screenshotPath) window.showInactive();
    else showWindow();
    await openChat();
    if (screenshotPath) {
      await takeScreenshot(window, screenshotPath);
      app.exit(0);
    }
  }).catch(fail);
}

async function takeScreenshot(window, destination) {
  await Promise.race([
    window.webContents.executeJavaScript(`new Promise(resolve => {
      let frames = 0;
      function next() {
        if (++frames === 120) resolve();
        else requestAnimationFrame(next);
      }
      requestAnimationFrame(next);
    })`).catch(() => {}),
    new Promise(resolve => setTimeout(resolve, 5_000)),
  ]);
  const snapshot = await window.webContents.capturePage(undefined, { stayHidden: true });
  if (snapshot.isEmpty()) throw new Error('La capture de la fenêtre est vide.');
  fs.mkdirSync(path.dirname(path.resolve(destination)), { recursive: true });
  fs.writeFileSync(destination, snapshot.toPNG());
}

function fail(error) {
  console.error(error.message);
  app.exit(1);
}
