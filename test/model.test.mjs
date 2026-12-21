import test from 'node:test';
import assert from 'node:assert/strict';
import { revisionActivity, recentActivity, searchWorkspace, EditConflict, renameIfCurrent, editIfCurrent, deadlineList, dashboardAttention, dashboardCounts, addRevisionNote, newestNotes, createClient, renameClient, createVideo, editVideo, videosForClient, videoWorkspaceRows } from '../src/model.mjs';
import { createStorage } from '../src/storage.mjs';

import { memoryStorage } from '../test-support/database.mjs';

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

test('created and renamed clients survive storage adapter reloads', async () => {
  const storage = memoryStorage();
  const first = createStorage(storage, () => null);
  const data = createClient((await first.initialize()).data, 'Demo Studio A');
  await first.update(() => data);
  const second = createStorage(storage, () => null);
  const loaded = (await second.snapshot()).data;
  assert.deepEqual(loaded, data);
  const { id } = data.clients[0];
  await second.update(current => renameClient(current, id, 'Demo Studio B'));
  assert.deepEqual((await createStorage(storage, () => null).snapshot()).data.clients, [{ id, name: 'Demo Studio B' }]);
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

test('a new video survives reload with its ID, client and deadline', async () => {
  const storage = memoryStorage();
  const data = createClient(emptyData(), 'Demo Studio A');
  const created = createVideo(data, data.clients[0].id, 'Sample Cut 1', '2028-02-29');
  const adapter = createStorage(storage, () => null);
  await adapter.initialize();
  await adapter.update(() => created);
  const loaded = (await createStorage(storage, () => null).snapshot()).data;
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

test('edited video survives storage reload without duplication', async () => {
  const storage = memoryStorage();
  const adapter = createStorage(storage, () => null);
  const data = videoData();
  await adapter.initialize();
  await adapter.update(() => data);
  const [first, second] = data.videos;
  const fields = { title: 'Sample Cut 4', status: 'Revision', deadline: '2028-02-29' };
  await adapter.update(current => editVideo(current, first.id, fields));
  assert.deepEqual((await createStorage(storage, () => null).snapshot()).data.videos, [{ ...first, ...fields }, second]);
});

const noteTime = new Date('2026-12-12T10:00:00+05:30');

test('revision notes reject blank feedback and missing videos without mutation', () => {
  const data = videoData();
  const [video] = data.videos;
  for (const text of [undefined, null, '', '   \n\t']) {
    assert.throws(() => addRevisionNote(data, video.id, text, noteTime), /Enter a revision note/);
  }
  assert.throws(() => addRevisionNote(data, 'missing', 'Trim the intro.', noteTime), /Video not found/);
  assert.deepEqual(video.revisionNotes, []);
});

test('revision notes trim text, record UTC and preserve video fields and isolation', () => {
  const data = videoData();
  const [video, other] = data.videos;
  const next = addRevisionNote(data, video.id, '  Trim the sample intro by two seconds.  ', noteTime);
  const [note] = next.videos[0].revisionNotes;
  assert.match(note.id, /\S/);
  assert.equal(note.text, 'Trim the sample intro by two seconds.');
  assert.equal(note.createdAt, '2026-12-12T04:30:00.000Z');
  assert.deepEqual(video.revisionNotes, []);
  assert.deepEqual(next.videos, [{ ...video, revisionNotes: [note] }, other]);
});

test('three distinct note IDs sort newest first without changing stored order', () => {
  let data = videoData();
  const { id } = data.videos[0];
  for (const seconds of [2, 1, 3]) {
    data = addRevisionNote(data, id, 'Trim the intro.', new Date(seconds * 1000));
  }
  const notes = data.videos[0].revisionNotes;
  const original = structuredClone(notes);
  assert.equal(new Set(notes.map(note => note.id)).size, 3);
  assert.deepEqual(newestNotes(notes), [original[2], original[0], original[1]]);
  assert.deepEqual(notes, original);
});

test('editing a video preserves revision text, timestamp and ID', () => {
  const data = videoData();
  const { id } = data.videos[0];
  const noted = addRevisionNote(data, id, 'Trim the intro.', noteTime);
  const expected = structuredClone(noted.videos[0].revisionNotes);
  const edited = editVideo(noted, id, { title: 'Sample Cut 3', status: 'Done', deadline: null });
  assert.deepEqual(edited.videos[0].revisionNotes, expected);
});

test('an empty dashboard includes all four statuses and a zero total', () => {
  assert.deepEqual(dashboardCounts(emptyData()), {
    Pending: 0, Editing: 0, Revision: 0, Done: 0, 'Total videos': 0,
  });
  assert.deepEqual(dashboardAttention(emptyData(), '2027-01-01'), { overdue: [], upcoming: [], revisions: [] });
});

test('new videos across clients contribute to Pending and total', () => {
  const data = videoData();
  assert.deepEqual(dashboardCounts(data), {
    Pending: 2, Editing: 0, Revision: 0, Done: 0, 'Total videos': 2,
  });
});

test('dashboard counts follow status changes without modifying video records', () => {
  let data = videoData();
  data = createVideo(data, data.clients[1].id, 'Sample Cut 3');
  data = createVideo(data, data.clients[1].id, 'Sample Cut 4');
  for (const [index, status] of ['Pending', 'Editing', 'Revision', 'Done'].entries()) {
    const video = data.videos[index];
    data = editVideo(data, video.id, { ...video, status });
  }
  const original = structuredClone(data);
  assert.deepEqual(dashboardCounts(data), {
    Pending: 1, Editing: 1, Revision: 1, Done: 1, 'Total videos': 4,
  });
  assert.deepEqual(data, original);
  const [first] = data.videos;
  const edited = editVideo(data, first.id, { ...first, status: 'Editing' });
  assert.deepEqual(dashboardCounts(edited), {
    Pending: 0, Editing: 2, Revision: 1, Done: 1, 'Total videos': 4,
  });
});

test('invalid stored statuses do not produce misleading counts', () => {
  const data = videoData();
  data.videos[0].status = 'Unknown';
  assert.throws(() => dashboardCounts(data), /Invalid video status/);
});

function deadlineData() {
  const data = videoData();
  const [a, b] = data.clients;
  return createVideo(createVideo(data, a.id, 'Sample Cut 3'), b.id, 'Sample Cut 4');
}

test('deadlines exclude Done and undated videos and show the earliest open deadline first', () => {
  const data = deadlineData();
  const [tomorrow, yesterday, undated, done] = data.videos;
  tomorrow.deadline = '2027-01-02';
  Object.assign(yesterday, { status: 'Editing', deadline: '2026-12-31' });
  undated.status = 'Revision';
  Object.assign(done, { status: 'Done', deadline: '2026-12-30' });
  const original = structuredClone(data);
  const entries = deadlineList(data, '2027-01-01');
  assert.deepEqual(entries.map(item => item.id), [yesterday.id, tomorrow.id]);
  assert.deepEqual(entries.map(item => item.clientName), ['Demo Studio B', 'Demo Studio A']);
  assert.deepEqual(entries.map(item => item.overdue), [true, false]);
  const attention = dashboardAttention(data, '2027-01-01');
  assert.deepEqual(attention.overdue, [entries[0]]);
  assert.deepEqual(attention.upcoming, [entries[1]]);
  assert.deepEqual(attention.revisions, [{ ...undated, clientName: 'Demo Studio A' }]);
  assert.deepEqual(data, original);
});

test('deadlines preserve ties and mark only dates before local today overdue', () => {
  const data = deadlineData();
  const [a, b, c, d] = data.videos;
  a.deadline = '2028-03-01';
  b.deadline = '2028-02-29';
  Object.assign(c, { status: 'Revision', deadline: '2028-02-29' });
  d.deadline = '2028-02-28';
  const entries = deadlineList(data, '2028-02-29');
  assert.deepEqual(entries.map(item => item.id), [d.id, b.id, c.id, a.id]);
  assert.deepEqual(entries.map(item => item.overdue), [true, false, false, false]);
  const attention = dashboardAttention(data, '2028-02-29');
  assert.deepEqual(attention.overdue.map(video => video.id), [d.id]);
  assert.deepEqual(attention.upcoming.map(video => video.id), [b.id, c.id, a.id]);

  const workspace = { clients: [{ id: 'one', name: 'Demo Studio' }, { id: 'two', name: 'Demo Studio' }], videos: [
    { ...a, clientId: 'one', title: 'Same Cut', status: 'Revision', deadline: '2028-02-29' },
    { ...b, clientId: 'one', title: 'Same Cut', status: 'Revision', deadline: '2028-02-29' },
    { ...c, clientId: 'two', title: 'Same Cut', status: 'Revision', deadline: null },
    { ...d, clientId: 'one', title: 'A completed cut', status: 'Done' },
    { ...a, id: 'upcoming', clientId: 'two', title: 'Upcoming Cut', deadline: '2028-03-02' },
    { ...a, id: 'overdue', clientId: 'two', title: 'Overdue Cut', deadline: '2028-02-28' },
  ] };
  const unchanged = structuredClone(workspace);
  const all = videoWorkspaceRows(workspace, {}, '2028-02-29');
  assert.deepEqual(all.map(row => [row.id, row.urgency]),
    [['overdue', 'Overdue'], [a.id, 'Today'], [b.id, 'Today'], ['upcoming', ''], [c.id, ''], [d.id, '']]);
  const nextDay = videoWorkspaceRows(workspace, {}, '2028-03-01');
  assert.deepEqual(nextDay.map(row => [row.id, row.urgency]),
    [['overdue', 'Overdue'], [a.id, 'Overdue'], [b.id, 'Overdue'], ['upcoming', ''], [c.id, ''], [d.id, '']]);
  assert.deepEqual(videoWorkspaceRows(workspace, {sort:'deadline'}, '2028-02-29').map(row => row.id),
    [d.id, 'overdue', a.id, b.id, 'upcoming', c.id]);
  const filtered = videoWorkspaceRows(workspace,
    { clientId: 'one', status: 'Revision', query: '  same CUT ', sort: 'title' }, '2028-03-01');
  assert.deepEqual(filtered.map(row => [row.id, row.urgency, row.clientName, row.noteCount]),
    [[a.id, 'Overdue', 'Demo Studio', 0], [b.id, 'Overdue', 'Demo Studio', 0]]);
  assert.deepEqual(videoWorkspaceRows(workspace, { clientId: 'two', status: 'Done' }, '2028-02-29'), []);
  assert.deepEqual(workspace, unchanged);
});

test('the same saved deadline becomes overdue when the local calendar advances', () => {
  const data = deadlineData();
  data.videos[0].deadline = '2027-12-31';
  assert.equal(deadlineList(data, '2027-12-31')[0].overdue, false);
  assert.equal(deadlineList(data, '2028-01-01')[0].overdue, true);
  assert.equal(deadlineList(data, '2027-12-31')[0].overdue, false);
});

test('deadline list is empty without videos or after clearing and completing dated work', () => {
  const today = '2027-01-01';
  assert.deepEqual(deadlineList(emptyData(), today), []);
  let data = videoData();
  assert.deepEqual(deadlineList(data, today), []);
  const [a, b] = data.videos;
  a.deadline = b.deadline = today;
  data = editVideo(data, a.id, { ...a, deadline: null });
  data = editVideo(data, b.id, { ...b, status: 'Done' });
  assert.deepEqual(deadlineList(data, today), []);
});

test('deadline list rejects impossible stored calendar dates', () => {
  const data = videoData();
  data.videos[0].deadline = '2027-02-29';
  assert.throws(() => deadlineList(data, '2027-03-01'), /valid deadline/);
});

test('ambiguous IDs never select a client or video for an update', () => {
  const data = videoData();
  const clientId = data.clients[0].id;
  const id = data.videos[0].id;
  data.clients[1].id = clientId;
  data.videos[1].id = id;
  const original = structuredClone(data);
  assert.throws(() => renameClient(data, clientId, 'Demo Studio B'), /Duplicate/);
  assert.throws(() => editVideo(data, id, data.videos[1]), /Duplicate/);
  assert.throws(() => addRevisionNote(data, id, 'Trim the intro.', noteTime), /Duplicate/);
  assert.deepEqual(data, original);
});

test('stale client rename reports the latest name without modifying either record', () => {
  const data = videoData();
  const original = data.clients[0];
  const latest = renameClient(data, original.id, 'Demo Studio B');
  assert.throws(() => renameIfCurrent(latest, original, 'Demo Studio A'),
    error => error instanceof EditConflict && error.latest === latest.clients[0]);
  assert.equal(original.name, 'Demo Studio A');
  assert.equal(latest.clients[0].name, 'Demo Studio B');
});

for (const [field, value] of Object.entries({ title: 'Sample Cut 3', status: 'Done', deadline: '2028-02-29' })) {
  test('reject stale video ' + field + ' without overwriting the latest version', () => {
    const data = videoData();
    const original = data.videos[0];
    const latest = editVideo(data, original.id, { ...original, [field]: value });
    const before = structuredClone(latest);
    assert.throws(() => editIfCurrent(latest, original, original), EditConflict);
    assert.deepEqual(latest, before);
  });
}

test('missing records and changed video relationships cannot be edited', () => {
  const data = videoData();
  const original = data.videos[0];
  assert.throws(() => renameIfCurrent(emptyData(), data.clients[0], 'Demo Studio B'), /no longer/);
  assert.throws(() => editIfCurrent(emptyData(), original, original), /no longer/);
  const moved = structuredClone(data);
  moved.videos[0].clientId = data.clients[1].id;
  assert.throws(() => editIfCurrent(moved, original, original), /no longer/);
});

test('other records and appended feedback do not invalidate an edit', () => {
  const data = videoData();
  const original = data.videos[0];
  const latest = renameIfCurrent(data, data.clients[1], 'Demo Studio A');
  const withNote = addRevisionNote(latest, original.id, 'Trim intro', noteTime);
  const edited = editIfCurrent(withNote, original, { ...original, status: 'Done' });
  assert.deepEqual(edited.videos[0], { ...withNote.videos[0], status: 'Done' });
  assert.deepEqual(edited.clients, latest.clients);
});

test('workspace search trims queries, matches names and titles, and keeps each client association', () => {
  let data = createClient(createClient(emptyData(), 'Demo Studio A'), 'Demo Studio B');
  const [first, second] = data.clients;
  data = createVideo(createVideo(data, first.id, 'Sample Cut 1'), second.id, 'Sample Cut 1');
  assert.deepEqual(searchWorkspace(data, ' CUT 1 '), data.videos.map((video, index) => ({
    name: video.title, videoId: video.id, clientId: video.clientId, clientName: data.clients[index].name,
  })));
  assert.deepEqual(searchWorkspace(data, 'studio b'), [{ name: second.name, clientId: second.id }]);
  assert.equal(searchWorkspace(data, '').length, 4);
  assert.equal(searchWorkspace(data, '', true).length, 2);
  assert.deepEqual(searchWorkspace(data, 'cut', true), []);
  assert.deepEqual(searchWorkspace(emptyData(), ''), []);
});

test('recent activity includes only the four newest saved notes across videos, without changing history', () => {
  let data = createClient(emptyData(), 'Demo Studio A');
  const clientId = data.clients[0].id;
  data = createVideo(createVideo(data, clientId, 'Sample Cut 1'), clientId, 'Sample Cut 2');
  assert.deepEqual(recentActivity(data), []);
  for (const n of [1, 4, 2, 5, 3]) {
    data = addRevisionNote(data, data.videos[n % 2].id, 'Note ' + n, new Date(1000 * n));
  }
  const before = structuredClone(data);
  assert.deepEqual(recentActivity(data), [5, 4, 3, 2].map(n => ({
    text: 'Note ' + n, createdAt: new Date(1000 * n).toISOString(),
    videoId: data.videos[n % 2].id, title: data.videos[n % 2].title, clientId,
  })));
  assert.deepEqual(data, before);
});

test('productivity counts distinct local days, excludes future and out-of-range notes', () => {
  const today = new Date(2026, 0, 3, 12);
  const note = (date, hour) => ({ createdAt: new Date(2026, 0, date, hour).toISOString() });
  const data = { videos: [
    { revisionNotes: [note(-4, 23), note(-3, 0), note(2, 23)] },
    { revisionNotes: [note(2, 9), note(3, 0), note(3, 17), note(4, 0)] },
  ] };
  const week = revisionActivity(data, today, 7);
  assert.equal(week.buckets[0].start, '2025-12-28');
  assert.equal(week.buckets.at(-1).end, '2026-01-03');
  assert.deepEqual(week.buckets.map(item => item.percent), [100, 0, 0, 0, 0, 100, 100]);
  assert.equal(week.percent, 43);
  assert.equal(revisionActivity(data, today, 30).percent, 13);
  assert.equal(revisionActivity(data, today, 90).percent, 4);
});

test('empty productivity and date ranges use exactly seven consecutive groups', () => {
  const today = new Date(2024, 2, 1);
  for (const days of [7, 30, 90]) {
    const { percent, buckets } = revisionActivity(emptyData(), today, days);
    assert.equal(percent, 0);
    assert.equal(buckets.length, 7);
    let next = Date.UTC(2024, 2, 2 - days);
    for (const bucket of buckets) {
      assert.equal(bucket.percent, 0);
      assert.equal(Date.parse(bucket.start), next);
      next = Date.parse(bucket.end) + 86400000;
    }
    assert.equal(next, Date.UTC(2024, 2, 2));
  }
  assert.throws(() => revisionActivity(emptyData(), today, 14), /Unsupported/);
});
