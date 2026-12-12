import assert from 'node:assert/strict';
import test from 'node:test';
import { createStorage, STORAGE_KEY } from '../src/storage.mjs';
import { addRevisionNote, createClient, createVideo, editIfCurrent } from '../src/model.mjs';

import { memoryStorage } from '../test-support/database.mjs';

test('initial load returns independent empty arrays', async () => {
  const storage = memoryStorage();
  const adapter = createStorage(storage, () => null);
  const first = (await adapter.initialize()).data;
  assert.deepEqual(first, { schemaVersion: 1, clients: [], videos: [] });
  first.clients.push({ id: 'demo-a', name: 'Demo Studio A' });
  assert.deepEqual((await adapter.snapshot()).data.clients, []);
  assert.equal(JSON.parse(storage.getItem(STORAGE_KEY)).clients.length, 0);
});

test('browser initialization saves an empty document once', async () => {
  const storage = memoryStorage();
  const adapter = createStorage(storage, () => null);
  const initialized = await adapter.initialize();
  const raw = storage.getItem(STORAGE_KEY);
  assert.deepEqual(JSON.parse(raw), { schemaVersion: 1, clients: [], videos: [] });
  storage.setItem = () => assert.fail('Reload should not write');
  assert.deepEqual(await adapter.initialize(), initialized);
});

test('save and reload round-trip a single versioned document', async () => {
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
  const adapter = createStorage(storage, () => null);
  await adapter.initialize();
  await adapter.update(() => demo);
  assert.deepEqual(JSON.parse(storage.getItem(STORAGE_KEY)), demo);
  assert.deepEqual((await createStorage(storage, () => null).snapshot()).data, demo);
});

test('malformed JSON and invalid document shapes are reported and preserved', async () => {
  for (const raw of ['{broken', 'null', '{"schemaVersion":1,"clients":[],"videos":{}}']) {
    const storage = memoryStorage();
    storage.setItem(STORAGE_KEY, raw);
    const adapter = createStorage(storage, () => null);
    await assert.rejects(() => adapter.initialize(), /data is malformed/);
    await assert.rejects(
      () => adapter.update(() => ({ schemaVersion: 1, clients: [], videos: [] })),
      /data is malformed/,
    );
    assert.equal(storage.getItem(STORAGE_KEY), raw);
  }
});

test('unsupported stored schema versions are reported and preserved', async () => {
  const storage = memoryStorage();
  const raw = '{"schemaVersion":2,"clients":[],"videos":[]}';
  storage.setItem(STORAGE_KEY, raw);
  const adapter = createStorage(storage, () => null);
  await assert.rejects(() => adapter.initialize(), /cannot open the stored data version/);
  await assert.rejects(
    () => adapter.update(() => ({ schemaVersion: 1, clients: [], videos: [] })),
    /cannot open the stored data version/,
  );
  assert.equal(storage.getItem(STORAGE_KEY), raw);
});

test('failed writes throw and leave the prior document intact', async () => {
  const storage = memoryStorage();
  const raw = '{"schemaVersion":1,"clients":[],"videos":[]}';
  storage.setItem(STORAGE_KEY, raw);
  storage.setItem = () => { throw new Error('Storage quota exceeded'); };

  await assert.rejects(
    () => createStorage(storage, () => null).update(() => ({
      schemaVersion: 1,
      clients: [{ id: 'demo-a', name: 'Demo Studio A' }],
      videos: [],
    })),
    /could not save/,
  );
  assert.equal(storage.getItem(STORAGE_KEY), raw);
});

test('failed initialization throws without creating a document', async () => {
  const storage = memoryStorage();
  storage.setItem = () => { throw new Error('Storage quota exceeded'); };
  await assert.rejects(() => createStorage(storage, () => null).initialize(), /could not save/);
  assert.equal(storage.getItem(STORAGE_KEY), null);
});

test('failed reads throw before any write', async () => {
  const storage = memoryStorage();
  storage.getItem = () => { throw new Error('Storage is blocked'); };
  storage.setItem = () => assert.fail('A failed read should not write');
  await assert.rejects(() => createStorage(storage, () => null).initialize(), /could not read/);
});

