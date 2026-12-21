function clientName(value) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error('Enter a client name.');
  }
  return value.trim();
}

export function createClient(data, name) {
  const client = { name: clientName(name), id: crypto.randomUUID() };
  return { ...data, clients: [...data.clients, client] };
}

function uniqueRecord(records, id) {
  const matches = records.filter(record => record.id === id);
  if (matches.length > 1) throw new Error('Duplicate record ID.');
  return matches[0];
}

export class EditConflict extends Error {
  constructor(kind, latest) {
    super('This ' + kind + ' changed in another tab. Your changes were not saved.');
    this.latest = latest;
  }
}

export function renameIfCurrent(data, original, name) {
  const latest = uniqueRecord(data.clients, original.id);
  if (!latest) throw new Error('Client no longer exists.');
  if (latest.name !== original.name) throw new EditConflict('client', latest);
  return renameClient(data, original.id, name);
}

export function editIfCurrent(data, original, fields) {
  const latest = uniqueRecord(data.videos, original.id);
  if (!latest || latest.clientId !== original.clientId) throw new Error('Video no longer available for this client.');
  // Concurrent note appends are independent of these editable fields.
  if (['title', 'status', 'deadline'].some(key => latest[key] !== original[key])) {
    throw new EditConflict('video', latest);
  }
  return editVideo(data, original.id, fields);
}

export function renameClient(data, id, name) {
  const trimmed = clientName(name);
  if (!uniqueRecord(data.clients, id)) {
    throw new Error('Client no longer exists.');
  }
  return {
    ...data,
    clients: data.clients.map(client =>
      client.id === id ? { ...client, name: trimmed } : client
    ),
  };
}

export function videosForClient(data, clientId) {
  return data.videos.filter(video => video.clientId === clientId);
}

export const videoStatuses = ['Pending', 'Editing', 'Revision', 'Done'];

export function validateDeadline(deadline) {
  if (deadline !== null) {
    const date = new Date(deadline);
    if (typeof deadline !== 'string' || deadline.startsWith('0000-') || !/^\d{4}-\d{2}-\d{2}$/.test(deadline) ||
        !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== deadline) {
      throw new Error('Enter a valid deadline.');
    }
  }
}

function videoFields(data, clientId, title, status, deadline) {
  if (!data.clients.some(client => client.id === clientId)) {
    throw new Error('Client not found.');
  }
  if (typeof title !== 'string' || !title.trim()) {
    throw new Error('Enter a video title.');
  }
  if (!videoStatuses.includes(status)) {
    throw new Error('Choose a valid video status.');
  }
  validateDeadline(deadline);
  return { title: title.trim(), status, deadline };
}

export function createVideo(data, clientId, title, deadline = null) {
  const video = {
    ...videoFields(data, clientId, title, 'Pending', deadline),
    id: crypto.randomUUID(),
    clientId,
    revisionNotes: [],
  };
  return { ...data, videos: [...data.videos, video] };
}

export function editVideo(data, id, { title, status, deadline }) {
  const original = uniqueRecord(data.videos, id);
  if (!original) throw new Error('Video not found.');
  const fields = videoFields(data, original.clientId, title, status, deadline);
  const videos = [...data.videos];
  videos[videos.indexOf(original)] = { ...original, ...fields };
  return { ...data, videos };
}

export function addRevisionNote(data, videoId, text, now) {
  const video = uniqueRecord(data.videos, videoId);
  if (!video) throw new Error('Video not found.');
  if (typeof text !== 'string' || !text.trim()) {
    throw new Error('Enter a revision note.');
  }
  if (!Array.isArray(video.revisionNotes)) {
    throw new Error('Cannot read this video’s revision history.');
  }

  const note = { id: crypto.randomUUID(), text: text.trim(), createdAt: now.toISOString() };
  const updated = { ...video, revisionNotes: [...video.revisionNotes, note] };
  return { ...data, videos: data.videos.map(record => record === video ? updated : record) };
}

