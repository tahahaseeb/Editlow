import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createSocket } from 'node:dgram';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createServer as createTcpServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { collectRealtimeEvidence, collectReplacementInventory, gatewayFailureId, probeGatewayDns, proveRealtimeDisabled, realtimeOutcome,
  recreateReplacementGateway, requireKongNoRoute, requirePostgrestGraphqlDenial, resolveDisabledTarget, verifyRecreation,
  verifyRealtimeDnsSnapshot, verifyRealtimeHandshake, verifyReplacementApi, verifyReplacementGateway,
  verifyReplacementInventory, verifyReplacementListeners } from './gateway.mjs';
import { renderConfig, validateImageLock } from './kong-bootstrap.mjs';
import { verifyPolicyInventory } from './policies.mjs';
import { expectedRoleCatalog, verifyRoleCatalog } from './roles.mjs';
import { hardeningCases, lifecycleCases, requireLifecycleResults, requireTestResults, stagingRunner } from './test-gate.mjs';

function gatewayFixture() {
  const project = 'editlow-ci-11-1';
  const networkName = `supabase_network_${project}`;
  const gateway = {
    Id: 'gateway-id', Name: `/supabase_kong_${project}`,
    State: { Running: true, Pid: 100 },
    Config: { Env: ['KONG_DATABASE=off', 'KONG_DECLARATIVE_CONFIG=/home/kong/kong.yml'], Image: 'kong:2.8.1',
      Labels: { 'com.supabase.cli.project': project } },
    HostConfig: { ExtraHosts: [], Dns: [] },
    Mounts: [],
    NetworkSettings: { Networks: { [networkName]: { NetworkID: 'net-id' } },
      Ports: { '8000/tcp': [{ HostIp: '127.0.0.1', HostPort: '54321' }], '8001/tcp': null } },
  };
  const rest = {
    Id: 'rest-id', Name: `/supabase_rest_${project}`,
    Config: { Image: 'postgrest:fixture', Labels: { 'com.supabase.cli.project': project } },
    NetworkSettings: { Networks: { [networkName]: { NetworkID: 'net-id', IPAddress: '172.18.0.5', Aliases: [] } } },
  };
  const rows = [
    ['realtime-v1-ws', '/realtime/v1/', '/socket'],
    ['realtime-v1-rest', '/realtime/v1/api', '/api'],
  ];
  return {
    project, configuredDisabled: true, gateway, containers: [gateway, rest],
    network: { Id: 'net-id', Name: networkName, Labels: { 'com.supabase.cli.project': project },
      Containers: { 'gateway-id': {}, 'rest-id': {} } },
    routes: rows.map(([name, path]) => ({ name, paths: [path], protocols: ['http', 'https'],
      service: { id: name }, strip_path: true, path_handling: 'v0' })),
    services: rows.map(([name, , path]) => ({ id: name, name, protocol: 'http', path, port: 4000, host: 'realtime-dev' })),
    upstreams: [],
    resolver: { config: { prefix: '/usr/local/kong', dns_hostsfile: '/etc/hosts', dns_order: 'LAST,A,CNAME', dns_stale_ttl: '4' },
      hosts: '127.0.0.1 localhost\n', resolvConf: 'nameserver 127.0.0.11\noptions ndots:0 edns0 trust-ad\n' },
    runtimePolicy: { staleTtl: 4 },
    dns: { rest: ['172.18.0.5'], upstreams: [
      ['not-found', 'not-found', 'not-found'], ['not-found', 'not-found', 'not-found'],
    ] },
  };
}

const replacementProject = 'editlow-ci-11-1';
const uuid = number => `00000000-0000-0000-0000-${String(number).padStart(12, '0')}`;
const noRoute = { status: 404, data: { message: 'no Route matched with those values' },
  headers: { server: 'kong/2.8.1', 'content-type': 'application/json' } };
const upstreamHeaders = { via: 'kong/2.8.1', 'content-type': 'application/json', 'x-kong-upstream-latency': '1' };

function socketRow(slot, local, remote, state, inode) {
  return ` ${slot}: ${local} ${remote} ${state} 00000000:00000000 00:00000000 00000000 1000 0 ${inode}\n`;
}

function listenerFixture() {
  const table = 'sl local_address rem_address st tx_queue rx_queue tr tm->when retrnsmt uid timeout inode\n';
  return {
    tables: {
      tcp: table + socketRow(0, '00000000:1F40', '00000000:0000', '0A', 1000)
        + socketRow(1, '0100007F:1F41', '00000000:0000', '0A', 1001)
        + socketRow(2, '0B00007F:9C41', '00000000:0000', '0A', 1002),
      udp: table + socketRow(0, '0B00007F:9C42', '00000000:0000', '07', 1003), tcp6: table, udp6: table,
    },
    rules: ['-P PREROUTING ACCEPT', '-P INPUT ACCEPT', '-P OUTPUT ACCEPT', '-P POSTROUTING ACCEPT',
      '-N DOCKER_OUTPUT', '-N DOCKER_POSTROUTING',
      '-A OUTPUT -d 127.0.0.11/32 -j DOCKER_OUTPUT',
      '-A POSTROUTING -d 127.0.0.11/32 -j DOCKER_POSTROUTING',
      '-A DOCKER_OUTPUT -d 127.0.0.11/32 -p tcp -m tcp --dport 53 -j DNAT --to-destination 127.0.0.11:40001',
      '-A DOCKER_OUTPUT -d 127.0.0.11/32 -p udp -m udp --dport 53 -j DNAT --to-destination 127.0.0.11:40002',
      '-A DOCKER_POSTROUTING -s 127.0.0.11/32 -p tcp -m tcp --sport 40001 -j SNAT --to-source :53',
      '-A DOCKER_POSTROUTING -s 127.0.0.11/32 -p udp -m udp --sport 40002 -j SNAT --to-source :53'].join('\n'),
  };
}

function replacementFixture() {
  const base = gatewayFixture();
  base.gateway.Config.Env[1] = 'KONG_DECLARATIVE_CONFIG=/etc/kong/editlow.json';
  const rest = base.containers[1];
  rest.State = { Running: true };
  const auth = structuredClone(rest);
  auth.Id = 'auth-id';
  auth.Name = `/supabase_auth_${base.project}`;
  auth.NetworkSettings.Networks[base.network.Name].IPAddress = '172.18.0.6';
  base.containers.push(auth);
  base.network.Containers[auth.Id] = {};
  base.dns.backends = { auth: [[['172.18.0.6'], 'not-found', 'not-found']], rest: [[['172.18.0.5'], 'not-found', 'not-found']] };
  base.dns.transports = { tcp: { auth: ['172.18.0.6'], rest: ['172.18.0.5'] }, udp: { auth: ['172.18.0.6'], rest: ['172.18.0.5'] } };
  const serviceNames = ['auth-v1', 'rest-v1', 'rest-ready', 'graphql-denial'];
  const paths = ['/auth/v1/', '/rest/v1/', '/rest-admin/v1/ready$', '/graphql/v1$'];
  const ports = [9999, 3000, 3001, 3000];
  const servicePaths = ['/', '/', '/ready', '/rpc/graphql'];
  const transforms = headers => ({ headers, body: [], querystring: [] });
  const profile = transforms(['content-profile:graphql_public']);
  return {
    ...base,
    listeners: listenerFixture(),
    routes: serviceNames.map((name, i) => ({ id: uuid(i + 1), name, protocols: ['http'], paths: [paths[i]],
      methods: [null, null, ['HEAD'], ['POST']][i], preserve_host: false, strip_path: true, path_handling: 'v0',
      service: { id: uuid(i + 5) }, https_redirect_status_code: 426, regex_priority: 0,
      request_buffering: true, response_buffering: true })),
    services: serviceNames.map((name, i) => ({ id: uuid(i + 5), name, protocol: 'http', port: ports[i], path: servicePaths[i],
      host: `supabase_${i ? 'rest' : 'auth'}_${replacementProject}`, retries: 5, connect_timeout: 60000,
      write_timeout: 60000, read_timeout: 60000, enabled: true })),
    plugins: [{ id: uuid(9), name: 'request-transformer', enabled: true, route: { id: uuid(4) },
      protocols: ['grpc', 'grpcs', 'http', 'https'], service: null, consumer: null,
      config: { http_method: null, remove: transforms([]), rename: transforms([]), replace: { ...profile, uri: null },
        add: profile, append: transforms([]) } }],
    runtime: { configuration: { database: 'off', role: 'traditional', declarative_config: '/etc/kong/editlow.json',
      proxy_listen: ['0.0.0.0:8000'], admin_listen: ['127.0.0.1:8001'], stream_listen: ['off'],
      cluster_listen: ['off'], status_listen: ['off'], plugins: ['request-transformer'] } },
  };
}