test('revision notes survive reload and a failed subsequent write', async () => {
  const storage = memoryStorage();
  const adapter = createStorage(storage, () => null);
  const data = createClient((await adapter.initialize()).data, 'Demo Studio A');
  const created = createVideo(data, data.clients[0].id, 'Sample Cut 1');
  const { id } = created.videos[0];
  const saved = addRevisionNote(created, id, 'Trim the intro.', new Date(1000));
  await adapter.update(() => saved);
  const reloaded = (await createStorage(storage, () => null).snapshot()).data;
  assert.deepEqual(reloaded, saved);
  const next = addRevisionNote(reloaded, id, 'Shorten the outro.', new Date(2000));
  storage.setItem = () => { throw new Error('Quota exceeded'); };
  await assert.rejects(() => adapter.update(() => next), /could not save/);
  assert.deepEqual((await createStorage(storage, () => null).snapshot()).data, saved);
});

function storedWork() {
  const data = createClient({ schemaVersion: 1, clients: [], videos: [] }, 'Demo Studio A');
  const first = createVideo(data, data.clients[0].id, 'Sample Cut 1');
  const both = createVideo(first, data.clients[0].id, 'Sample Cut 2');
  return addRevisionNote(both, first.videos[0].id, 'Trim the intro.', new Date(1000));
}

// Check both directions: corrupt storage must block even a valid replacement,
// and an invalid candidate must never replace a healthy document.
async function verifyRejected(corrupt) {
  const valid = storedWork();
  const invalid = structuredClone(valid);
  corrupt(invalid);
  const storage = memoryStorage();
  const adapter = createStorage(storage, () => null);
  const raw = JSON.stringify(invalid, null, 2);
  storage.setItem(STORAGE_KEY, raw);
  await assert.rejects(() => adapter.initialize(), /malformed|valid deadline/);
  await assert.rejects(() => adapter.update(() => valid), /malformed|valid deadline/);
  assert.equal(storage.getItem(STORAGE_KEY), raw);
  storage.setItem(STORAGE_KEY, JSON.stringify(valid));
  await assert.rejects(() => adapter.update(() => invalid), /malformed|valid deadline/);
  assert.deepEqual((await adapter.snapshot()).data, valid);
}

test('duplicate client, video and cross-video note IDs block reads and writes', async () => {
  await verifyRejected(data => data.clients.push({ ...data.clients[0], name: 'Demo Studio B' }));
  await verifyRejected(data => { data.videos[1].id = data.videos[0].id; });
  await verifyRejected(data => { data.videos[1].revisionNotes = data.videos[0].revisionNotes; });
});

test('malformed clients and orphaned videos cannot replace saved work', async () => {
  for (const client of [null, {}, { id: 1, name: 'Demo Studio A' }]) {
    await verifyRejected(data => data.clients.push(client));
  }
  for (const name of ['', ' ', ' Demo Studio A', 4]) {
    await verifyRejected(data => { data.clients[0].name = name; });
  }
  await verifyRejected(data => { data.videos[0].clientId = 'missing'; });
});

test('invalid video records, status, dates and note collections are preserved', async () => {
  await verifyRejected(data => data.videos.push(null));
  for (const fields of [
    { id: '' }, { title: ' ' }, { title: 3 }, { status: 'Unknown' },
    { deadline: '2027-02-29' }, { deadline: undefined }, { revisionNotes: {} },
  ]) {
    await verifyRejected(data => Object.assign(data.videos[0], fields));
  }
});

test('malformed revision notes and invalid UTC timestamps block writes', async () => {
  await verifyRejected(data => data.videos[0].revisionNotes.push(null));
  for (const fields of [
    { id: ' ' }, { text: '' }, { text: ' untrimmed' }, { createdAt: null },
    { createdAt: '2027-02-29T00:00:00Z' }, { createdAt: '2027-01-01T10:00:00' },
  ]) {
    await verifyRejected(data => Object.assign(data.videos[0].revisionNotes[0], fields));
  }
});

test('export accepts a saved empty version one document without writing', async () => {
  const empty = { schemaVersion: 1, clients: [], videos: [] };
  const storage = memoryStorage();
  storage.setItem(STORAGE_KEY, JSON.stringify(empty));
  storage.setItem = () => assert.fail('Unexpected write');
  const adapter = createStorage(storage, () => null);
  assert.deepEqual(JSON.parse(await adapter.exportBackup()), empty);
});

