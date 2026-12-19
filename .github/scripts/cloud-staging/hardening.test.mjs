import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { proveRealtimeDisabled, realtimeHandshake, realtimeOutcome } from './gateway.mjs';
import { verifyPolicyInventory } from './policies.mjs';
import { expectedRoleCatalog, verifyRoleCatalog } from './roles.mjs';
import { requireTestResults, stagingRunner } from './test-gate.mjs';

function gatewayFixture() {
  const project = 'editlow-ci-11-1';
  const networkName = `supabase_network_${project}`;
  const gateway = {
    Id: 'gateway-id', Name: `/supabase_kong_${project}`,
    Config: { Env: ['KONG_DATABASE=off', 'KONG_DECLARATIVE_CONFIG=/home/kong/kong.yml'], Image: 'kong:2.8.1',
      Labels: { 'com.supabase.cli.project': project } },
    HostConfig: { ExtraHosts: [], Dns: [] },
    NetworkSettings: { Networks: { [networkName]: { NetworkID: 'net-id' } },
      Ports: { '8000/tcp': [{ HostIp: '127.0.0.1', HostPort: '54321' }], '8001/tcp': null } },
  };
  const rest = {
    Id: 'rest-id', Name: `/supabase_rest_${project}`,
    Config: { Image: 'postgrest:fixture', Labels: { 'com.supabase.cli.project': project } },
    NetworkSettings: { Networks: { [networkName]: { NetworkID: 'net-id', IPAddress: '172.18.0.5', Aliases: [] } } },
  };
  const rows = [
    ['realtime-v1-ws', '/realtime/v1/', 'ws', '/socket'],
    ['realtime-v1-rest', '/realtime/v1/api', 'http', '/api'],
  ];
  return {
    project, configuredDisabled: true, gateway, containers: [gateway, rest],
    network: { Id: 'net-id', Name: networkName, Labels: { 'com.supabase.cli.project': project },
      Containers: { 'gateway-id': {}, 'rest-id': {} } },
    routes: rows.map(([name, path]) => ({ name, paths: [path], protocols: ['http', 'https'],
      service: { id: name }, strip_path: true, path_handling: 'v0' })),
    services: rows.map(([name, , protocol, path]) => ({ id: name, name, protocol, path, port: 4000,
      host: `supabase_realtime_${project}` })),
    upstreams: [], dns: { rest: ['172.18.0.5'], upstream: ['not-found', 'not-found', 'not-found'] },
  };
}

test('Realtime proof requires active project routes, no target alias, and working isolated DNS', () => {
  const positive = gatewayFixture();
  positive.services.push({ id: 'other-service', name: 'public-rest', host: 'supabase_rest_editlow-ci-11-1' });
  positive.routes.push({ name: 'public-rest', paths: ['/rest/v1/'], service: { id: 'other-service' } });
  assert.equal(proveRealtimeDisabled(positive), true);
  for (const change of [
    fixture => { fixture.configuredDisabled = false; },
    fixture => { fixture.services[0].host = 'realtime-other-project'; },
    fixture => { fixture.network.Containers.outsider = {}; },
    fixture => { fixture.containers[1].NetworkSettings.Networks[fixture.network.Name].Aliases.push(fixture.services[0].host); },
    fixture => { fixture.routes.push({ name: 'override', paths: ['/realtime/v1/websocket'] }); },
    fixture => {
      fixture.services.push({ id: 'other-service', name: 'public-rest', host: 'supabase_rest_editlow-ci-11-1' });
      fixture.routes.push({ name: 'alternate', paths: ['/realtime/v1/api/alternate'], service: { id: 'other-service' } });
    },
    fixture => { fixture.routes.push({ name: 'alternate', paths: ['/elsewhere'], service: { id: 'realtime-v1-ws' } }); },
    fixture => { fixture.routes[0].protocols = ['https']; },
    fixture => { fixture.routes[0].path_handling = 'v1'; },
    fixture => { fixture.upstreams.push({ name: fixture.services[0].host }); },
    fixture => { fixture.dns.rest = []; },
    fixture => { fixture.dns.upstream[0] = ['172.18.0.77']; },
    fixture => { fixture.dns.upstream[2] = ['unexpected-upstream']; },
  ]) {
    const fixture = gatewayFixture();
    change(fixture);
    assert.throws(() => proveRealtimeDisabled(fixture));
  }
});

