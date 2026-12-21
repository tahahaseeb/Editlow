import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { backendEndpointSnapshot, collectRealtimeEvidence, gatewayCheck, gatewayFailureId, recreateReplacementGateway,
  verifyRecreation, verifyReplacementApi, verifyReplacementGateway } from './gateway.mjs';
import { verifyStartedStack } from './kong-runtime.mjs';
import { policyInventorySql, verifyPolicyInventory } from './policies.mjs';
import { databaseImageId, verifyRoleCatalog } from './roles.mjs';
import { runRequiredNodeTests, stagingRunner } from './test-gate.mjs';

const api = 'http://127.0.0.1:54321';
const project = process.env.EDITLOW_STAGE_PROJECT;
const failureRequest = '51ed2d9a-dd69-4df0-b9ff-26fd2af588d1';
const names = ['profiles', 'clients', 'videos', 'revision_notes', 'import_confirmations', 'import_receipts'];
const uuidPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
let key;
let databaseEnv;
let root;

function command(file, args, options = {}) {
  if (file === 'docker') args = ['--host', 'unix:///var/run/docker.sock', ...args];
  return execFileSync(file, args, { encoding: 'utf8', stdio: 'pipe', timeout: 30000, ...options }).trim();
}

function configure() {
  assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
  assert.match(project, /^editlow-ci-[0-9]+-[0-9]+$/);
  root = join(process.env.RUNNER_TEMP, project.replace('editlow-ci-', 'editlow-cloud-'));
  const status = JSON.parse(readFileSync(join(root, 'status.json'), 'utf8'));
  const endpoint = new URL(status.API_URL);
  assert.ok(['127.0.0.1', 'localhost'].includes(endpoint.hostname));
  assert.equal(endpoint.port, '54321');
  assert.equal(endpoint.protocol, 'http:');
  const database = new URL(status.DB_URL);
  assert.ok(['127.0.0.1', 'localhost'].includes(database.hostname));
  assert.equal(database.port, '54322');
  assert.equal(database.pathname, '/postgres');
  assert.equal(database.username, 'postgres');
  assert.equal(database.protocol, 'postgresql:');
  assert.ok(database.password);
  databaseEnv = {
    PATH: process.env.PATH, PGHOST: '127.0.0.1', PGPORT: '54322', PGUSER: 'postgres', PGDATABASE: 'postgres',
    PGPASSWORD: decodeURIComponent(database.password), PGCONNECT_TIMEOUT: '5',
    PGOPTIONS: '-c statement_timeout=25000 -c lock_timeout=20000',
  };
  key = status.PUBLISHABLE_KEY || status.ANON_KEY;
  assert.ok(typeof key === 'string');
  if (!key.startsWith('sb_publishable_')) {
    const parts = key.split('.');
    assert.equal(parts.length, 3);
    assert.equal(JSON.parse(Buffer.from(parts[1], 'base64url')).role, 'anon');
  }
}

function verifyContainers() {
  const ids = command('docker', ['ps', '-q', '--filter', `label=com.supabase.cli.project=${project}`]).split(/\s+/);
  assert.ok(ids.every(id => /^[a-f0-9]{12,64}$/.test(id)));
  const containers = JSON.parse(command('docker', ['inspect', ...ids]));
  for (const container of containers) {
    for (const bindings of Object.values(container.NetworkSettings.Ports ?? {})) {
      for (const binding of bindings ?? []) assert.ok(['127.0.0.1', '::1'].includes(binding.HostIp));
    }
  }
  const database = containers.find(container => container.Name === `/supabase_db_${project}`);
  assert.equal(database?.Image, databaseImageId);
  assert.deepEqual(database.NetworkSettings.Ports['5432/tcp'], [{ HostIp: '127.0.0.1', HostPort: '54322' }]);
  const realtimeContainers = containers.filter(container => container.Name === `/supabase_realtime_${project}`
    || /(?:^|\/)realtime(?=[:@]|$)/i.test(container.Config.Image));
  assert.equal(realtimeContainers.length, 0);
  const rest = containers.find(container => container.Name === `/supabase_rest_${project}`);
  assert.ok(rest);
  assert.ok(rest.Config.Env.includes('PGRST_DB_SCHEMAS=editlow_api'));
  assert.ok(rest.Config.Env.includes('PGRST_DB_EXTRA_SEARCH_PATH=extensions'));
  assert.ok(rest.Config.Env.includes('PGRST_DB_ANON_ROLE=anon'));
  console.log('PASS: project container bindings are loopback-only and PostgREST exposes only editlow_api.');
  return containers;
}