test('export reads the latest complete document once and preserves the original JSON', async () => {
  const storage = memoryStorage();
  const adapter = createStorage(storage, () => null);
  const original = storedWork();
  await adapter.initialize();
  await adapter.update(() => original);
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
  const backup = await adapter.exportBackup();
  assert.equal(reads, 1);
  assert.equal(backup, raw);
  assert.deepEqual(JSON.parse(backup), latest);
  assert.equal(read(STORAGE_KEY), raw);
});

test('export refuses missing or inaccessible storage without initializing it', async () => {
  const storage = memoryStorage();
  const adapter = createStorage(storage, () => null);
  storage.setItem = () => assert.fail('Export must never initialize storage');
  await assert.rejects(() => adapter.exportBackup(), /No saved/);
  storage.getItem = () => { throw new Error('Blocked'); };
  await assert.rejects(() => adapter.exportBackup(), /could not read/);
});

test('export refuses incomplete, corrupt and unsupported documents without changing them', async () => {
  const invalid = storedWork();
  invalid.videos[0].revisionNotes[0].createdAt = 'invalid';
  for (const raw of ['{', '{"schemaVersion":1,"clients":[]}', JSON.stringify(invalid),
    JSON.stringify({ ...storedWork(), schemaVersion: 2 })]) {
    const storage = memoryStorage();
    storage.setItem(STORAGE_KEY, raw);
    await assert.rejects(() => createStorage(storage, () => null).exportBackup(), /malformed|version/);
    assert.equal(storage.getItem(STORAGE_KEY), raw);
  }
});

function twoTabs() {
  const storage = memoryStorage();
  const open = () => createStorage(storage, () => null);
  return { storage, a: open(), b: open() };
}

test('simultaneous initialization creates exactly one empty document', async () => {
  const { storage, a, b } = twoTabs();
  let writes = 0;
  const write = storage.setItem;
  storage.setItem = (...args) => { writes++; write(...args); };
  const [first, second] = await Promise.all([a.initialize(), b.initialize()]);
  assert.equal(writes, 1);
  assert.deepEqual(first, second);
  assert.deepEqual(await a.snapshot(), first);
});

test('queued client and video creations use the previous writer’s committed document', async () => {
  const { a, b } = twoTabs();
  await a.initialize();
  await Promise.all([
    a.update(data => createClient(data, 'Demo Studio A')),
    b.update(data => createClient(data, 'Demo Studio B')),
  ]);
  const { clients } = (await a.snapshot()).data;
  assert.equal(clients.length, 2);
  await Promise.all([
    a.update(data => createVideo(data, clients[0].id, 'Sample Cut 1')),
    b.update(data => createVideo(data, clients[1].id, 'Sample Cut 2')),
  ]);
  assert.deepEqual((await b.snapshot()).data.videos.map(video => video.clientId), clients.map(client => client.id));
});

test('simultaneous unrelated edits both persist in the version one backup', async () => {
  const { storage, a, b } = twoTabs();
  const data = storedWork();
  storage.setItem(STORAGE_KEY, JSON.stringify(data));
  const [first, second] = data.videos;
  await Promise.all([
    a.update(doc => editIfCurrent(doc, first, { ...first, status: 'Editing' })),
    b.update(doc => editIfCurrent(doc, second, { ...second, status: 'Done' })),
  ]);
  first.status = 'Editing';
  second.status = 'Done';
  assert.deepEqual(JSON.parse(await a.exportBackup()), data);
  assert.equal(await b.exportBackup(), storage.getItem(STORAGE_KEY));
});

test('stale writer rejects inside the transaction and the next note still commits', async () => {
  const { storage, a, b } = twoTabs();
  const data = storedWork();
  storage.setItem(STORAGE_KEY, JSON.stringify(data));
  const [first] = data.videos;
  const winner = a.update(doc => editIfCurrent(doc, first, { ...first, status: 'Done' }));
  const stale = b.update(doc => editIfCurrent(doc, first, first));
  const note = a.update(doc => addRevisionNote(doc, first.id, 'Fade out', new Date(2000)));
  await Promise.all([winner, assert.rejects(stale, /another tab/), note]);
  const saved = (await b.snapshot()).data.videos[0];
  assert.equal(saved.status, 'Done');
  assert.equal(saved.revisionNotes.length, 2);
});

