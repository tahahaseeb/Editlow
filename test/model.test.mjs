import test from 'node:test';
import assert from 'node:assert/strict';
import { createClient, renameClient } from '../src/model.mjs';
import { createStorage } from '../src/storage.mjs';

function emptyData() {
  return { schemaVersion: 1, clients: [], videos: [] };
}

test('creation and renaming reject missing and blank names', () => {
  const data = createClient(emptyData(), 'Demo Studio A');
  for (const name of [undefined, null, '', '  \t ']) {
    assert.throws(() => createClient(data, name), /Enter a client name/);
    assert.throws(() => renameClient(data, data.clients[0].id, name), /Enter a client name/);
  }
  assert.equal(data.clients[0].name, 'Demo Studio A');
});

test('creation trims names and assigns distinct string IDs', () => {
  const first = createClient(emptyData(), '  Demo Studio A ');
  const { clients } = createClient(first, 'Demo Studio B');
  assert.equal(clients[0].name, 'Demo Studio A');
  for (const client of clients) assert.match(client.id, /\S/);
  assert.notEqual(clients[0].id, clients[1].id);
});

test('renaming trims the name and retains the ID without mutating saved data', () => {
  const data = createClient(emptyData(), 'Demo Studio A');
  const { id } = data.clients[0];
  const renamed = renameClient(data, id, ' Demo Studio B ');
  assert.deepEqual(renamed.clients, [{ id, name: 'Demo Studio B' }]);
  assert.equal(data.clients[0].name, 'Demo Studio A');
});

test('created and renamed clients survive storage adapter reloads', () => {
  const values = new Map();
  const storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  const first = createStorage(storage);
  const data = createClient(first.load(), 'Demo Studio A');
  first.save(data);
  const second = createStorage(storage);
  const loaded = second.load();
  assert.deepEqual(loaded, data);
  const { id } = data.clients[0];
  second.save(renameClient(loaded, id, 'Demo Studio B'));
  assert.deepEqual(createStorage(storage).load().clients, [{ id, name: 'Demo Studio B' }]);
});
