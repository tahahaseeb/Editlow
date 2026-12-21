import { calendarDate, dashboardAttention, dashboardCounts, recentActivity, videoStatuses } from './model.mjs';
import { icon, videoUrl } from './workspace.mjs';

function renderFeed(selector, entries, build, dated = true, focusFallback) {
  const list = document.querySelector(selector);
  const active = list.contains(document.activeElement) && document.activeElement;
  const focused = active && Array.from(list.children).findIndex(item => item.contains(active));
  list.replaceChildren();
  for (const entry of entries) {
    const item = document.createElement('li');
    const link = document.createElement('a');
    const text = document.createElement('div');
    const label = document.createElement('strong');
    const detail = document.createElement('small');
    const marker = document.createElement(dated ? 'time' : 'span');
    build(entry, link, label, detail, marker);
    text.append(label, detail);
    link.append(text, marker);
    item.append(link);
    list.append(item);
  }
  if (active) {
    const links = [...list.querySelectorAll('a')];
    const match = links[focused]?.href === active.href ? links[focused] : links.find(a => a.href === active.href);
    if (match) match.focus({ preventScroll: true });
    else focusFallback?.focus();
  }
}

function noteRow(note, link, label, detail, time) {
  link.href = videoUrl(note.clientId, note.videoId) + '#notes';
  link.append(icon('message'));
  label.textContent = note.title;
  detail.textContent = note.text;
  time.dateTime = note.createdAt;
  time.textContent = new Date(note.createdAt).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' });
}

function revisionRow(video, link, label, detail, marker) {
  link.href = videoUrl(video.clientId, video.id) + '#notes';
  label.textContent = video.title;
  detail.textContent = video.clientName;
  marker.className = 'status-tag';
  marker.dataset.status = video.status;
  marker.textContent = video.status;
}

function displayRequest(time) {
  if (!time || !Number.isFinite(time.getTime())) return;
  document.querySelector('#last-request').textContent = 'Requested in this tab · ' +
    time.toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' });
}

export function showRequest(time) {
  displayRequest(time);
  try {
    sessionStorage.setItem('editlow:request', time.toISOString());
  } catch { /* No request history when session storage is disabled. */ }
}

export function setupDashboard() {
  try {
    const last = sessionStorage.getItem('editlow:request');
    if (last) displayRequest(new Date(last));
  } catch { /* Leave the last request unknown. */ }
  window.addEventListener('storage', event => {
    if (event.key === 'editlow:request' && event.newValue) displayRequest(new Date(event.newValue));
  });

  const firstRun = document.querySelector('.first-run');
  const firstClient = firstRun.querySelector('[data-first-client]');
  const firstVideo = firstRun.querySelector('[data-first-video]');
  const chooseClient = firstRun.querySelector('[data-first-choose]');
  const startTitle = document.querySelector('#start-title');
  const startCopy = firstRun.querySelector('[data-start-copy]');
  const work = document.querySelector('.dashboard-content');
  const revisionHeading = document.querySelector('#revision-title');
  revisionHeading.tabIndex = -1;
  const countList = document.querySelector('#counts');
  const overduePreview = document.querySelector('[data-overdue-preview]');
  const overdueCount = overduePreview.querySelector('span');
  const allDeadlines = work.querySelector('.dashboard-work-heading a');
  const deadlineLimit = 5;
  const history = document.querySelector('#history');
  const more = document.querySelector('#see-all');
  let records;
  function allNotes() {
    renderFeed('#history ul', recentActivity(records, Infinity), noteRow);
  }
  more.onclick = () => {
    allNotes();
    history.showModal();
  };

  return data => {
    records = data;
    const active = document.activeElement;
    const starting = !data.videos.length;
    const clientCount = data.clients.length;
    if (starting) {
      startTitle.textContent = clientCount ? 'Add your first video' : 'Add your first client';
      startCopy.textContent = clientCount
        ? 'Give the video a title and add a delivery date if you have one. New videos start as Pending.'
        : 'Every video belongs to a client, which keeps their videos and feedback together.';
      firstClient.hidden = clientCount > 0;
      firstVideo.hidden = clientCount !== 1;
      chooseClient.hidden = clientCount < 2;
      if (clientCount === 1) firstVideo.href = videoUrl(data.clients[0].id) + '#video-form';
    }
    firstRun.hidden = !starting;
    work.hidden = starting;
    if (active.closest('.first-run, .dashboard-content') && active.closest('[hidden]')) {
      (starting ? (clientCount === 1 ? firstVideo : clientCount ? chooseClient : firstClient)
        : document.querySelector('#new-button')).focus({ preventScroll: true });
    }
    if (starting) return;

    const today = calendarDate(new Date());
    const { overdue, upcoming, revisions } = dashboardAttention(data, today);
    function deadlineRow(video, link, label, detail, time) {
      link.href = videoUrl(video.clientId, video.id);
      label.textContent = video.title;
      detail.textContent = video.clientName;
      time.dateTime = video.deadline;
      time.textContent = (video.overdue ? 'Overdue · ' : video.deadline === today ? 'Today · ' : '') + video.deadline;
      time.classList.toggle('overdue', video.overdue);
    }
    const focusedDeadline = active.closest('#overdue, #due') && active.href;
    const preview = overdue.slice(0, deadlineLimit);
    renderFeed('#overdue', preview, deadlineRow);
    renderFeed('#due', upcoming.slice(0, deadlineLimit), deadlineRow);
    overduePreview.hidden = preview.length === overdue.length;
    if (!overduePreview.hidden) overdueCount.textContent = preview.length + ' of ' + overdue.length + ' overdue';
    if (overduePreview.hidden && overduePreview.contains(active)) allDeadlines.focus({ preventScroll: true });
    if (focusedDeadline && !document.activeElement.closest('#overdue, #due')) {
      const link = [...work.querySelectorAll('#overdue a, #due a')].find(item => item.href === focusedDeadline);
      (link ?? allDeadlines).focus({ preventScroll: true });
    }
    renderFeed('#revision-queue', revisions, revisionRow, false, revisionHeading);

    countList.replaceChildren();
    for (const [name, count] of Object.entries({ ...dashboardCounts(data), Clients: clientCount })) {
      const group = document.createElement('div');
      const term = document.createElement('dt');
      const value = document.createElement('dd');
      term.textContent = name;
      if (videoStatuses.includes(name)) term.dataset.status = name;
      value.textContent = count;
      group.append(term, value);
      countList.append(group);
    }
    countList.hidden = false;
    const notes = recentActivity(data);
    renderFeed('#activity', notes.slice(0, 3), noteRow);
    more.hidden = notes.length <= 3;
    if (history.open) allNotes();
  };
}
