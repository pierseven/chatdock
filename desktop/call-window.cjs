'use strict';

const FRAME_NAME = 'chatdock-call';

function installCallWindow(frameName) {
  const pictureInPicture = window.documentPictureInPicture || new EventTarget();
  let active;

  // Meet's “go to tab” action asks its host to focus the original window.
  const nativeFocus = window.focus?.bind(window);
  window.focus = () => {
    if (active && !active.closed) window.chatDockShowCallOpener?.();
    nativeFocus?.();
  };

  function dimension(value, fallback, lower, upper) {
    return Number.isFinite(value) && value > 0
      ? Math.min(upper, Math.max(lower, Math.round(value)))
      : fallback;
  }

  Object.defineProperties(pictureInPicture, {
    window: {
      configurable: true,
      get: () => active && !active.closed ? active : null,
    },
    requestWindow: {
      configurable: true,
      async value(options = {}) {
        if (!navigator.userActivation.isActive) {
          throw new DOMException('', 'NotAllowedError');
        }

        const width = dimension(options.width, 420, 260, 1000);
        const height = dimension(options.height, 340, 210, 900);
        const previous = active;
        if (previous && !previous.closed) previous.close();

        // Keep the initial inherited document while Chat attaches its Meet iframe.
        const popup = window.open('', frameName, `popup,width=${width},height=${height}`);
        if (!popup) throw new DOMException('', 'NotAllowedError');
        active = popup;
        popup.addEventListener('pagehide', () => {
          if (active === popup) active = undefined;
        }, { once: true });

        let enter;
        if (typeof DocumentPictureInPictureEvent === 'function') {
          enter = new DocumentPictureInPictureEvent('enter', { window: popup });
        } else {
          enter = new Event('enter');
          Object.defineProperty(enter, 'window', { value: popup });
        }
        pictureInPicture.dispatchEvent(enter);
        return popup;
      },
    },
  });

  if (!window.documentPictureInPicture) {
    Object.defineProperty(window, 'documentPictureInPicture', { value: pictureInPicture, configurable: true });
  }
}

if (process.type === 'renderer' && process.isMainFrame && location.origin === 'https://chat.google.com') {
  // Electron exposes Document Picture-in-Picture but does not show its native window.
  // Use Chromium's own window.open so the call keeps its opener and can move the iframe.
  const { contextBridge, ipcRenderer } = require('electron');
  contextBridge.exposeInMainWorld('chatDockShowCallOpener', () => ipcRenderer.send('call:show-opener'));
  contextBridge.executeInMainWorld({ func: installCallWindow, args: [FRAME_NAME] });
}

if (process.type !== 'renderer') module.exports = { FRAME_NAME, installCallWindow };
