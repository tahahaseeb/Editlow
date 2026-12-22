import { icon, setupWorkspace, videoUrl } from './workspace.mjs';
import { calendarDate, deadlineList, addRevisionNote, newestNotes, createClient, renameIfCurrent, createVideo, editIfCurrent, EditConflict, videoStatuses, videoWorkspaceRows } from './model.mjs';
import { setupDashboard, showRequest } from './dashboard.mjs';
import { openDatabase } from './indexeddb.mjs';
import { createStorage, STORAGE_KEY, LegacyConflict } from './storage.mjs';
import { setupViewRefresh } from './view-refresh.mjs';
import { setupAttachment } from './attachments.mjs';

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
  constructor(message = 'Select a client from All clients to view or add videos.') {
    super(message);
  }
}

function setPause(problem, saved = false) {
  paused = Boolean(problem);
  document.querySelector('[data-local]').textContent = paused ? 'Editing paused' : 'This browser';
  document.body.dataset.storage = paused ? 'paused' : 'ready';
  if (document.querySelector('.data-strip')) {
    const conflict = problem instanceof LegacyConflict;
    document.querySelector('[data-database]').textContent = paused ? 'Editing paused' : 'IndexedDB connected';
    document.querySelector('[data-recovery]').textContent = conflict ? 'Conflicting copies detected' :
      paused ? 'Recovery review available' : 'No conflicts detected';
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
  const attachmentControls = document.querySelector('[data-attachment-write]');
  if (attachmentControls) attachmentControls.disabled = paused;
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

  const database = await openDatabase(globalThis.indexedDB, {
    onVersionChange: () => setPause(new Error('Editlow storage changed in another tab. Reload before saving.')),
  });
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
    render(snapshot.data, snapshot.revision);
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
    render = setupVideos(videoForm, browserStorage, data, videoParams, revision);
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
    document.querySelector('[data-local]').textContent = 'Invalid link';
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
  const nextVideo = document.querySelector('.client-next');
  const nextLink = nextVideo.querySelector('a');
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
    nextVideo.hidden = records.length !== 1 || videos.length > 0;
    if (!nextVideo.hidden) nextLink.href = videoUrl(records[0].id) + '#video-form';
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

function setupVideos(form, storage, data, params, initialRevision) {
  const clientId = params.get('clientId');
  if (clientId && !data.clients.some(client => client.id === clientId)) throw new InvalidClientLink();

  const heading = document.querySelector('h1');
  const editor = document.querySelector('.video-editor');
  const back = document.querySelector('.back');
  const { title, status, deadline } = form.elements;
  const saved = form.querySelector('[data-video-saved]');
  const error = form.querySelector('[role="alert"]');
  const cancel = form.querySelector('[data-cancel-video]');
  const notesPanel = document.querySelector('#notes');
  const noteInput = notesPanel.querySelector('textarea');
  const editableFields = ['title', 'status', 'deadline'];
  let original = null;

  function fields() {
    return { title: title.value, status: status.value, deadline: deadline.value || null };
  }

  function metadataDirty() {
    const current = fields();
    return !editor.hidden && (original
      ? editableFields.some(key => current[key] !== original[key])
      : current.title !== '' || current.deadline !== null);
  }

  function warnOnLeave(event) {
    if (!metadataDirty() && !noteInput.value && !form.inert && !noteInput.form.inert) return;
    event.preventDefault();
    event.returnValue = true;
  }

  function updateWarning() {
    if (metadataDirty() || noteInput.value) window.addEventListener('beforeunload', warnOnLeave);
    else window.removeEventListener('beforeunload', warnOnLeave);
  }
  for (const control of [form, noteInput]) {
    control.addEventListener('input', updateWarning);
    control.addEventListener('change', updateWarning);
  }

  function setFields(video) {
    original = video;
    title.value = video?.title ?? '';
    status.value = video?.status ?? '';
    deadline.value = video?.deadline ?? '';
    error.textContent = '';
    updateWarning();
  }

  const videoId = params.get('videoId');
  if (params.has('videoId')) {
    back.href = videoUrl(clientId);
    back.querySelector('span').textContent = 'Back to videos';
    const target = data.videos.find(video => video.id === videoId && video.clientId === clientId);
    if (!target) throw new InvalidClientLink('Video not found for this client. Return to videos to select another one.');

    const referrer = document.referrer && new URL(document.referrer);
    if (referrer && referrer.origin === location.origin && referrer.pathname === location.pathname &&
        !referrer.searchParams.has('videoId') && history.length > 1) {
      back.addEventListener('click', event => {
        if (event.defaultPrevented || event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        history.back();
      });
    }

    for (const value of videoStatuses) status.add(new Option(value, value));
    status.disabled = false;
    status.closest('label').hidden = false;
    form.querySelector('[type="submit"]').textContent = 'Save changes';
    editor.hidden = false;
    const updateNotes = setupVideoNotes(notesPanel, target, storage, updateWarning);
    const refreshAttachment = setupAttachment(document.querySelector('.video-attachment'), storage, clientId, videoId);
    const clientLabel = document.querySelector('[data-video-client]');
    clientLabel.hidden = false;
    setFields(target);
    protectForm(form, async () => {
      saved.textContent = '';
      const committed = await storage.update(current => editIfCurrent(current, original, fields()));
      setFields(committed.videos.find(video => video.id === videoId));
      saved.textContent = 'Video details saved.';
    }, async id => {
      const latest = (await storage.snapshot()).data.videos.find(video => video.id === id && video.clientId === clientId);
      if (!latest) throw new Error('Video no longer available for this client.');
      saved.textContent = '';
      setFields(latest);
    });

    function render(current, revision) {
      refreshAttachment(revision);
      const video = current.videos.find(record => record.id === videoId && record.clientId === clientId);
      if (!video) throw new Error('Video no longer available. Copy any unsaved input before leaving.');
      if (heading.textContent !== video.title) heading.textContent = video.title;
      const ownerName = 'Client: ' + current.clients.find(client => client.id === clientId).name;
      if (clientLabel.textContent !== ownerName) clientLabel.textContent = ownerName;
      if (!form.inert && !metadataDirty() && editableFields.some(key => video[key] !== original[key])) setFields(video);
      updateNotes(video);
    }

    render(data, initialRevision);
    const noteHeading = notesPanel.querySelector('h2');
    function focusDestination() {
      const destination = location.hash === '#notes' ? noteHeading :
        location.hash === '#deadline' ? deadline : location.hash === '#video-form' ? title : heading;
      destination.focus();
    }
    window.addEventListener('hashchange', focusDestination);
    focusDestination();
    return render;
  }

  function openCreate(moveFocus = true) {
    if (!clientId || location.hash !== '#video-form') return false;
    editor.hidden = false;
    if (moveFocus) title.focus();
    return true;
  }

  if (clientId) {
    const handoff = form.querySelector('[data-video-handoff]');
    const openVideo = handoff.querySelector('[data-open-video]');
    editor.querySelector('h2').textContent = 'New video';
    cancel.hidden = false;
    protectForm(form, async () => {
      saved.textContent = '';
      handoff.hidden = true;
      const committed = await storage.update(current => createVideo(current, clientId, title.value, deadline.value || null));
      const created = committed.videos.at(-1);
      setFields(null);
      openVideo.href = videoUrl(created.clientId, created.id);
      handoff.hidden = false;
      saved.textContent = 'Video added.';
    });
    cancel.onclick = () => {
      if (metadataDirty() && !window.confirm('Discard your unsaved video?')) return;
      setFields(null);
      saved.textContent = '';
      handoff.hidden = true;
      editor.hidden = true;
      if (location.hash === '#video-form') history.replaceState(history.state, '', videoUrl(clientId));
      render();
      document.querySelector('[data-new-video]').focus();
    };
    window.addEventListener('hashchange', () => {
      if (openCreate()) render();
    });
  }

  openCreate(!history.state?.editlowVideos?.videoId);
  const render = setupVideoList(data, clientId, editor);
  return render;
}

function setupVideoList(initial, scope, editor) {
  const list = document.querySelector('.video-list');
  const heading = document.querySelector('h1');
  const search = list.querySelector('[name="video-search"]');
  const client = list.querySelector('[name="video-client"]');
  const status = list.querySelector('[name="video-status"]');
  const sort = list.querySelector('[name="video-sort"]');
  const count = list.querySelector('.video-result-count');
  const create = document.querySelector('[data-new-video]');
  const choose = document.querySelector('.video-heading [data-choose-client]');
  const noClients = list.querySelector('[data-empty-client]');
  const emptyCreate = list.querySelector('[data-empty-new]');
  const clear = list.querySelector('[data-clear-videos]');
  const previous = history.state?.editlowVideos;
  let data = initial;
  let clientOptions = '';
  const clientLabels = new Map();
  let restoreId = previous?.videoId;
  search.value = previous?.query ?? '';
  for (const value of videoStatuses) status.add(new Option(value, value));
  status.value = videoStatuses.includes(previous?.status) ? previous.status : '';
  if (previous?.sort === 'title' || previous?.sort === 'deadline') sort.value = previous.sort;
  client.disabled = Boolean(scope);

  function saveListState(videoId) {
    history.replaceState({ ...history.state, editlowVideos: {
      query: search.value, clientId: client.value, status: status.value, sort: sort.value, videoId,
    } }, '');
  }

  function render(current = data) {
    data = current;
    const owner = data.clients.find(item => item.id === scope);
    if (scope && !owner) throw new Error('Client no longer exists.');
    const pageTitle = owner ? owner.name + ' videos' : 'Videos';
    if (heading.textContent !== pageTitle) heading.textContent = pageTitle;
    const signature = JSON.stringify(data.clients);
    if (signature !== clientOptions) {
      const selected = scope ?? (clientOptions ? client.value : previous?.clientId);
      const totals = new Map();
      const seen = new Map();
      for (const item of data.clients) totals.set(item.name, (totals.get(item.name) ?? 0) + 1);
      client.replaceChildren(new Option('All clients', ''));
      clientLabels.clear();
      for (const item of data.clients) {
        const ordinal = (seen.get(item.name) ?? 0) + 1;
        seen.set(item.name, ordinal);
        const label = totals.get(item.name) > 1 ? item.name + ' (' + ordinal + ')' : item.name;
        clientLabels.set(item.id, label);
        client.add(new Option(label, item.id));
      }
      client.value = data.clients.some(item => item.id === selected) ? selected : '';
      clientOptions = signature;
    }

    const newOwner = client.value || (data.clients.length === 1 ? data.clients[0].id : '');
    create.hidden = !editor.hidden || !newOwner;
    if (newOwner) create.href = videoUrl(newOwner) + '#video-form';
    choose.hidden = !editor.hidden || Boolean(newOwner) || !data.clients.length;

    const rows = videoWorkspaceRows(data, {
      query: search.value, clientId: client.value, status: status.value, sort: sort.value,
    }, calendarDate(new Date()));
    const focusedId = readyState.contains(document.activeElement) ?
      document.activeElement.closest('li')?.dataset.recordId : undefined;
    const focusId = restoreId ?? focusedId;
    restoreId = undefined;
    readyState.replaceChildren();
    let focusLink;
    for (const row of rows) {
      const item = document.createElement('li');
      item.dataset.recordId = row.id;
      const name = document.createElement('a');
      name.href = videoUrl(row.clientId, row.id);
      name.textContent = row.title;
      const ownerName = document.createElement('span');
      ownerName.className = 'video-row-client';
      ownerName.id = 'video-client-' + readyState.children.length;
      ownerName.textContent = clientLabels.get(row.clientId) ?? row.clientName;
      name.setAttribute('aria-describedby', ownerName.id);
      const state = document.createElement('small');
      state.dataset.status = row.status;
      state.textContent = row.status;
      const date = document.createElement(row.deadline ? 'time' : 'span');
      date.className = 'video-row-date';
      if (row.deadline) date.dateTime = row.deadline;
      date.textContent = row.deadline ?? 'No deadline';
      if (row.urgency) {
        date.dataset.urgency = row.urgency;
        date.textContent = row.urgency + ' · ' + date.textContent;
      }
      const noteCount = document.createElement('small');
      noteCount.className = 'video-row-note-count';
      noteCount.textContent = row.noteCount ? row.noteCount + (row.noteCount === 1 ? ' note' : ' notes') : '';
      item.append(name, ownerName, state, date, noteCount);
      readyState.append(item);
      if (row.id === focusId) focusLink = name;
    }

    showListState(rows);
    const result = rows.length + (rows.length === 1 ? ' video' : ' videos');
    if (count.textContent !== result) count.textContent = result;
    const hasVideos = data.videos.some(video => !scope || video.clientId === scope);
    noClients.hidden = data.clients.length > 0;
    emptyCreate.hidden = !editor.hidden || !data.clients.length || hasVideos;
    clear.hidden = !hasVideos;
    emptyState.querySelector('h2').textContent = !data.clients.length ? 'Add a client first' :
      hasVideos ? 'No videos match' : 'No videos yet';
    emptyState.querySelector('p').textContent = !data.clients.length ? 'Every video belongs to a client.' :
      hasVideos ? 'Try a different search or clear the filters.' : 'Add a video to track its progress, deadline and feedback.';
    if (focusId) (focusLink ?? search).focus();
  }

  function applyFilters() {
    saveListState();
    render(data);
  }
  search.addEventListener('input', applyFilters);
  for (const control of [client, status, sort]) control.addEventListener('change', applyFilters);
  clear.onclick = () => {
    search.value = '';
    if (!scope) client.value = '';
    status.value = '';
    applyFilters();
    search.focus();
  };
  emptyCreate.onclick = () => (create.hidden ? choose : create).click();
  readyState.addEventListener('click', event => {
    const item = event.target.closest('a')?.closest('li');
    if (item && !event.button && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
      saveListState(item.dataset.recordId);
    }
  });
  window.addEventListener('pageshow', event => {
    if (!event.persisted) return;
    restoreId = history.state?.editlowVideos?.videoId;
    if (restoreId) render(data);
  });
  list.hidden = false;
  render(initial);
  return render;
}

function setupVideoNotes(panel, video, storage, updateWarning) {
  const form = panel.querySelector('form');
  const input = form.querySelector('textarea');
  const submit = form.querySelector('[type="submit"]');
  const history = panel.querySelector('ol');
  const empty = panel.querySelector('[data-no-notes]');
  let displayedNotes;
  panel.hidden = false;

  protectForm(form, async () => {
    const text = input.value;
    await storage.update(current => {
      if (!current.videos.some(item => item.id === video.id && item.clientId === video.clientId)) {
        throw new Error('Video no longer available for this client.');
      }
      return addRevisionNote(current, video.id, text, new Date());
    });
    form.reset();
    updateWarning();
  });

  return current => {
    input.setAttribute('aria-label', 'New revision note for ' + current.title);
    submit.setAttribute('aria-label', 'Add note for ' + current.title);
    const snapshot = JSON.stringify(current.revisionNotes);
    if (snapshot === displayedNotes) return;
    displayedNotes = snapshot;
    empty.hidden = current.revisionNotes.length > 0;
    history.replaceChildren();
    for (const note of newestNotes(current.revisionNotes)) {
      const item = document.createElement('li');
      const time = document.createElement('time');
      time.dateTime = note.createdAt;
      time.textContent = new Date(note.createdAt).toLocaleString();
      const feedback = document.createElement('p');
      feedback.textContent = note.text;
      item.append(time, feedback);
      history.append(item);
    }
  };
}