test('Realtime refuses upgrades and ambiguous failures even with disablement evidence', () => {
  for (const status of [401, 403]) assert.match(realtimeOutcome(status), /authorization layer not established/);
  for (const status of [502, 503]) {
    assert.throws(() => realtimeOutcome(status, false));
    assert.match(realtimeOutcome(status, true), /live Realtime authorization not tested/);
  }
  for (const status of [101, 200, 404, 426, 500, 504, 0, undefined]) {
    assert.throws(() => realtimeOutcome(status, true));
  }
});

test('the actual loopback handshake sends authorization and fails on an upgrade or lost connection', async t => {
  let respond = 403;
  let received;
  const server = createServer();
  const sockets = new Set();
  server.on('connection', socket => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  server.on('upgrade', (incoming, socket) => {
    received = incoming;
    if (respond === 0) return socket.destroy();
    if (respond === -1) return;
    if (respond === 101) {
      const accept = createHash('sha1').update(`${incoming.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
      return socket.end(`HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    }
    socket.end(`HTTP/1.1 ${respond} Fixture\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`);
  });
  await new Promise((resolve, reject) => server.listen(0, '127.0.0.1', resolve).once('error', reject));
  t.after(() => {
    for (const socket of sockets) socket.destroy();
    return new Promise(resolve => server.close(resolve));
  });
  const fixture = { api: `http://127.0.0.1:${server.address().port}`, key: 'local-fixture-key', token: 'local-fixture-token' };
  assert.equal(await realtimeHandshake(fixture), 403);
  assert.equal(received.headers.authorization, 'Bearer local-fixture-token');
  assert.equal(received.headers.upgrade, 'websocket');
  assert.equal(new URL(received.url, fixture.api).searchParams.get('apikey'), 'local-fixture-key');
  respond = 101;
  await assert.rejects(realtimeHandshake(fixture), /Unexpected Realtime WebSocket upgrade/);
  respond = 0;
  await assert.rejects(realtimeHandshake(fixture));
  respond = -1;
  await assert.rejects(realtimeHandshake({ ...fixture, signal: AbortSignal.timeout(100) }), { name: 'AbortError' });
});

test('role inventory rejects unexpected principals, attributes, inheritance, assumption and delegation', () => {
  verifyRoleCatalog(structuredClone(expectedRoleCatalog));
  for (const mutate of [
    catalog => catalog.roles.push(['unexpected', false, false, false, false, false, false, true]),
    catalog => { catalog.databaseOwner = 'authenticated'; },
    catalog => catalog.memberships.push(['unexpected', 'authenticated', true, true, false]),
    catalog => catalog.memberships.push(['authenticated', 'supabase_functions_admin', false, true, false]),
    catalog => { catalog.roles = catalog.roles.filter(([name]) => name !== 'supabase_functions_admin'); },
    catalog => { catalog.memberships = catalog.memberships.filter(([, granted]) => granted !== 'supabase_functions_admin'); },
    catalog => catalog.memberships.push([...catalog.memberships[0]]),
    catalog => catalog.memberships.pop(),
    ...[1, 2, 3, 4, 5, 6, 7].map(index => catalog => { catalog.roles[0][index] = !catalog.roles[0][index]; }),
    ...[2, 3, 4].map(index => catalog => { catalog.memberships[0][index] = !catalog.memberships[0][index]; }),
  ]) {
    const catalog = structuredClone(expectedRoleCatalog);
    mutate(catalog);
    assert.throws(() => verifyRoleCatalog(catalog));
  }
});

test('policy inventory rejects a weakened receipt owner predicate with the same command and role', () => {
  // Rows are shaped like the deparsed catalog output. Keep all metadata and
  // the number of policies identical when changing the receipt predicate.
  const receipt = ['editlow_private', 'import_receipts', 'receipt_read_own', 'r', true, [40001],
    '(owner_id = ( SELECT auth.uid() AS uid))', null];
  const expected = [receipt, ...Array.from({ length: 20 }, (_, index) =>
    ['editlow_private', 'clients', `unchanged_${index}`, 'r', true, [40001], '(owner_id = ( SELECT auth.uid() AS uid))', null])];
  const actual = structuredClone(expected).reverse();
  verifyPolicyInventory({ actual, expected });
  const receiptRow = actual.find(row => row[2] === 'receipt_read_own');
  receiptRow[6] = 'true';
  assert.throws(() => verifyPolicyInventory({ actual, expected }), /policy definitions changed/);
});

function tapFixture(records, plan = '1..1', count = 1) {
  return `TAP version 13\n${records}\n${plan}\n# tests ${count}\n# suites 0\n# pass ${count}\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n`;
}

test('required test gate reconciles records, numbering, plans and summaries even on exit zero', () => {
  const record = 'ok 1 - Example';
  const result = { status: 0, stdout: tapFixture(record) };
  requireTestResults(result, 1);
  for (const [label, stdout] of [
    ['summary without a plan or records', tapFixture('', '')],
    ['unnamed failure with a success summary', tapFixture('not ok 1')],
    ['unnamed pass', tapFixture('ok 1 - ')],
    ['named failure with a success summary', tapFixture('not ok 1 - Example')],
    ['malformed record', tapFixture('ok number - Example')],
    ['missing plan', tapFixture(record, '')],
    ['malformed plan', tapFixture(record, '2..2')],
    ['duplicate plan', tapFixture(record, '1..1\n1..1')],
    ['duplicate number', tapFixture(`${record}\nok 1 - Other`, '1..2', 2)],
    ['missing number', tapFixture('ok 2 - Example')],
    ['missing record', tapFixture(record, '1..2', 2)],
    ['missing nested plan', tapFixture(`    ok 1 - Child\n${record}`, '1..1', 2)],
    ['zero records', tapFixture('', '1..0', 0)],
    ['inconsistent summary count', tapFixture(record, '1..1', 2)],
    ['missing summary counter', result.stdout.replace('# pass 1\n', '')],
    ['malformed summary counter', result.stdout.replace('# pass 1', '# pass one')],
    ['duplicate summary counter', result.stdout + '# pass 1\n'],
    ['skipped case with a success summary', tapFixture(`${record} # SKIP missing fixture`)],
    ['TODO case with a success summary', tapFixture(`${record} # TODO future test`)],
  ]) {
    const count = label === 'duplicate number' || label === 'missing record' || label === 'missing nested plan' ||
      label === 'inconsistent summary count' ? 2 : 1;
    assert.throws(() => requireTestResults({ status: 0, stdout }, count), label);
  }
  assert.throws(() => requireTestResults({ ...result, status: 1 }, 1), /Node test process failed/);
});

test('required offline titles match exactly and repeated or missing titles fail', () => {
  const title = 'Offline import example';
  requireTestResults({ status: 0, stdout: tapFixture(`ok 1 - ${title}`) }, 1, [title]);
  for (const [records, count] of [
    [`ok 1 - ${title} with a longer title`, 1],
    [`ok 1 - ${title}\nok 2 - ${title}`, 2],
    ['ok 1 - Other title', 1],
  ]) {
    assert.throws(() => requireTestResults({ status: 0, stdout: tapFixture(records, `1..${count}`, count) }, count, [title]),
      /Required case did not pass exactly once/);
  }
});

test('required live IDs accept Node nested TAP with diagnostics and reused numbers in different scopes', () => {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const result = spawnSync(process.execPath, ['--test-reporter=tap', '--input-type=module'], {
    input: `import test, { describe, it } from 'node:test';
      await test('Parent', async t => {
        await t.test('A01 valid case', async nested => {
          nested.diagnostic('A diagnostic inside nested TAP');
          await nested.test('Child # with an escaped hash', () => {});
        });
        await t.test('I05 valid case', () => {});
      });
      await test('Other parent', async t => {
        await t.test('Other child', () => {});
      });
      describe('Suite', () => { it('Suite child', () => {}); });`,
    env, encoding: 'utf8', timeout: 10000,
  });
  requireTestResults(result, 7, ['A01', 'I05'], { idPrefixes: true });
  assert.throws(() => requireTestResults(result, 7, ['A02'], { idPrefixes: true }), /Required case did not pass exactly once/);
  const duplicate = tapFixture('ok 1 - A01 first\nok 2 - A01 second', '1..2', 2);
  assert.throws(() => requireTestResults({ status: 0, stdout: duplicate }, 2, ['A01'], { idPrefixes: true }),
    /Required case did not pass exactly once/);
});

test('offline CI exits 1 before running tests if the migration or required test file is missing', () => {
  const root = mkdtempSync(join(tmpdir(), 'editlow-missing-ci-input-'));
  const driver = fileURLToPath(new URL('./test-gate.mjs', import.meta.url));
  const migration = 'docs/cloud-phase-01-proposed.sql';
  try {
    for (const [missing, present] of [[migration, stagingRunner], [stagingRunner, migration]]) {
      const checkout = join(root, missing === migration ? 'missing-migration' : 'missing-runner');
      const file = join(checkout, present);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, '// Presence fixture only.\n');
      const result = spawnSync(process.execPath, [driver], { cwd: checkout, encoding: 'utf8', timeout: 10000 });
      assert.equal(result.status, 1);
      assert.equal(result.stdout, '');
      assert.ok(result.stderr.includes(`Required file is missing, empty, or not a regular file: ${missing}`));
    }
  } finally {
    rmSync(root, { recursive: true });
  }
});