export function newestNotes(notes) {
  return notes.toSorted((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

export function dashboardCounts(data) {
  const counts = Object.fromEntries(videoStatuses.map(status => [status, 0]));
  for (const video of data.videos) {
    if (!Object.hasOwn(counts, video.status)) throw new Error('Invalid video status.');
    counts[video.status]++;
  }
  return { ...counts, 'Total videos': data.videos.length };
}

export function deadlineList(data, today) {
  const clients = new Map(data.clients.map(client => [client.id, client.name]));
  return data.videos
    .filter(video => video.status !== 'Done' && video.deadline != null)
    .map(({ id, clientId, title, deadline }) => {
      validateDeadline(deadline);
      if (!clients.has(clientId)) throw new Error('Client not found.');
      return { id, clientId, title, deadline, clientName: clients.get(clientId), overdue: deadline < today };
    })
    .sort((a, b) => a.deadline.localeCompare(b.deadline));
}

export function videoWorkspaceRows(data, { query = '', clientId = '', status = '', sort = 'priority' }, today) {
  const term = query.trim().toLowerCase();
  const clients = new Map(data.clients.map(client => [client.id, client.name]));
  function priority(video) {
    if (video.status === 'Done') return 4;
    if (!video.deadline) return 3;
    if (video.deadline < today) return 0;
    return video.deadline === today ? 1 : 2;
  }
  return data.videos
    .filter(video => (!clientId || video.clientId === clientId) &&
      (!status || video.status === status) && video.title.toLowerCase().includes(term))
    .sort((a, b) => {
      if (sort === 'title') return a.title.localeCompare(b.title, undefined, { sensitivity: 'base' });
      const byPriority = sort === 'priority' ? priority(a) - priority(b) : 0;
      return byPriority || (a.deadline ?? '9999-99-99').localeCompare(b.deadline ?? '9999-99-99');
    })
    .map(({ id, clientId, title, status, deadline, revisionNotes }) => ({
      id, clientId, title, status, deadline, clientName: clients.get(clientId), noteCount: revisionNotes.length,
      urgency: status === 'Done' || !deadline ? '' : deadline < today ? 'Overdue' : deadline === today ? 'Today' : '',
    }));
}

export function dashboardAttention(data, today) {
  const clients = new Map(data.clients.map(client => [client.id, client.name]));
  const deadlines = deadlineList(data, today);
  return {
    overdue: deadlines.filter(video => video.overdue),
    upcoming: deadlines.filter(video => !video.overdue),
    revisions: data.videos.filter(video => video.status === 'Revision').map(video => ({
      ...video, clientName: clients.get(video.clientId),
    })),
  };
}

export function searchWorkspace(data, query, clientsOnly = false) {
  const term = query.trim().toLowerCase();
  const clients = data.clients
    .filter(client => client.name.toLowerCase().includes(term))
    .map(client => ({ name: client.name, clientId: client.id }));
  if (clientsOnly) return clients;
  const names = new Map(data.clients.map(client => [client.id, client.name]));
  const videos = data.videos
    .filter(video => video.title.toLowerCase().includes(term))
    .map(video => ({
      name: video.title, clientId: video.clientId, videoId: video.id, clientName: names.get(video.clientId),
    }));
  return [...clients, ...videos];
}

// Revision notes are the only saved events with timestamps.
export function recentActivity(data, limit = 4) {
  const notes = data.videos.flatMap(video => video.revisionNotes.map(note => ({
    text: note.text, createdAt: note.createdAt, title: video.title, clientId: video.clientId, videoId: video.id,
  })));
  return newestNotes(notes).slice(0, limit);
}

export function calendarDate(date) {
  const year = String(date.getFullYear()).padStart(4, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

// Use local calendar days, including today. Multiple notes on a day count once.
export function revisionActivity(data, today, days) {
  if (![7, 30, 90].includes(days)) throw new RangeError('Unsupported date range.');
  const active = new Set();
  for (const video of data.videos) {
    for (const note of video.revisionNotes) {
      if (Date.parse(note.createdAt) <= today.getTime()) active.add(calendarDate(new Date(note.createdAt)));
    }
  }
  const dates = Array.from({ length: days }, (_, i) =>
    calendarDate(new Date(today.getFullYear(), today.getMonth(), today.getDate() - days + 1 + i)));
  function percent(range) {
    return Math.round(100 * range.filter(date => active.has(date)).length / range.length);
  }
  const buckets = Array.from({ length: 7 }, (_, i) => {
    const range = dates.slice(Math.floor(i * days / 7), Math.floor((i + 1) * days / 7));
    return { start: range[0], end: range.at(-1), percent: percent(range) };
  });
  return { percent: percent(dates), buckets };
}