test('two simultaneous note appends and a video edit preserve every note', async () => {
  const { storage, a, b } = twoTabs();
  const data = storedWork();
  storage.setItem(STORAGE_KEY, JSON.stringify(data));
  const [first] = data.videos;
  await Promise.all([
    a.update(doc => addRevisionNote(doc, first.id, 'Adjust color', new Date(2000))),
    b.update(doc => addRevisionNote(doc, first.id, 'Fade out', new Date(3000))),
    a.update(doc => editIfCurrent(doc, first, { ...first, status: 'Revision' })),
  ]);
  const saved = (await b.snapshot()).data.videos[0];
  assert.equal(saved.status, 'Revision');
  assert.deepEqual(saved.revisionNotes.map(note => note.text), ['Trim the intro.', 'Adjust color', 'Fade out']);
});

test('a queued update cannot recreate deleted storage or replace corrupt data', async () => {
  for (const raw of [null, '{']) {
    const { storage, a } = twoTabs();
    await a.initialize();
    const pending = a.update(doc => createClient(doc, 'Demo Studio B'));
    storage.setItem(STORAGE_KEY, raw);
    await assert.rejects(pending, /No saved|malformed/);
    assert.equal(storage.getItem(STORAGE_KEY), raw);
  }
});

test('migration preserves original bytes, counts and nested history exactly once', async () => {
  const db = memoryStorage();
  const original = storedWork();
  const legacy = JSON.stringify(original, null, 2);
  const a = createStorage(db, () => legacy);
  const b = createStorage(db, () => legacy);
  const [first, second] = await Promise.all([a.initialize(), b.initialize()]);
  assert.deepEqual(first.data, original);
  assert.deepEqual(second, first);
  assert.equal(await b.exportBackup(), legacy);
  await a.update(doc => createClient(doc, 'Demo Studio B'));
  const next = await b.initialize();
  assert.equal(next.revision, 1);
  assert.equal(next.data.clients.length, 2);
  assert.deepEqual(next.data.videos, original.videos);
});

test('invalid, inaccessible or changing migration input leaves initialization retryable', async () => {
  const db = memoryStorage();
  const legacy = JSON.stringify(storedWork());
  let reads = 0;
  for (const source of [
    () => '{',
    () => JSON.stringify({ ...storedWork(), schemaVersion: 2 }),
    () => { throw new Error('blocked'); },
    () => reads++ ? null : legacy,
  ]) {
    await assert.rejects(createStorage(db, source).initialize(), /malformed|version|blocked|changed/);
    assert.equal(db.getItem(STORAGE_KEY), null);
  }
  assert.deepEqual((await createStorage(db, () => legacy).initialize()).data, JSON.parse(legacy));
});

test('legacy divergence blocks writes but cannot replace authoritative data or prevent export', async () => {
  const db = memoryStorage();
  let source = JSON.stringify(storedWork());
  const adapter = createStorage(db, () => source);
  await adapter.initialize();
  await adapter.update(doc => createClient(doc, 'Demo Studio B'));
  const before = await adapter.exportBackup();
  source = '{';
  await adapter.initialize();
  await assert.rejects(adapter.checkSource(), /Older Editlow/);
  await assert.rejects(adapter.update(doc => doc), /Older Editlow/);
  assert.equal(await adapter.exportBackup(), before);
  source = null;
  assert.equal((await adapter.initialize()).data.clients.length, 2);
});

test('missing database row cannot silently resurrect a legacy copy', async () => {
  const db = memoryStorage();
  db.setItem(STORAGE_KEY, null);
  await assert.rejects(createStorage(db, () => JSON.stringify(storedWork())).initialize(), /No saved/);
});

test('aborted save never notifies another tab', async () => {
  const db = memoryStorage();
  const messages = [];
  const adapter = createStorage(db, () => null, event => messages.push(event.revision));
  await adapter.initialize();
  await adapter.update(doc => createClient(doc, 'Demo Studio A'));
  db.setItem = () => { throw new Error('Quota'); };
  await assert.rejects(adapter.update(doc => createClient(doc, 'Demo Studio B')), /could not save/);
  assert.deepEqual(messages, [1]);
  assert.equal((await adapter.snapshot()).revision, 1);
});

