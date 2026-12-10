'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const test = require('node:test');
const { startUpdates, isUpdateRepository } = require('./updates.cjs');
const { localization } = require('./localization.cjs');

function fixture(t, options = {}) {
  const app = Object.assign(new EventEmitter(), { isPackaged: true, getVersion: () => '1.4.3' });
  const calls = { checks: 0, installs: 0, dialogs: [] };
  const autoUpdater = Object.assign(new EventEmitter(), {
    setFeedURL({ url }) { calls.url = url; },
    checkForUpdates() { calls.checks++; },
    quitAndInstall() { calls.installs++; },
  });
  const dialog = { async showMessageBox(settings) {
    calls.dialogs.push(settings);
    return { response: calls.response ?? settings.defaultId };
  } };
  t.after(() => app.emit('will-quit'));
  const check = startUpdates({
    app, autoUpdater, dialog, platform: 'darwin', arch: 'arm64', repository: 'example/ChatDock',
    getStrings: () => localization('en').strings, ...options,
  });
  return { calls, check, autoUpdater };
}

test('only accepts a GitHub owner and repository, without a URL, credentials or extra segments', () => {
  assert.equal(isUpdateRepository('Dunder-Mifflin/ChatDock'), true);
  for (const value of [undefined, 'owner/', 'owner/..', 'owner/repo\n', 'owner/repo/other',
    'https://github.com/owner/repo', 'owner/repo?x=1', 'user:token@host/repo', 'owner/%2f']) {
    assert.equal(isUpdateRepository(value), false);
  }
});

test('does not set an update feed for a local build or an unsupported platform', t => {
  for (const options of [{ app: { isPackaged: false } }, { repository: undefined },
    { platform: 'linux' }, { arch: 'arm' }]) {
    const { calls, check } = fixture(t, options);
    assert.equal(check, null);
    assert.equal(calls.url, undefined);
  }
});

test('checks the architecture-specific Electron feed and avoids duplicate downloads', t => {
  const { calls, check, autoUpdater } = fixture(t, { arch: 'x64' });
  assert.equal(calls.url, 'https://update.electronjs.org/example/ChatDock/darwin-x64/1.4.3');
  check();
  check();
  assert.equal(calls.checks, 1);
  autoUpdater.emit('update-not-available');
  assert.equal(calls.dialogs[0].message, 'ChatDock is up to date.');
});

test('offers Later by default and only restarts after the user chooses to install', async t => {
  const { calls, check, autoUpdater } = fixture(t);
  check();
  autoUpdater.emit('update-downloaded');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.dialogs[0].defaultId, 0);
  assert.equal(calls.installs, 0);
  calls.response = 1;
  check();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.checks, 1);
  assert.equal(calls.installs, 1);
});