test('replacement inventory rejects shadow routes, wrong relationships and unexpected transformations', () => {
  const valid = replacementFixture();
  verifyReplacementGateway(valid);
  for (const mutate of [
    fixture => { fixture.routes.push({ ...fixture.routes[0], id: uuid(10), paths: ['/realtime/v1/'] }); },
    fixture => { fixture.routes[0].paths = ['/']; },
    fixture => { fixture.routes[2].methods = ['GET', 'HEAD']; },
    fixture => { fixture.routes[1].service.id = fixture.services[0].id; },
    fixture => { fixture.services[0].host = 'realtime-dev'; },
    fixture => { fixture.routes[1].name = fixture.routes[0].name; },
    fixture => { fixture.plugins.push({ ...fixture.plugins[0], id: uuid(10) }); },
    fixture => { fixture.upstreams.push({ id: uuid(10), name: 'realtime-dev' }); },
    fixture => { fixture.plugins[0].route = null; },
    fixture => { fixture.plugins[0].config.replace.uri = '/realtime/v1/'; },
    fixture => { fixture.plugins[0].config.replace.headers = ['content-profile:editlow_api']; },
    fixture => { fixture.routes[2] = null; },
  ]) {
    const fixture = replacementFixture();
    mutate(fixture);
    assert.throws(() => verifyReplacementInventory(replacementProject, fixture), { message: 'KONG_REPLACEMENT_INVENTORY' });
  }
  valid.dns.upstreams[0][0] = ['192.0.2.1'];
  assert.throws(() => verifyReplacementGateway(valid), { message: 'REALTIME_DNS_TARGET' });
  const changedListener = replacementFixture();
  changedListener.runtime.configuration.admin_listen.push('0.0.0.0:8444');
  assert.throws(() => verifyReplacementGateway(changedListener), { message: 'KONG_REPLACEMENT_RUNTIME' });
});

test('replacement Admin pagination rejects omitted, malformed, repeated and redirected continuation', () => {
  const [first, second] = replacementFixture().routes;
  const page = { data: [first], next: '/routes?offset=page2', offset: 'page2' };
  const paths = [];
  assert.deepEqual(collectReplacementInventory(path => {
    paths.push(path);
    return paths.length === 1 ? page : { data: [second], next: null };
  }, 'routes'), [first, second]);
  assert.deepEqual(paths, ['/routes?size=1000', '/routes?offset=page2']);
  for (const pages of [
    [page, { data: [second] }], [page], [page, page], [page, { data: [first], next: null }],
    [{ data: [first], next: null, offset: 'truncated' }], [{ data: {}, next: null }],
    [{ ...page, next: 'http://127.0.0.1:8001/routes?offset=page2' }], [{ ...page, next: '/services?offset=page2' }],
    [{ ...page, next: '/routes?offset=page2&offset=other' }],
  ]) {
    const queue = [...pages];
    assert.throws(() => collectReplacementInventory(() => queue.shift(), 'routes'), { message: 'KONG_ADMIN_API' });
  }
});

test('replacement Admin collector rejects duplicate properties on initial and continuation responses', () => {
  const fixture = replacementFixture();
  let corrupt;
  const continuation = { offset: 'page2', next: '/routes?offset=page2' };
  function command(file, args) {
    if (file === 'docker') return JSON.stringify([fixture.network]);
    if (file === 'python3') return 'disabled';
    if (args[1] === 'python3') return JSON.stringify(fixture.resolver);
    if (args[6] === 'python3') return JSON.stringify(fixture.listeners);
    if (args[6] !== 'curl') {
      const target = args.at(-1);
      if (args.some(arg => arg.includes('import { probeGatewayDns }'))) return JSON.stringify(fixture.dns.transports);
      if (args.includes('control')) return JSON.stringify(fixture.dns.rest);
      if (target === `supabase_auth_${fixture.project}`) return JSON.stringify(fixture.dns.backends.auth);
      if (target === `supabase_rest_${fixture.project}`) return JSON.stringify(fixture.dns.backends.rest);
      return JSON.stringify(fixture.dns.upstreams);
    }
    const url = new URL(args.at(-1));
    const collection = url.pathname.slice(1);
    if (!collection) return JSON.stringify({ version: '2.8.1', configuration: {
      ...fixture.runtime.configuration, dns_stale_ttl: 4,
    } }) + '\n200';
    const second = url.searchParams.has('offset');
    const body = collection === 'routes'
      ? { data: second ? fixture.routes.slice(2) : fixture.routes.slice(0, 2), ...(second ? { next: null } : continuation) }
      : { data: fixture[collection], next: null };
    let raw = JSON.stringify(body);
    if (collection === 'routes' && corrupt === (second ? 'later' : 'initial')) {
      const member = second ? 'd\\u0061ta' : 'data';
      raw = `{"${member}":[{"name":"unapproved-shadow"}],${raw.slice(1)}`;
    }
    if (collection === 'plugins' && corrupt === 'nested') {
      raw = raw.replace('"http_method":null', '"http_method":"PUT","http_\\u006dethod":null');
    }
    return `${raw}\n200`;
  }
  const collect = () => collectRealtimeEvidence({ project: fixture.project, containers: fixture.containers,
    configPath: 'fixture.toml', command, replacement: true });
  verifyReplacementGateway(collect());
  for (corrupt of ['initial', 'later', 'nested']) assert.throws(collect, { message: 'KONG_ADMIN_API' });
});

