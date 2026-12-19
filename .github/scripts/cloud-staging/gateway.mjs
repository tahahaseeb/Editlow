import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { request } from 'node:http';

export function proveRealtimeDisabled({ project, configuredDisabled, gateway, network, containers, routes, services, upstreams, dns }) {
  const gatewayName = `supabase_kong_${project}`;
  const networkName = `supabase_network_${project}`;
  const upstreamHost = `supabase_realtime_${project}`;
  assert.equal(configuredDisabled, true);
  assert.equal(gateway.Name, `/${gatewayName}`);
  assert.equal(network.Name, networkName);
  assert.equal(network.Labels['com.supabase.cli.project'], project);
  assert.deepEqual(Object.keys(gateway.NetworkSettings.Networks), [networkName]);
  assert.ok(gateway.Config.Env.includes('KONG_DATABASE=off'));
  assert.ok(gateway.Config.Env.includes('KONG_DECLARATIVE_CONFIG=/home/kong/kong.yml'));
  assert.ok(!gateway.Config.Env.some(value => /^KONG_DNS_(RESOLVER|HOSTSFILE)=/.test(value)));
  assert.ok(!gateway.HostConfig.ExtraHosts?.length && !gateway.HostConfig.Dns?.length);
  assert.deepEqual(gateway.NetworkSettings.Ports?.['8000/tcp'], [{ HostIp: '127.0.0.1', HostPort: '54321' }]);
  assert.ok(!gateway.NetworkSettings.Ports?.['8001/tcp']?.length);
  assert.ok(!gateway.NetworkSettings.Ports?.['8444/tcp']?.length);

  const networkIds = Object.keys(network.Containers ?? {}).sort();
  assert.deepEqual(networkIds, containers.map(container => container.Id).sort());
  assert.ok(networkIds.includes(gateway.Id));
  const rest = containers.find(container => container.Name === `/supabase_rest_${project}`);
  const restAddress = rest?.NetworkSettings.Networks[networkName]?.IPAddress;
  assert.ok(restAddress);
  assert.deepEqual(dns.rest, [restAddress]);
  assert.deepEqual(dns.upstream, ['not-found', 'not-found', 'not-found']);
  for (const container of containers) {
    const endpoint = container.NetworkSettings.Networks[networkName];
    assert.equal(endpoint?.NetworkID, network.Id);
    assert.equal(container.Config.Labels['com.supabase.cli.project'], project);
    assert.ok(![container.Name.slice(1), container.Config.Hostname, ...(endpoint.Aliases ?? []),
      ...(endpoint.DNSNames ?? [])].includes(upstreamHost));
    assert.doesNotMatch(container.Config.Image, /(?:^|\/)realtime(?=[:@]|$)/i);
  }

  // The pinned Kong template defines no named upstreams. A named upstream
  // could change where the approved service host resolves.
  assert.deepEqual(upstreams, []);
  const approved = [
    ['realtime-v1-rest', '/realtime/v1/api', 'http', '/api'],
    ['realtime-v1-ws', '/realtime/v1/', 'ws', '/socket'],
  ];
  const names = approved.map(([name]) => name);
  const realtimeServices = services.filter(service => /realtime/i.test(service.name) || /realtime/i.test(service.host));
  assert.deepEqual(realtimeServices.map(service => service.name).sort(), names);
  const realtimeServiceIds = new Set(realtimeServices.map(service => service.id));
  const namespace = '/realtime/v1';
  const realtimeRoutes = [];
  for (const route of routes) {
    assert.ok(!route.expression && Array.isArray(route.paths) && route.paths.length > 0);
    assert.ok(route.paths.every(path => /^\/[a-zA-Z0-9/._~-]*$/.test(path)));
    if (/realtime/i.test(route.name) || realtimeServiceIds.has(route.service?.id)
        || route.paths.some(path => {
          const prefix = path.toLowerCase();
          return prefix.startsWith(namespace) || namespace.startsWith(prefix);
        })) realtimeRoutes.push(route);
  }
  assert.deepEqual(realtimeRoutes.map(route => route.name).sort(), names);
  for (const [name, prefix, protocol, targetPath] of approved) {
    const route = realtimeRoutes.find(entry => entry.name === name);
    assert.deepEqual(route.paths, [prefix]);
    assert.deepEqual([...route.protocols].sort(), ['http', 'https']);
    assert.equal(route.strip_path, true);
    assert.equal(route.path_handling, 'v0');
    assert.ok(!route.hosts?.length && !route.methods?.length && !route.snis?.length
      && !Object.keys(route.headers ?? {}).length && !route.preserve_host);
    const service = realtimeServices.find(entry => entry.name === name);
    assert.ok(service.id && route.service?.id === service.id);
    assert.equal(service.host, upstreamHost);
    assert.equal(service.port, 4000);
    assert.equal(service.protocol, protocol);
    assert.equal(service.path, targetPath);
    assert.ok(service.enabled !== false);
  }
  return true;
}

export function realtimeOutcome(status, disabledUpstreamVerified) {
  if ([401, 403].includes(status)) return 'handshake refused; authorization layer not established';
  if (disabledUpstreamVerified === true && [502, 503].includes(status)) {
    return 'intentionally disabled upstream verified; live Realtime authorization not tested';
  }
  throw new Error('Realtime handshake returned an unexpected or ambiguous result');
}

export function realtimeHandshake({ api, key, token, signal = AbortSignal.timeout(10000) }) {
  const endpoint = new URL('/realtime/v1/websocket', api);
  endpoint.searchParams.set('vsn', '1.0.0');
  endpoint.searchParams.set('apikey', key);
  return new Promise((resolve, reject) => {
    const probe = request(endpoint, {
      agent: false,
      signal,
      headers: {
        apikey: key,
        Authorization: `Bearer ${token}`,
        Origin: api,
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Version': '13',
        'Sec-WebSocket-Key': randomBytes(16).toString('base64'),
      },
    });
    probe.once('upgrade', (_response, socket) => {
      socket.destroy();
      reject(new Error('Unexpected Realtime WebSocket upgrade'));
    });
    probe.once('response', response => {
      response.destroy();
      resolve(response.statusCode);
    });
    probe.once('error', reject);
    probe.end();
  });
}
