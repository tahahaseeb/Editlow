import assert from 'node:assert/strict';
import test from 'node:test';
import { createStorage, STORAGE_KEY } from '../src/storage.mjs';
import { addRevisionNote, createClient, createVideo } from '../src/model.mjs';

function memoryStorage() {
  const entries = new Map();
  return {
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, value),
  };
}

test('initial load returns independent empty arrays', () => {
  const storage = memoryStorage();
  const adapter = createStorage(storage);
  const first = adapter.load();
  assert.deepEqual(first, { schemaVersion: 1, clients: [], videos: [] });
  first.clients.push({ id: 'demo-a', name: 'Demo Studio A' });
  assert.deepEqual(adapter.load().clients, []);
  assert.equal(storage.getItem(STORAGE_KEY), null);
});

test('browser initialization saves an empty document once', () => {
  const storage = memoryStorage();
  const adapter = createStorage(storage);
  const initialized = adapter.load({ initialize: true });
  const raw = storage.getItem(STORAGE_KEY);
  assert.deepEqual(JSON.parse(raw), { schemaVersion: 1, clients: [], videos: [] });
  storage.setItem = () => assert.fail('Reload should not write');
  assert.deepEqual(adapter.load({ initialize: true }), initialized);
});

test('save and reload round-trip a single versioned document', () => {
  const storage = memoryStorage();
  const demo = {
    schemaVersion: 1,
    clients: [{ id: 'demo-a', name: 'Demo Studio A' }],
    videos: [{
      id: 'sample-1',
      clientId: 'demo-a',
      title: 'Sample Cut 1',
      status: 'Pending',
      deadline: null,
      revisionNotes: [],
    }],
  };
  createStorage(storage).save(demo);
  assert.deepEqual(JSON.parse(storage.getItem(STORAGE_KEY)), demo);
  assert.deepEqual(createStorage(storage).load(), demo);
});

test('malformed JSON and invalid document shapes are reported and preserved', () => {
  for (const raw of ['{broken', 'null', '{"schemaVersion":1,"clients":[],"videos":{}}']) {
    const storage = memoryStorage();
    storage.setItem(STORAGE_KEY, raw);
    const adapter = createStorage(storage);
    assert.throws(() => adapter.load({ initialize: true }), /data is malformed/);
    assert.throws(
      () => adapter.save({ schemaVersion: 1, clients: [], videos: [] }),
      /data is malformed/,
    );
    assert.equal(storage.getItem(STORAGE_KEY), raw);
  }
});

test('unsupported stored schema versions are reported and preserved', () => {
  const storage = memoryStorage();
  const raw = '{"schemaVersion":2,"clients":[],"videos":[]}';
  storage.setItem(STORAGE_KEY, raw);
  const adapter = createStorage(storage);
  assert.throws(() => adapter.load({ initialize: true }), /cannot open the stored data version/);
  assert.throws(
    () => adapter.save({ schemaVersion: 1, clients: [], videos: [] }),
    /cannot open the stored data version/,
  );
  assert.equal(storage.getItem(STORAGE_KEY), raw);
});

test('failed writes throw and leave the prior document intact', () => {
  const storage = memoryStorage();
  const raw = '{"schemaVersion":1,"clients":[],"videos":[]}';
  storage.setItem(STORAGE_KEY, raw);
  storage.setItem = () => { throw new Error('Storage quota exceeded'); };

  assert.throws(
    () => createStorage(storage).save({
      schemaVersion: 1,
      clients: [{ id: 'demo-a', name: 'Demo Studio A' }],
      videos: [],
    }),
    /could not save/,
  );
  assert.equal(storage.getItem(STORAGE_KEY), raw);
});

test('failed initialization throws without creating a document', () => {
  const storage = memoryStorage();
  storage.setItem = () => { throw new Error('Storage quota exceeded'); };
  assert.throws(() => createStorage(storage).load({ initialize: true }), /could not save/);
  assert.equal(storage.getItem(STORAGE_KEY), null);
});

test('failed reads throw before any write', () => {
  const storage = memoryStorage();
  storage.getItem = () => { throw new Error('Storage is blocked'); };
  storage.setItem = () => assert.fail('A failed read should not write');
  assert.throws(() => createStorage(storage).load({ initialize: true }), /could not read/);
});

test('revision notes survive reload and a failed subsequent write', () => {
  const storage = memoryStorage();
  const adapter = createStorage(storage);
  const data = createClient(adapter.load(), 'Demo Studio A');
  const created = createVideo(data, data.clients[0].id, 'Sample Cut 1');
  const { id } = created.videos[0];
  const saved = addRevisionNote(created, id, 'Trim the intro.', new Date(1000));
  adapter.save(saved);
  const reloaded = createStorage(storage).load();
  assert.deepEqual(reloaded, saved);
  const next = addRevisionNote(reloaded, id, 'Shorten the outro.', new Date(2000));
  storage.setItem = () => { throw new Error('Quota exceeded'); };
  assert.throws(() => adapter.save(next), /could not save/);
  assert.deepEqual(createStorage(storage).load(), saved);
});

function storedWork() {
  const data = createClient({ schemaVersion: 1, clients: [], videos: [] }, 'Demo Studio A');
  const first = createVideo(data, data.clients[0].id, 'Sample Cut 1');
  const both = createVideo(first, data.clients[0].id, 'Sample Cut 2');
  return addRevisionNote(both, first.videos[0].id, 'Trim the intro.', new Date(1000));
}