test('replacement backend DNS rejects Auth substitution and competing backend names', () => {
  verifyReplacementGateway(replacementFixture());
  for (const mutate of [
    fixture => { fixture.containers[1].NetworkSettings.Networks[fixture.network.Name].Aliases.push(`supabase_auth_${fixture.project}`); },
    fixture => { fixture.containers[2].NetworkSettings.Networks[fixture.network.Name].DNSNames = [`supabase_rest_${fixture.project}`]; },
    fixture => { fixture.resolver.hosts += `172.18.0.5 supabase_auth_${fixture.project}\n`; },
    fixture => { fixture.dns.backends.auth[0][0] = ['172.18.0.5']; },
    fixture => { fixture.dns.backends.rest[0][0].push('172.18.0.6'); },
    fixture => { fixture.dns.backends.auth[0][2] = ['other-name']; },
    fixture => {
      fixture.resolver.resolvConf += 'search example.test\n';
      fixture.dns.upstreams.push(...structuredClone(fixture.dns.upstreams));
      fixture.dns.backends.auth.push([['192.0.2.25'], 'not-found', 'not-found']);
      fixture.dns.backends.rest.push(['not-found', 'not-found', 'not-found']);
    },
  ]) {
    const fixture = replacementFixture();
    mutate(fixture);
    assert.throws(() => verifyReplacementGateway(fixture), /GATEWAY_BACKEND_DNS|GATEWAY_DNS_RESOLVER_EQUIVALENCE/);
  }
});

test('replacement listener inventory requires approved sockets and verified Docker DNS rules', () => {
  verifyReplacementListeners(listenerFixture());
  const unchangedConfiguration = replacementFixture();
  unchangedConfiguration.listeners.tables.tcp += socketRow(3, '00000000:20FB', '00000000:0000', '0A', 1004);
  assert.throws(() => verifyReplacementGateway(unchangedConfiguration), { message: 'KONG_LISTENER_INVENTORY' });
  for (const mutate of [
    fixture => { fixture.tables.tcp += socketRow(3, '00000000:20FB', '00000000:0000', '0A', 1004); },
    fixture => { fixture.tables.tcp += socketRow(3, '00000000:20FC', '00000000:0000', '0A', 1004); },
    fixture => { fixture.tables.tcp += socketRow(3, '00000000:1F45', '00000000:0000', '0A', 1004); },
    fixture => { fixture.tables.tcp6 += socketRow(0, '0'.repeat(32) + ':1F40', '0'.repeat(32) + ':0000', '0A', 1004); },
    fixture => { fixture.tables.udp += socketRow(1, '00000000:20FC', '00000000:0000', '07', 1004); },
    fixture => { fixture.tables.tcp = fixture.tables.tcp.replace('0100007F:1F41', '00000000:1F41'); },
    fixture => { fixture.tables.tcp = fixture.tables.tcp.replace(/^.*0100007F:1F41.*\n/m, ''); },
    fixture => { fixture.rules = fixture.rules.replace(':40002', ':40003'); },
    fixture => { delete fixture.tables.tcp6; },
    fixture => { fixture.tables.udp += 'unreadable socket evidence'; },
  ]) {
    const fixture = listenerFixture();
    mutate(fixture);
    assert.throws(() => verifyReplacementListeners(fixture), { message: 'KONG_LISTENER_INVENTORY' });
  }
});

test('replacement socket inventory rejects truncated rows and distinct sockets at one endpoint', () => {
  verifyReplacementListeners(listenerFixture());
  for (const mutate of [
    fixture => { fixture.tables.tcp = fixture.tables.tcp.replace('1000\n', '\n'); },
    fixture => { fixture.tables.udp = fixture.tables.udp.replace('1003\n', '0\n'); },
    fixture => { fixture.tables.tcp = fixture.tables.tcp.replace('1000\n', 'not-an-inode\n'); },
    fixture => { fixture.tables.tcp += socketRow(3, '00000000:1F40', '00000000:0000', '0A', 9999); },
    fixture => { fixture.tables.udp += socketRow(1, '0B00007F:9C42', '00000000:0000', '07', 9999); },
    fixture => { fixture.tables.tcp = fixture.tables.tcp.replace('rem_address st tx_queue rx_queue tr tm->when retrnsmt uid timeout inode', 'rem_address st'); },
    fixture => { fixture.tables.tcp = fixture.tables.tcp.replace('00000000:0000 0A', '0100007F:1F41 0A'); },
  ]) {
    const fixture = listenerFixture();
    mutate(fixture);
    assert.throws(() => verifyReplacementListeners(fixture), { message: 'KONG_LISTENER_INVENTORY' });
  }
});

test('replacement socket evidence rejects cross-protocol inode reuse and invalid peers', () => {
  const nativeLocal = 'B80D0120000000000000000001000000:9C46';
  const nativeRemote = 'B80D0120000000000000000002000000:0035';
  const mappedLocal = '0000000000000000FFFF00000100007F:9C46';
  const mappedRemote = '0000000000000000FFFF00000200007F:0035';
  for (const mutate of [
    fixture => { fixture.tables.udp = fixture.tables.udp.replace('1003\n', '1000\n'); },
    fixture => { fixture.tables.tcp6 += socketRow(0, `${'0'.repeat(32)}:20FB`, `${'0'.repeat(32)}:0000`, '01', 1011); },
    fixture => { fixture.tables.tcp += socketRow(3, '00000000:1F40', '0100007F:9C41', '01', 1011); },
    fixture => { fixture.tables.udp += socketRow(1, '0100007F:9C43', '00000000:0035', '01', 1011); },
    fixture => { fixture.tables.tcp += socketRow(3, '0100007F:1F40', '0100007F:0000', '01', 1011); },
  ]) {
    const fixture = listenerFixture();
    mutate(fixture);
    assert.throws(() => verifyReplacementListeners(fixture), { message: 'KONG_LISTENER_INVENTORY' });
  }
  for (const [local, remote] of [[mappedLocal, nativeRemote], [nativeLocal, mappedRemote]]) {
    const fixture = listenerFixture();
    fixture.tables.tcp6 += socketRow(0, local, remote, '01', 1012);
    assert.throws(() => verifyReplacementListeners(fixture), { message: 'KONG_LISTENER_INVENTORY' });
  }
  const valid = listenerFixture();
  valid.tables.tcp += socketRow(3, '0100007F:1F40', '0100007F:9C43', '01', 1011);
  valid.tables.tcp += socketRow(4, '0100007F:1F40', '0100007F:9C44', '06', 0);
  valid.tables.tcp += socketRow(5, '0100007F:1F40', '0100007F:9C45', '06', 0);
  valid.tables.tcp6 += socketRow(0, mappedLocal, mappedRemote, '01', 1012);
  valid.tables.tcp6 += socketRow(1, nativeLocal, nativeRemote, '01', 1014);
  valid.tables.udp += socketRow(1, '0100007F:9C47', '0100007F:0035', '01', 1013);
  verifyReplacementListeners(valid);
});

function dnsFixtureAnswer(query, flags = 0x8180) {
  const question = Buffer.from(query);
  question.writeUInt16BE(flags, 2);
  question.writeUInt16BE(1, 6);
  return Buffer.concat([question, Buffer.from([0xc0, 12, 0, 1, 0, 1, 0, 0, 0, 1, 0, 4, 192, 0, 2, 8])]);
}

async function startDnsFixture(t, respond) {
  const tcp = createTcpServer(socket => {
    let frame = Buffer.alloc(0);
    socket.on('data', chunk => {
      frame = Buffer.concat([frame, chunk]);
      if (frame.length < 2 || frame.length < frame.readUInt16BE(0) + 2) return;
      const reply = respond('tcp', frame.subarray(2));
      if (!reply) { socket.end(); return; }
      const length = Buffer.alloc(2);
      length.writeUInt16BE(reply.length);
      socket.end(Buffer.concat([length, reply]));
    });
  });
  await new Promise(resolve => tcp.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => tcp.close(resolve)));
  const udp = createSocket('udp4');
  udp.on('message', (data, peer) => udp.send(respond('udp', data), peer.port, peer.address));
  const port = tcp.address().port;
  await new Promise(resolve => udp.bind(port, '127.0.0.1', resolve));
  t.after(() => udp.close());
  return transport => probeGatewayDns(transport, 'supabase_auth_fixture', '127.0.0.1', port);
}

