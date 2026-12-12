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
