import { validateDeadline, videoStatuses } from './model.mjs';

export const STORAGE_KEY = 'editlow';
export const MAX_ATTACHMENT_BYTES = 50 * 1024 * 1024;
const SCHEMA_VERSION = 1;

function validText(value) {
  return typeof value === 'string' && value.length > 0 && value.trim() === value;
}

function checkRecord(record, ids) {
  if (!validText(record?.id) || ids.has(record.id)) {
    throw new Error('Editlow data is malformed: missing or duplicate ID.');
  }
  ids.add(record.id);
}

function validTimestamp(value) {
  if (typeof value !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 19) === value.slice(0, 19);
}

function validateDocument(data) {
  if (!data || typeof data !== 'object' || !Number.isInteger(data.schemaVersion)) {
    throw new Error('Editlow data is malformed.');
  }
  if (data.schemaVersion !== SCHEMA_VERSION) {
    throw new Error('This version of Editlow cannot open the stored data version.');
  }
  if (!Array.isArray(data.clients) || !Array.isArray(data.videos)) {
    throw new Error('Editlow data is malformed.');
  }
  const clientIds = new Set();
  const videoIds = new Set();
  const noteIds = new Set();
  for (const client of data.clients) {
    checkRecord(client, clientIds);
    if (!validText(client.name)) throw new Error('Editlow client data is malformed.');
  }
  for (const video of data.videos) {
    checkRecord(video, videoIds);
    if (!clientIds.has(video.clientId) || !validText(video.title) ||
        !videoStatuses.includes(video.status) || !Array.isArray(video.revisionNotes)) {
      throw new Error('Editlow video data is malformed.');
    }
    validateDeadline(video.deadline);
    for (const note of video.revisionNotes) {
      checkRecord(note, noteIds);
      if (!validText(note.text) || !validTimestamp(note.createdAt)) {
        throw new Error('Editlow revision note data is malformed.');
      }
    }
  }
}

function parse(raw) {
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error('Editlow data is malformed.');
  }
  validateDocument(data);
  return data;
}

function savedDocument(row) {
  if (!row || typeof row.raw !== 'string' || !Number.isSafeInteger(row.revision) ||
      row.revision < 0 || !(row.legacy === null || typeof row.legacy === 'string')) {
    throw new Error('No saved document or invalid database metadata. Saving is disabled.');
  }
  return parse(row.raw);
}

function requireVideo(data, clientId, videoId) {
  if (!data.videos.some(video => video.id === videoId && video.clientId === clientId)) {
    throw new Error('Video no longer available for this client.');
  }
}

// Only valid, complete version-one documents can be downloaded as backups.
export function describeDocument(raw) {
  if (raw == null) return { valid: false, message: 'No document found.' };
  try {
    const { clients, videos } = parse(raw);
    const notes = videos.reduce((total, video) => total + video.revisionNotes.length, 0);
    return { valid: true, message: `Valid version 1 · ${clients.length} clients · ${videos.length} videos · ${notes} notes` };
  } catch (error) {
    return { valid: false, message: error.message };
  }
}

export class LegacyConflict extends Error {
  constructor(legacy) {
    super('Older Editlow data changed. Saving paused. Close older tabs and review both copies.');
    this.code = legacy === null ? 'missing' : describeDocument(legacy).valid ? 'diverged' : 'invalid';
  }
}

function baseline(row, state) {
  if (state === undefined) return row.legacy;
  if (!state || typeof state.id !== 'string' || typeof state.paused !== 'boolean' ||
      !(state.baseline === null || typeof state.baseline === 'string') ||
      !(state.pending === null || typeof state.pending === 'string')) {
    throw new Error('Invalid recovery state. Saving paused.');
  }
  return state.baseline;
}

// The first observed conflicting copy stays available even if the old key
// subsequently disappears. Never clear a pause as a side effect of a read.
function pause(row, state, legacy) {
  const accepted = baseline(row, state);
  if (state?.paused) return { result: new LegacyConflict(legacy) };
  if (legacy === accepted) return null;
  return {
    state: { id: crypto.randomUUID(), baseline: accepted, paused: true, pending: legacy },
    result: new LegacyConflict(legacy),
  };
}

