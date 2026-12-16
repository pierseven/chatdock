'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { app, BrowserWindow, dialog, Menu, session, shell } = require('electron');
const { CHAT_ORIGIN } = require('./unread.cjs');

const attachment = CHAT_ORIGIN + '/test-attachment';
const redirectedAttachment = CHAT_ORIGIN + '/test-redirected-attachment';
const externalDownload = 'https://downloads.example/test-file';
const externalRedirect = CHAT_ORIGIN + '/test-external-redirect';
const brokenLink = CHAT_ORIGIN + '/test-broken-link';
const downloadBody = 'ChatDock download test';

async function verifyDownloads(contents, profile, wait, inbox) {
  const savePath = path.join(app.getPath('userData'), 'test-download.txt');

  async function download(from, openLink, { cancel = false, hidden = false, visible = false } = {}) {
    let downloadSource;
    let downloadWindow;
    let saveDialogParent;
    let wasVisible;
    let result;
    const onDownload = (_event, item, source) => {
      if (item.getURL() !== attachment) return;
      downloadSource = source;
      downloadWindow = BrowserWindow.fromWebContents(source);
      wasVisible = downloadWindow.isVisible();
      saveDialogParent = item.getSaveDialogOptions().window;
      item.setSavePath(savePath);
      item.once('done', (_event, state) => { result = state; });
      if (cancel) setImmediate(() => item.cancel());
    };
    profile.on('will-download', onDownload);
    try {
      await from.executeJavaScript(openLink, true);
      await wait(() => result, 'Le téléchargement doit se terminer.');
      assert.equal(result, cancel ? 'cancelled' : 'completed');
      if (hidden) {
        assert.equal(wasVisible, false, 'La fenêtre du lien de téléchargement doit rester masquée.');
        assert.equal(saveDialogParent, BrowserWindow.fromWebContents(from));
      }
      if (visible) assert.equal(wasVisible, true);
      if (!cancel) {
        assert.equal(await fs.readFile(savePath, 'utf8'), downloadBody);
        await fs.unlink(savePath);
      }
      return downloadSource;
    } finally {
      profile.removeListener('will-download', onDownload);
    }
  }

  const direct = await download(contents, `location.assign(${JSON.stringify(attachment)})`);
  assert.equal(direct, contents);
  assert.equal(contents.getURL(), inbox);

  const clickDownload = "document.querySelector('#download').click()";
  const popup = await download(contents, clickDownload, { hidden: true });
  assert.notEqual(popup, contents);
  await wait(() => popup.isDestroyed(), 'La fenêtre vide doit se fermer après le téléchargement.');

  const cancelled = await download(contents, clickDownload, { cancel: true, hidden: true });
  assert.notEqual(cancelled, contents);
  await wait(() => cancelled.isDestroyed(), 'La fenêtre masquée doit se fermer après une annulation.');

  const initiallyBlank = await download(contents, `(() => {
    const popup = window.open('about:blank');
    popup.location = ${JSON.stringify(redirectedAttachment)};
  })()`, { visible: true });
  assert.notEqual(initiallyBlank, contents);
  await wait(() => initiallyBlank.isDestroyed(), 'La fenêtre ouverte vide doit se fermer après le téléchargement.');

  let page;
  contents.once('did-create-window', window => { page = window; });
  await contents.executeJavaScript(`window.open(${JSON.stringify(inbox)}, '_blank'); undefined`, true);
  await wait(() => page?.webContents.getURL() === inbox && page.isVisible(), 'La fenêtre secondaire doit afficher sa page.');
  assert.equal(await download(page.webContents, `location.assign(${JSON.stringify(attachment)})`), page.webContents);
  assert.equal(page.isDestroyed(), false, 'Une fenêtre avec du contenu doit rester ouverte.');
  page.close();

  let forwarded;
  let forwardedPopup;
  const originalOpenExternal = shell.openExternal;
  shell.openExternal = async address => { forwarded = address; };
  try {
    contents.once('did-create-window', window => { forwardedPopup = window; });
    await contents.executeJavaScript(`window.open(${JSON.stringify(externalRedirect)}, '_blank'); undefined`, true);
    await wait(() => forwarded === externalDownload, 'Le lien doit être transmis au navigateur.');
    await wait(() => forwardedPopup?.isDestroyed(), 'La fenêtre vide doit se fermer après le transfert au navigateur.');
  } finally {
    shell.openExternal = originalOpenExternal;
  }

  let failedPopup;
  let alertParent;
  const originalShowMessageBox = dialog.showMessageBox;
  dialog.showMessageBox = async parent => { alertParent = parent; };
  try {
    contents.once('did-create-window', window => { failedPopup = window; });
    await contents.executeJavaScript(`window.open(${JSON.stringify(brokenLink)}, '_blank'); undefined`, true);
    await wait(() => failedPopup?.isDestroyed(), 'Une erreur réseau doit fermer la fenêtre masquée.');
    assert.equal(alertParent, BrowserWindow.fromWebContents(contents));
  } finally {
    dialog.showMessageBox = originalShowMessageBox;
  }
}

