import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import test from 'node:test';
import { proveRealtimeDisabled, realtimeHandshake, realtimeOutcome } from './gateway.mjs';
import { verifyPolicyInventory } from './policies.mjs';
import { expectedRoleCatalog, verifyRoleCatalog } from './roles.mjs';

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
