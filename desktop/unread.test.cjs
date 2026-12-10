'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');
const { unreadCount } = require('./unread.cjs');

function marker(innerText, excluded = false) {
  return { innerText, classList: { contains: name => name === 'eLNT1d' && excluded } };
}

test('adds the numbers provided by Chat and skips excluded markers', () => {
  assert.equal(unreadCount([marker(' 3 '), marker('12'), marker('18', true)]), 15);
});

test('clears the badge when no numeric counts remain', () => {
  assert.equal(unreadCount([marker(''), marker('•'), marker('7', true)]), 0);
  assert.equal(unreadCount([]), 0);
});

test('keeps the numeric part of capped counts and rejects unsafe values', () => {
  assert.equal(unreadCount([marker('99+'), marker('99999999999999999999')]), 99);
});

test('the preload still relays page changes while the window is hidden', () => {
  const counts = [];
  const upcoming = [];
  let pageReady;
  let pageChanged;
  let refresh;
  let markers = [marker('2'), marker('5'), marker('20', true)];

  vm.runInNewContext(fs.readFileSync(require.resolve('./unread.cjs'), 'utf8'), {
    process: { type: 'renderer', isMainFrame: true },
    location: { origin: 'https://chat.google.com' },
    document: {
      visibilityState: 'hidden',
      documentElement: {},
      querySelectorAll: selector => {
        assert.equal(selector, '.TeR7uc');
        return markers;
      },
    },
    window: { addEventListener: (_event, callback) => { pageReady = callback; } },
    MutationObserver: class {
      constructor(callback) { pageChanged = callback; }
      observe() {}
    },
    require: () => ({ ipcRenderer: { send: (channel, count) => {
      assert.equal(channel, 'chat:unread');
      counts.push(count);
    } } }),
    setTimeout: callback => upcoming.push(callback),
    setInterval: (callback, interval) => {
      assert.equal(interval, 3000);
      refresh = callback;
    },
  });

  pageReady();
  markers = [marker('4'), marker('5')];
  pageChanged();
  pageChanged();
  assert.equal(upcoming.length, 1);
  upcoming.shift()();
  refresh();
  markers = [];
  refresh();
  assert.deepEqual(counts, [7, 9, 0]);
});