function verifyReplacement(containers) {
  const configPath = join(root, 'supabase', 'config.toml');
  verifyReplacementGateway(collectRealtimeEvidence({ project, containers, configPath, command, replacement: true }));
}

function verifySameContainers(snapshot) {
  const identity = containers => containers.map(container =>
    [container.Id, container.Image, container.State.Pid, container.State.StartedAt]).sort((a, b) => a[0].localeCompare(b[0]));
  const current = verifyContainers();
  assert.deepEqual(identity(current), identity(snapshot));
  assert.deepEqual(backendEndpointSnapshot(project, current), backendEndpointSnapshot(project, snapshot));
}

const psqlArgs = ['-X', '-qAt', '-v', 'ON_ERROR_STOP=1'];
const sql = text => command('psql', psqlArgs, { env: databaseEnv, input: text });

function verifyDatabaseRoles() {
  assert.equal(sql("select current_setting('server_version_num')::int / 10000;"), '17');
  const catalog = JSON.parse(sql(`select json_build_object(
    'databaseOwner', (select pg_get_userbyid(datdba) from pg_database where datname = current_database()),
    'roles', (select json_agg(json_build_array(rolname, rolcanlogin, rolsuper, rolbypassrls,
      rolreplication, rolcreatedb, rolcreaterole, rolinherit)) from pg_roles),
    'memberships', (select json_agg(json_build_array(member.rolname, granted.rolname,
      m.inherit_option, m.set_option, m.admin_option)) from pg_auth_members m
      join pg_roles member on member.oid = m.member join pg_roles granted on granted.oid = m.roleid)
  );`));
  verifyRoleCatalog(catalog);
  console.log('PASS: all PostgreSQL role attributes and membership options match the reviewed image profile.');
}

async function request(path, { token, method = 'GET', body, schema = 'editlow_api', accept = 'application/json' } = {}) {
  const headers = { apikey: key, accept };
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (path.startsWith('/rest/v1/')) {
    headers['Accept-Profile'] = schema;
    if (method !== 'GET') headers['Content-Profile'] = schema;
  }
  try {
    const response = await fetch(api + path, { method, headers, redirect: 'error', signal: AbortSignal.timeout(26000),
      body: body === undefined ? undefined : JSON.stringify(body) });
    const data = await response.json().catch(() => null);
    return { status: response.status, ok: response.ok, data, headers: response.headers };
  } catch {
    // Transport failure is never accepted as an authorization denial.
    return { status: 0, ok: false };
  }
}

const rpc = (name, token, body = {}, schema) => request(`/rest/v1/rpc/${name}`, { method: 'POST', token, body, schema });

async function owner() {
  const login = await request('/auth/v1/signup', { method: 'POST', body: {
    email: `editlow-ci-${randomUUID()}@example.com`, password: `Disposable!${randomUUID()}`,
  } });
  assert.ok(login.ok && typeof login.data?.access_token === 'string');
  const { access_token: token, user } = login.data;
  assert.match(user.id, uuidPattern);
  const profile = await rpc('ensure_profile', token);
  assert.ok(profile.ok && profile.data === user.id);
  return { id: user.id, token };
}

