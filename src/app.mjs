import { createClient, renameClient } from './model.mjs';
import { createStorage } from './storage.mjs';

const storageStatus = document.querySelector('[data-storage-status]');
const storageError = document.querySelector('[data-storage-error]');
const emptyState = document.querySelector('[data-empty]');
const readyState = document.querySelector('[data-ready]');

storageStatus.hidden = true;

try {
  const browserStorage = createStorage({
    getItem: (key) => window.localStorage.getItem(key),
    setItem: (key, value) => window.localStorage.setItem(key, value),
  });
  const data = browserStorage.load({ initialize: true });
  const isEmpty = data[emptyState.dataset.empty].length === 0;
  emptyState.hidden = !isEmpty;
  readyState.hidden = isEmpty;
  const form = document.querySelector("#client-form");
  if (form) setupClients(form, browserStorage, data.clients);
} catch (error) {
  storageError.textContent = error.message;
}

function setupClients(form, storage, clients) {
  const input = form.querySelector('input');
  const submit = form.querySelector('[type="submit"]');
  const cancel = form.querySelector('[type="button"]');
  const error = form.querySelector('[role="alert"]');
  let editing = null;

  function edit(client) {
    editing = client;
    input.value = client?.name ?? '';
    submit.textContent = client ? 'Save name' : 'Add client';
    cancel.hidden = !client;
    error.textContent = '';
    input.focus();
    input.select();
  }

  function render(records) {
    emptyState.hidden = records.length > 0;
    readyState.hidden = !records.length;
    readyState.replaceChildren();
    for (const client of records) {
      const row = document.createElement('li');
      const name = document.createElement('span');
      name.textContent = client.name;
      const rename = document.createElement('button');
      rename.textContent = 'Rename';
      rename.setAttribute('aria-label', 'Rename ' + client.name);
      rename.addEventListener('click', () => edit(client));
      row.append(name, rename);
      readyState.append(row);
    }
  }

  cancel.addEventListener('click', () => edit(null));
  form.addEventListener('submit', event => {
    event.preventDefault();
    try {
      const current = storage.load();
      const next = editing
        ? renameClient(current, editing.id, input.value)
        : createClient(current, input.value);
      storage.save(next);
      render(next.clients);
      edit(null);
    } catch (problem) {
      error.textContent = problem.message;
      input.focus();
    }
  });

  render(clients);
  form.hidden = false;
}