async function runSelfTest({ window, profile, showWindow, openChat, chatEntry, accountOrigin }) {
  const contents = window.webContents;
  const wait = async (condition, label) => {
    for (let attempt = 0; attempt < 120; attempt++) {
      if (await condition()) return;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw new Error(label);
  };
  const inbox = CHAT_ORIGIN + '/test-inbox';
  const signIn = accountOrigin + '/test-sign-in';
  const meeting = 'https://meet.google.com/abc-defg-hij';
  const embedded = 'https://meet.google.com/test-embedded-call';
  const html = body => new Response('<!doctype html><meta charset="utf-8">' + body,
    { headers: { 'Content-Type': 'text/html' } });
  function serve(request) {
    if (request.url === chatEntry) return Response.redirect(signIn);
    if (request.url === signIn) return html(`<a href="${inbox}">Continuer</a>`);
    if (request.url === inbox) {
      return html(`<div class="TeR7uc">2</div><div class="TeR7uc">5</div><div class="TeR7uc eLNT1d">20</div>
        <a id="download" href="${attachment}" target="_blank">Télécharger</a>`);
    }
    if (request.url === embedded) {
      return html(`<div jscontroller="GVzwQd"><button disabled>Open call</button></div><script>
        const button = document.querySelector('button');
        button.onclick = () => window.open(${JSON.stringify(meeting)}, '_blank', 'popup,width=300,height=200');
        addEventListener('message', event => {
          if (event.origin === location.origin && event.data === 'test-call-moved') {
            parent.postMessage(event.data, ${JSON.stringify(CHAT_ORIGIN)});
          }
        });
      </script>`);
    }
    if (request.url === meeting) return html('<title>Appel de test</title>');
    if (request.url === attachment) return new Response(downloadBody, { headers: {
      'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment; filename="test.txt"',
    } });
    if (request.url === redirectedAttachment) return Response.redirect(attachment);
    if (request.url === externalRedirect) return Response.redirect(externalDownload);
    if (request.url === brokenLink) return Response.error();
    return new Response(null, { status: 404 });
  }
  profile.protocol.handle('https', serve);
  await openChat();
  assert.equal(contents.getURL(), signIn);
  assert.equal(profile.isPersistent(), true);
  await profile.cookies.set({ url: CHAT_ORIGIN, name: 'test_chat', value: 'session' });
  await contents.executeJavaScript("document.querySelector('a').click()");
  await wait(() => app.dock.getBadge() === '7', 'Le badge initial doit afficher 7.');
  window.showInactive();
  window.close();
  assert.equal(window.isDestroyed(), false);
  assert.equal(window.isVisible(), false);
  await wait(async () => await contents.executeJavaScript('document.visibilityState') === 'hidden',
    'Google Chat doit voir que la fenêtre est masquée.');
  await contents.executeJavaScript("document.querySelector('.TeR7uc').textContent = '4'");
  await wait(() => app.dock.getBadge() === '9', 'Le badge doit passer à 9 quand la fenêtre est masquée.');
  showWindow();
  assert.equal(window.isVisible(), true);
  assert.equal((await profile.cookies.get({ name: 'test_chat' }))[0].value, 'session');
  await contents.executeJavaScript("document.querySelectorAll('.TeR7uc').forEach(node => node.remove())");
  await wait(() => app.dock.getBadge() === '', 'Le badge doit disparaître après la lecture.');

  await verifyDownloads(contents, profile, wait, inbox);

  let call;
  contents.once('did-create-window', popup => { call = popup; });
  const attached = await contents.executeJavaScript(`(async () => {
    const popup = await documentPictureInPicture.requestWindow({ width: 410, height: 325 });
    const frame = popup.document.createElement('iframe');
    frame.allow = 'microphone; camera';
    frame.src = ${JSON.stringify(meeting)};
    popup.document.body.appendChild(frame);
    return popup.opener === window && documentPictureInPicture.window === popup;
  })()`, true);
  assert.equal(attached, true);
  await wait(() => call && !call.isDestroyed() && call.webContents.mainFrame.frames.some(frame => frame.url === meeting),
    'La fenêtre d’appel doit charger la page Meet.');
  assert.equal(call.getParentWindow(), null);
  assert.equal(call.isAlwaysOnTop(), false);
  assert.equal(call.isMinimizable(), true);
  assert.equal(call.isMaximizable(), true);
  assert.equal(call.isResizable(), true);
  assert.equal(call.isClosable(), true);
  assert.equal(call.isFullScreenable(), true);
  assert.equal(call.webContents.session, profile);
  const meet = call.webContents.mainFrame.frames.find(frame => frame.url === meeting);
  assert.deepEqual(await meet.executeJavaScript(`Promise.all(
    ['microphone', 'camera'].map(async name => {
      const { state } = await navigator.permissions.query({ name });
      return state;
    })
  )`), ['granted', 'granted']);
  const tracks = await meet.executeJavaScript(`(async () => {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
    const tracks = stream.getTracks();
    tracks.forEach(track => track.stop());
    return tracks.map(track => track.kind).sort();
  })()`);
  assert.deepEqual(tracks, ['audio', 'video']);
  window.close();
  assert.equal(window.isVisible(), false);
  assert.equal(call.isDestroyed(), false);
  await contents.executeJavaScript('documentPictureInPicture.window.close()');
  await wait(() => call.isDestroyed(), 'La fenêtre doit se fermer avec l’appel.');

  let detachedCall;
  const onWindow = popup => { detachedCall = popup; };
  contents.once('did-create-window', onWindow);
  showWindow();
  await contents.executeJavaScript(`(() => {
    const frame = Object.assign(document.createElement('iframe'), {
      src: ${JSON.stringify(embedded)}, name: 'pip_frame', width: '420', height: '350', hidden: true,
    });
    document.body.append(frame);
    addEventListener('message', event => {
      if (event.source === frame.contentWindow && event.data === 'test-call-moved') frame.hidden = true;
    });
  })()`);
  const getEmbedded = () => contents.mainFrame.frames.find(frame => frame.url === embedded);
  await wait(async () => await getEmbedded()?.executeJavaScript("document.querySelector('button') !== null"),
    'Le cadre d’appel doit être préchargé.');
  await getEmbedded().executeJavaScript("document.querySelector('button').disabled = false");
  await new Promise(resolve => setTimeout(resolve, 750));
  assert.equal(detachedCall, undefined, 'Le cadre préchargé masqué ne doit pas ouvrir une fenêtre.');
  await contents.executeJavaScript("document.querySelector('iframe').hidden = false");
  await wait(() => detachedCall?.webContents.getURL() === meeting, 'L’appel intégré doit s’ouvrir séparément.');
  assert.equal(detachedCall.isResizable(), true);
  assert.equal(detachedCall.isClosable(), true);
  assert.equal(detachedCall.webContents.session, profile);
  assert.equal(await detachedCall.webContents.executeJavaScript('window.opener !== null'), true);
  await detachedCall.webContents.executeJavaScript("window.opener.postMessage('test-call-moved', location.origin)");
  await wait(() => contents.executeJavaScript("document.querySelector('iframe').hidden"),
    'Meet doit pouvoir confirmer le transfert à son cadre d’origine.');
  detachedCall.close();
  await wait(() => detachedCall.isDestroyed(), 'La fenêtre d’appel détachée doit se fermer.');
  await contents.executeJavaScript("document.querySelector('iframe').remove()");

  let directMeet;
  app.once('browser-window-created', (_event, candidate) => { directMeet = candidate; });
  await contents.executeJavaScript(`location.assign(${JSON.stringify(meeting)})`, true);
  await wait(() => directMeet && !directMeet.isDestroyed() && directMeet.webContents.getURL() === meeting,
    'Meet doit s’ouvrir dans une fenêtre indépendante.');
  assert.equal(contents.getURL(), inbox);
  assert.equal(directMeet.isResizable(), true);
  assert.equal(directMeet.isClosable(), true);
  await directMeet.webContents.executeJavaScript('window.onbeforeunload = event => { event.preventDefault(); }; undefined', true);
  directMeet.close();
  await wait(() => directMeet.isDestroyed(), 'Le bouton de fermeture doit fermer la réunion.');

  profile.protocol.unhandle('https');
  // Inject Chromium's ERR_INTERNET_DISCONNECTED without using a live Google connection.
  const internetDisconnected = -106;
  assert.equal(profile.protocol.interceptStringProtocol('https', (_request, respond) => {
    respond({ error: internetDisconnected });
  }), true);
  const command = Menu.getApplicationMenu().getMenuItemById('reload-chat');
  command.click();
  await wait(() => contents.getURL().includes('welcome.html?retry=automatic'),
    'Un échec réseau après ouverture doit afficher la page de reconnexion.');
  await wait(() => contents.executeJavaScript("document.querySelector('[role=status]').textContent.length > 0"),
    'La page locale doit expliquer le problème.');
  assert.equal(profile.protocol.uninterceptProtocol('https'), true);
  profile.protocol.handle('https', serve);
  await wait(() => contents.getURL() === inbox && app.dock.getBadge() === '7',
    'Le retour du réseau doit rouvrir la conversation et rétablir son badge.');
  assert.equal((await profile.cookies.get({ name: 'test_chat' }))[0].value, 'session');

  contents.forcefullyCrashRenderer();
  await wait(() => contents.getURL().includes('welcome.html?retry=manual'),
    'L’arrêt du processus d’affichage doit ouvrir la page de secours.');
  command.click();
  await wait(() => contents.getURL() === inbox && app.dock.getBadge() === '7',
    'Actualiser doit restaurer la page avec un nouveau processus d’affichage.');

  console.log('Session, badge, téléchargements, fenêtres d’appel, reconnexion et reprise de l’affichage vérifiés.');
  await verifyFeedback(profile, wait, html);
}

async function verifyFeedback(chatProfile, wait, html) {
  const menu = Menu.getApplicationMenu();
  const report = menu.getMenuItemById('report-issue');
  assert.ok(menu.getMenuItemById('version-history'));
  const config = require('./feedback-config.cjs');
  if (!config.enabled) {
    assert.equal(report, null);
    return;
  }
  assert.ok(report);
  assert.ok(menu.getMenuItemById('suggest-feature'));

  const supportProfile = session.fromPartition('persist:chatdock-support');
  const originalDialog = dialog.showMessageBox;
  const originalBrowser = shell.openExternal;
  const browserUrls = [];
  let pageStatus = 200;
  let dialogCalls = 0;
  let requests = 0;
  const path = new URL(config.supportUrl).pathname;
  supportProfile.protocol.handle('https', request => {
    requests++;
    assert.equal(new URL(request.url).pathname, path);
    if (pageStatus !== 200) return new Response('Unavailable', { status: pageStatus });
    return html('<a target="_blank" href="/support.html">Browser fallback</a>');
  });
  dialog.showMessageBox = async () => {
    dialogCalls++;
    return { response: 1 };
  };
  shell.openExternal = async url => { browserUrls.push(new URL(url)); };

  const supportWindow = () => BrowserWindow.getAllWindows().find(candidate =>
    candidate.webContents.session === supportProfile && candidate.isVisible());
  try {
    await report.click();
    if (config.supportPresentation === 'browser') {
      await wait(() => browserUrls.length === 1, 'Le signalement doit ouvrir le navigateur.');
      assert.match(browserUrls[0].hash, /(?:^#|&)arch=(arm64|x86_64)(?:&|$)/);
      assert.equal(requests, 0);
      assert.equal(dialogCalls, 0);
      return;
    }
    await wait(supportWindow, 'Le signalement doit ouvrir sa fenêtre.');
    const support = supportWindow();
    const contents = support.webContents;
    assert.notEqual(contents.session, chatProfile);
    assert.notEqual(contents.session, session.defaultSession);
    assert.deepEqual(await contents.session.cookies.get({ name: 'test_chat' }), []);
    assert.deepEqual(contents.session.getPreloadScripts(), []);
    const preferences = contents.getLastWebPreferences();
    assert.equal(preferences.sandbox, true);
    assert.equal(preferences.contextIsolation, true);
    assert.equal(preferences.nodeIntegration, false);
    const address = new URL(contents.getURL());
    assert.match(address.hash, /(?:^#|&)arch=(arm64|x86_64)(?:&|$)/);
    assert.deepEqual([...address.searchParams.keys()], ['compose', 'lang', 'view']);
    assert.equal(dialogCalls, 0);

    await contents.executeJavaScript("document.querySelector('a').click()", true);
    await wait(() => browserUrls.length === 1, 'Le lien de repli doit ouvrir le navigateur.');
    assert.equal(browserUrls[0].hash, new URL(contents.getURL()).hash);
    assert.equal(browserUrls[0].searchParams.has('view'), false);
    assert.equal(browserUrls[0].searchParams.get('compose'), 'manual');
    support.destroy();

    pageStatus = 503;
    await report.click();
    await wait(() => browserUrls.length === 2, 'Un échec de la page doit ouvrir le navigateur.');
    assert.equal(browserUrls[1].hash, address.hash);
    assert.equal(dialogCalls, 0);
    assert.equal(supportWindow(), undefined);
    console.log('Ouverture directe du support, préremplissage, isolation et repli navigateur vérifiés.');
  } finally {
    supportWindow()?.destroy();
    dialog.showMessageBox = originalDialog;
    shell.openExternal = originalBrowser;
    supportProfile.protocol.unhandle('https');
  }
}

module.exports = { runSelfTest };
