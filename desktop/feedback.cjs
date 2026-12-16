'use strict';

const VERSION_HISTORY = 'https://github.com/pierseven/chatdock/releases';
const SUPPORT_PARTITION = 'persist:chatdock-support';
const LANGUAGE_CODES = new Set(['en', 'fr', 'es', 'it']);
const ARCHITECTURES = new Map([['arm64', 'arm64'], ['x64', 'x86_64']]);
const VERSION_PATTERN = /^[0-9]+\.[0-9]+\.[0-9]+(?:[-+][a-zA-Z0-9.-]+)*$/;
const MACOS_PATTERN = /^[0-9]{1,3}(?:\.[0-9]{1,3}){1,2}$/;
const PAGE_TIMEOUT = 12_000;

function configuredUrl(value, host, path) {
  if (typeof value !== 'string' || value !== value.trim() || !URL.canParse(value)) return null;
  const url = new URL(value);
  return url.origin === 'https://' + host && !url.username && !url.password
    && url.pathname === path && !url.search && !url.hash ? url.href : null;
}

function resolveFeedback(config) {
  if (config?.enabled !== true) return {};
  return {
    supportUrl: configuredUrl(config.supportUrl, 'pierseven.app', '/support.html'),
    suggestionsUrl: configuredUrl(config.suggestionsUrl, 'chatdock.userjot.com', '/feedback/features'),
    supportEmail: config.supportEmail === 'contact@dundermifflin.capital' ? 'mailto:' + config.supportEmail : null,
    embedded: config.supportPresentation === 'window',
  };
}

function technicalDetails(version, macOS, architecture) {
  const arch = ARCHITECTURES.get(architecture);
  return {
    ...(typeof version === 'string' && version.length <= 32 && VERSION_PATTERN.test(version) ? { v: version } : {}),
    ...(typeof macOS === 'string' && MACOS_PATTERN.test(macOS) ? { os: macOS } : {}),
    ...(arch ? { arch } : {}),
  };
}

function supportAddress(base, language, embedded, details = {}) {
  const url = new URL(base);
  url.searchParams.set('compose', embedded ? '1' : 'manual');
  url.searchParams.set('lang', LANGUAGE_CODES.has(language) ? language : 'en');
  if (embedded) url.searchParams.set('view', 'window');
  url.hash = new URLSearchParams(details).toString();
  return url.href;
}

