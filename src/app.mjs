import { icon, setupWorkspace, videoUrl } from './workspace.mjs';
import { calendarDate, deadlineList, addRevisionNote, newestNotes, createClient, renameIfCurrent, createVideo, editIfCurrent, EditConflict, videoStatuses, videosForClient } from './model.mjs';
import { setupDashboard, showRequest } from './dashboard.mjs';
import { openDatabase } from './indexeddb.mjs';
import { createStorage, STORAGE_KEY, LegacyConflict } from './storage.mjs';
import { setupViewRefresh } from './view-refresh.mjs';

const storageStatus = document.querySelector('[data-storage-status]');
const storageError = document.querySelector('[data-storage-error]');
const emptyState = document.querySelector('[data-empty]');
const readyState = document.querySelector('[data-ready]');

const recoveryLink = document.createElement('a');
recoveryLink.href = 'recovery.html';
recoveryLink.target = '_blank';
recoveryLink.rel = 'noopener';
recoveryLink.textContent = 'Review saved copies';
let paused = true;

class InvalidClientLink extends Error {
  constructor() {
    super('Select a client from All clients to view or add videos.');
  }
}

function setPause(problem, saved = false) {
  paused = Boolean(problem);
  document.querySelector('[data-local]').textContent = paused ? 'Editing paused' : 'This browser';
  document.body.dataset.storage = paused ? 'paused' : 'ready';
  if (document.querySelector('.data-strip')) {
    const conflict = problem instanceof LegacyConflict;
    document.querySelector('[data-database]').textContent = paused ? 'Editing paused' : 'IndexedDB connected';
    document.querySelector('[data-recovery]').textContent = conflict ? 'Review conflicting copies' :
      paused ? 'Review saved copies' : 'No conflicts detected';
    if (document.querySelector('#export-backup').hidden) {
      document.querySelector('[data-export]').textContent = 'Backup unavailable';
    }
  }
  storageStatus.hidden = !paused;
  storageStatus.textContent = paused ? (saved ? 'Saved. ' : '') + 'Editing paused. ' : '';
  if (paused) storageStatus.append(recoveryLink);
  storageError.textContent = problem?.message ?? '';
  for (const button of document.querySelectorAll('form [type="submit"]')) {
    button.disabled = paused;
  }
}

const updateWorkspace = setupWorkspace();
storageStatus.textContent = 'Checking saved data…';

