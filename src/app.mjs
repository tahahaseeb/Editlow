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
    if (render === renderDashboard) setupBackupExport(browserStorage);
    function refresh() {
      try {
        render(browserStorage.load());
      } catch (error) {
        readyState.hidden = true;
        emptyState.hidden = true;
        storageError.textContent = error.message;
      }
    }
    window.addEventListener('pageshow', event => {
      if (event.persisted) refresh();
    });
    if (render === renderDeadlines) {
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden) refresh();
      });
      window.addEventListener('focus', refresh);
    }
  }
} catch (error) {
  storageError.textContent = error.message;
}

function setupBackupExport(storage) {
  const button = document.querySelector('#export-backup');
  const status = document.querySelector('[data-backup-status]');
  const error = document.querySelector('[data-backup-error]');
  button.hidden = false;
  button.addEventListener('click', () => {
    status.textContent = '';
    error.textContent = '';
    let json;
    try {
      json = storage.exportBackup();
    } catch (problem) {
      error.textContent = 'Backup unavailable. ' + problem.message;
      return;
    }

    let url;
    try {
      const file = new Blob([json], { type: 'application/json;charset=utf-8' });
      url = URL.createObjectURL(file);
      const link = document.createElement('a');
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      link.download = 'editlow-backup-' + stamp + '.json';
      link.href = url;
      link.click();
      status.textContent = 'Download requested. Check your browser’s downloads for the backup.';
    } catch {
      error.textContent = 'Editlow could not start the backup download.';
    } finally {
      // Allow the browser to start reading the file before releasing the URL.
      if (url) setTimeout(() => URL.revokeObjectURL(url), 30000);
    }
  });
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

  // Keep each video’s form mounted so edits cannot discard unsaved feedback.
  const rows = new Map();
  function render(current) {
    const videos = videosForClient(current, clientId);
    showListState(videos);
    const activeIds = new Set(videos.map(video => video.id));
    for (const [id, row] of rows) {
      if (!activeIds.has(id)) {
        row.element.remove();
        rows.delete(id);
      }
    }
    for (const video of videos) {
      if (!rows.has(video.id)) {
        const element = document.createElement('li');
        const name = document.createElement('span');
        const details = document.createElement('small');
        const edit = document.createElement('button');
        edit.textContent = 'Edit Video';
        const notes = revisionPanel(video, storage);
        element.append(name, details, edit, notes.panel);
        readyState.append(element);
        rows.set(video.id, { element, name, details, edit, notes });
      }
      const { name, details, edit, notes } = rows.get(video.id);
      name.textContent = video.title;
      details.textContent = video.status + ' · ' + (video.deadline || 'No deadline');
      edit.setAttribute('aria-label', 'Edit Video: ' + video.title);
      edit.onclick = () => setEditor(video);
      notes.update(video);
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
  let displayedNotes;

  function update(current) {
    panel.querySelector('summary').setAttribute('aria-label', 'Revision notes: ' + current.title);
    renderNotes(current.revisionNotes);
  }

  function renderNotes(notes) {
    const snapshot = JSON.stringify(notes);
    if (snapshot === displayedNotes) return;
    displayedNotes = snapshot;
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

  panel.open = video.revisionNotes.length > 0;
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
  return { panel, update };
}
