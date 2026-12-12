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

export function createStorage(storage) {
  function readDocument() {
    let raw;
    try {
      raw = storage.getItem(STORAGE_KEY);
    } catch {
      throw new Error('Editlow could not read browser storage.');
    }

    if (raw === null) return null;

    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      throw new Error('Editlow data is malformed.');
    }
    validateDocument(data);
    return { data, raw };
  }

  function load({ initialize = false } = {}) {
    const saved = readDocument();
    if (saved) return saved.data;
    const empty = { schemaVersion: SCHEMA_VERSION, clients: [], videos: [] };
    if (initialize) write(empty);
    return empty;
  }

  function exportBackup() {
    const saved = readDocument();
    if (!saved) throw new Error('No saved Editlow data was found in this browser.');
    return saved.raw;
  }

  function write(data) {
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch {
      throw new Error('Editlow could not save to browser storage.');
    }
  }

  function save(data) {
    validateDocument(data);
    load();
    write(data);
  }

  return { load, save, exportBackup };
}