async function conflict() {
  const db = memoryStorage();
  let legacy = JSON.stringify(storedWork());
  const storage = createStorage(db, () => legacy);
  await storage.initialize();
  await storage.update(doc => createClient(doc, 'Demo Studio B'));
  legacy = JSON.stringify(storedWork());
  await assert.rejects(storage.checkSource(), error => error.code === 'diverged');
  const review = { ...await storage.inspect(), legacy };
  return { db, storage, review, change: raw => { legacy = raw; } };
}

test('preservation archives both documents without rewriting main or merging records', async () => {
  const { storage, review, change } = await conflict();
  const id = await storage.preserve(review);
  const { row, archives, state } = await storage.inspect();
  assert.equal(archives.length, 1);
  assert.equal(archives[0].current, review.row.raw);
  assert.equal(archives[0].legacy, review.legacy);
  assert.equal(state.id, id);
  assert.deepEqual(row, review.row);
  await storage.checkSource();
  await storage.update(doc => createClient(doc, 'Demo Studio B'));
  change(review.row.legacy);
  await assert.rejects(storage.checkSource(), /Older Editlow/);
  assert.deepEqual((await storage.inspect()).archives, archives);
});

test('failed archive commit retains unresolved pause, originals and previous decision', async () => {
  const { db, storage, review } = await conflict();
  const before = await storage.inspect();
  db.beforeCommit = () => { throw new Error('Quota'); };
  await assert.rejects(storage.preserve(review), /Quota/);
  assert.deepEqual(await storage.inspect(), before);
  await assert.rejects(storage.update(doc => doc), /Older Editlow/);
});

test('two confirmations cannot commit the same reviewed snapshots twice', async () => {
  const { storage, review } = await conflict();
  const outcomes = await Promise.allSettled([storage.preserve(review), storage.preserve(review)]);
  assert.deepEqual(outcomes.map(item => item.status), ['fulfilled', 'rejected']);
  assert.equal((await storage.inspect()).archives.length, 1);
});

test('removing the legacy key cannot clear a pause or validate an outdated review', async () => {
  const { storage, review, change } = await conflict();
  change(null);
  await assert.rejects(storage.preserve(review), /changed/);
  await assert.rejects(storage.update(doc => doc), error => error.code === 'missing');
  assert.equal((await storage.inspect()).state.pending, review.legacy);
});

test('an old recovery page cannot accept newer IndexedDB records', async () => {
  const { storage, review, db } = await conflict();
  db.setItem(STORAGE_KEY, JSON.stringify(storedWork()));
  await assert.rejects(storage.preserve(review), /changed/);
  assert.equal((await storage.inspect()).archives.length, 0);
});

test('a late legacy change aborts before commit or reports a committed warning afterward', async () => {
  for (const trigger of [2, 3]) {
    const db = memoryStorage();
    await createStorage(db, () => null).initialize();
    let reads = 0;
    const notifications = [];
    const competing = JSON.stringify(storedWork());
    const storage = createStorage(db, () => ++reads >= trigger ? competing : null,
      result => notifications.push(result));
    const write = storage.update(doc => createClient(doc, 'Demo Studio B'));
    if (trigger === 2) {
      await assert.rejects(write, /Older Editlow/);
      assert.equal(notifications.length, 0);
      assert.equal((await storage.snapshot()).revision, 0);
    } else {
      await write;
      assert.equal(notifications[0].warning.code, 'diverged');
      assert.equal((await storage.snapshot()).revision, 1);
    }
    await assert.rejects(storage.update(doc => doc), /Older Editlow/);
  }
});

test('a transient legacy event keeps the copy and blocks saving after the key returns to baseline', async () => {
  const db = memoryStorage();
  const storage = createStorage(db, () => null);
  await storage.initialize();
  const observed = JSON.stringify(storedWork());
  await assert.rejects(storage.checkSource(observed), /Older Editlow/);
  await assert.rejects(storage.update(doc => doc), /Older Editlow/);
  assert.equal((await storage.inspect()).state.pending, observed);
});
