import { deadlineList, dashboardCounts, addRevisionNote, newestNotes, createClient, renameClient, createVideo, editVideo, videoStatuses, videosForClient } from './model.mjs';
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
    const render = readyState.matches('.deadline-list') ? renderDeadlines : renderDashboard;
    render(data);
    window.addEventListener('pageshow', event => {
      if (!event.persisted) return;
      try {
        render(browserStorage.load());
      } catch (error) {
        readyState.hidden = true;
        emptyState.hidden = true;
        storageError.textContent = error.message;
      }
    });
  }
} catch (error) {
  storageError.textContent = error.message;
}

function renderDeadlines(data) {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  const entries = deadlineList(data, `${now.getFullYear()}-${month}-${day}`);
  readyState.replaceChildren();
  for (const { id, clientId, title, clientName, deadline, overdue } of entries) {
    const row = document.createElement('li');
    const link = document.createElement('a');
    link.href = 'videos.html?' + new URLSearchParams({ clientId, videoId: id });
    link.textContent = title;
    const client = document.createElement('span');
    client.textContent = clientName;
    const date = document.createElement('time');
    date.dateTime = deadline;
    date.textContent = deadline;
    row.append(link, client, date);
    if (overdue) {
      const marker = document.createElement('strong');
      marker.textContent = 'Overdue';
      row.append(marker);
    }
    readyState.append(row);
  }
  storageError.textContent = '';
  showListState(entries);
}

function renderDashboard(data) {
  const counts = dashboardCounts(data);
  readyState.replaceChildren();
  for (const [label, count] of Object.entries(counts)) {
    const group = document.createElement('div');
    const term = document.createElement('dt');
    const value = document.createElement('dd');
    term.textContent = label;
    value.textContent = count;
    group.append(term, value);
    readyState.append(group);
  }
  storageError.textContent = '';
  emptyState.hidden = data.videos.length > 0;
  readyState.hidden = false;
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
  const params = new URLSearchParams(location.search);
  const clientId = params.get('clientId');
  const client = data.clients.find(record => record.id === clientId);
  if (!client) throw new Error('Client not found. Choose a client from All clients.');

  document.querySelector('h1').textContent = client.name + ' videos';
  const { title, status, deadline } = form.elements;
  const submit = form.querySelector('[type="submit"]');
  const cancel = form.querySelector('[type="button"]');
  let editingId = null;
  for (const value of videoStatuses) status.add(new Option(value, value));
  const error = form.querySelector('[role="alert"]');

  function setEditor(video) {
    editingId = video?.id ?? null;
    title.value = video?.title ?? '';
    deadline.value = video?.deadline ?? '';
    status.value = video?.status ?? 'Pending';
    status.disabled = !video;
    status.closest('label').hidden = !video;
    submit.textContent = video ? 'Save changes' : 'Add video';
    cancel.hidden = !video;
    error.textContent = '';
    title.focus();
  }

  cancel.addEventListener('click', () => setEditor(null));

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
      const edit = document.createElement('button');
      edit.textContent = 'Edit Video';
      edit.setAttribute('aria-label', 'Edit Video: ' + video.title);
      edit.addEventListener('click', () => setEditor(video));
      row.append(name, details, edit, revisionPanel(video, storage));
      readyState.append(row);
    }
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    try {
      const current = storage.load();
      const due = deadline.value || null;
      const next = editingId === null
        ? createVideo(current, clientId, title.value, due)
        : editVideo(current, editingId, { title: title.value, status: status.value, deadline: due });
      storage.save(next);
      render(next);
      setEditor(null);
    } catch (problem) {
      error.textContent = problem.message;
      title.focus();
    }
  });

  render(data);
  form.hidden = false;
  if (params.has('videoId')) {
    const target = videosForClient(data, clientId).find(video => video.id === params.get('videoId'));
    if (target) setEditor(target);
    else error.textContent = 'Video not found for this client.';
  }
}

function revisionPanel(video, storage) {
  const template = document.querySelector('#revision-panel');
  const panel = template.content.firstElementChild.cloneNode(true);
  const form = panel.querySelector('form');
  const input = form.querySelector('textarea');
  const error = form.querySelector('[role="alert"]');
  const history = panel.querySelector('ol');
  const empty = panel.querySelector('[data-no-notes]');
  panel.querySelector('summary').setAttribute('aria-label', 'Revision notes: ' + video.title);

  function renderNotes(notes) {
    empty.hidden = notes.length > 0;
    history.replaceChildren();
    for (const note of newestNotes(notes)) {
      const item = document.createElement('li');
      const time = document.createElement('time');
      time.dateTime = note.createdAt;
      time.textContent = new Date(note.createdAt).toLocaleString();
      const feedback = document.createElement('p');
      feedback.textContent = note.text;
      item.append(time, feedback);
      history.append(item);
    }
  }

  if (!Array.isArray(video.revisionNotes)) {
    panel.textContent = 'Cannot read this video’s revision history.';
    panel.open = true;
    return panel;
  }
  panel.open = video.revisionNotes.length > 0;
  renderNotes(video.revisionNotes);
  form.addEventListener('submit', event => {
    event.preventDefault();
    try {
      const next = addRevisionNote(storage.load(), video.id, input.value, new Date());
      storage.save(next);
      renderNotes(next.videos.find(record => record.id === video.id).revisionNotes);
      form.reset();
      error.textContent = '';
    } catch (problem) {
      error.textContent = problem.message;
    }
    input.focus();
  });
  return panel;
}
