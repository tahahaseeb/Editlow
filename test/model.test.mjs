import test from 'node:test';
import assert from 'node:assert/strict';
import { createClient, renameClient, createVideo, videosForClient } from '../src/model.mjs';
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

test('video titles are required and trimmed', () => {
  const data = createClient(emptyData(), 'Demo Studio A');
  const { id } = data.clients[0];
  for (const title of [undefined, null, '', ' \t ']) {
    assert.throws(() => createVideo(data, id, title), /Enter a video title/);
  }
  assert.equal(createVideo(data, id, ' Sample Cut 1 ').videos[0].title, 'Sample Cut 1');
});

test('videos require an existing client and lists stay separate', () => {
  const data = createClient(createClient(emptyData(), 'Demo Studio A'), 'Demo Studio B');
  const [a, b] = data.clients;
  assert.throws(() => createVideo(data, 'missing', 'Sample Cut 1'), /Client not found/);
  const first = createVideo(data, a.id, 'Sample Cut 1');
  const both = createVideo(first, b.id, 'Sample Cut 2');
  assert.notEqual(both.videos[0].id, both.videos[1].id);
  assert.equal(both.videos[0].clientId, a.id);
  assert.equal(both.videos[1].clientId, b.id);
  assert.deepEqual(videosForClient(both, a.id), [both.videos[0]]);
  assert.deepEqual(videosForClient(both, b.id), [both.videos[1]]);
});

test('new videos default to Pending with no deadline', () => {
  const data = createClient(emptyData(), 'Demo Studio A');
  const [video] = createVideo(data, data.clients[0].id, 'Sample Cut 1').videos;
  assert.match(video.id, /\S/);
  assert.equal(video.status, 'Pending');
  assert.equal(video.deadline, null);
  assert.deepEqual(data.videos, []);
});

test('video deadlines reject impossible and malformed dates', () => {
  const data = createClient(emptyData(), 'Demo Studio A');
  for (const date of ['2027-02-29', '2027-13-01', '2027-2-1']) {
    assert.throws(() => createVideo(data, data.clients[0].id, 'Sample Cut 1', date), /valid deadline/);
  }
});

test('a new video survives reload with its ID, client and deadline', () => {
  const values = new Map();
  const storage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
  const data = createClient(emptyData(), 'Demo Studio A');
  const created = createVideo(data, data.clients[0].id, 'Sample Cut 1', '2028-02-29');
  createStorage(storage).save(created);
  const loaded = createStorage(storage).load();
  assert.deepEqual(loaded, created);
  assert.equal(loaded.videos[0].deadline, '2028-02-29');
});
