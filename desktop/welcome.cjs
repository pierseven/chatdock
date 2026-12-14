'use strict';

const { ipcRenderer } = require('electron');

if (process.isMainFrame && location.protocol === 'file:' && location.pathname.endsWith('/welcome.html')) {
  window.addEventListener('DOMContentLoaded', async () => {
    const button = document.querySelector('button');
    const status = document.querySelector('[role="status"]');
    const retry = new URLSearchParams(location.search).get('retry');
    function render(locale) {
      if (!locale) return;
      const { strings } = locale;
      document.documentElement.lang = locale.language;
      for (const label of document.querySelectorAll('[data-text]')) label.textContent = strings[label.dataset.text];
      status.textContent = strings[{ automatic: 'reconnectingChat', manual: 'chatUnavailable' }[retry] ?? 'openingChat'];
      status.classList.toggle('status-error', Boolean(retry));
      button.textContent = strings.retry;
      button.hidden = !retry;
    }
    render(await ipcRenderer.invoke('welcome:language'));
    ipcRenderer.on('welcome:language', (_event, locale) => render(locale));
    button.addEventListener('click', () => ipcRenderer.send('welcome:open'));
    if (retry === 'automatic') window.addEventListener('online', () => ipcRenderer.send('welcome:online'));
  }, { once: true });
}
