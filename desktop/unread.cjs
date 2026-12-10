'use strict';

const REFRESH_MS = 3_000;
const CHAT_ORIGIN = 'https://chat.google.com';

function unreadCount(markers) {
  let total = 0;
  for (const marker of markers) {
    if (marker.classList.contains('eLNT1d')) continue;
    const digits = marker.innerText?.trim().match(/^\d+/)?.[0];
    if (!digits) continue;
    const count = Number(digits);
    if (Number.isSafeInteger(count) && count <= Number.MAX_SAFE_INTEGER - total) total += count;
  }
  return total;
}

if (process.type === 'renderer' && process.isMainFrame && location.origin === CHAT_ORIGIN) {
  const { ipcRenderer } = require('electron');
  let previous;

  function report() {
    const count = unreadCount(document.querySelectorAll('.TeR7uc'));
    if (count === previous) return;
    previous = count;
    ipcRenderer.send('chat:unread', count);
  }

  window.addEventListener('DOMContentLoaded', () => {
    let pending = false;
    const observer = new MutationObserver(() => {
      if (pending) return;
      pending = true;
      setTimeout(() => {
        pending = false;
        report();
      }, 120);
    });
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['class'],
    });
    setInterval(report, REFRESH_MS);
    report();
  }, { once: true });
}

if (process.type !== 'renderer') module.exports = { unreadCount, CHAT_ORIGIN };
