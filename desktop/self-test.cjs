'use strict';

const assert = require('node:assert/strict');
const { app, Menu } = require('electron');
const { CHAT_ORIGIN } = require('./unread.cjs');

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
      return html('<div class="TeR7uc">2</div><div class="TeR7uc">5</div><div class="TeR7uc eLNT1d">20</div>');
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

  console.log('Session, badge, fenêtres d’appel, reconnexion et reprise de l’affichage vérifiés.');
}

module.exports = { runSelfTest };
