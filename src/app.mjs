import { createClient, renameClient, createVideo, videosForClient } from './model.mjs';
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
  const clientForm = document.querySelector('#client-form');
  const videoForm = document.querySelector('#video-form');
  if (clientForm) {
    setupClients(clientForm, browserStorage, data.clients);
  } else if (videoForm) {
    setupVideos(videoForm, browserStorage, data);
  } else {
    showListState(data[emptyState.dataset.empty]);
  }
} catch (error) {
  storageError.textContent = error.message;
}

function showListState(records) {
  emptyState.hidden = records.length > 0;
  readyState.hidden = !records.length;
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
    showListState(records);
    readyState.replaceChildren();
    for (const client of records) {
      const row = document.createElement('li');
      const name = document.createElement('a');
      name.href = 'videos.html?clientId=' + encodeURIComponent(client.id);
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

function setupVideos(form, storage, data) {
  const clientId = new URLSearchParams(location.search).get('clientId');
  const client = data.clients.find(record => record.id === clientId);
  if (!client) throw new Error('Client not found. Choose a client from All clients.');

  document.querySelector('h1').textContent = client.name + ' videos';
  const { title, deadline } = form.elements;
  const error = form.querySelector('[role="alert"]');

  function render(current) {
    const videos = videosForClient(current, clientId);
    showListState(videos);
    readyState.replaceChildren();
    for (const video of videos) {
      const row = document.createElement('li');
      const name = document.createElement('span');
      name.textContent = video.title;
      const details = document.createElement('small');
      details.textContent = video.status + ' · ' + (video.deadline || 'No deadline');
      row.append(name, details);
      readyState.append(row);
    }
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    try {
      const next = createVideo(storage.load(), clientId, title.value, deadline.value || null);
      storage.save(next);
      render(next);
      form.reset();
      error.textContent = '';
    } catch (problem) {
      error.textContent = problem.message;
    }
    title.focus();
  });

  render(data);
  form.hidden = false;
}