async function verifyApiBoundary() {
  const user = await owner();
  const own = await request('/rest/v1/profiles?select=user_id', { token: user.token });
  assert.ok(own.ok && own.data?.length === 1 && own.data[0].user_id === user.id);
  assert.match(own.headers.get('x-kong-upstream-latency'), /^\d+$/);
  const anon = await request('/rest/v1/profiles?select=user_id');
  assert.ok([401, 403].includes(anon.status));
  assert.match(anon.headers.get('x-kong-upstream-latency'), /^\d+$/);
  const surface = await request('/rest/v1/', { token: user.token, accept: 'application/openapi+json' });
  assert.ok(surface.ok && surface.data?.paths);
  assert.deepEqual(Object.keys(surface.data.paths).sort(), ['/', '/clients', '/profiles', '/revision_notes', '/videos',
    '/rpc/append_revision_note', '/rpc/confirm_workspace_import_v1', '/rpc/create_client', '/rpc/create_video',
    '/rpc/edit_video', '/rpc/ensure_profile', '/rpc/import_workspace_v1', '/rpc/rename_client', '/rpc/set_display_name'].sort());
  for (const name of names) {
    const get = await request(`/rest/v1/${name}`, { token: user.token, schema: 'editlow_private' });
    const write = await request(`/rest/v1/${name}`, { token: user.token, schema: 'editlow_private', method: 'POST', body: {} });
    assert.equal(get.data?.code, 'PGRST106');
    assert.equal(write.data?.code, 'PGRST106');
    assert.equal(get.status, 406);
    assert.equal(write.status, 406);
  }
  for (const name of ['lock_own_workspace', 'validate_import_v1', 'check_import_replay']) {
    const direct = await rpc(name, user.token, {}, 'editlow_private');
    assert.equal(direct.status, 406);
    assert.equal((await rpc(name, user.token)).status, 404);
  }
  for (const schema of ['auth', 'public', 'graphql_public']) {
    assert.equal((await request('/rest/v1/profiles', { token: user.token, schema })).status, 406);
  }
  await verifyReplacementApi({ api, key, user });
  console.log('PASS: Auth and PostgREST controls, readiness boundary, GraphQL denial, and Realtime no-route probes.');
}

function existingRunner() {
  const cases = ['A01', 'A02', 'A03', 'A04', 'A05', 'A06', 'A07', 'I01', 'I02', 'I03', 'I04', 'I05', 'I06', 'I07'];
  runRequiredNodeTests([stagingRunner], {
    ...process.env, EDITLOW_LOCAL_PUBLISHABLE_KEY: key, EDITLOW_RUN_DISPOSABLE_LOCAL: '1',
    EDITLOW_LOCAL_IMPORT_FAILURE_FIXTURE: '1',
  }, { count: 18, names: cases, idPrefixes: true,
    reportCase: (name, status) => console.log(`${status}: staging runner ${name}`) });
}

async function until(probe) {
  const deadline = Date.now() + 8000;
  do {
    const value = probe();
    if (value) return value;
    await delay(100);
  } while (Date.now() < deadline);
  throw new Error('Database barrier was not observed');
}