try {
  const clientForm = document.querySelector('#client-form');
  const videoForm = document.querySelector('#video-form');
  const videoParams = videoForm ? new URLSearchParams(location.search) : null;
  const scopedVideos = videoForm && (videoParams.has('clientId') || videoParams.has('videoId'));
  if (scopedVideos) {
    document.querySelector('.back').hidden = false;
    if (!videoParams.get('clientId')) throw new InvalidClientLink();
  }

  const database = await openDatabase();
  let channel;
  try {
    channel = new BroadcastChannel('editlow:changes');
  } catch {
    // Focus and visibility refreshes still work without BroadcastChannel.
  }
  let revision = -1;
  let render;
  function display(snapshot) {
    if (snapshot.revision < revision) return;
    updateWorkspace(snapshot.data);
    render(snapshot.data);
    revision = snapshot.revision;
  }

  const browserStorage = createStorage(database, () => localStorage.getItem(STORAGE_KEY), committed => {
    // Notification or rendering failures cannot change a committed save.
    try {
      channel?.postMessage(committed.revision);
    } catch {
      storageError.textContent = 'Saved. Other tabs may need a refresh.';
    }
    try {
      display(committed);
      if (committed.warning) setPause(committed.warning, true);
    } catch (error) {
      storageError.textContent = 'Saved. ' + error.message;
    }
  });
  const initial = await browserStorage.initialize();
  const data = initial.data;
  revision = initial.revision;
  updateWorkspace(data);
  if (clientForm) {
    render = setupClients(clientForm, browserStorage, data);
    if (location.hash === '#client-name') clientForm.querySelector('input').focus();
  } else if (videoForm) {
    if (scopedVideos) {
      render = setupVideos(videoForm, browserStorage, data, videoParams);
      if (location.hash === '#video-form') videoForm.elements.title.focus();
    } else {
      document.querySelector('[data-choose-client]').hidden = false;
      document.querySelector('.subtitle').hidden = false;
      readyState.classList.add('all-videos');
      render = renderAllVideos;
      render(data);
    }
  } else {
    if (readyState.matches('.deadline-list')) {
      render = renderDeadlines;
    } else {
      render = setupDashboard();
      setupBackupExport(browserStorage);
    }
    render(data);
  }

  let refreshId = 0;
  async function refresh(observed) {
    const id = ++refreshId;
    try {
      if (observed !== undefined) await browserStorage.checkSource(observed);
      const snapshot = await browserStorage.snapshot();
      if (id !== refreshId) return;
      display(snapshot);
      await browserStorage.checkSource();
      if (id === refreshId) setPause(null);
    } catch (error) {
      if (id === refreshId) setPause(error);
    }
  }
  if (channel) channel.onmessage = () => refresh();
  window.addEventListener('storage', event => {
    if (event.storageArea === localStorage && (event.key === STORAGE_KEY || event.key === null)) {
      setPause(new Error('Checking a change from another tab.'));
      refresh(event.newValue);
    }
  });
  // The shared header shows date-sensitive alerts on every workspace page.
  setupViewRefresh(refresh, true);
  // Catch commits made between the initial read and listener registration.
  await refresh();
} catch (error) {
  if (error instanceof InvalidClientLink) {
    storageStatus.textContent = error.message;
    document.querySelector('[data-local]').textContent = 'Invalid client link';
  } else setPause(error);
}

function setupBackupExport(storage) {
  const button = document.querySelector('#export-backup');
  const status = document.querySelector('[data-backup-status]');
  const error = document.querySelector('[data-backup-error]');
  const summary = document.querySelector('[data-export]');
  summary.textContent = 'JSON export available';
  button.hidden = false;
  button.addEventListener('click', async () => {
    status.textContent = '';
    error.textContent = '';
    let json;
    try {
      json = await storage.exportBackup();
    } catch (problem) {
      summary.textContent = 'Backup unavailable';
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
      showRequest(new Date());
      summary.textContent = 'Download requested';
      status.textContent = 'Download requested. Check your browser’s downloads and keep the unencrypted JSON file private.';
    } catch {
      summary.textContent = 'Download failed';
      error.textContent = 'Editlow could not start the backup download.';
    } finally {
      // Allow the browser to start reading the file before releasing the URL.
      if (url) setTimeout(() => URL.revokeObjectURL(url), 30000);
    }
  });
}

// Rebuilding a sorted list can move a row. Match its ID and action, not its index.
function clearRows() {
  const active = document.activeElement;
  const id = readyState.contains(active) ? active.closest('li')?.dataset.recordId : undefined;
  readyState.replaceChildren();
  return () => {
    if (id === undefined) return;
    const row = Array.from(readyState.children).find(item => item.dataset.recordId === id);
    row?.querySelector(active.tagName === 'BUTTON' ? 'button' : 'a')?.focus();
  };
}

function renderDeadlines(data) {
  const entries = deadlineList(data, calendarDate(new Date()));
  const restoreFocus = clearRows();
  for (const { id, clientId, title, clientName, deadline, overdue } of entries) {
    const row = document.createElement('li');
    row.dataset.recordId = id;
    const link = document.createElement('a');
    link.href = videoUrl(clientId, id);
    link.textContent = title;
    const client = document.createElement('span');
    client.textContent = clientName;
    const date = document.createElement('time');
    date.dateTime = deadline;
    date.textContent = deadline;
    row.append(icon('calendar'), link, client, date);
    if (overdue) {
      const marker = document.createElement('strong');
      marker.textContent = 'Overdue';
      row.append(marker);
    }
    readyState.append(row);
  }
  storageError.textContent = '';
  showListState(entries);
  restoreFocus();
}