// Check both directions: corrupt storage must block even a valid replacement,
// and an invalid candidate must never replace a healthy document.
function verifyRejected(corrupt) {
  const valid = storedWork();
  const invalid = structuredClone(valid);
  corrupt(invalid);
  const storage = memoryStorage();
  const adapter = createStorage(storage);
  const raw = JSON.stringify(invalid, null, 2);
  storage.setItem(STORAGE_KEY, raw);
  assert.throws(() => adapter.load({ initialize: true }), /malformed|valid deadline/);
  assert.throws(() => adapter.save(valid), /malformed|valid deadline/);
  assert.equal(storage.getItem(STORAGE_KEY), raw);
  storage.setItem(STORAGE_KEY, JSON.stringify(valid));
  assert.throws(() => adapter.save(invalid), /malformed|valid deadline/);
  assert.deepEqual(adapter.load(), valid);
}

test('duplicate client, video and cross-video note IDs block reads and writes', () => {
  verifyRejected(data => data.clients.push({ ...data.clients[0], name: 'Demo Studio B' }));
  verifyRejected(data => { data.videos[1].id = data.videos[0].id; });
  verifyRejected(data => { data.videos[1].revisionNotes = data.videos[0].revisionNotes; });
});

test('malformed clients and orphaned videos cannot replace saved work', () => {
  for (const client of [null, {}, { id: 1, name: 'Demo Studio A' }]) {
    verifyRejected(data => data.clients.push(client));
  }
  for (const name of ['', ' ', ' Demo Studio A', 4]) {
    verifyRejected(data => { data.clients[0].name = name; });
  }
  verifyRejected(data => { data.videos[0].clientId = 'missing'; });
});

test('invalid video records, status, dates and note collections are preserved', () => {
  verifyRejected(data => data.videos.push(null));
  for (const fields of [
    { id: '' }, { title: ' ' }, { title: 3 }, { status: 'Unknown' },
    { deadline: '2027-02-29' }, { deadline: undefined }, { revisionNotes: {} },
  ]) {
    verifyRejected(data => Object.assign(data.videos[0], fields));
  }
});

test('malformed revision notes and invalid UTC timestamps block writes', () => {
  verifyRejected(data => data.videos[0].revisionNotes.push(null));
  for (const fields of [
    { id: ' ' }, { text: '' }, { text: ' untrimmed' }, { createdAt: null },
    { createdAt: '2027-02-29T00:00:00Z' }, { createdAt: '2027-01-01T10:00:00' },
  ]) {
    verifyRejected(data => Object.assign(data.videos[0].revisionNotes[0], fields));
  }
});

test('export accepts a saved empty version one document without writing', () => {
  const empty = { schemaVersion: 1, clients: [], videos: [] };
  const adapter = createStorage({ getItem: () => JSON.stringify(empty) });
  assert.deepEqual(JSON.parse(adapter.exportBackup()), empty);
});

test('export reads the latest complete document once and preserves the original JSON', () => {
  const storage = memoryStorage();
  const adapter = createStorage(storage);
  const original = storedWork();
  adapter.save(original);
  const clients = createClient(original, 'Demo Studio B');
  const secondId = clients.clients[1].id;
  const third = createVideo(clients, secondId, 'Sample Cut 3', '2027-01-02');
  const fourth = createVideo(third, secondId, 'Sample Cut 4');
  const latest = addRevisionNote(fourth, fourth.videos[0].id, 'Café 🎬\nAdjust color.', new Date(2000));
  const statuses = ['Pending', 'Editing', 'Revision', 'Done'];
  latest.videos.forEach((video, i) => { video.status = statuses[i]; });
  const raw = JSON.stringify(latest, null, 2);
  storage.setItem(STORAGE_KEY, raw);
  const read = storage.getItem;
  let reads = 0;
  storage.getItem = key => {
    assert.equal(key, STORAGE_KEY);
    reads++;
    return read(key);
  };
  storage.setItem = () => assert.fail('Export must never write');
  const backup = adapter.exportBackup();
  assert.equal(reads, 1);
  assert.equal(backup, raw);
  assert.deepEqual(JSON.parse(backup), latest);
  assert.equal(read(STORAGE_KEY), raw);
});

test('export refuses missing or inaccessible storage without initializing it', () => {
  const storage = memoryStorage();
  const adapter = createStorage(storage);
  storage.setItem = () => assert.fail('Export must never initialize storage');
  assert.throws(() => adapter.exportBackup(), /No saved/);
  storage.getItem = () => { throw new Error('Blocked'); };
  assert.throws(() => adapter.exportBackup(), /could not read/);
});

test('export refuses incomplete, corrupt and unsupported documents without changing them', () => {
  const invalid = storedWork();
  invalid.videos[0].revisionNotes[0].createdAt = 'invalid';
  for (const raw of ['{', '{"schemaVersion":1,"clients":[]}', JSON.stringify(invalid),
    JSON.stringify({ ...storedWork(), schemaVersion: 2 })]) {
    const storage = memoryStorage();
    storage.setItem(STORAGE_KEY, raw);
    assert.throws(() => createStorage(storage).exportBackup(), /malformed|version/);
    assert.equal(storage.getItem(STORAGE_KEY), raw);
  }
});
