export const STORAGE_KEY = 'editlow';
const SCHEMA_VERSION = 1;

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
}

export function createStorage(storage) {
  function load({ initialize = false } = {}) {
    let raw;
    try {
      raw = storage.getItem(STORAGE_KEY);
    } catch {
      throw new Error('Editlow could not read browser storage.');
    }

    if (raw === null) {
      const empty = { schemaVersion: SCHEMA_VERSION, clients: [], videos: [] };
      if (initialize) write(empty);
      return empty;
    }

    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      throw new Error('Editlow data is malformed.');
    }
    validateDocument(data);
    return data;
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

  return { load, save };
}