function renderAllVideos(data) {
  const names = new Map(data.clients.map(client => [client.id, client.name]));
  const restoreFocus = clearRows();
  for (const video of data.videos) {
    const item = document.createElement('li');
    item.dataset.recordId = video.id;
    const name = document.createElement('a');
    name.href = videoUrl(video.clientId, video.id);
    name.textContent = video.title;
    const client = document.createElement('span');
    client.textContent = names.get(video.clientId);
    const details = document.createElement('small');
    setDetails(details, video);
    item.append(icon('video'), name, client, details);
    readyState.append(item);
  }
  showListState(data.videos);
  restoreFocus();
}

function setDetails(details, video) {
  details.dataset.status = video.status;
  details.textContent = video.status + ' · ' + (video.deadline || 'No deadline');
}

function showListState(records) {
  emptyState.hidden = records.length > 0;
  readyState.hidden = !records.length;
}

// Keep the submitted controls stable until the transaction finishes.
function protectForm(form, save, loadLatest) {
  const error = form.querySelector('[role="alert"]');
  const submit = form.querySelector('[type="submit"]');
  submit.disabled = paused;
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (paused || form.inert || submit.disabled) return;
    form.inert = true;
    error.textContent = '';
    try {
      await save();
    } catch (problem) {
      error.textContent = problem.message;
      if (problem instanceof LegacyConflict) setPause(problem);
      if (problem instanceof EditConflict) {
        const latest = problem.latest;
        const values = latest.name ?? [latest.title, latest.status, latest.deadline || 'No deadline'].join(' · ');
        error.append(' Saved values: ' + values + '. Loading the latest version replaces your input. ');
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = 'Load latest';
        button.addEventListener('click', async () => {
          try {
            form.inert = true;
            await loadLatest(latest.id);
          } catch (problem) {
            error.textContent = problem.message;
          } finally {
            form.inert = false;
            form.querySelector('input').focus();
          }
        });
        error.append(button);
      }
    } finally {
      form.inert = false;
      form.querySelector('input, textarea').focus();
    }
  });
}

function setupClients(form, storage, data) {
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

  function render({ clients: records, videos }) {
    const counts = new Map();
    for (const { clientId } of videos) counts.set(clientId, (counts.get(clientId) || 0) + 1);
    showListState(records);
    const restoreFocus = clearRows();
    for (const client of records) {
      const row = document.createElement('li');
      row.dataset.recordId = client.id;
      const name = document.createElement('a');
      name.href = videoUrl(client.id);
      name.textContent = client.name;
      const rename = document.createElement('button');
      rename.textContent = 'Rename';
      rename.setAttribute('aria-label', 'Rename ' + client.name);
      rename.addEventListener('click', () => { if (!form.inert) edit(client); });
      const total = counts.get(client.id) || 0;
      const summary = document.createElement('small');
      summary.textContent = total + (total === 1 ? ' video' : ' videos');
      row.append(icon('users'), name, summary, rename);
      readyState.append(row);
    }
    restoreFocus();
  }

  cancel.addEventListener('click', () => edit(null));
  protectForm(form, async () => {
    const name = input.value;
    const original = editing;
    await storage.update(current => original
      ? renameIfCurrent(current, original, name)
      : createClient(current, name));
    edit(null);
  }, async id => {
    const latest = (await storage.snapshot()).data.clients.find(client => client.id === id);
    if (!latest) throw new Error('Client no longer exists.');
    edit(latest);
  });

  render(data);
  form.hidden = false;
  return render;
}

