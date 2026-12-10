'use strict';

const { ipcRenderer } = require('electron');

window.addEventListener('DOMContentLoaded', async () => {
  const heading = document.querySelector('h1');
  const description = document.querySelector('p');
  const select = document.querySelector('select');
  const cancel = document.querySelector('[data-cancel]');
  const confirm = document.querySelector('[type="submit"]');
  const screenSources = document.querySelector('.screen-sources');
  const groupControls = [...document.querySelectorAll('input[name="source-kind"]')];
  const sourceGrid = document.querySelector('.source-grid');

  function renderDevices(choices) {
    const current = select.value;
    select.replaceChildren();
    for (const choice of choices) select.add(new Option(choice.label, choice.id));
    if (choices.some(choice => choice.id === current)) select.value = current;
    else select.selectedIndex = -1;
    confirm.disabled = select.selectedIndex < 0;
  }

  let state = await ipcRenderer.invoke('choices:read');
  if (!state) return;
  document.documentElement.lang = state.language;
  document.title = state.title;
  heading.textContent = state.title;
  description.textContent = state.description;
  confirm.textContent = state.action;
  cancel.textContent = state.cancel;

  const showScreens = state.mode === 'screen';
  if (showScreens) {
    document.documentElement.classList.add('screen-picker');
    select.hidden = true;
    screenSources.hidden = false;
    const help = document.querySelector('.screen-help');
    const notice = help.querySelector('[data-screen-notice]');
    const actions = help.querySelector('.screen-actions');
    const groups = document.querySelector('.source-groups');

    function renderSources(kind) {
      sourceGrid.replaceChildren();
      sourceGrid.setAttribute('aria-label', state.groups[kind]);
      confirm.disabled = true;
      for (const choice of state.choices.filter(item => item.kind === kind)) {
        const label = document.createElement('label');
        const input = document.createElement('input');
        input.type = 'radio';
        input.name = 'capture-source';
        input.value = choice.id;
        input.setAttribute('aria-label', choice.label);

        const card = document.createElement('span');
        card.className = 'source-card';
        const preview = document.createElement('span');
        preview.className = 'source-preview';
        function showPlaceholder() {
          preview.classList.add('missing-preview');
          preview.textContent = state.previewUnavailable;
        }
        if (choice.thumbnail?.startsWith('data:image/png;base64,')) {
          const image = document.createElement('img');
          image.alt = '';
          image.decoding = 'async';
          image.addEventListener('error', showPlaceholder, { once: true });
          image.src = choice.thumbnail;
          preview.append(image);
        } else showPlaceholder();
        const name = document.createElement('span');
        name.className = 'source-name';
        name.textContent = choice.label;
        name.title = choice.label;

        card.append(preview, name);
        label.append(input, card);
        sourceGrid.append(label);
      }
      sourceGrid.parentElement.scrollTop = 0;
    }

    for (const control of groupControls) {
      control.addEventListener('change', () => renderSources(control.value));
    }
    sourceGrid.addEventListener('change', () => { confirm.disabled = false; });

    function renderScreen(next, initial = false) {
      state = next;
      const focused = document.activeElement;
      description.textContent = state.description;
      help.hidden = !state.notice && !state.actions.length;
      notice.hidden = !state.notice;
      notice.textContent = state.notice;
      actions.replaceChildren();
      for (const action of state.actions) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = action.label;
        button.addEventListener('click', async () => {
          if (!action.keepOpen) {
            ipcRenderer.send('choices:select', action.id);
            return;
          }
          button.disabled = true;
          try { await ipcRenderer.invoke('choices:action', action.id); }
          catch { notice.hidden = false; notice.textContent = state.actionError; }
          finally { button.disabled = false; }
        });
        actions.append(button);
      }

      for (const control of groupControls) {
        control.nextElementSibling.textContent = state.groups[control.value];
        control.disabled = !state.choices.some(choice => choice.kind === control.value);
      }
      const first = groupControls.find(control => control.checked && !control.disabled)
        || groupControls.find(control => !control.disabled);
      groups.hidden = !first;
      sourceGrid.parentElement.hidden = !first;
      if (first) {
        first.checked = true;
        renderSources(first.value);
      } else {
        sourceGrid.replaceChildren();
        confirm.disabled = true;
      }
      if (initial || focused === document.body || !focused?.isConnected) {
        (first || actions.firstElementChild || cancel).focus();
      }
    }

    renderScreen(state, true);
    ipcRenderer.on('choices:update', (_event, next) => renderScreen(next));
  } else {
    renderDevices(state.choices);
    ipcRenderer.on('choices:update', (_event, next) => renderDevices(next.choices));
    select.addEventListener('change', () => { confirm.disabled = select.selectedIndex < 0; });
    select.focus();
  }

  cancel.addEventListener('click', () => ipcRenderer.send('choices:select', null));
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') ipcRenderer.send('choices:select', null);
  });
  document.querySelector('form').addEventListener('submit', event => {
    event.preventDefault();
    const selected = showScreens ? sourceGrid.querySelector(':checked')?.value
      : select.selectedIndex >= 0 ? select.value : undefined;
    if (selected !== undefined) ipcRenderer.send('choices:select', selected);
  });
}, { once: true });