test('replacement DNS requires complete NAT rules and independent TCP and UDP answers', async t => {
  const rules = listenerFixture().rules.split('\n');
  for (const cut of [
    line => line.startsWith('-A OUTPUT '),
    line => line.startsWith('-A POSTROUTING '),
    line => line.includes('--sport 40001'),
    line => line.includes('--sport 40002'),
    line => !line.includes('DOCKER_OUTPUT'),
  ]) {
    assert.throws(() => verifyReplacementListeners({ ...listenerFixture(), rules: rules.filter(line => !cut(line)).join('\n') }),
      { message: 'KONG_LISTENER_INVENTORY' });
  }
  for (const changed of [
    [...rules, rules[6]], [...rules, '-A OUTPUT -d 127.0.0.11/32 -j ACCEPT'],
    rules.map(line => line.replace('--sport 40001', '--sport 40002')),
    rules.map(line => line.replace('--to-source :53', '--to-source')),
  ]) assert.throws(() => verifyReplacementListeners({ ...listenerFixture(), rules: changed.join('\n') }),
    { message: 'KONG_LISTENER_INVENTORY' });

  let failTcp = false;
  const probe = await startDnsFixture(t, (transport, query) => failTcp && transport === 'tcp' ? null : dnsFixtureAnswer(query));
  assert.deepEqual(await probe('tcp'), ['192.0.2.8']);
  assert.deepEqual(await probe('udp'), ['192.0.2.8']);
  failTcp = true;
  await assert.rejects(probe('tcp'), /Incomplete TCP DNS reply/);
  assert.deepEqual(await probe('udp'), ['192.0.2.8']);

  for (const mutate of [
    fixture => { delete fixture.dns.transports.tcp; },
    fixture => { fixture.dns.transports.tcp.auth = ['192.0.2.8']; },
    fixture => { delete fixture.dns.transports.udp.rest; },
  ]) {
    const fixture = replacementFixture();
    mutate(fixture);
    assert.throws(() => verifyReplacementGateway(fixture), { message: 'GATEWAY_DNS_TRANSPORTS' });
  }
});

test('replacement DNS rejects the reserved Z bit on TCP and UDP', async t => {
  let malformedTransport;
  // The assigned AD and CD bits remain distinct from the reserved Z bit.
  const probe = await startDnsFixture(t, (transport, query) =>
    dnsFixtureAnswer(query, malformedTransport === transport ? 0x81c0 : 0x81b0));
  assert.deepEqual(await probe('tcp'), ['192.0.2.8']);
  assert.deepEqual(await probe('udp'), ['192.0.2.8']);
  for (const [invalid, valid] of [['tcp', 'udp'], ['udp', 'tcp']]) {
    malformedTransport = invalid;
    await assert.rejects(probe(invalid), /Reserved DNS Z bit is set/);
    assert.deepEqual(await probe(valid), ['192.0.2.8']);
  }
});

test('replacement probes distinguish the Kong no-route response from generic 404s', () => {
  requireKongNoRoute(noRoute);
  assert.throws(() => requireKongNoRoute({ ...noRoute, data: { message: 'Not found' } }));
  assert.throws(() => requireKongNoRoute({ ...noRoute, headers: upstreamHeaders }));
  assert.throws(() => requireKongNoRoute({ ...noRoute, status: 502 }));
});

test('replacement GraphQL denial requires the PostgREST code and Kong upstream evidence', () => {
  const response = { status: 406, data: { code: 'PGRST106' }, headers: upstreamHeaders };
  requirePostgrestGraphqlDenial(response);
  for (const invalid of [
    { ...response, headers: noRoute.headers }, { ...response, status: 404 },
    { ...response, data: { code: 'PGRST202' } }, { ...response, headers: { ...upstreamHeaders, via: undefined } },
  ]) assert.throws(() => requirePostgrestGraphqlDenial(invalid));
});

test('replacement live-shaped HTTP controls reject unexpected WebSocket and readiness outcomes', async t => {
  let result = 404;
  let websocketHeaders;
  let wrongReadiness = false;
  const user = { id: uuid(11), token: 'fixture-token' };
  const server = createServer((req, res) => {
    const path = req.url.split('?')[0];
    let reply = noRoute;
    if (path === '/auth/v1/user') reply = req.headers.authorization === 'Bearer invalid'
      ? { status: 401, headers: upstreamHeaders } : { status: 200, data: { id: user.id }, headers: upstreamHeaders };
    if (path === '/rest-admin/v1/ready' && (req.method === 'HEAD' || wrongReadiness)) {
      reply = { status: 200, headers: upstreamHeaders };
    }
    if (path === '/graphql/v1' && [undefined, 'editlow_api'].includes(req.headers['content-profile'])) {
      reply = { status: 406, data: { code: 'PGRST106' }, headers: upstreamHeaders };
    }
    res.writeHead(reply.status, reply.headers);
    res.end(JSON.stringify(reply.data));
  });
  server.on('upgrade', (req, socket) => {
    websocketHeaders = req.headers;
    if (result === 'lost') { socket.destroy(); return; }
    if (result === 101) { socket.end('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n'); return; }
    const body = JSON.stringify(result === 404 ? noRoute.data : { message: 'Not found' });
    socket.end(`HTTP/1.1 ${typeof result === 'number' ? result : 404} Fixture\r\nServer: kong/2.8.1\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`);
  });
  await new Promise((resolve, reject) => server.listen(0, '127.0.0.1', resolve).once('error', reject));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const probe = () => verifyReplacementApi({ api: `http://127.0.0.1:${server.address().port}`, key: 'fixture-key', user });
  await probe();
  assert.equal(websocketHeaders.authorization, 'Bearer fixture-token');
  assert.equal(websocketHeaders['sec-websocket-version'], '13');
  for (result of [101, 401, 403, 502, 503, 'generic', 'lost']) await assert.rejects(probe(), { message: 'KONG_REPLACEMENT_API' });
  result = 404;
  wrongReadiness = true;
  await assert.rejects(probe(), { message: 'KONG_REPLACEMENT_API' });
});