export function createStorage(database, readLegacy, notify = () => {}) {
  async function initialize() {
    await database.run('readwrite', row => {
      if (row !== 'pending') {
        savedDocument(row);
        return {};
      }
      const legacy = readLegacy();
      const raw = legacy ?? JSON.stringify({ schemaVersion: SCHEMA_VERSION, clients: [], videos: [] });
      const original = parse(raw);
      return {
        write: { raw, legacy, revision: 0 },
        // The backend also compares every byte, including nested notes and IDs.
        verify(actual) {
          const saved = savedDocument(actual);
          if (saved.clients.length !== original.clients.length || saved.videos.length !== original.videos.length ||
              readLegacy() !== legacy) {
            throw new Error('Legacy data changed during migration. Reload to retry.');
          }
        },
      };
    });
    return snapshot();
  }

  function snapshot() {
    return database.run('readonly', row => {
      const data = savedDocument(row);
      return { result: { data, revision: row.revision } };
    });
  }

  function exportBackup() {
    return database.run('readonly', row => {
      savedDocument(row);
      return { result: row.raw };
    });
  }

  function getAttachment(clientId, videoId) {
    return database.run('readonly', (row, _state, _archives, attachment) => {
      requireVideo(savedDocument(row), clientId, videoId);
      return { result: attachment ?? null };
    }, false, videoId);
  }

  function updateAttachment(clientId, videoId, expectedId, file) {
    return commit((current, attachment) => {
      requireVideo(current, clientId, videoId);
      if ((attachment?.id ?? null) !== expectedId) {
        throw new Error('The attachment changed in another tab. Review the current file and try again.');
      }
      if (file !== null && (!(file instanceof File) || !file.name || !file.size || file.size > MAX_ATTACHMENT_BYTES)) {
        throw new Error('Choose a non-empty video file up to 50 MiB.');
      }
      return { attachment: file === null ? null : { id: crypto.randomUUID(), name: file.name, blob: file } };
    }, videoId);
  }

  function update(transform) {
    return commit(current => {
      const next = transform(current);
      validateDocument(next);
      return { raw: JSON.stringify(next) };
    });
  }

  async function commit(edit, videoId) {
    let committed;
    let observed;
    try {
      committed = await database.run('readwrite', (row, state, _archives, attachment) => {
        const current = savedDocument(row);
        const legacy = readLegacy();
        const blocked = pause(row, state, legacy);
        if (blocked) return blocked;
        const { raw = row.raw, ...change } = edit(current, attachment);
        const revision = row.revision + 1;
        const write = { raw, legacy: row.legacy, revision };
        const data = savedDocument(write);
        return {
          ...change, write, result: { data, revision },
          verify() {
            const latest = readLegacy();
            if (latest !== legacy) {
              observed = latest;
              throw new LegacyConflict(latest);
            }
          },
        };
      }, false, videoId);
    } catch (problem) {
      if (problem instanceof LegacyConflict) await checkSource(observed);
      throw problem;
    }
    if (committed instanceof LegacyConflict) throw committed;
    // A later legacy write cannot turn an already committed save into a failure.
    try {
      await checkSource();
    } catch (error) {
      committed.warning = error;
    }
    notify(committed);
    return committed.data;
  }

  async function checkSource(observed) {
    const conflict = await database.run('readwrite', (row, state) => {
      savedDocument(row);
      // A queued event may be the only remaining evidence of a transient edit.
      if (observed !== undefined) {
        const change = pause(row, state, observed);
        if (change) return change;
      }
      return pause(row, state, readLegacy()) ?? {};
    });
    if (conflict) throw conflict;
  }

  function inspect() {
    return database.run('readonly', (row, state, archives) => {
      let error;
      try {
        savedDocument(row);
        baseline(row, state);
      } catch (problem) {
        error = problem.message;
      }
      return { result: { row, state, archives, error } };
    }, true);
  }

  async function preserve(review) {
    const id = crypto.randomUUID();
    await database.run('readwrite', (row, state) => {
      savedDocument(row);
      const legacy = readLegacy();
      const accepted = baseline(row, state);
      if (row.raw !== review.row.raw || row.revision !== review.row.revision ||
          row.legacy !== review.row.legacy || state?.id !== review.state?.id ||
          legacy !== review.legacy || (!state?.paused && legacy === accepted)) {
        throw new Error('Copies changed or already reviewed. Reload recovery and review again.');
      }
      if (legacy !== null) parse(legacy);
      return {
        archive: {
          id, createdAt: new Date().toISOString(), revision: row.revision,
          current: row.raw, legacy, observed: state?.pending ?? null,
        },
        state: { id, baseline: legacy, paused: false, pending: null },
        verify() {
          if (readLegacy() !== legacy) throw new Error('Older data changed. Review again.');
        },
      };
    });
    return id;
  }

  return { initialize, snapshot, update, getAttachment, updateAttachment, exportBackup, checkSource, inspect, preserve };
}
