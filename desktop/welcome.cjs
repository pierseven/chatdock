'use strict';

const { ipcRenderer } = require('electron');

if (process.isMainFrame && location.protocol === 'file:' && location.pathname.endsWith('/welcome.html')) {
  window.addEventListener('DOMContentLoaded', async () => {
    const button = document.querySelector('button');
    const status = document.querySelector('[role="status"]');
    const retry = new URLSearchParams(location.search).has('retry');
    let strings;
    function render(locale) {
      if (!locale) return;
      strings = locale.strings;
      document.documentElement.lang = locale.language;
      for (const label of document.querySelectorAll('[data-text]')) label.textContent = strings[label.dataset.text];
      status.textContent = retry ? strings.chatUnavailable : strings.openingChat;
      status.classList.toggle('status-error', retry);
      button.textContent = button.disabled ? strings.opening : strings.retry;
      button.hidden = !retry;
    }
    render(await ipcRenderer.invoke('welcome:language'));
    ipcRenderer.on('welcome:language', (_event, locale) => render(locale));
    button.addEventListener('click', () => {
      button.disabled = true;
      button.textContent = strings.opening;
      ipcRenderer.send('welcome:open');
    });
  }, { once: true });
}
