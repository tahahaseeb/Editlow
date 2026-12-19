import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import test from 'node:test';
import { describeDocument } from '../src/storage.mjs';

// This runner deliberately has no hosted mode and never accepts an admin key.
const url = 'http://127.0.0.1:54321';
const key = process.env.EDITLOW_LOCAL_PUBLISHABLE_KEY;
const enabled = process.env.EDITLOW_RUN_DISPOSABLE_LOCAL === '1';
const injectFailure = process.env.EDITLOW_LOCAL_IMPORT_FAILURE_FIXTURE === '1';
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const resources = ['profiles', 'clients', 'videos', 'revision_notes'];

function isPublicKey(value) {
  if (value?.startsWith('sb_publishable_')) return true;
  try {
    const parts = value?.split('.') ?? [];
    return parts.length === 3 && JSON.parse(Buffer.from(parts[1], 'base64url')).role === 'anon';
  } catch {
    return false;
  }
}

async function request(path, { token, schema = 'editlow_api', method = 'GET', body } = {}) {
  const headers = { apikey: key, accept: 'application/json' };
  if (token) headers.authorization = `Bearer ${token}`;
  if (path.startsWith('/rest/v1/')) {
    headers[method === 'GET' ? 'Accept-Profile' : 'Content-Profile'] = schema;
    if (method !== 'GET') headers['Accept-Profile'] = schema;
  }
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(url + path, {
    method, headers, redirect: 'error', signal: AbortSignal.timeout(10000),
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let data;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  return { status: response.status, ok: response.ok, data };
}

function outcome(response) {
  const code = response.data?.code ?? response.data?.error_code ?? 'none';
  return `HTTP ${response.status}, code ${String(code).slice(0, 32)}`;
}

function denied(response, expected = [401, 403, 404, 405, 406]) {
  assert.ok(!response.ok && expected.includes(response.status), outcome(response));
}

async function rpc(name, token, body = {}, schema) {
  return request(`/rest/v1/rpc/${name}`, { token, body, schema, method: 'POST' });
}

async function execute(name, token, body) {
  const response = await rpc(name, token, body);
  assert.ok(response.ok, `${name}: ${outcome(response)}`);
  return response.data;
}

async function rows(resource, token, filter = '') {
  const response = await request(`/rest/v1/${resource}?select=*${filter}`, { token });
  assert.ok(response.ok, `${resource}: ${outcome(response)}`);
  assert.ok(Array.isArray(response.data), `${resource}: expected array`);
  return response.data;
}

async function signUp() {
  const credentials = { email: `editlow-${randomUUID()}@example.com`, password: `Test!${randomUUID()}` };
  const response = await request('/auth/v1/signup', {
    method: 'POST', body: credentials,
  });
  assert.ok(response.ok, `synthetic signup: ${outcome(response)}`);
  assert.ok(response.data?.access_token, 'Local fixture signup must issue a session. Check disposable email-confirmation settings.');
  assert.ok(uuid.test(response.data.user?.id));
  return { token: response.data.access_token, id: response.data.user.id, credentials };
}

async function newSession(user) {
  const response = await request('/auth/v1/token?grant_type=password', { method: 'POST', body: user.credentials });
  assert.ok(response.ok, `new synthetic Auth session: ${outcome(response)}`);
  assert.ok(typeof response.data?.access_token === 'string', 'Expected a second access token');
  assert.equal(response.data.user.id, user.id);
  return response.data.access_token;
}

async function createWorkspace(user, label) {
  const { token, id } = user;
  assert.equal(await execute('ensure_profile', token), id);
  await execute('set_display_name', token, { p_display_name: label });
  assert.equal(await execute('ensure_profile', token), id);
  const client = await execute('create_client', token, { p_name: `${label} client` });
  const video = await execute('create_video', token, { p_client_id: client, p_title: `${label} video`, p_deadline: null });
  const note = await execute('append_revision_note', token, { p_video_id: video, p_body: `${label} note` });
  for (const id of [client, video, note]) assert.ok(uuid.test(id));
  return { client, video, note };
}

test('Core Editlow API against disposable local Supabase', { skip: !enabled && 'Set EDITLOW_RUN_DISPOSABLE_LOCAL=1 only on a new, unlinked local stack.' }, async t => {
  assert.ok(isPublicKey(key), 'Supply the local publishable key or the legacy local anon key only.');
  const a = await signUp();
  const b = await signUp();
  assert.notEqual(a.id, b.id);
  const one = await createWorkspace(a, 'Test A');
  const two = await createWorkspace(b, 'Test B');

  await t.test('A01 anonymous reads and all write RPCs are denied', async () => {
    for (const name of resources) denied(await request(`/rest/v1/${name}?select=*`));
    for (const [name, body] of [
      ['ensure_profile', {}], ['set_display_name', { p_display_name: 'Anonymous' }],
      ['create_client', { p_name: 'Anonymous' }], ['rename_client', { p_id: one.client, p_expected_version: '1', p_name: 'Anonymous' }],
      ['create_video', { p_client_id: one.client, p_title: 'Anonymous', p_deadline: null }],
      ['edit_video', { p_id: one.video, p_expected_version: '1', p_title: 'Anonymous', p_status: 'Pending', p_deadline: null }],
      ['append_revision_note', { p_video_id: one.video, p_body: 'Anonymous' }],
      ['confirm_workspace_import_v1', confirmationBody(a, randomUUID(), JSON.stringify(snapshot()))],
      ['import_workspace_v1', { p_request_id: randomUUID(), p_payload: JSON.stringify(snapshot()) }],
    ]) denied(await rpc(name, undefined, body));
  });

  await t.test('A02 own rows appear and guessed foreign IDs return no rows in both directions', async () => {
    for (const [user, other, own, foreign] of [[a, b, one, two], [b, a, two, one]]) {
      assert.deepEqual((await rows('profiles', user.token)).map(row => row.user_id), [user.id]);
      assert.equal((await rows('profiles', user.token))[0].display_name, user === a ? 'Test A' : 'Test B');
      assert.deepEqual(await rows('profiles', user.token, `&user_id=eq.${other.id}`), []);
      for (const [table, field] of [['clients', 'client'], ['videos', 'video'], ['revision_notes', 'note']]) {
        assert.deepEqual((await rows(table, user.token)).map(row => row.id), [own[field]]);
        assert.deepEqual(await rows(table, user.token, `&id=eq.${foreign[field]}`), []);
      }
    }
  });

  await t.test('A03 cross-user foreign keys reject new videos and notes', async () => {
    for (const [user, foreign] of [[a, two], [b, one]]) {
      const video = await rpc('create_video', user.token, { p_client_id: foreign.client, p_title: 'Foreign test', p_deadline: null });
      const note = await rpc('append_revision_note', user.token, { p_video_id: foreign.video, p_body: 'Foreign test' });
      for (const response of [video, note]) {
        denied(response, [409]);
        assert.equal(response.data?.code, '23503', outcome(response));
      }
    }
  });

  await t.test('A04 foreign updates do not succeed and a stale own edit cannot overwrite the winner', async () => {
    assert.equal(await execute('rename_client', a.token, { p_id: two.client, p_expected_version: '1', p_name: 'Foreign edit' }), null);
    const body = { p_id: one.video, p_expected_version: '1', p_title: 'Race winner', p_status: 'Editing', p_deadline: null };
    assert.equal(await execute('edit_video', b.token, body), null);
    const results = await Promise.all([execute('edit_video', a.token, body), execute('edit_video', a.token, body)]);
    assert.equal(results.filter(value => value === '2').length, 1);
    assert.equal(results.filter(value => value === null).length, 1);
    assert.equal(await execute('edit_video', a.token, { ...body, p_title: 'Stale edit' }), null);
    assert.equal((await rows('videos', a.token))[0].title, 'Race winner');
    assert.equal((await rows('videos', a.token))[0].row_version, '2');
    assert.equal((await rows('clients', b.token))[0].name, 'Test B client');
    denied(await rpc('edit_video', a.token, { ...body, p_expected_version: '2', p_status: 'Invalid' }), [400, 422]);
    assert.equal((await rows('videos', a.token))[0].row_version, '2');
  });

  await t.test('A05 spoofed owner and protected fields are rejected', async () => {
    denied(await rpc('create_client', a.token, { p_name: 'Spoofed', p_owner_id: b.id }));
    denied(await rpc('ensure_profile', a.token, { p_user_id: b.id }));
    denied(await rpc('append_revision_note', a.token, { p_video_id: one.video, p_body: 'Spoofed', p_authored_at: '2020-01-01T00:00:00Z' }));
  });

  await t.test('A06 private tables and unapproved routines have no HTTP route', async () => {
    for (const name of [...resources, 'import_confirmations', 'import_receipts']) {
      denied(await request(`/rest/v1/${name}?select=*`, { token: a.token, schema: 'editlow_private' }));
      denied(await request(`/rest/v1/${name}`, { token: a.token, schema: 'editlow_private', method: 'POST', body: { owner_id: b.id } }));
    }
    for (const name of ['lock_own_workspace', 'advance_row_version', 'validate_import_v1', 'check_import_replay']) {
      denied(await rpc(name, a.token));
      denied(await rpc(name, a.token, {}, 'editlow_private'));
    }
  });

  await t.test('A07 views reject write verbs and the draft exposes no self-admin operation', async () => {
    for (const [name, filter, body] of [
      ['profiles', `user_id=eq.${a.id}`, { display_name: 'Denied change' }],
      ['clients', `id=eq.${one.client}`, { name: 'Denied change' }],
      ['videos', `id=eq.${one.video}`, { title: 'Denied change' }],
      ['revision_notes', `id=eq.${one.note}`, { body: 'Denied change' }],
    ]) {
      for (const method of ['POST', 'PATCH', 'DELETE']) {
        const path = `/rest/v1/${name}${method === 'POST' ? '' : `?${filter}`}`;
        denied(await request(path, { token: a.token, method, body: method === 'DELETE' ? undefined : body }));
      }
    }
    denied(await rpc('set_display_name', a.token, { p_display_name: 'Test A', p_role: 'admin' }));
    denied(await rpc('grant_admin', a.token, { p_user_id: a.id }));
    denied(await request('/rest/v1/admin_roles?select=*', { token: a.token }));
    assert.deepEqual((await rows('clients', a.token)).map(row => row.id), [one.client]);
    assert.deepEqual((await rows('videos', a.token)).map(row => row.id), [one.video]);
    assert.deepEqual((await rows('revision_notes', a.token)).map(row => row.id), [one.note]);
    assert.deepEqual((await rows('clients', b.token)).map(row => row.id), [two.client]);
    assert.deepEqual((await rows('videos', b.token)).map(row => row.id), [two.video]);
    assert.deepEqual((await rows('revision_notes', b.token)).map(row => row.id), [two.note]);
  });
});

const failureNote = 'Editlow staging fail after parents';

function snapshot() {
  return {
    schemaVersion: 1,
    clients: [{ id: 'Case ID', name: 'Synthetic client' }, { id: 'case ID', name: 'Synthetic client' }],
    videos: [{ id: 'Legacy video', clientId: 'case ID', title: 'Synthetic video', status: 'Revision', deadline: '2028-02-29',
      revisionNotes: [{ id: 'Legacy note', text: 'Synthetic note', createdAt: '2026-01-02T03:04:05.012Z' }] }],
  };
}

function confirmationBody(user, id, payload) {
  return {
    p_request_id: id, p_payload: payload, p_confirmed: true, p_reviewed_user_id: user.id,
    p_reviewed_sha256: createHash('sha256').update(payload, 'utf8').digest('hex'),
  };
}

function invalidSnapshots() {
  const duplicateNote = snapshot();
  duplicateNote.videos.push({ ...duplicateNote.videos[0], id: 'Other legacy video' });
  return [
    '{"schemaVersion":1,"schemaVersion":1,"clients":[],"videos":[]}',
    JSON.stringify(snapshot()).replace('"title":"Synthetic video"', '"title":"First","title":"Synthetic video"'),
    JSON.stringify(duplicateNote),
    JSON.stringify(snapshot()).replace('"clientId":"case ID"', '"clientId":"unknown"'),
    JSON.stringify(snapshot()).replace('2028-02-29', '2026-02-29'),
    JSON.stringify(snapshot()).replace('03:04:05.012Z', '24:04:05.012Z'),
    JSON.stringify(snapshot()).replace('"status":"Revision"', '"status":"Unknown"'),
    JSON.stringify(snapshot()).replace('"deadline":"2028-02-29",', ''),
    JSON.stringify({ ...snapshot(), schemaVersion: 2 }),
    JSON.stringify({ ...snapshot(), owner_id: randomUUID() }),
    JSON.stringify(snapshot()).replace('Synthetic note', '\\u0000'),
    JSON.stringify({ ...snapshot(), clients: [] }),
    JSON.stringify(snapshot()).padEnd(2097153, ' '),
  ];
}

test('Offline import fixture matches the current Editlow backup format', () => {
  const payload = JSON.stringify(snapshot());
  assert.equal(describeDocument(payload).valid, true);
  const [a, b] = JSON.parse(payload).clients;
  assert.notEqual(a.id, b.id);
  assert.equal(a.id.toLowerCase(), b.id.toLowerCase());
});

test('Offline confirmation binds the exact UTF-8 bytes, including Unicode and formatting', () => {
  const user = { id: randomUUID() };
  const payload = JSON.stringify(snapshot()).replace('Synthetic note', 'Synthetic café 🎬');
  const confirmation = confirmationBody(user, randomUUID(), payload);
  assert.equal(confirmation.p_payload, payload);
  assert.equal(confirmation.p_reviewed_user_id, user.id);
  assert.equal(confirmation.p_confirmed, true);
  assert.match(confirmation.p_reviewed_sha256, /^[a-f0-9]{64}$/);
  assert.notEqual(confirmation.p_reviewed_sha256, confirmationBody(user, confirmation.p_request_id, `${payload}\n`).p_reviewed_sha256);
});

async function emptyWorkspace() {
  const user = await signUp();
  assert.equal(await execute('ensure_profile', user.token), user.id);
  return user;
}

async function confirm(user, requestId, payload) {
  const result = await execute('confirm_workspace_import_v1', user.token, confirmationBody(user, requestId, payload));
  assert.equal(result?.status, 'confirmed');
  assert.equal(result?.request_id, requestId);
}

function importFile(user, requestId, payload) {
  return rpc('import_workspace_v1', user.token, { p_request_id: requestId, p_payload: payload });
}

async function assertWorkspace(user, expectedCounts) {
  const actual = await Promise.all(['clients', 'videos', 'revision_notes'].map(resource => rows(resource, user.token)));
  assert.deepEqual(actual.map(result => result.length), expectedCounts);
  return actual;
}

test('Import API against disposable local Supabase', { skip: !enabled && 'Disposable local Supabase is required.' }, async t => {
  assert.ok(isPublicKey(key), 'Supply the local publishable key or legacy local anon key only.');
  const payload = JSON.stringify(snapshot());
  const a = await emptyWorkspace();
  const b = await emptyWorkspace();

  await t.test('I01 requires explicit account, exact payload, and same-session confirmation', async () => {
    const id = randomUUID();
    denied(await importFile(a, id, payload), [403]);
    const consent = confirmationBody(a, id, payload);
    denied(await rpc('confirm_workspace_import_v1', a.token, { ...consent, p_confirmed: false }), [403]);
    denied(await rpc('confirm_workspace_import_v1', a.token, { ...consent, p_reviewed_user_id: b.id }), [403]);
    denied(await rpc('confirm_workspace_import_v1', a.token, { ...consent, p_payload: `${payload}\n` }), [400]);
    await confirm(a, id, payload);
    denied(await importFile(b, id, payload), [403]);
    denied(await importFile({ token: await newSession(a) }, id, payload), [403]);
    denied(await importFile(a, id, `${payload}\n`), [409]);
    await assertWorkspace(a, [0, 0, 0]);
    await assertWorkspace(b, [0, 0, 0]);
  });

  await t.test('I02 completes once, preserves note metadata and returns an owner-only receipt', async () => {
    const id = randomUUID();
    await confirm(a, id, payload);
    const first = await importFile(a, id, payload);
    assert.ok(first.ok, outcome(first));
    assert.equal(first.data.status, 'imported');
    assert.deepEqual([first.data.clients, first.data.videos, first.data.notes], [2, 1, 1]);
    const [clients, videos, notes] = await assertWorkspace(a, [2, 1, 1]);
    assert.equal(videos[0].status, 'Revision');
    assert.equal(videos[0].deadline, '2028-02-29');
    assert.ok(clients.some(client => client.id === videos[0].client_id));
    assert.equal(notes[0].video_id, videos[0].id);
    assert.equal(notes[0].body, 'Synthetic note');
    assert.equal(new Date(notes[0].authored_at).toISOString(), '2026-01-02T03:04:05.012Z');
    assert.ok(Date.parse(notes[0].recorded_at) > Date.parse(notes[0].authored_at));
    for (const retryId of [id, randomUUID()]) {
      const retry = await importFile(a, retryId, payload);
      assert.ok(retry.ok, outcome(retry));
      assert.deepEqual(retry.data, { ...first.data, status: 'already_imported' });
    }
    const afterSignin = await importFile({ token: await newSession(a) }, id, payload);
    assert.deepEqual(afterSignin.data, { ...first.data, status: 'already_imported' });
    denied(await importFile(b, id, payload), [403]);
    denied(await importFile(a, id, payload.replace('Synthetic note', 'Changed note')), [409]);
    await assertWorkspace(a, [2, 1, 1]);
  });

  await t.test('I03 malformed, oversized and incompatible snapshots produce no writes', async () => {
    for (const malformed of invalidSnapshots()) {
      const result = await rpc('confirm_workspace_import_v1', b.token, confirmationBody(b, randomUUID(), malformed));
      denied(result, [400, 413, 422]);
    }
    await assertWorkspace(b, [0, 0, 0]);
  });

  await t.test('I04 an ordinary write between confirmation and commit prevents import', async () => {
    const id = randomUUID();
    await confirm(b, id, payload);
    await execute('create_client', b.token, { p_name: 'Created before commit' });
    denied(await importFile(b, id, payload), [409]);
    const [clients] = await assertWorkspace(b, [1, 0, 0]);
    assert.equal(clients[0].name, 'Created before commit');
  });

  await t.test('I06 simultaneous identical and different imports produce one committed receipt', async () => {
    for (const rightPayload of [payload, payload.replace('Synthetic note', 'Competing note')]) {
      const user = await emptyWorkspace();
      const left = randomUUID();
      const right = randomUUID();
      await confirm(user, left, payload);
      await confirm(user, right, rightPayload);
      const results = await Promise.all([importFile(user, left, payload), importFile(user, right, rightPayload)]);
      assert.equal(results.filter(result => result.ok && result.data.status === 'imported').length, 1);
      if (rightPayload === payload) assert.equal(results.filter(result => result.ok && result.data.status === 'already_imported').length, 1);
      else denied(results.find(result => !result.ok) ?? results[0], [409]);
      await assertWorkspace(user, [2, 1, 1]);
    }
  });

  await t.test('I07 an import racing an ordinary create preserves the winner and any later valid write', async () => {
    const user = await emptyWorkspace();
    const id = randomUUID();
    await confirm(user, id, payload);
    const [result, clientId] = await Promise.all([
      importFile(user, id, payload), execute('create_client', user.token, { p_name: 'Racing ordinary create' }),
    ]);
    if (result.ok) assert.equal(result.data.status, 'imported');
    else denied(result, [409]);
    const [clients] = await assertWorkspace(user, result.ok ? [3, 1, 1] : [1, 0, 0]);
    assert.ok(clients.some(client => client.id === clientId));
  });

  await t.test('I05 a database fault after parent inserts rolls back all workspace rows and the receipt', {
    skip: !injectFailure && 'Install the optional disposable failure trigger from the plan first.',
  }, async () => {
    const user = await emptyWorkspace();
    const bad = payload.replace('Synthetic note', failureNote);
    const rejectedId = randomUUID();
    await confirm(user, rejectedId, bad);
    for (let retry = 0; retry < 2; retry++) {
      const failed = await importFile(user, rejectedId, bad);
      denied(failed, [400, 422]);
      assert.equal(failed.data?.code, '23514', outcome(failed));
      await assertWorkspace(user, [0, 0, 0]);
    }
    const goodId = randomUUID();
    await confirm(user, goodId, payload);
    const success = await importFile(user, goodId, payload);
    assert.ok(success.ok, outcome(success));
    assert.equal(success.data.status, 'imported');
    await assertWorkspace(user, [2, 1, 1]);
  });
});
