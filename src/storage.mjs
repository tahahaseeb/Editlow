import { validateDeadline, videoStatuses } from './model.mjs';

export const STORAGE_KEY = 'editlow';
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

// The original legacy bytes serve as an exact migration baseline. They are
// private database metadata, never part of the exported version-one document.
export function createStorage(database, readLegacy, notify = () => {}) {
  function checkLegacy(row) {
    const legacy = readLegacy();
    if (legacy !== null && legacy !== row.legacy) {
      throw new Error('Older Editlow data changed. Saving stopped. Keep both copies and close older tabs.');
    }
  }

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

  async function update(transform) {
    const committed = await database.run('readwrite', row => {
      const current = savedDocument(row);
      checkLegacy(row);
      const next = transform(current);
      validateDocument(next);
      const raw = JSON.stringify(next);
      const revision = row.revision + 1;
      const write = { raw, legacy: row.legacy, revision };
      const data = savedDocument(write);
      return { write, result: { data, revision } };
    });
    notify(committed);
    return committed.data;
  }

  function checkSource() {
    return database.run('readonly', row => {
      savedDocument(row);
      checkLegacy(row);
      return {};
    });
  }

  return { initialize, snapshot, update, exportBackup, checkSource };
}
