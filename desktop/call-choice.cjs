'use strict';

const { BrowserWindow } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const page = path.join(__dirname, 'call-choice.html');

function callChoice(parent, prompt, firstChoices, { onAction, onFocus } = {}) {
  const state = { ...prompt, choices: firstChoices };
  let selected = null;
  let loaded = false;
  const child = new BrowserWindow({
    parent,
    modal: true,
    show: false,
    width: prompt.mode === 'screen' ? 740 : 500,
    height: prompt.mode === 'screen' ? 550 : 385,
    minWidth: prompt.mode === 'screen' ? 460 : 370,
    minHeight: prompt.mode === 'screen' ? 360 : 300,
    title: prompt.title,
    webPreferences: {
      preload: path.join(__dirname, 'call-choice-preload.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  const contents = child.webContents;
  const result = new Promise(resolve => child.once('closed', () => resolve(selected)));
  const trusted = event => event.senderFrame?.frameTreeNodeId === contents.mainFrame.frameTreeNodeId
    && event.senderFrame.url === pathToFileURL(page).href;
  contents.on('will-navigate', event => event.preventDefault());
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.ipc.handle('choices:read', event => trusted(event) ? state : null);
  contents.ipc.handle('choices:action', async (event, id) => {
    if (!trusted(event) || !state.actions?.some(action => action.id === id && action.keepOpen)) return;
    await onAction(id);
  });
  contents.ipc.on('choices:select', (event, id) => {
    if (!trusted(event) || (id !== null && !state.choices.some(choice => choice.id === id)
      && !state.actions?.some(action => action.id === id && !action.keepOpen))) return;
    selected = id;
    child.close();
  });

  if (onFocus) child.on('focus', onFocus);
  child.loadFile(page).then(() => {
    if (child.isDestroyed()) return;
    loaded = true;
    contents.send('choices:update', state);
    child.show();
  }).catch(() => {
    if (!child.isDestroyed()) child.close();
  });

  return {
    result,
    update(choices, changes) {
      Object.assign(state, changes, { choices });
      if (loaded && !child.isDestroyed()) contents.send('choices:update', state);
    },
    close() {
      if (!child.isDestroyed()) child.close();
    },
  };
}

module.exports = { callChoice };