function setupVideos(form, storage, data, params) {
  const clientId = params.get('clientId');
  const client = data.clients.find(record => record.id === clientId);
  if (!client) throw new InvalidClientLink();

  const { title, status, deadline } = form.elements;
  const submit = form.querySelector('[type="submit"]');
  const cancel = form.querySelector('[type="button"]');
  let editing = null;
  for (const value of videoStatuses) status.add(new Option(value, value));
  const error = form.querySelector('[role="alert"]');

  function setEditor(video) {
    editing = video;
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
    const owner = current.clients.find(record => record.id === clientId);
    if (!owner) throw new Error('Client no longer exists.');
    document.querySelector('h1').textContent = owner.name + ' videos';
    const videos = videosForClient(current, clientId);
    showListState(videos);
    const activeIds = new Set(videos.map(video => video.id));
    for (const [id, row] of rows) {
      if (!activeIds.has(id)) {
        if (row.element.querySelector('textarea').value) {
          throw new Error('Video no longer available. Copy your unsaved note before leaving.');
        }
        row.element.remove();
        rows.delete(id);
      }
    }
    for (const [index, video] of videos.entries()) {
      if (!rows.has(video.id)) {
        const element = document.createElement('li');
        const name = document.createElement('span');
        const details = document.createElement('small');
        const edit = document.createElement('button');
        edit.textContent = 'Edit Video';
        const notes = revisionPanel(video, storage);
        element.append(icon('video'), name, details, edit, notes.panel);
        readyState.append(element);
        rows.set(video.id, { element, name, details, edit, notes });
      }
      const { name, details, edit, notes } = rows.get(video.id);
      name.textContent = video.title;
      setDetails(details, video);
      edit.setAttribute('aria-label', 'Edit Video: ' + video.title);
      edit.onclick = () => { if (!form.inert) setEditor(video); };
      notes.update(video, index + 1);
    }
  }

  protectForm(form, async () => {
    const original = editing;
    const fields = { title: title.value, status: status.value, deadline: deadline.value || null };
    await storage.update(current => original
      ? editIfCurrent(current, original, fields)
      : createVideo(current, clientId, fields.title, fields.deadline));
    setEditor(null);
  }, async id => {
    const latest = videosForClient((await storage.snapshot()).data, clientId).find(video => video.id === id);
    if (!latest) throw new Error('Video no longer available for this client.');
    setEditor(latest);
  });

  render(data);
  form.hidden = false;
  if (params.has('videoId')) {
    const target = videosForClient(data, clientId).find(video => video.id === params.get('videoId'));
    if (!target) {
      error.textContent = 'Video not found for this client.';
    } else if (location.hash === '#notes') {
      const panel = rows.get(target.id).notes.panel;
      panel.open = true;
      panel.querySelector('summary').focus();
    } else {
      setEditor(target);
      if (location.hash === '#deadline') deadline.focus();
    }
  }
  return render;
}

function revisionPanel(video, storage) {
  const template = document.querySelector('#revision-panel');
  const panel = template.content.firstElementChild.cloneNode(true);
  const form = panel.querySelector('form');
  const input = form.querySelector('textarea');
  const inputLabel = form.querySelector('label span').textContent;
  const submit = form.querySelector('[type="submit"]');
  const submitLabel = submit.textContent;
  const history = panel.querySelector('ol');
  const empty = panel.querySelector('[data-no-notes]');
  let displayedNotes;

  function update(current, position) {
    panel.querySelector('summary').setAttribute('aria-label', 'Revision notes: ' + current.title);
    const context = `${current.title} (video ${position})`;
    input.setAttribute('aria-label', `${inputLabel} for ${context}`);
    submit.setAttribute('aria-label', `${submitLabel} for ${context}`);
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
  protectForm(form, async () => {
    const text = input.value;
    await storage.update(current => {
      if (!current.videos.some(item => item.id === video.id && item.clientId === video.clientId)) {
        throw new Error('Video no longer available for this client.');
      }
      return addRevisionNote(current, video.id, text, new Date());
    });
    form.reset();
  });
  return { panel, update };
}
