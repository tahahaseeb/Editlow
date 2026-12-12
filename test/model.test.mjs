import test from 'node:test';
import assert from 'node:assert/strict';
import { createClient, renameClient, createVideo, editVideo, videosForClient } from '../src/model.mjs';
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

function videoData() {
  const data = createClient(createClient(emptyData(), 'Demo Studio A'), 'Demo Studio B');
  const [a, b] = data.clients;
  return createVideo(createVideo(data, a.id, 'Sample Cut 1'), b.id, 'Sample Cut 2');
}

test('editing trims titles and preserves identity, client and other videos', () => {
  const data = videoData();
  const [first, second] = data.videos;
  const edited = editVideo(data, first.id, {
    ...second, title: ' Sample Cut 3 ', deadline: '2028-02-29',
  });
  assert.deepEqual(edited.videos, [
    { ...first, title: 'Sample Cut 3', deadline: '2028-02-29' }, second,
  ]);
  assert.equal(first.title, 'Sample Cut 1');
  assert.equal(first.deadline, null);
});

test('editing accepts all four statuses and can clear a deadline', () => {
  let data = videoData();
  const [first] = data.videos;
  for (const status of ['Editing', 'Revision', 'Done', 'Pending']) {
    const deadline = status === 'Pending' ? null : '2028-02-29';
    data = editVideo(data, first.id, { title: first.title, status, deadline });
    assert.deepEqual(data.videos[0], { ...first, status, deadline });
  }
});

test('invalid edits and unknown IDs leave the document unchanged', () => {
  const data = videoData();
  const original = structuredClone(data);
  const [video] = data.videos;
  for (const title of [undefined, '', '   ']) {
    assert.throws(() => editVideo(data, video.id, { ...video, title }), /video title/);
  }
  for (const status of [undefined, '', 'Unknown']) {
    assert.throws(() => editVideo(data, video.id, { ...video, status }), /status/);
  }
  assert.throws(() => editVideo(data, video.id, { ...video, deadline: '2027-02-29' }), /deadline/);
  assert.throws(() => editVideo(data, 'missing', video), /Video not found/);
  assert.deepEqual(data, original);
});

test('edited video survives storage reload without duplication', () => {
  const values = new Map();
  const storage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
  const adapter = createStorage(storage);
  const data = videoData();
  adapter.save(data);
  const [first, second] = data.videos;
  const fields = { title: 'Sample Cut 4', status: 'Revision', deadline: '2028-02-29' };
  adapter.save(editVideo(adapter.load(), first.id, fields));
  assert.deepEqual(createStorage(storage).load().videos, [{ ...first, ...fields }, second]);
});