test('replacement recreation rejects stale gateway evidence and changes to a backend identity', () => {
  const before = ['kong', 'db', 'auth', 'rest'].map((name, index) => ({ Name: `/supabase_${name}_${replacementProject}`,
    Id: String(index + 1).repeat(64), Image: String(index + 5).repeat(64),
    State: { Running: true, Pid: index + 100, StartedAt: '2026-01-01T00:00:00Z' },
    NetworkSettings: { Networks: { [`supabase_network_${replacementProject}`]: { NetworkID: 'f'.repeat(64),
      EndpointID: String(index + 1).repeat(64), IPAddress: `192.0.2.${index + 1}`, IPPrefixLen: 24,
      Aliases: [`fixture-${name}`, name], DNSNames: [name] } } } }));
  const fresh = structuredClone(before);
  fresh[0].Id = 'a'.repeat(64);
  fresh[0].State.StartedAt = '2026-01-01T00:01:00Z';
  verifyRecreation(replacementProject, before, fresh, true);
  assert.throws(() => verifyRecreation(replacementProject, before, before, true), { message: 'KONG_REPLACEMENT_RECREATION' });
  assert.throws(() => verifyRecreation(replacementProject, before, fresh, false), { message: 'KONG_REPLACEMENT_RECREATION' });
  for (const [field, value] of Object.entries({ NetworkID: 'b'.repeat(64), EndpointID: 'c'.repeat(64),
    IPAddress: '192.0.2.9', Aliases: ['substitute'], DNSNames: ['other'], IPPrefixLen: 25, Gateway: '192.0.2.20' })) {
    const changed = structuredClone(fresh);
    changed[2].NetworkSettings.Networks[`supabase_network_${replacementProject}`][field] = value;
    assert.throws(() => verifyRecreation(replacementProject, before, changed, true), { message: 'KONG_REPLACEMENT_RECREATION' });
  }
  fresh[2].NetworkSettings.Networks[`supabase_network_${replacementProject}`].Aliases.reverse();
  verifyRecreation(replacementProject, before, fresh, true);
  fresh[2].State.StartedAt = fresh[0].State.StartedAt;
  assert.throws(() => verifyRecreation(replacementProject, before, fresh, true), { message: 'KONG_REPLACEMENT_RECREATION' });
});