function supportBrowserWindow({ BrowserWindow, supportSession, title, onOpenLink }) {
  const window = new BrowserWindow({
    show: false,
    width: 540,
    height: 660,
    minWidth: 400,
    minHeight: 450,
    title,
    webPreferences: {
      session: supportSession,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  const contents = window.webContents;
  const prevent = event => event.preventDefault();
  contents.on('will-frame-navigate', prevent);
  contents.on('will-redirect', prevent);
  contents.on('will-attach-webview', prevent);
  window.on('page-title-updated', prevent);
  contents.setWindowOpenHandler(({ url }) => {
    onOpenLink(url);
    return { action: 'deny' };
  });
  return window;
}

function feedbackMenu(config, { getLocalization, getMainWindow, isQuitting }) {
  const { app, BrowserWindow, clipboard, dialog, session, shell } = require('electron');
  const feedback = resolveFeedback(config);
  let window;
  let opening = false;
  let supportSession;

  function message(options) {
    const parent = getMainWindow();
    return parent && !parent.isDestroyed() && parent.isVisible()
      ? dialog.showMessageBox(parent, options)
      : dialog.showMessageBox(options);
  }

  async function openInBrowser(address, copyAddress = address) {
    if (isQuitting()) return;
    try {
      await shell.openExternal(address);
    } catch {
      const labels = getLocalization().strings;
      const result = await message({
        type: 'warning',
        message: labels.feedbackOpenFailed,
        buttons: [labels.feedbackCopyLink, labels.cancel],
        defaultId: 0,
        cancelId: 1,
      });
      if (result.response === 0) clipboard.writeText(copyAddress);
    }
  }

  async function openSupport(locale, details) {
    const externalAddress = supportAddress(feedback.supportUrl, locale.language, false, details);
    const browser = () => openInBrowser(externalAddress, feedback.supportUrl);
    if (!feedback.embedded) return browser();

    let current;
    let timer;
    function openLink(address) {
      // The page can ask for the browser fallback. The address and diagnostic fields come from the app.
      if (address === feedback.supportUrl) {
        browser().catch(() => {});
      } else if (address === feedback.supportEmail) {
        openInBrowser(feedback.supportEmail).catch(() => {});
      } else if (address === 'https://pierseven.app/privacy.html') {
        openInBrowser('https://pierseven.app/privacy.html').catch(() => {});
      }
    }

    try {
      if (!supportSession) {
        supportSession = session.fromPartition(SUPPORT_PARTITION);
        supportSession.setPermissionCheckHandler(() => false);
        supportSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
        supportSession.on('will-download', event => event.preventDefault());
      }
      current = supportBrowserWindow({
        BrowserWindow,
        supportSession,
        title: locale.strings.feedbackReportTitle,
        onOpenLink: openLink,
      });
      window = current;
      current.on('closed', () => { if (window === current) window = undefined; });
      const address = supportAddress(feedback.supportUrl, locale.language, true, details);
      let status;
      current.webContents.once('did-navigate', (_event, _url, code) => { status = code; });
      await Promise.race([
        current.loadURL(address),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('Support page timed out')), PAGE_TIMEOUT);
        }),
      ]);
      if (current.isDestroyed() || status < 200 || status >= 300 || status === undefined) {
        throw new Error('Support page did not load');
      }
      if (!isQuitting()) {
        current.show();
        current.webContents.once('render-process-gone', () => {
          if (!current.isDestroyed()) current.destroy();
          browser().catch(() => {});
        });
      }
    } catch {
      if (current && !current.isDestroyed()) current.destroy();
      await browser();
    } finally {
      clearTimeout(timer);
    }
  }

  async function report() {
    if (opening || isQuitting()) return;
    if (window && !window.isDestroyed()) {
      if (window.isMinimized()) window.restore();
      window.show();
      return;
    }

    opening = true;
    try {
      const details = technicalDetails(app.getVersion(), process.getSystemVersion(), process.arch);
      await openSupport(getLocalization(), details);
    } finally {
      opening = false;
    }
  }

  async function suggest(labels) {
    const { response } = await message({
      type: 'none',
      message: labels.feedbackSuggestTitle,
      detail: labels.feedbackPublicHint,
      buttons: [labels.continue, labels.cancel],
      defaultId: 0,
      cancelId: 1,
    });
    if (response === 0) await openInBrowser(feedback.suggestionsUrl);
  }

  return function menu(labels) {
    const items = [];
    if (feedback.supportUrl) {
      items.push({
        id: 'report-issue',
        label: labels.feedbackReport,
        click: () => report().catch(() => dialog.showErrorBox(labels.feedbackReportTitle, labels.feedbackOpenFailed)),
      });
    }
    if (feedback.suggestionsUrl) {
      items.push({
        id: 'suggest-feature',
        label: labels.feedbackSuggest,
        click: () => suggest(labels).catch(() => dialog.showErrorBox(labels.feedbackSuggestTitle, labels.feedbackOpenFailed)),
      });
    }
    if (items.length) items.push({ type: 'separator' });
    items.push({
      id: 'version-history',
      label: labels.versionHistory,
      click: () => openInBrowser(VERSION_HISTORY).catch(() => {}),
    });
    return { role: 'help', label: labels.help, submenu: items };
  };
}

module.exports = { feedbackMenu, resolveFeedback, technicalDetails, supportAddress, supportBrowserWindow };
