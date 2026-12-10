'use strict';

const { ipcRenderer } = require('electron');

const SYSTEM_LABELS = {
  granted: 'permissionGranted',
  'not-determined': 'permissionNeeded',
  'not-granted': 'permissionNeeded',
  denied: 'permissionDenied',
  restricted: 'permissionRestricted',
  'preview-available': 'previewAvailable',
  'preview-unavailable': 'previewUnavailableForBuild',
};

window.addEventListener('DOMContentLoaded', async () => {
  const controls = [...document.querySelectorAll('input[type="checkbox"][name], select[name]')];
  const status = document.getElementById('settings-status');
  const systemLabels = [...document.querySelectorAll('[data-system]')];
  const permissionButtons = [...document.querySelectorAll('[data-authorize]')];
  const textLabels = [...document.querySelectorAll('[data-text]')];
  const previewHelp = document.getElementById('preview-help');
  const screenPrivacy = document.getElementById('screen-privacy');
  let strings;
  let values;
  let busy = false;

  function display(next) {
    strings = next.locale.strings;
    values = next.values;
    document.documentElement.lang = next.locale.language;
    document.title = strings.settingsTitle;
    for (const label of textLabels) label.textContent = strings[label.dataset.text];
    for (const control of controls) {
      if (control.type === 'checkbox') control.checked = values[control.name] === true;
      else control.value = values[control.name];
    }
    for (const label of systemLabels) {
      const key = label.dataset.system;
      const system = next.system[key];
      label.textContent = key === 'screenShare' && system === 'not-granted'
        ? strings.previewPermissionNeeded : strings[SYSTEM_LABELS[system] ?? 'permissionUnknown'];
      if (key === 'screenShare' && values[key] && next.previewCounts) {
        const { screens, windows } = next.previewCounts;
        label.textContent = screens || windows
          ? strings.previewCounts.replace('{screens}', screens).replace('{windows}', windows)
          : strings.previewUnavailableForBuild;
      }
    }
    for (const button of permissionButtons) {
      const key = button.dataset.authorize;
      const system = next.system[key];
      button.hidden = !values[key] || (key !== 'screenShare' && system === 'granted');
      if (key === 'screenShare') button.textContent = strings.permissionPreviewAction;
    }
    const screenState = next.system.screenShare;
    previewHelp.hidden = !values.screenShare || screenState === 'granted' || screenState === 'preview-available';
    previewHelp.querySelector('.note').textContent = next.useSystemPicker
      ? strings.sharePreviewFallback : strings.sharePreviewHelp;
    status.textContent = next.loginNeedsApproval ? strings.loginApproval : '';
  }

  function disabled(value) {
    busy = value;
    for (const control of controls) control.disabled = value;
    for (const button of permissionButtons) button.disabled = value;
    screenPrivacy.disabled = value;
  }

  async function refresh() {
    display(await ipcRenderer.invoke('settings:read'));
  }

  disabled(true);
  try {
    await refresh();
  } catch {
    status.textContent = 'Could not read settings.';
    return;
  }
  disabled(false);

  screenPrivacy.addEventListener('click', () => {
    ipcRenderer.invoke('settings:screen-privacy').catch(() => { status.textContent = strings.saveSettingsError; });
  });

  window.addEventListener('focus', async () => {
    if (busy) return;
    disabled(true);
    try { await refresh(); }
    catch { status.textContent = strings.refreshPermissionsError; }
    finally { disabled(false); }
  });

  for (const control of controls) {
    control.addEventListener('change', async () => {
      const { name } = control;
      const checkbox = control.type === 'checkbox';
      const value = checkbox ? control.checked : control.value;
      disabled(true);
      try {
        display(await ipcRenderer.invoke('settings:write', name, value));
      } catch {
        if (checkbox) control.checked = values[name];
        else control.value = values[name];
        await refresh().catch(() => {});
        status.textContent = strings.saveSettingsError;
      } finally {
        disabled(false);
        control.focus();
      }
    });
  }
  for (const button of permissionButtons) {
    button.addEventListener('click', async () => {
      disabled(true);
      try { display(await ipcRenderer.invoke('settings:authorize', button.dataset.authorize)); }
      catch { status.textContent = strings.saveSettingsError; }
      finally {
        disabled(false);
        if (button.hidden) document.getElementById(button.dataset.authorize).focus();
      }
    });
  }
}, { once: true });
