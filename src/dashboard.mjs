import { calendarDate, dashboardCounts, deadlineList, recentActivity, revisionActivity } from './model.mjs';
import { icon, videoUrl } from './workspace.mjs';

function renderFeed(selector, entries, build) {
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
    const time = document.createElement('time');
    build(entry, link, label, detail, time);
    text.append(label, detail);
    link.append(text, time);
    item.append(link);
    list.append(item);
  }
  if (active) {
    const links = [...list.querySelectorAll('a')];
    const match = links[focused]?.href === active.href ? links[focused] : links.find(a => a.href === active.href);
    match?.focus({ preventScroll: true });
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

function drawChart(data, days) {
  const { percent, buckets } = revisionActivity(data, new Date(), days);
  const plot = document.querySelector('.plot');
  plot.querySelector('output').textContent = percent + '%';
  plot.querySelector('#no-activity').hidden = percent > 0;
  const points = plot.querySelector('#points');
  points.replaceChildren();
  const labels = [];
  let path = '';
  let previous;
  buckets.forEach(({ start, end, percent }, i) => {
    const x = i * 532 / (buckets.length - 1);
    const y = 104 * (1 - percent / 100);
    // Horizontal tangents keep the curve within the measured percentage bounds.
    path += i ? ' C' + (x - 44) + ' ' + previous + ' ' + (x - 44) + ' ' + y + ' ' + x + ' ' + y : 'M0 ' + y;
    previous = y;
    const dot = document.createElement('span');
    dot.style.left = x / 532 * 100 + '%';
    dot.style.bottom = percent + '%';
    dot.title = (start === end ? start : start + ' – ' + end) + ' · ' + percent + '%';
    labels.push(dot.title);
    points.append(dot);
  });
  plot.querySelector('title').textContent = labels.join(', ');
  plot.querySelector('#series').setAttribute('d', path);
  plot.querySelector('#shade').setAttribute('d', path + ' L532 120 H0 Z');
}

// Render the actual responsive page. Never create another preview inside a frame.
function setupPreview() {
  if (window.frameElement?.closest('.phone')) return;
  const phone = document.querySelector('.phone');
  const select = document.querySelector('.preview select');
  const frame = document.createElement('iframe');
  frame.title = 'Editlow mobile workspace';
  frame.setAttribute('aria-describedby', 'preview-description');
  frame.src = 'index.html';
  function resize() {
    if (!phone.clientWidth) return;
    const scale = phone.clientWidth / Number(select.value);
    frame.width = select.value;
    frame.height = Math.round(phone.clientHeight / scale);
    frame.style.transform = 'scale(' + scale + ')';
    if (!frame.isConnected) phone.append(frame);
  }
  select.onchange = resize;
  new ResizeObserver(resize).observe(phone);
}

function displayRequest(time) {
  if (!time || !Number.isFinite(time.getTime())) return;
  document.querySelector('[data-last]').textContent = 'Requested';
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
  setupPreview();
  try {
    const last = sessionStorage.getItem('editlow:request');
    if (last) displayRequest(new Date(last));
  } catch { /* Leave the last request unknown. */ }
  window.addEventListener('storage', event => {
    if (event.key === 'editlow:request' && event.newValue) displayRequest(new Date(event.newValue));
  });
  let days = 30;
  let records;
  const history = document.querySelector('#history');
  const more = document.querySelector('#see-all');
  function allNotes() {
    renderFeed('#history ul', recentActivity(records, Infinity), noteRow);
  }
  more.onclick = () => {
    allNotes();
    history.showModal();
  };
  const ranges = document.querySelectorAll('.periods button');
  for (const button of ranges) {
    button.onclick = () => {
      days = Number(button.value);
      for (const item of ranges) item.setAttribute('aria-pressed', String(item === button));
      drawChart(records, days);
    };
  }

  return data => {
    records = data;
    const counts = dashboardCounts(data);
    const deadlines = deadlineList(data, calendarDate(new Date()));
    document.querySelector('[data-total]').textContent = data.videos.length;
    document.querySelector('[data-clients]').textContent = data.clients.length;
    document.querySelector('[data-deadlines]').textContent = deadlines.length;
    const symbols = { Pending: 'clock', Editing: 'edit', Revision: 'revision', Done: 'done', 'Total videos': 'layers' };
    const list = document.querySelector('#counts');
    list.replaceChildren();
    for (const [label, count] of Object.entries(counts)) {
      const group = document.createElement('div');
      const term = document.createElement('dt');
      const value = document.createElement('dd');
      group.dataset.tone = symbols[label];
      term.append(icon(symbols[label]), label);
      value.textContent = count;
      group.append(term, value);
      list.append(group);
    }
    renderFeed('#due', deadlines.slice(0, 3), (entry, link, label, detail, time) => {
      link.href = videoUrl(entry.clientId, entry.id);
      link.append(icon('calendar'));
      label.textContent = entry.title;
      detail.textContent = entry.clientName;
      time.dateTime = entry.deadline;
      time.textContent = (entry.overdue ? 'Overdue · ' : '') + entry.deadline;
      time.classList.toggle('overdue', entry.overdue);
    });
    const notes = recentActivity(data);
    renderFeed('#activity', notes.slice(0, 3), noteRow);
    more.hidden = notes.length <= 3;
    if (history.open) allNotes();
    drawChart(data, days);
    list.hidden = false;
    document.querySelector('.board').hidden = false;
  };
}