test('replacement recreation checks the new container before starting it', t => {
  const root = mkdtempSync(join(tmpdir(), 'editlow-recreate-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, 'kong.json'), renderConfig(replacementProject).bytes);
  const kong = validateImageLock().images.kong;
  const oldId = '1'.repeat(64);
  const nextId = '2'.repeat(64);
  const gateway = { Id: oldId, Name: `/supabase_kong_${replacementProject}`, Image: kong.configDigest,
    Config: { Image: `${kong.repository}@${kong.digest}`, Entrypoint: ['/bin/sh'], Cmd: ['-ec', 'fixture'], Env: [], Labels: {} },
    HostConfig: {}, Mounts: [], State: { Running: true, Pid: 100, StartedAt: '2026-01-01T00:00:00Z' } };
  const created = structuredClone(gateway);
  created.Id = nextId;
  created.State = { Status: 'created', Pid: 0 };
  const trace = [];
  let oldRemains = false;
  function command(file, args) {
    assert.equal(file, 'docker');
    trace.push(args[1]);
    switch (args[1]) {
      case 'rm': return oldId;
      case 'ls': return oldRemains ? oldId : '';
      case 'create': assert.ok(args.includes(gateway.Config.Image)); return nextId;
      case 'inspect': return JSON.stringify([created]);
      case 'start': return nextId;
      default: throw Error('Unexpected operation');
    }
  }
  const run = () => recreateReplacementGateway({ project: replacementProject, root, gateway, command });
  assert.deepEqual(run(), { id: nextId, oldId });
  assert.deepEqual(trace.splice(0), ['rm', 'ls', 'create', 'inspect', 'start']);
  created.Config.Cmd = ['unapproved'];
  assert.throws(run, { message: 'KONG_REPLACEMENT_RECREATION' });
  assert.deepEqual(trace.splice(0), ['rm', 'ls', 'create', 'inspect']);
  oldRemains = true;
  assert.throws(run, { message: 'KONG_REPLACEMENT_RECREATION' });
  assert.deepEqual(trace, ['rm', 'ls']);
});

test('Realtime proof requires active project routes, no target alias, and working isolated DNS', () => {
  const positive = gatewayFixture();
  positive.services.push({ id: 'other-service', name: 'public-rest', host: 'supabase_rest_editlow-ci-11-1' });
  positive.routes.push({ name: 'public-rest', paths: ['/rest/v1/'], service: { id: 'other-service' } });
  assert.equal(verifyRealtimeDnsSnapshot(positive), true);
  assert.throws(() => proveRealtimeDisabled(positive), { message: 'KONG_WORKER_DNS_CACHE_UNVERIFIED' });
  for (const [id, change] of [
    ['REALTIME_CONFIGURATION', fixture => { fixture.configuredDisabled = false; }],
    ['REALTIME_SERVICE_MAPPING', fixture => { fixture.services[0].host = `supabase_realtime_${fixture.project}`; }],
    ['REALTIME_SERVICE_MAPPING', fixture => { fixture.services[0].protocol = 'ws'; }],
    ['REALTIME_SERVICE_MAPPING', fixture => { fixture.services[0].port = 4001; }],
    ['REALTIME_SERVICE_MAPPING', fixture => { fixture.routes[0].service.id = 'realtime-v1-rest'; }],
    ['REALTIME_SERVICE_MAPPING', fixture => {
      fixture.services.push({ id: 'other', name: 'alternate', host: 'realtime-dev' });
    }],
    ['GATEWAY_DOCKER_INSPECTION', fixture => { fixture.network.Containers.outsider = {}; }],
    ['GATEWAY_DOCKER_INSPECTION', fixture => { fixture.containers[1].Name = `/supabase_realtime_${fixture.project}`; }],
    ['GATEWAY_DOCKER_INSPECTION', fixture => {
      fixture.containers[1].NetworkSettings.Networks[fixture.network.Name].Aliases.push('Realtime-Dev.');
    }],
    ['REALTIME_ROUTE_INVENTORY', fixture => { fixture.routes.push({ name: 'override', paths: ['/realtime/v1/websocket'] }); }],
    ['REALTIME_ROUTE_INVENTORY', fixture => {
      fixture.services.push({ id: 'other-service', name: 'public-rest', host: 'supabase_rest_editlow-ci-11-1' });
      fixture.routes.push({ name: 'alternate', paths: ['/realtime/v1/api/alternate'], service: { id: 'other-service' } });
    }],
    ['REALTIME_ROUTE_INVENTORY', fixture => {
      fixture.routes.push({ name: 'alternate', paths: ['/elsewhere'], service: { id: 'realtime-v1-ws' } });
    }],
    ['REALTIME_ROUTE_INVENTORY', fixture => { fixture.routes[0].protocols = ['https']; }],
    ['REALTIME_ROUTE_INVENTORY', fixture => { fixture.routes[0].path_handling = 'v1'; }],
    ['REALTIME_ROUTE_INVENTORY', fixture => { fixture.upstreams.push({ name: 'realtime-dev' }); }],
    ['GATEWAY_DNS_RESOLVER_EQUIVALENCE', fixture => { fixture.gateway.Mounts.push({ Destination: '/etc/hosts' }); }],
    ['GATEWAY_DNS_RESOLVER_EQUIVALENCE', fixture => { fixture.gateway.Config.Env.push('LOCALDOMAIN=example.test'); }],
    ['GATEWAY_DNS_RESOLVER_EQUIVALENCE', fixture => { fixture.gateway.Config.Env.push('RES_OPTIONS=ndots:1'); }],
    ['GATEWAY_DNS_RESOLVER_EQUIVALENCE', fixture => { fixture.gateway.HostConfig.DnsSearch = ['example.test']; }],
    ['GATEWAY_DOCKER_INSPECTION', fixture => { fixture.gateway.HostConfig.ExtraHosts = ['realtime-dev:192.0.2.1']; }],
    ['GATEWAY_DNS_RESOLVER_EQUIVALENCE', fixture => { fixture.resolver.config.dns_hostsfile = '/tmp/hosts'; }],
    ['GATEWAY_DNS_RESOLVER_EQUIVALENCE', fixture => { fixture.resolver.config.dns_resolver = '192.0.2.53'; }],
    ['GATEWAY_DNS_RESOLVER_EQUIVALENCE', fixture => { fixture.resolver.config.dns_order = 'LAST,SRV,A,CNAME'; }],
    ['GATEWAY_DNS_RESOLVER_EQUIVALENCE', fixture => { fixture.resolver.config.nginx_main_env = 'LOCALDOMAIN=example.test'; }],
    ['GATEWAY_DNS_RESOLVER_EQUIVALENCE', fixture => { fixture.resolver.hosts += '192.0.2.1 realtime-dev\n'; }],
    ['GATEWAY_DNS_RESOLVER_EQUIVALENCE', fixture => {
      fixture.resolver.hosts += `192.0.2.1 supabase_realtime_${fixture.project}\n`;
    }],
    ['GATEWAY_DNS_RESOLVER_EQUIVALENCE', fixture => { fixture.resolver.resolvConf += 'nameserver 192.0.2.53\n'; }],
    ['GATEWAY_DNS_RESOLVER_EQUIVALENCE', fixture => { fixture.resolver.resolvConf += 'lookup unknown\n'; }],
    ['GATEWAY_DNS_RESOLVER_EQUIVALENCE', fixture => { fixture.resolver.resolvConf += 'options attempts:-1\n'; }],
    ['GATEWAY_DNS_RESOLVER_EQUIVALENCE', fixture => { fixture.resolver.resolvConf += 'options timeout\n'; }],
    ['GATEWAY_DNS_RESOLVER_EQUIVALENCE', fixture => { fixture.resolver.resolvConf += 'options timeout:1.5\n'; }],
    ['GATEWAY_DNS_RESOLVER_EQUIVALENCE', fixture => { fixture.resolver.resolvConf += 'options timeout:31\n'; }],
    ['GATEWAY_DNS_RESOLVER_EQUIVALENCE', fixture => { fixture.resolver.resolvConf += 'options attempts:6\n'; }],
    ['GATEWAY_DNS_RESOLVER_EQUIVALENCE', fixture => { fixture.resolver.resolvConf += 'options attempts:2 edns0\n'; }],
    ['GATEWAY_DNS_RESOLVER_EQUIVALENCE', fixture => { fixture.resolver.resolvConf += 'options attempts:2\noptions attempts:5\n'; }],
    ['KONG_DNS_CACHE_POLICY', fixture => { fixture.resolver.config.dns_valid_ttl = '3600'; }],
    ['KONG_DNS_CACHE_POLICY', fixture => { fixture.resolver.config.dns_stale_ttl = '3600'; }],
    ['KONG_DNS_CACHE_POLICY', fixture => { delete fixture.resolver.config.dns_stale_ttl; }],
    ['KONG_DNS_CACHE_POLICY', fixture => { fixture.runtimePolicy.validTtl = 0; }],
    ['KONG_DNS_CACHE_POLICY', fixture => { fixture.runtimePolicy.staleTtl = 0; }],
    ['KONG_DNS_CACHE_POLICY', fixture => { delete fixture.runtimePolicy.staleTtl; }],
    ['GATEWAY_DNS_CONTROL', fixture => { fixture.dns.rest = []; }],
    ['REALTIME_DNS_TARGET', fixture => { fixture.dns.upstreams[0][0] = ['172.18.0.77']; }],
    ['REALTIME_DNS_TARGET', fixture => { fixture.dns.upstreams[0][2] = ['unexpected-upstream']; }],
    ['REALTIME_DNS_TARGET', fixture => { fixture.dns.upstreams[1][1] = ['2001:db8::1']; }],
  ]) {
    const fixture = gatewayFixture();
    change(fixture);
    assert.throws(() => proveRealtimeDisabled(fixture), error => gatewayFailureId(error) === id);
  }
});

test('gateway evidence collection fails closed on Docker, Admin API, and DNS command errors', async t => {
  const fixture = gatewayFixture();
  const invalid = (message, code) => Object.assign(new Error(message), { code });
  let fail;
  let pages;
  let adminArgs;
  let searchDomains = [];
  let effectiveOptions = ['5', '2000'];
  function command(file, args) {
    if (file === 'docker') {
      assert.deepEqual(args, ['network', 'inspect', fixture.network.Name]);
      if (fail === 'docker') throw invalid('raw Docker fixture output', 'EACCES');
      if (fail === 'docker-timeout') throw invalid('raw Docker fixture output', 'ETIMEDOUT');
      return JSON.stringify([fixture.network]);
    }
    if (file === 'python3') {
      assert.deepEqual(args.slice(-2), ['fixture.toml', fixture.project]);
      return 'disabled';
    }
    assert.equal(file, 'sudo');
    if (args[1] === 'python3') {
      assert.equal(args.at(-1), '100');
      return JSON.stringify(fixture.resolver);
    }
    assert.deepEqual(args.slice(0, 6), ['-n', 'nsenter', '--target', '100', '--net', '--']);
    if (args[6] === 'curl') {
      if (fail === 'admin-timeout') throw invalid('raw Admin API fixture output', 'ETIMEDOUT');
      if (fail === 'admin-http') throw invalid('raw Admin API fixture output', 22);
      const url = new URL(args.at(-1));
      assert.equal(url.origin, 'http://127.0.0.1:8001');
      const resource = url.pathname.slice(1);
      if (resource === '') {
        return JSON.stringify({ version: '2.8.1', configuration: {
          dns_valid_ttl: fixture.runtimePolicy.validTtl, dns_stale_ttl: fixture.runtimePolicy.staleTtl,
        } }) + '\n200';
      }
      adminArgs = args.slice(7, -1);
      const body = JSON.stringify({ data: fixture[resource] });
      return pages ?? (args.includes('--write-out') ? `${body}\n200` : body);
    }
    if (args.includes('control')) {
      assert.deepEqual(args.slice(-4, -2), effectiveOptions);
      assert.equal(args.at(-1), `supabase_rest_${fixture.project}`);
      if (fail === 'control-timeout') throw invalid('raw control DNS fixture output', 'ETIMEDOUT');
      return JSON.stringify(fixture.dns.rest);
    }
    const targets = ['realtime-dev', `supabase_realtime_${fixture.project}`]
      .flatMap(name => [name, ...searchDomains.map(domain => `${name}.${domain}`)]);
    assert.deepEqual(args.slice(-targets.length - 3, -targets.length - 1), effectiveOptions);
    assert.deepEqual(args.slice(-targets.length - 1), ['targets', ...targets]);
    if (fail === 'target-timeout') throw invalid('raw target DNS fixture output', 'ETIMEDOUT');
    return JSON.stringify(fixture.dns.upstreams);
  }
  const collect = () => collectRealtimeEvidence({ project: fixture.project, containers: fixture.containers,
    configPath: 'fixture.toml', command });
  assert.equal(verifyRealtimeDnsSnapshot(collect()), true);
  for (const [scenario, id] of [
    ['docker', 'GATEWAY_DOCKER_INSPECTION'],
    ['docker-timeout', 'GATEWAY_DOCKER_INSPECTION'],
    ['admin-timeout', 'KONG_ADMIN_API'],
    ['admin-http', 'KONG_ADMIN_API'],
    ['control-timeout', 'GATEWAY_DNS_CONTROL'],
    ['target-timeout', 'REALTIME_DNS_TARGET'],
  ]) {
    fail = scenario;
    assert.throws(collect, { message: id });
  }
  fail = undefined;
  for (pages of ['malformed Admin API response\n200', '{"data":[],"next":"/routes?offset=fixture"}\n200']) {
    assert.throws(collect, { message: 'KONG_ADMIN_API' });
  }

  let redirectFollowed = false;
  const server = createServer((request, response) => {
    if (request.url === '/moved') redirectFollowed = true;
    response.writeHead(302, { Location: '/moved', 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ data: fixture.routes }));
  });
  await new Promise((resolve, reject) => server.listen(0, '127.0.0.1', resolve).once('error', reject));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const curl = process.platform === 'win32' ? 'curl.exe' : 'curl';
  pages = await new Promise((resolve, reject) => {
    const child = spawn(curl, [...adminArgs, `http://127.0.0.1:${server.address().port}/routes?size=1000`], { timeout: 8000 });
    let output = '';
    child.stdout.setEncoding('utf8').on('data', chunk => { output += chunk; });
    child.stderr.resume();
    child.once('error', reject);
    child.once('close', status => {
      if (status === 0) resolve(output);
      else reject(new Error('Loopback curl fixture failed'));
    });
  });
  assert.equal(redirectFollowed, false);
  // The valid-looking body must fail in the production collector before inventory parsing.
  assert.throws(collect, { message: 'KONG_ADMIN_API' });
  assert.throws(() => collectRealtimeEvidence({ project: fixture.project, containers: fixture.containers,
    configPath: 'fixture.toml', command, replacement: true }), { message: 'KONG_ADMIN_API' });

  pages = undefined;
  searchDomains = ['example.test'];
  fixture.resolver.resolvConf += 'search example.test\n';
  fixture.dns.upstreams.push(...structuredClone(fixture.dns.upstreams));
  assert.equal(verifyRealtimeDnsSnapshot(collect()), true);
  fixture.dns.upstreams[3][0] = ['192.0.2.1'];
  assert.throws(() => proveRealtimeDisabled(collect()), { message: 'REALTIME_DNS_TARGET' });
  fixture.dns.upstreams[3][0] = 'not-found';
  fixture.resolver.hosts += '192.0.2.1 realtime-dev.example.test\n';
  assert.throws(collect, { message: 'GATEWAY_DNS_RESOLVER_EQUIVALENCE' });
  fixture.resolver.hosts = '127.0.0.1 localhost\n';
  fixture.resolver.resolvConf += 'options attempts:2\noptions timeout:3\n';
  effectiveOptions = ['2', '3000'];
  assert.equal(verifyRealtimeDnsSnapshot(collect()), true);
});

test('Realtime DNS recognizes only definitive negative answers and keeps positive records', async () => {
  const query = code => async (host, type) => {
    assert.equal(host, 'realtime-dev');
    assert.ok(['A', 'AAAA', 'CNAME'].includes(type));
    if (code) throw Object.assign(new Error('fixture DNS failure'), { code });
    return ['target-present'];
  };
  for (const code of ['ENOTFOUND', 'ENODATA']) {
    assert.deepEqual(await resolveDisabledTarget(query(code), 'realtime-dev'), ['not-found', 'not-found', 'not-found']);
  }
  for (const code of ['ETIMEOUT', 'ESERVFAIL', 'ECONNREFUSED']) {
    await assert.rejects(resolveDisabledTarget(query(code), 'realtime-dev'), { code });
  }
  assert.deepEqual(await resolveDisabledTarget(query(), 'realtime-dev'),
    [['target-present'], ['target-present'], ['target-present']]);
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
  // Synthetic prior evidence exercises only the handshake behavior.
  const gate = (evidence = true, signal) => verifyRealtimeHandshake({ ...fixture, signal }, evidence);
  assert.equal((await gate()).status, 403);
  assert.equal(received.headers.authorization, 'Bearer local-fixture-token');
  assert.equal(received.headers.upgrade, 'websocket');
  assert.equal(new URL(received.url, fixture.api).searchParams.get('apikey'), 'local-fixture-key');
  await assert.rejects(gate(false), { message: 'REALTIME_WEBSOCKET_HANDSHAKE' });
  respond = 503;
  assert.match((await gate()).outcome, /intentionally disabled upstream verified/);
  const overridden = gatewayFixture();
  overridden.gateway.Mounts.push({ Type: 'bind', Destination: '/etc/hosts' });
  overridden.gateway.Config.Env.push('LOCALDOMAIN=example.test');
  await assert.rejects(async () => gate(proveRealtimeDisabled(overridden)), { message: 'GATEWAY_DNS_RESOLVER_EQUIVALENCE' });
  const lastRequest = received;
  for (const options of ['attempts:0', 'timeout:0', 'attempts:0\noptions timeout:0']) {
    const unusable = gatewayFixture();
    unusable.resolver.resolvConf += `options ${options}\n`;
    await assert.rejects(async () => gate(proveRealtimeDisabled(unusable)), { message: 'GATEWAY_DNS_RESOLVER_EQUIVALENCE' });
  }
  for (const env of [
    ['KONG_DNS_VALID_TTL=3600'], ['KONG_DNS_STALE_TTL=3600'],
    ['KONG_DNS_VALID_TTL=3600', 'KONG_DNS_STALE_TTL=3600'], ['KONG_DNS_VALID_TTL=0', 'KONG_DNS_STALE_TTL=0'],
  ]) {
    const overriddenTtl = gatewayFixture();
    overriddenTtl.gateway.Config.Env.push(...env);
    await assert.rejects(async () => gate(proveRealtimeDisabled(overriddenTtl)), { message: 'KONG_DNS_CACHE_POLICY' });
  }
  await assert.rejects(async () => gate(proveRealtimeDisabled(gatewayFixture())), { message: 'KONG_WORKER_DNS_CACHE_UNVERIFIED' });
  assert.equal(received, lastRequest);
  await assert.rejects(gate(false), { message: 'REALTIME_WEBSOCKET_HANDSHAKE' });
  respond = 404;
  await assert.rejects(gate(), { message: 'REALTIME_WEBSOCKET_HANDSHAKE' });
  respond = 101;
  await assert.rejects(gate(), { message: 'REALTIME_WEBSOCKET_HANDSHAKE' });
  respond = 0;
  await assert.rejects(gate(), { message: 'REALTIME_WEBSOCKET_HANDSHAKE' });
  respond = -1;
  await assert.rejects(gate(true, AbortSignal.timeout(100)), { message: 'REALTIME_WEBSOCKET_HANDSHAKE' });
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

test('TAP rejects interior plans and malformed or contradictory diagnostics', () => {
  const first = 'ok 1 - Example';
  const check = (records, count = 1) => requireTestResults({ status: 0,
    stdout: tapFixture(records, count === 1 ? '1..1' : '', count) }, count);
  check(`${first}\n  ---\n  duration_ms: 1\n  detail: |-\n    a legitimate multiline diagnostic\n  ...`);
  for (const prefix of [' \u000b', ' \u000c', ' \t', '\u000b ', '\u000c ', '\t ', '  \u000b', '  \u000c',
    '  \t', '\u00a0 ', ' \u007f', ' \u009f', ' \uffff', ' ', '   ']) {
    assert.throws(() => check(`${first}\n${prefix}---\n  detail: legitimate scalar\n  ...`), /Malformed or unnamed TAP/);
  }
  const diagnostic = tapFixture(`${first}\n  ---\n  detail: "valid\tUnicode \u0085 \u{1f3ac} and \\u000b"`
    + '\n  stack: |-\n    first line\n    \tsecond line\n  ...');
  for (const lineBreak of ['\n', '\r\n', '\r']) {
    requireTestResults({ status: 0, stdout: diagnostic.replaceAll('\n', lineBreak) }, 1, ['Example']);
  }
  assert.throws(() => check(`${first}\n1..2\nok 2 - Other`, 2), /result appears after the plan/);
  for (const malformed of [
    `${first}\n  ---\n  type: 'test'\n  not ok 2 - contradictory record\n  ...`,
    `${first}\n  ---\n  stack: |-\n    not ok 2 - disguised record\n  ...`,
    `${first}\n  ---\n  stack: |-\n    \tnot ok 2 - tab-prefixed record\n  ...`,
    `${first}\n  ---\n  missing colon\n  ...`,
    `${first}\n  ---\n \ttype: 'test'\n  ...`,
    `${first}\n  ---\n  type: 'test'\n ...`,
    `${first}\n  ---\n  type: 'test'\n  ---\n  ...`,
  ]) assert.throws(() => check(malformed), /TAP.*diagnostic/);
});

test('TAP diagnostics require valid scalars and a child plan for suites', () => {
  const first = 'ok 1 - Required';
  const result = (rows, plan = '1..1', suites = 0) => ({ status: 0,
    stdout: tapFixture(rows.join('\n'), plan).replace('# suites 0', `# suites ${suites}`) });
  requireTestResults(result([first, '  ---', '  duration_ms: 1', '  detail:', "    - 'a closed string'",
    '    - "another closed string"', '  stack: |-', '    one line of diagnostic text', '  ...']), 1, ['Required']);
  for (const field of ["detail: 'unclosed", 'detail: "unclosed', 'detail: [unterminated', 'detail: {"truncated":',
    'detail: valid\n    unexpected: nested', 'detail: |2\n   underindented']) {
    assert.throws(() => requireTestResults(result([first, '  ---', `  ${field}`, '  ...']), 1, ['Required']), /TAP diagnostic/);
  }
  for (const child of [[], ['# Subtest: Unapproved'], ['# Subtest: Unapproved', '    1..0']]) {
    const extra = [...child, 'ok 2 - Unapproved', '  ---', "  type: 'suite'", '  ...'];
    assert.throws(() => requireTestResults(result([first, ...extra], '1..2', 1), 1, ['Required']), /no reconciled child plan/);
  }
});

test('TAP diagnostics reject duplicate flow keys and literal NULs', () => {
  const result = detail => ({ status: 0, stdout: tapFixture(`ok 1 - Required\n  ---\n${detail}\n  ...`) });
  requireTestResults(result('  detail: [{"status":"a","escaped":"\\u0000"},{"status":"b","text":"\\\"status\\\": }"}]'), 1, ['Required']);
  requireTestResults(result('  stack: |-\n    escaped text \\0'), 1, ['Required']);
  const allowed = 'tabs\there \u0085 \u00a0 \u2028 \u2029 \ufffd \u{1f3ac}';
  const valid = result(`  plain: ${allowed}\n  single: '${allowed}'\n  double: "${allowed}"\n`
    + '  escaped: "\\u0001 \\u007f \\u0080 \\u009f \\u0085 \\uD83C\\uDFAC"\n'
    + '  stack: |-\n    first line\n    \tindented content');
  for (const lineBreak of ['\n', '\r\n', '\r']) {
    requireTestResults({ ...valid, stdout: valid.stdout.replaceAll('\n', lineBreak) }, 1, ['Required']);
  }
  const scalarStyles = [value => `  plain: before${value}after`, value => `  single: 'before${value}after'`,
    value => `  double: "before${value}after"`, value => `  stack: |-\n    first line\n    before${value}after`,
    value => `  folded: >-\n    first line\n    ${value}\n    last line`,
    value => `  nested:\n    - {"message":"before${value}after"}`];
  for (const literal of ['\u0001', '\u000b', '\u001f', '\u007f', '\u0080', '\u009f', '\ud800', '\udfff', '\ufffe', '\uffff']) {
    for (const scalar of scalarStyles) {
      assert.throws(() => requireTestResults(result(scalar(literal)), 1, ['Required']), /Forbidden literal character/);
    }
  }
  for (const detail of [
    '  detail: {"status":"fail","status":"pass"}',
    '  detail: [{"nested":{"status":"fail","st\\u0061tus":"pass"}}]',
    '  detail: {"tab\tkey":"fail","tab\\tkey":"pass"}',
  ]) assert.throws(() => requireTestResults(result(detail), 1, ['Required']), /Duplicate TAP diagnostic flow mapping key/);
  for (const detail of ['  stack: |-\n    literal \0 byte', '  detail: "NUL \0 in a quoted scalar"',
    "  detail: 'NUL \0 in a single-quoted scalar'"]) {
    assert.throws(() => requireTestResults(result(detail), 1, ['Required']), /Literal NUL in TAP output/);
  }
});

test('required case reporting waits for process success and TAP reconciliation', () => {
  const stdout = tapFixture('ok 1 - Required');
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const failed = spawnSync(process.execPath, ['-e', `process.stdout.write(${JSON.stringify(stdout)}); process.exitCode = 1`],
    { env, encoding: 'utf8', timeout: 10000 });
  assert.equal(failed.status, 1);
  assert.equal(failed.stdout, stdout);
  const messages = [];
  const options = { reportCase: (...message) => messages.push(message) };
  assert.throws(() => requireTestResults(failed, 1, ['Required'], options), /Required Node test process failed/);
  assert.throws(() => requireTestResults({ status: 0, stdout: stdout.replace('# fail 0', '# fail 1') }, 1,
    ['Required'], options), /Expected TAP summary/);
  assert.throws(() => requireTestResults({ status: 0, stdout }, 1, ['Required', 'Missing'], options), /Required case/);
  assert.deepEqual(messages, []);
  requireTestResults({ status: 0, stdout }, 1, ['Required'], options);
  assert.deepEqual(messages, [['Required', 'PASS']]);
});

test('offline accounting rejects substitution of an original hardening or lifecycle case', () => {
  const run = names => requireTestResults({ status: 0, stdout: tapFixture(names.map((name, index) =>
    `ok ${index + 1} - ${name}`).join('\n'), `1..${names.length}`, names.length) }, hardeningCases.length, hardeningCases);
  run(hardeningCases);
  const stock = 'Realtime proof requires active project routes, no target alias, and working isolated DNS';
  assert.ok(hardeningCases.includes(stock));
  assert.throws(() => run(hardeningCases.map(name => name === stock ? 'unrelated passing fixture' : name)), /Required case/);
  const shell = names => requireLifecycleResults({ status: 0, stdout: names.join('\n') });
  assert.equal(lifecycleCases.length, 30);
  shell(lifecycleCases);
  assert.throws(() => shell(lifecycleCases.slice(0, -1)), /did not all run exactly once/);
  assert.throws(() => shell([...lifecycleCases.slice(0, -1), `${lifecycleCases.at(-1)} `]), /did not all run exactly once/);
  const target = 'PASS: Stage 2A runtime foreign-volume.';
  assert.ok(lifecycleCases.includes(target));
  for (const title of ['PASS: unrelated fixture.', `${target} renamed`, lifecycleCases[0]]) {
    assert.throws(() => shell(lifecycleCases.map(name => name === target ? title : name)), /did not all run exactly once/);
  }
});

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
