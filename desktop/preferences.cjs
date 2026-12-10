'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { LANGUAGES } = require('./localization.cjs');

function isMeetingSize(value) {
  return Number.isSafeInteger(value?.width) && value.width > 0
    && Number.isSafeInteger(value?.height) && value.height > 0;
}

const DEFAULTS = Object.freeze({
  bounceOnMessage: false,
  camera: true,
  microphone: true,
  screenShare: true,
  bluetooth: true,
  language: 'system',
  meetingSize: null,
});

function valid(key, value) {
  if (!Object.hasOwn(DEFAULTS, key)) return false;
  if (key === 'language') return LANGUAGES.includes(value);
  if (key === 'meetingSize') return isMeetingSize(value);
  return typeof value === 'boolean';
}

function loadPreferences(directory) {
  const filename = path.join(directory, 'preferences.json');
  let stored;
  try {
    stored = JSON.parse(fs.readFileSync(filename, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
  }

  let values = { ...DEFAULTS };
  for (const key of Object.keys(DEFAULTS)) {
    if (valid(key, stored?.[key])) values[key] = stored[key];
  }

  return {
    get current() { return values; },
    set(key, value) {
      if (!valid(key, value)) throw new TypeError('Invalid setting.');
      if (value === values[key] || (key === 'meetingSize' && values.meetingSize
          && value.width === values.meetingSize.width && value.height === values.meetingSize.height)) return;

      const updated = { ...values, [key]: value };
      fs.mkdirSync(directory, { recursive: true });
      const temporary = filename + '.tmp';
      fs.writeFileSync(temporary, JSON.stringify(updated, null, 2) + '\n', { mode: 0o600 });
      fs.renameSync(temporary, filename);
      values = updated;
    },
  };
}

function unreadDock(dock, bounceEnabled) {
  let previous;
  let displayed = '';
  return {
    observe(count) {
      if (previous !== undefined && count > previous && bounceEnabled()) dock.bounce('informational');
      previous = count;
      const badge = count > 0 ? String(count) : '';
      if (badge !== displayed) {
        displayed = badge;
        dock.setBadge(badge);
      }
    },
    newPage(keepBadge = false) {
      if (!keepBadge && displayed) {
        displayed = '';
        dock.setBadge('');
      }
      previous = undefined;
    },
  };
}

module.exports = { loadPreferences, unreadDock };