async function holdTransaction(statements, exercise) {
  const child = spawn('psql', psqlArgs, { env: databaseEnv, stdio: ['pipe', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.setEncoding('utf8').on('data', chunk => { output += chunk; });
  child.stderr.resume();
  child.stdin.on('error', () => {});
  const closed = new Promise(resolve => {
    child.on('error', () => resolve(-1));
    child.on('close', resolve);
  });
  let released = false;
  async function release() {
    released = true;
    child.stdin.end('commit;\n');
    assert.equal(await closed, 0);
  }
  try {
    child.stdin.write(`select pg_backend_pid();\nbegin;\n${statements}\n\\echo EDITLOW_BARRIER_READY\n`);
    const pid = await until(() => {
      if (child.exitCode !== null) throw new Error('Fixture transaction exited');
      if (!output.includes('EDITLOW_BARRIER_READY')) return null;
      const first = output.split('\n')[0].trim();
      assert.match(first, /^\d+$/);
      return first;
    });
    await exercise(pid, release);
  } finally {
    if (!released) {
      child.stdin.end('rollback;\n');
      await closed;
    }
  }
}

function waitForBlock(blocker) {
  assert.match(blocker, /^\d+$/);
  return until(() => {
    const pid = sql(`select pid from pg_stat_activity where ${blocker} = any(pg_blocking_pids(pid)) order by pid limit 1;`);
    if (pid) assert.match(pid, /^\d+$/);
    return pid;
  });
}

function snapshot(clientName) {
  return JSON.stringify({ schemaVersion: 1, clients: [{ id: 'client-a', name: clientName }], videos: [{
    id: 'video-a', clientId: 'client-a', title: 'CI synthetic video', status: 'Pending', deadline: null,
    revisionNotes: [{ id: 'note-a', text: 'CI synthetic note', createdAt: '2026-01-02T03:04:05Z' }],
  }] });
}

async function confirm(user, id, payload) {
  const result = await rpc('confirm_workspace_import_v1', user.token, { p_request_id: id,
    p_reviewed_user_id: user.id, p_reviewed_sha256: createHash('sha256').update(payload).digest('hex'),
    p_confirmed: true, p_payload: payload });
  assert.ok(result.ok && result.data?.status === 'confirmed');
}

function importWorkspace(user, id, payload) {
  return rpc('import_workspace_v1', user.token, { p_request_id: id, p_payload: payload });
}

function counts(user) {
  assert.match(user.id, uuidPattern);
  const relations = ['clients', 'videos', 'revision_notes', 'import_receipts', 'import_confirmations'];
  return JSON.parse(sql(`select json_build_array(${relations.map(table =>
    `(select count(*) from editlow_private.${table} where owner_id = '${user.id}'::uuid)`).join(',')});`));
}

async function ordinaryWriteFirst() {
  const a = await owner();
  const b = await owner();
  const id = randomUUID();
  const payload = snapshot('CI ordinary-first import');
  await confirm(a, id, payload);
  // Only this disposable SQL fixture sets claims. HTTP uses actual Auth JWTs.
  const claims = JSON.stringify({ sub: a.id, role: 'authenticated', is_anonymous: false });
  await holdTransaction(`set local role authenticated;
    select set_config('request.jwt.claims', '${claims}', true);
    select editlow_api.create_client('CI ordinary first');`, async (writer, release) => {
    const pending = importWorkspace(a, id, payload);
    await waitForBlock(writer);
    const unrelated = await rpc('create_client', b.token, { p_name: 'CI independent owner' });
    assert.ok(unrelated.ok);
    await release();
    assert.equal((await pending).status, 409);
  });
  assert.deepEqual(counts(a), [1, 0, 0, 0, 1]);
  assert.deepEqual(counts(b), [1, 0, 0, 0, 0]);
  console.log('PASS: independent sessions observed ordinary-write-first blocking; the import was rejected and another owner proceeded.');
}

async function importFirst() {
  const a = await owner();
  const id = randomUUID();
  const payload = snapshot('Editlow CI import lock barrier');
  await confirm(a, id, payload);
  await holdTransaction('select pg_advisory_xact_lock(319180, 1);', async (controller, release) => {
    const importing = importWorkspace(a, id, payload);
    const importer = await waitForBlock(controller);
    const finishing = rpc('create_client', a.token, { p_name: 'CI ordinary second' });
    await waitForBlock(importer);
    await release();
    const [imported, ordinary] = await Promise.all([importing, finishing]);
    assert.ok(imported.ok && imported.data?.status === 'imported' && ordinary.ok);
  });
  assert.deepEqual(counts(a), [2, 1, 1, 1, 1]);
  console.log('PASS: independent sessions observed import-first blocking; import and subsequent ordinary write both persisted.');
}

async function rollbackAfterReceipt() {
  const a = await owner();
  const payload = snapshot('CI after-receipt rollback');
  await confirm(a, failureRequest, payload);
  const readConfirmation = () => sql(`select json_build_array(request_id, encode(payload_sha256, 'hex'), session_id, confirmed_at, xmin::text)
    from editlow_private.import_confirmations where owner_id = '${a.id}'::uuid and request_id = '${failureRequest}'::uuid;`);
  const original = readConfirmation();
  const [requestId, digest, sessionId, confirmedAt, rowVersion] = JSON.parse(original);
  assert.ok(requestId === failureRequest && digest === createHash('sha256').update(payload).digest('hex')
    && uuidPattern.test(sessionId) && Number.isFinite(Date.parse(confirmedAt)) && /^\d+$/.test(rowVersion));
  const result = await importWorkspace(a, failureRequest, payload);
  assert.equal(result.status, 400);
  assert.equal(result.data?.code, '23514');
  assert.equal(result.data?.message, 'Disposable failure after receipt insertion');
  assert.deepEqual(counts(a), [0, 0, 0, 0, 1]);
  assert.ok(readConfirmation() === original, 'Original confirmation changed during failed import');
  const retry = randomUUID();
  await confirm(a, retry, payload);
  const imported = await importWorkspace(a, retry, payload);
  assert.ok(imported.ok && imported.data?.status === 'imported');
  assert.deepEqual(counts(a), [1, 1, 1, 1, 2]);
  console.log('PASS: separate SQL connections verified no workspace rows or receipt survived and the exact confirmation remained.');
}

let phase = 'local target guard';
try {
  configure();
  phase = 'container and exposure configuration';
  verifyStartedStack(project, root, args => command('docker', args));
  const containers = gatewayCheck('GATEWAY_DOCKER_INSPECTION', verifyContainers);
  phase = 'PostgreSQL role inventory and memberships';
  verifyDatabaseRoles();
  phase = 'exact PostgreSQL RLS policy inventory';
  verifyPolicyInventory(JSON.parse(sql(policyInventorySql())));
  phase = 'migration and effective PostgreSQL grants';
  sql(readFileSync(new URL('./database.sql', import.meta.url), 'utf8'));
  console.log(`PASS: first migration, effective privileges, RLS, and RPC inventory on PostgreSQL ${sql('show server_version;')}.`);
  phase = 'initial replacement gateway inventory and API controls';
  verifyReplacement(containers);
  await verifyApiBoundary();
  verifySameContainers(containers);
  phase = 'recreate replacement gateway';
  verifyStartedStack(project, root, args => command('docker', args));
  const gateway = containers.find(container => container.Name === `/supabase_kong_${project}`);
  const replaced = recreateReplacementGateway({ project, root, gateway, command });
  await until(() => {
    try { command('docker', ['container', 'exec', replaced.id, 'kong', 'health'], { timeout: 2000 }); return true; }
    catch { return false; }
  });
  verifyStartedStack(project, root, args => command('docker', args));
  const after = gatewayCheck('GATEWAY_DOCKER_INSPECTION', verifyContainers);
  assert.ok(after.some(container => container.Id === replaced.id));
  const oldAbsent = command('docker', ['container', 'ls', '--all', '--quiet', '--no-trunc', '--filter', `id=${replaced.oldId}`]) === '';
  verifyRecreation(project, containers, after, oldAbsent);
  phase = 'recreated replacement gateway inventory and API controls';
  verifyReplacement(after);
  await verifyApiBoundary();
  verifySameContainers(after);
  console.log('PASS: replacement Kong was recreated with unchanged backends and fresh inventory and API evidence.');
  phase = 'existing staging test runner';
  existingRunner();
  phase = 'ordinary-write-first lock ordering';
  await ordinaryWriteFirst();
  phase = 'import-first lock ordering';
  await importFirst();
  phase = 'post-receipt rollback';
  await rollbackAfterReceipt();
  console.log('NOT TESTED: ingress rate limiting and HTTP request-size enforcement.');
} catch (error) {
  // Child errors can contain database output, local credentials or fixture data.
  const diagnostic = gatewayFailureId(error);
  console.error(`FAIL: ${phase}${diagnostic ? ` [${diagnostic}]` : ''}. Raw child output is withheld.`);
  process.exitCode = 1;
}
