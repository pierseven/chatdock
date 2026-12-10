'use strict';

const path = require('node:path');

function usesDarkIcon(appearance, systemDark) {
  const style = typeof appearance === 'string' ? appearance.toLowerCase() : '';
  if (style === 'regulardark' || style === 'dark') return true;
  return ['regularauto', 'regularautomatic', 'auto', 'automatic'].includes(style) && systemDark;
}

function followDockAppearance() {
  const { app, nativeTheme, systemPreferences } = require('electron');
  let dark = false;
  function update() {
    let appearance;
    try {
      appearance = systemPreferences.getUserDefault('AppleIconAppearanceTheme', 'string');
    } catch {
      return;
    }
    const next = usesDarkIcon(appearance, nativeTheme.shouldUseDarkColors);
    if (next === dark) return;
    app.dock.setIcon(path.join(__dirname, next ? 'icon-dark.png' : 'icon.png'));
    dark = next;
  }

  update();
  nativeTheme.on('updated', update);
  app.on('activate', update);
  const timer = setInterval(update, 2500);
  timer.unref();
  app.once('before-quit', () => clearInterval(timer));
}

module.exports = { usesDarkIcon, followDockAppearance };
