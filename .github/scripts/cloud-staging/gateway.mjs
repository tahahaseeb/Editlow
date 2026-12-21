import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createSocket } from 'node:dgram';
import { request } from 'node:http';
import { createConnection, isIP } from 'node:net';
import { readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { renderConfig, validateImageLock, verifyMountedConfig } from './kong-bootstrap.mjs';

const realtimeAlias = 'realtime-dev';
const realtimeContainerName = project => `supabase_realtime_${project}`;
const postgrestContainerName = project => `supabase_rest_${project}`;
const dnsTypes = ['A', 'AAAA', 'CNAME'];
const resolverPaths = ['/etc/hosts', '/etc/resolv.conf', '/usr/local/kong/.kong_env'];
const resolverOverrides = /^(?:LOCALDOMAIN|RES_OPTIONS|HOSTALIASES|RESOLV_CONF|KONG_DNS_RESOLVER|KONG_DNS_HOSTSFILE|KONG_NGINX_MAIN_ENV|KONG_NGINX_(?:HTTP|STREAM)_RESOLVER(?:_TIMEOUT)?)=/;
const ttlOverrides = /^KONG_DNS_(?:VALID|STALE)_TTL=/;

class GatewayVerificationError extends Error {}

export function gatewayFailureId(error) {
  return error instanceof GatewayVerificationError ? error.message : '';
}

export function gatewayCheck(id, check) {
  try {
    return check();
  } catch {
    throw new GatewayVerificationError(id);
  }
}

export async function resolveDisabledTarget(resolve, target) {
  return Promise.all(dnsTypes.map(async type => {
    try {
      return await resolve(target, type);
    } catch (error) {
      if (error.code === 'ENOTFOUND' || error.code === 'ENODATA') return 'not-found';
      throw error;
    }
  }));
}

function resolverProfile(gateway, resolver, project, replacement = false) {
  gatewayCheck('KONG_DNS_CACHE_POLICY', () => {
    assert.ok(!gateway.Config.Env.some(entry => ttlOverrides.test(entry)));
    assert.ok(resolver.config.dns_valid_ttl === undefined || resolver.config.dns_valid_ttl === 'NONE');
    assert.equal(resolver.config.dns_stale_ttl, '4');
  });
  return gatewayCheck('GATEWAY_DNS_RESOLVER_EQUIVALENCE', () => {
    assert.ok(!gateway.Config.Env.some(entry => resolverOverrides.test(entry)));
    assert.ok(gateway.Config.Env.every(entry => !entry.startsWith('KONG_PREFIX=')
      || /^KONG_PREFIX=\/usr\/local\/kong\/?$/.test(entry)));
    assert.ok(!gateway.HostConfig.ExtraHosts?.length && !gateway.HostConfig.Dns?.length
      && !gateway.HostConfig.DnsSearch?.length && !gateway.HostConfig.DnsOptions?.length);
    assert.ok(Array.isArray(gateway.Mounts));
    for (const destination of [...gateway.Mounts.map(mount => mount.Destination), ...Object.keys(gateway.HostConfig.Tmpfs ?? {})]) {
      assert.ok(typeof destination === 'string' && destination.startsWith('/'));
      const mount = posix.resolve(destination);
      assert.ok(mount !== '/' && resolverPaths.every(path => path !== mount && !path.startsWith(`${mount}/`)));
    }

    const config = resolver.config;
    assert.ok(['/usr/local/kong', '/usr/local/kong/'].includes(config.prefix));
    assert.equal(config.dns_hostsfile, '/etc/hosts');
    assert.deepEqual(config.dns_order?.split(',').map(type => type.trim()), ['LAST', 'A', 'CNAME']);
    assert.ok(config.dns_resolver === undefined || ['NONE', '127.0.0.11', '127.0.0.11:53'].includes(config.dns_resolver));
    assert.ok(!config.nginx_main_env && !config.nginx_http_resolver && !config.nginx_stream_resolver);

    const nameservers = [];
    const domains = new Set();
    // Kong 2.8.1 defaults to 5 attempts and 2 seconds. Its resolv.conf
    // parser applies a single option per line and ignores multi-option lines.
    const effective = { attempts: 5, timeout: 2 };
    const seenOptions = new Set();
    for (const line of resolver.resolvConf.split(/\r?\n/)) {
      const content = line.split(/[;#]/, 1)[0].trim();
      if (!content) continue;
      const [directive, ...values] = content.split(/\s+/);
      assert.ok(values.length > 0);
      if (directive === 'nameserver') {
        assert.equal(values.length, 1);
        nameservers.push(values[0]);
      } else if (directive === 'search' || directive === 'domain') {
        assert.ok(values.length <= (directive === 'domain' ? 1 : 6));
        for (const value of values) {
          if (value === '.') continue;
          const domain = value.toLowerCase().replace(/\.$/, '');
          assert.ok(domain.length <= 253 && domain.split('.').every(label =>
            /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)));
          domains.add(domain);
        }
      } else {
        assert.equal(directive, 'options');
        assert.ok(values.every(value => /^(?:(?:ndots|timeout|attempts):\d+|rotate|edns0|trust-ad)$/.test(value)));
        for (const value of values) {
          const option = value.match(/^(attempts|timeout):(\d+)$/);
          if (!option) continue;
          const [, name, digits] = option;
          const number = Number(digits);
          // Only accept bounded, usable options that the pinned parser actually applies.
          assert.ok(values.length === 1 && !seenOptions.has(name));
          assert.ok(Number.isSafeInteger(number) && number >= 1 && number <= (name === 'attempts' ? 5 : 30));
          seenOptions.add(name);
          effective[name] = number;
        }
      }
    }
    assert.deepEqual(nameservers, ['127.0.0.11']);
    assert.ok(domains.size <= 6);

    // Check the bare names and every applicable suffix regardless of Kong's lookup order.
    const candidates = name => [name, ...[...domains].map(domain => `${name}.${domain}`)];
    const targets = [realtimeAlias, realtimeContainerName(project)].flatMap(candidates);
    const backends = replacement ? {
      auth: candidates(`supabase_auth_${project}`), rest: candidates(postgrestContainerName(project)),
    } : null;
    const checked = new Set([...targets, ...candidates(postgrestContainerName(project)), ...(backends?.auth ?? [])]);
    assert.ok([...checked].every(name => name.length <= 253));
    for (const line of resolver.hosts.split(/\r?\n/)) {
      const content = line.split('#', 1)[0].trim();
      if (!content) continue;
      const [address, ...aliases] = content.split(/\s+/);
      assert.ok(isIP(address) && aliases.length > 0);
      assert.ok(!aliases.some(alias => checked.has(alias.toLowerCase().replace(/\.$/, ''))));
    }
    return { targets, attempts: effective.attempts, timeoutMs: effective.timeout * 1000, ...(replacement ? { backends } : {}) };
  });
}

function parseReplacementAdminJson(source) {
  const scopes = [];
  for (const [token, separator] of source.matchAll(/"(?:[^"\\]|\\[\s\S])*"([ \t\r\n]*:)?|[{}]/g)) {
    if (token === '{') scopes.push(new Set());
    else if (token === '}') scopes.pop();
    else if (separator && scopes.length) {
      const key = JSON.parse(token.slice(0, -separator.length));
      const scope = scopes.at(-1);
      assert.ok(!scope.has(key), 'Duplicate Admin JSON member');
      scope.add(key);
    }
  }
  return JSON.parse(source);
}

export function collectRealtimeEvidence({ project, containers, configPath, command, replacement = false }) {
  const { gateway, network } = gatewayCheck('GATEWAY_DOCKER_INSPECTION', () => {
    const gateway = containers.find(container => container.Name === `/supabase_kong_${project}`);
    assert.ok(gateway?.State.Running && Number.isSafeInteger(gateway.State.Pid) && gateway.State.Pid > 0);
    const networks = JSON.parse(command('docker', ['network', 'inspect', `supabase_network_${project}`]));
    assert.ok(Array.isArray(networks) && networks.length === 1);
    return { gateway, network: networks[0] };
  });
  const configuredDisabled = gatewayCheck('REALTIME_CONFIGURATION', () => {
    const disabled = command('python3', ['-c', `import sys, tomllib
with open(sys.argv[1], 'rb') as file:
    config = tomllib.load(file)
assert config['project_id'] == sys.argv[2] and config['realtime']['enabled'] is False
print('disabled')`, configPath, project]);
    assert.equal(disabled, 'disabled');
    return true;
  });

  // Read the files Kong uses from the inspected container's filesystem, not the runner's.
  // Only resolution-related settings are returned from Kong's generated configuration.
  const resolver = gatewayCheck('GATEWAY_DNS_RESOLVER_EQUIVALENCE', () =>
    JSON.parse(command('sudo', ['-n', 'python3', '-c', `import json, os, sys
from pathlib import Path
os.chroot(Path('/proc') / sys.argv[1] / 'root')
os.chdir('/')
keys = {'prefix', 'dns_hostsfile', 'dns_order', 'dns_resolver', 'dns_valid_ttl', 'dns_stale_ttl', 'nginx_main_env',
        'nginx_http_resolver', 'nginx_stream_resolver'}
config = {}
for line in Path('/usr/local/kong/.kong_env').read_text(encoding='utf-8').splitlines():
    name, _, value = line.partition('=')
    name = name.strip()
    if name in keys:
        assert name not in config
        config[name] = value.strip()
print(json.dumps({'config': config, 'hosts': Path('/etc/hosts').read_text(encoding='utf-8'),
                  'resolvConf': Path('/etc/resolv.conf').read_text(encoding='utf-8')}))`, String(gateway.State.Pid)])));
  const profile = resolverProfile(gateway, resolver, project, replacement);
  const namespace = ['-n', 'nsenter', '--target', String(gateway.State.Pid), '--net', '--'];
  function gatewayAdmin(path) {
    // Read the internal Admin listener without publishing it or logging its output.
    return gatewayCheck('KONG_ADMIN_API', () => {
      const response = command('sudo', [...namespace, 'curl', '--disable', '--noproxy', '*', '--fail', '--silent',
        '--max-time', '5', '--write-out', '\n%{http_code}', `http://127.0.0.1:8001${path}`]);
      const statusAt = response.lastIndexOf('\n');
      assert.ok(statusAt >= 0 && response.slice(statusAt + 1) === '200');
      const body = response.slice(0, statusAt);
      return replacement ? parseReplacementAdminJson(body) : JSON.parse(body);
    });
  }
  function gatewayInventory(resource) {
    if (replacement) return collectReplacementInventory(gatewayAdmin, resource);
    const page = gatewayAdmin(`/${resource}?size=1000`);
    return gatewayCheck('KONG_ADMIN_API', () => {
      assert.ok(Array.isArray(page.data) && !page.next && !page.offset);
      return page.data;
    });
  }
  const runtime = gatewayAdmin('/');
  const runtimePolicy = gatewayCheck('KONG_DNS_CACHE_POLICY', () => {
    assert.equal(runtime.version, '2.8.1');
    return { validTtl: runtime.configuration.dns_valid_ttl, staleTtl: runtime.configuration.dns_stale_ttl };
  });
  function gatewayDns(id, mode, targets) {
    return gatewayCheck(id, () => JSON.parse(command('sudo', [...namespace,
      process.execPath, '--input-type=module', '-e', `
        import { Resolver } from 'node:dns/promises';
        import { resolveDisabledTarget } from ${JSON.stringify(import.meta.url)};
        const [attempts, timeoutMs, mode, ...targets] = process.argv.slice(1);
        const resolver = new Resolver({ timeout: Number(timeoutMs), tries: Number(attempts) });
        resolver.setServers(['127.0.0.11']);
        const result = mode === 'control'
          ? await resolver.resolve4(targets[0])
          : await Promise.all(targets.map(target => resolveDisabledTarget(resolver.resolve.bind(resolver), target)));
        console.log(JSON.stringify(result));`, String(profile.attempts), String(profile.timeoutMs), mode, ...targets])));
  }

  return {
    project, configuredDisabled, gateway, network, containers, resolver, runtimePolicy,
    routes: gatewayInventory('routes'), services: gatewayInventory('services'), upstreams: gatewayInventory('upstreams'),
    ...(replacement ? {
      plugins: gatewayInventory('plugins'), runtime,
      listeners: gatewayCheck('KONG_LISTENER_INVENTORY', () => JSON.parse(command('sudo', [...namespace,
        'python3', '-c', `import json, subprocess
from pathlib import Path
tables = {name: Path('/proc/self/net', name).read_text(encoding='ascii') for name in ('tcp', 'tcp6', 'udp', 'udp6')}
rules = subprocess.check_output(['iptables', '-t', 'nat', '-S'], text=True, timeout=5)
print(json.dumps({'tables': tables, 'rules': rules}))`]))),
    } : {}),
    dns: {
      rest: gatewayDns('GATEWAY_DNS_CONTROL', 'control', [postgrestContainerName(project)]),
      upstreams: gatewayDns('REALTIME_DNS_TARGET', 'targets', profile.targets),
      ...(replacement ? { backends: Object.fromEntries(Object.entries(profile.backends).map(([service, targets]) =>
        [service, gatewayDns('GATEWAY_BACKEND_DNS', 'targets', targets)])) } : {}),
      ...(replacement ? { transports: gatewayCheck('GATEWAY_DNS_TRANSPORTS', () => JSON.parse(command('sudo', [...namespace,
        process.execPath, '--input-type=module', '-e', `
          import { probeGatewayDns } from ${JSON.stringify(import.meta.url)};
          const [auth, rest] = process.argv.slice(1);
          const evidence = await Promise.all(['tcp', 'udp'].map(async transport => [transport, {
            auth: await probeGatewayDns(transport, auth), rest: await probeGatewayDns(transport, rest),
          }]));
          console.log(JSON.stringify(Object.fromEntries(evidence)));`, profile.backends.auth[0], profile.backends.rest[0]]))) } : {}),
    },
  };
}

function verifyDnsBoundary({ project, configuredDisabled, gateway, network, containers, resolver, runtimePolicy, dns },
  declarativePath) {
  const gatewayName = `supabase_kong_${project}`;
  const networkName = `supabase_network_${project}`;
  const forbiddenNames = new Set([realtimeAlias, realtimeContainerName(project)]);
  gatewayCheck('REALTIME_CONFIGURATION', () => assert.equal(configuredDisabled, true));
  const restAddress = gatewayCheck('GATEWAY_DOCKER_INSPECTION', () => {
    assert.equal(gateway.Name, `/${gatewayName}`);
    assert.equal(network.Name, networkName);
    assert.equal(network.Labels['com.supabase.cli.project'], project);
    assert.deepEqual(Object.keys(gateway.NetworkSettings.Networks), [networkName]);
    assert.ok(gateway.Config.Env.includes('KONG_DATABASE=off'));
    assert.ok(gateway.Config.Env.includes(`KONG_DECLARATIVE_CONFIG=${declarativePath}`));
    assert.ok(!gateway.Config.Env.some(value => /^KONG_DNS_(RESOLVER|HOSTSFILE)=/.test(value)));
    assert.ok(!gateway.HostConfig.ExtraHosts?.length && !gateway.HostConfig.Dns?.length);
    assert.deepEqual(gateway.NetworkSettings.Ports?.['8000/tcp'], [{ HostIp: '127.0.0.1', HostPort: '54321' }]);
    assert.ok(!gateway.NetworkSettings.Ports?.['8001/tcp']?.length);
    assert.ok(!gateway.NetworkSettings.Ports?.['8444/tcp']?.length);

    const networkIds = Object.keys(network.Containers ?? {}).sort();
    assert.deepEqual(networkIds, containers.map(container => container.Id).sort());
    assert.ok(networkIds.includes(gateway.Id));
    for (const container of containers) {
      const endpoint = container.NetworkSettings.Networks[networkName];
      assert.equal(endpoint?.NetworkID, network.Id);
      assert.equal(container.Config.Labels['com.supabase.cli.project'], project);
      const names = [container.Name.slice(1), container.Config.Hostname, ...(endpoint.Aliases ?? []), ...(endpoint.DNSNames ?? [])];
      assert.ok(!names.some(name => name && forbiddenNames.has(name.toLowerCase().replace(/\.$/, ''))));
      assert.doesNotMatch(container.Config.Image, /(?:^|\/)realtime(?=[:@]|$)/i);
    }
    return containers.find(container => container.Name === `/${postgrestContainerName(project)}`)
      ?.NetworkSettings.Networks[networkName]?.IPAddress;
  });
  const { targets } = resolverProfile(gateway, resolver, project);
  gatewayCheck('KONG_DNS_CACHE_POLICY', () => {
    assert.ok(runtimePolicy.validTtl == null);
    assert.equal(runtimePolicy.staleTtl, 4);
  });
  gatewayCheck('GATEWAY_DNS_CONTROL', () => {
    assert.ok(restAddress);
    assert.deepEqual(dns.rest, [restAddress]);
  });
  gatewayCheck('REALTIME_DNS_TARGET', () => {
    const absent = dnsTypes.map(() => 'not-found');
    assert.deepEqual(dns.upstreams, targets.map(() => absent));
  });
}

export function verifyRealtimeDnsSnapshot(evidence) {
  verifyDnsBoundary(evidence, '/home/kong/kong.yml');
  const { routes, services, upstreams } = evidence;
  // The pinned Kong template defines no named upstreams. A named upstream
  // could change where the approved service host resolves.
  const approved = [
    ['realtime-v1-rest', '/realtime/v1/api', '/api'],
    ['realtime-v1-ws', '/realtime/v1/', '/socket'],
  ];
  const names = approved.map(([name]) => name);
  const realtimeServices = gatewayCheck('REALTIME_SERVICE_MAPPING', () => {
    const active = services.filter(service => /realtime/i.test(service.name) || /realtime/i.test(service.host));
    assert.deepEqual(active.map(service => service.name).sort(), names);
    return active;
  });
  const realtimeServiceIds = new Set(realtimeServices.map(service => service.id));
  const namespace = '/realtime/v1';
  const realtimeRoutes = gatewayCheck('REALTIME_ROUTE_INVENTORY', () => {
    assert.deepEqual(upstreams, []);
    const active = routes.filter(route => {
      assert.ok(!route.expression && Array.isArray(route.paths) && route.paths.length > 0);
      assert.ok(route.paths.every(path => /^\/[a-zA-Z0-9/._~-]*$/.test(path)));
      return /realtime/i.test(route.name) || realtimeServiceIds.has(route.service?.id)
        || route.paths.some(path => {
          const prefix = path.toLowerCase();
          return prefix.startsWith(namespace) || namespace.startsWith(prefix);
        });
    });
    assert.deepEqual(active.map(route => route.name).sort(), names);
    for (const [name, prefix] of approved) {
      const route = active.find(entry => entry.name === name);
      assert.deepEqual(route.paths, [prefix]);
      assert.deepEqual([...route.protocols].sort(), ['http', 'https']);
      assert.equal(route.strip_path, true);
      assert.equal(route.path_handling, 'v0');
      assert.ok(!route.hosts?.length && !route.methods?.length && !route.snis?.length
        && !Object.keys(route.headers ?? {}).length && !route.preserve_host);
    }
    return active;
  });
  gatewayCheck('REALTIME_SERVICE_MAPPING', () => {
    for (const [name, , targetPath] of approved) {
      const service = realtimeServices.find(entry => entry.name === name);
      const route = realtimeRoutes.find(entry => entry.name === name);
      assert.ok(service.id && route.service?.id === service.id);
      // CLI 2.84.2 renders the tenant alias and Kong 2.8.1 expands both HTTP URLs.
      assert.equal(service.host, realtimeAlias);
      assert.equal(service.port, 4000);
      assert.equal(service.protocol, 'http');
      assert.equal(service.path, targetPath);
      assert.ok(service.enabled !== false);
    }
  });
  return true;
}

export function proveRealtimeDisabled(evidence) {
  verifyRealtimeDnsSnapshot(evidence);
  // The Admin API exposes policy, not the private DNS cache used by the proxy
  // worker. Even the defaults can retain a positive answer beyond this probe.
  throw new GatewayVerificationError('KONG_WORKER_DNS_CACHE_UNVERIFIED');
}

export function realtimeOutcome(status, disabledUpstreamVerified) {
  if ([401, 403].includes(status)) return 'handshake refused; authorization layer not established';
  if (disabledUpstreamVerified === true && [502, 503].includes(status)) {
    return 'intentionally disabled upstream verified; live Realtime authorization not tested';
  }
  throw new Error('Realtime handshake returned an unexpected or ambiguous result');
}

export async function verifyRealtimeHandshake(options, disabledUpstreamVerified) {
  try {
    assert.equal(disabledUpstreamVerified, true);
    const status = await realtimeHandshake(options);
    return { status, outcome: realtimeOutcome(status, disabledUpstreamVerified) };
  } catch {
    throw new GatewayVerificationError('REALTIME_WEBSOCKET_HANDSHAKE');
  }
}

function realtimeHandshake({ api, key, token, signal = AbortSignal.timeout(10000) }) {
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

export function collectReplacementInventory(read, resource) {
  return gatewayCheck('KONG_ADMIN_API', () => {
    assert.ok(['routes', 'services', 'upstreams', 'plugins'].includes(resource));
    const path = `/${resource}`;
    const ids = new Set();
    const offsets = new Set();
    const entities = [];
    let target = `${path}?size=1000`;
    for (let i = 0; i < 10; i += 1) {
      const page = read(target);
      assert.ok(page && Array.isArray(page.data) && Object.hasOwn(page, 'next'));
      for (const entity of page.data) {
        assert.match(entity?.id, entityId);
        assert.ok(!ids.has(entity.id));
        ids.add(entity.id);
        entities.push(entity);
      }
      if (page.next === null) {
        assert.ok(page.offset == null);
        return entities;
      }
      assert.ok(page.data.length && typeof page.offset === 'string' && /^[A-Za-z0-9+/_=-]{1,512}$/.test(page.offset));
      assert.ok(typeof page.next === 'string' && page.next.startsWith(`${path}?`));
      const query = new URLSearchParams(page.next.slice(path.length + 1));
      assert.deepEqual([...query], [['offset', page.offset]]);
      assert.ok(!offsets.has(page.offset));
      offsets.add(page.offset);
      target = `${path}?${new URLSearchParams({ offset: page.offset })}`;
    }
    throw new Error('Kong inventory pagination did not complete');
  });
}

const entityId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const replacementConfig = '/etc/kong/editlow.json';

function exactEntity(entity, expected, absent = []) {
  assert.match(entity.id, entityId);
  const { id, created_at, updated_at, tags, ...fields } = entity;
  assert.ok(tags == null || (Array.isArray(tags) && tags.length === 0));
  for (const key of absent) {
    if (fields[key] === null) delete fields[key];
  }
  assert.deepEqual(fields, expected);
}

export function verifyReplacementInventory(project, { routes, services, upstreams, plugins }) {
  return gatewayCheck('KONG_REPLACEMENT_INVENTORY', () => {
    const approved = JSON.parse(renderConfig(project).bytes).services;
    assert.equal(routes.length, approved.length);
    assert.equal(services.length, approved.length);
    assert.equal(new Set(routes.map(route => route.id)).size, routes.length);
    assert.equal(new Set(services.map(service => service.id)).size, services.length);
    assert.deepEqual(upstreams, []);
    for (const { routes: [routeSpec], ...serviceSpec } of approved) {
      const service = services.find(entry => entry.name === serviceSpec.name);
      exactEntity(service, { ...serviceSpec, retries: 5, connect_timeout: 60000, write_timeout: 60000,
        read_timeout: 60000, enabled: true }, ['client_certificate', 'tls_verify', 'tls_verify_depth', 'ca_certificates']);
      const { plugins: ignoredPluginSpec, ...route } = routeSpec;
      exactEntity(routes.find(entry => entry.name === route.name), { ...route, service: { id: service.id },
        https_redirect_status_code: 426, regex_priority: 0, request_buffering: true, response_buffering: true },
      ['hosts', 'headers', 'snis', 'sources', 'destinations', ...(route.methods ? [] : ['methods'])]);
    }
    assert.equal(plugins.length, 1);
    const profile = ['content-profile:graphql_public'];
    const transformer = headers => ({ headers, body: [], querystring: [] });
    const plugin = plugins[0];
    const { config, ...pluginFields } = plugin;
    const { replace, http_method, ...operations } = config;
    assert.ok(http_method == null);
    const { uri, ...replaceFields } = replace;
    assert.ok(uri == null);
    assert.deepEqual(replaceFields, transformer(profile));
    assert.deepEqual(operations, { remove: transformer([]), rename: transformer([]),
      add: transformer(profile), append: transformer([]) });
    exactEntity(pluginFields, { name: 'request-transformer', enabled: true,
      route: { id: routes.find(route => route.name === 'graphql-denial').id }, protocols: ['grpc', 'grpcs', 'http', 'https'] },
    ['service', 'consumer']);
  });
}

export function verifyReplacementGateway(evidence) {
  verifyDnsBoundary(evidence, replacementConfig);
  verifyReplacementBackendDns(evidence);
  verifyReplacementListeners(evidence.listeners);
  gatewayCheck('KONG_REPLACEMENT_RUNTIME', () => {
    const settings = evidence.runtime.configuration;
    assert.equal(settings.database, 'off');
    assert.equal(settings.role, 'traditional');
    assert.equal(settings.declarative_config, replacementConfig);
    assert.ok(settings.declarative_config_string == null || settings.declarative_config_string === 'NONE');
    for (const [setting, expected] of Object.entries({ proxy_listen: ['0.0.0.0:8000'], admin_listen: ['127.0.0.1:8001'],
      stream_listen: ['off'], cluster_listen: ['off'], status_listen: ['off'], plugins: ['request-transformer'] })) {
      assert.deepEqual(settings[setting], expected);
    }
  });
  verifyReplacementInventory(evidence.project, evidence);
}

function verifyReplacementBackendDns({ project, gateway, resolver, containers, network, dns }) {
  const { backends } = resolverProfile(gateway, resolver, project, true);
  const addresses = gatewayCheck('GATEWAY_BACKEND_DNS', () => {
    const addresses = {};
    for (const [service, names] of Object.entries(backends)) {
      const [name] = names;
      const owner = containers.find(container => container.Name === `/${name}`);
      assert.ok(owner?.State.Running);
      const address = owner.NetworkSettings.Networks[network.Name].IPAddress;
      assert.equal(isIP(address), 4);
      addresses[service] = [address];
      for (const container of containers) {
        if (container === owner) continue;
        const endpoint = container.NetworkSettings.Networks[network.Name];
        const claims = [container.Name.slice(1), container.Config.Hostname, ...(endpoint.Aliases ?? []), ...(endpoint.DNSNames ?? [])];
        assert.ok(!claims.some(claim => claim && names.includes(claim.toLowerCase().replace(/\.$/, ''))));
      }
      const answers = dns.backends?.[service];
      assert.equal(answers?.length, names.length);
      for (const [index, answer] of answers.entries()) {
        assert.ok(Array.isArray(answer) && answer.length === 3);
        const [a, aaaa, cname] = answer;
        assert.equal(aaaa, 'not-found');
        assert.equal(cname, 'not-found');
        if (index === 0 || a !== 'not-found') assert.deepEqual(a, [address]);
      }
    }
    return addresses;
  });
  gatewayCheck('GATEWAY_DNS_TRANSPORTS', () => assert.deepEqual(dns.transports, { tcp: addresses, udp: addresses }));
}

export function verifyReplacementListeners({ tables, rules } = {}) {
  return gatewayCheck('KONG_LISTENER_INVENTORY', () => {
    const dns = {};
    const entries = rules.trim().split('\n');
    const remaining = new Set(entries);
    assert.equal(remaining.size, entries.length, 'Duplicate NAT rule');
    for (const policy of ['PREROUTING', 'INPUT', 'OUTPUT', 'POSTROUTING']) {
      assert.ok(remaining.delete(`-P ${policy} ACCEPT`), 'Missing NAT policy');
    }
    for (const [parent, chain] of [['OUTPUT', 'DOCKER_OUTPUT'], ['POSTROUTING', 'DOCKER_POSTROUTING']]) {
      assert.ok(remaining.delete(`-N ${chain}`), 'Missing Docker DNS chain');
      assert.ok(remaining.delete(`-A ${parent} -d 127.0.0.11/32 -j ${chain}`), 'Missing Docker DNS parent jump');
    }
    for (const line of entries) {
      const match = /^-A DOCKER_OUTPUT -d 127\.0\.0\.11\/32 -p (tcp|udp) -m \1 --dport 53 -j DNAT --to-destination 127\.0\.0\.11:([1-9][0-9]{0,4})$/.exec(line);
      if (!match) continue;
      const [, transport, port] = match;
      assert.ok(dns[transport] === undefined && Number(port) <= 65535);
      assert.ok(remaining.delete(`-A DOCKER_POSTROUTING -s 127.0.0.11/32 -p ${transport} -m ${transport} --sport ${port} -j SNAT --to-source :53`),
        'Missing matching Docker DNS return rule');
      remaining.delete(line);
      dns[transport] = `0B00007F:${Number(port).toString(16).padStart(4, '0').toUpperCase()}`;
    }
    assert.deepEqual(Object.keys(dns).sort(), ['tcp', 'udp']);
    assert.equal(remaining.size, 0, 'Unexpected namespace NAT rule');
    const expected = { tcp: new Set(['00000000:1F40', '0100007F:1F41', dns.tcp]), udp: new Set([dns.udp]),
      tcp6: new Set(), udp6: new Set() };
    assert.deepEqual(Object.keys(tables).sort(), Object.keys(expected).sort());
    const inodes = new Set();
    // /proc/net encodes IPv4-mapped IPv6 addresses in little-endian 32-bit words.
    const ipv4Mapped = address => address.startsWith('0000000000000000FFFF0000');
    const wildcard = address => /^(?:0+|0000000000000000FFFF000000000000):/.test(address);
    for (const [protocol, allowed] of Object.entries(expected)) {
      const [header, ...rows] = tables[protocol].trim().split('\n');
      assert.match(header, /^sl\s+local_address\s+rem(?:ote)?_address\s+st\s+tx_queue\s+rx_queue\s+tr\s+tm->when\s+retrnsmt\s+uid\s+timeout\s+inode\b/);
      const address = protocol.endsWith('6') ? /^[A-F0-9]{32}:[A-F0-9]{4}$/ : /^[A-F0-9]{8}:[A-F0-9]{4}$/;
      const tcp = protocol.startsWith('tcp');
      const listening = new Set();
      for (const row of rows) {
        const fields = row.trim().split(/\s+/);
        assert.ok(fields.length >= 10, 'Truncated socket row');
        const [slot, local, remote, state, queues, timer, retransmits, uid, timeout, inode, ...extra] = fields;
        assert.match(slot, /^\d+:$/);
        assert.match(local, address);
        assert.match(remote, address);
        assert.match(state, tcp ? /^0[1-9A-D]$/ : /^(?:01|07)$/);
        assert.match(queues, /^[A-F0-9]{8}:[A-F0-9]{8}$/);
        assert.match(timer, /^[A-F0-9]{2}:[A-F0-9]{8}$/);
        assert.match(retransmits, /^[A-F0-9]{8}$/);
        assert.ok([uid, timeout].every(value => /^\d+$/.test(value)));
        assert.match(inode, /^(?:0|[1-9]\d*)$/);
        assert.ok(extra.every(value => /^(?:-?\d+|[\da-fA-F]+)$/.test(value)));
        // Some transient kernel TCP rows, such as TIME_WAIT, have no socket inode.
        if (inode !== '0') {
          assert.ok(!inodes.has(inode), 'Duplicate socket inode across namespace tables');
          inodes.add(inode);
        }
        const unconnected = /^0+:0000$/.test(remote);
        const listener = tcp ? state === '0A' : state === '07';
        if (listener) {
          assert.ok(unconnected && !local.endsWith(':0000') && inode !== '0', 'Invalid listening socket');
          assert.ok(!listening.has(local), 'Duplicate listening socket endpoint');
          listening.add(local);
        } else if (tcp && state === '0D') {
          assert.ok(unconnected, 'Bound inactive TCP socket has a peer');
        } else if (!(tcp && state === '07' && unconnected)) {
          assert.ok(!wildcard(local) && !wildcard(remote) && !local.endsWith(':0000') && !remote.endsWith(':0000'),
            'Invalid connected socket endpoint');
          if (protocol.endsWith('6')) {
            assert.equal(ipv4Mapped(local), ipv4Mapped(remote), 'Mixed IPv4-mapped and native IPv6 socket endpoints');
          }
        }
      }
      assert.deepEqual(listening, allowed);
    }
  });
}

function dnsAnswer(packet, query, name) {
  assert.ok(packet.length >= query.length && packet.length <= 4096);
  assert.equal(packet.readUInt16BE(0), query.readUInt16BE(0), 'Unexpected DNS transaction');
  const flags = packet.readUInt16BE(2);
  assert.equal(flags & 0x0040, 0, 'Reserved DNS Z bit is set');
  assert.equal(flags & 0xfa0f, 0x8000, 'Truncated or unsuccessful DNS reply');
  assert.equal(packet.readUInt16BE(4), 1);
  assert.equal(packet.readUInt32BE(8), 0, 'Unexpected DNS authority or additional records');
  assert.deepEqual(packet.subarray(12, query.length), query.subarray(12), 'Unexpected DNS question');

  function readName(start) {
    const labels = [];
    let offset = start;
    let end;
    let length = 0;
    for (let steps = 0; steps < 128; steps += 1) {
      assert.ok(offset < packet.length);
      const size = packet[offset];
      if (!size) return [labels.join('.').toLowerCase(), end ?? offset + 1];
      if ((size & 0xc0) === 0xc0) {
        const pointer = packet.readUInt16BE(offset) & 0x3fff;
        assert.ok(pointer >= 12 && pointer < offset, 'Invalid DNS name compression');
        end ??= offset + 2;
        offset = pointer;
      } else {
        assert.ok(size <= 63 && offset + 1 + size < packet.length);
        length += 1 + size;
        assert.ok(length <= 254);
        labels.push(packet.subarray(offset + 1, offset + 1 + size).toString('latin1'));
        offset += 1 + size;
      }
    }
    throw new Error('DNS name exceeded the label limit');
  }

  const answers = [];
  let cursor = query.length;
  for (let i = 0; i < packet.readUInt16BE(6); i += 1) {
    const [owner, next] = readName(cursor);
    assert.equal(owner, name);
    assert.ok(next + 14 <= packet.length);
    assert.equal(packet.readUInt32BE(next), 0x00010001, 'Expected an Internet IPv4 address record');
    assert.equal(packet.readUInt16BE(next + 8), 4);
    answers.push([...packet.subarray(next + 10, next + 14)].join('.'));
    cursor = next + 14;
  }
  assert.equal(cursor, packet.length, 'Unexpected trailing DNS response bytes');
  assert.ok(answers.length > 0, 'Missing DNS address answer');
  return answers;
}

export async function probeGatewayDns(transport, name, address = '127.0.0.11', port = 53) {
  assert.ok(transport === 'tcp' || transport === 'udp');
  assert.ok(name.length <= 253 && name.split('.').every(label => /^[a-z0-9_-]{1,63}$/.test(label)));
  const header = Buffer.alloc(12);
  randomBytes(2).copy(header);
  header.writeUInt16BE(0x0100, 2);
  header.writeUInt16BE(1, 4);
  const labels = name.split('.').flatMap(label => [Buffer.from([label.length]), Buffer.from(label, 'ascii')]);
  const query = Buffer.concat([header, ...labels, Buffer.from([0, 0, 1, 0, 1])]);
  const reply = await new Promise((resolve, reject) => {
    const tcp = transport === 'tcp';
    const socket = tcp ? createConnection({ host: address, port }) : createSocket('udp4');
    let finished = false;
    const timer = setTimeout(() => finish(new Error(`${transport} DNS timed out`)), 2500);
    function finish(error, packet) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (tcp) socket.destroy();
      else {
        // A failed UDP bind may already have closed the handle.
        try { socket.close(); } catch (closeError) { if (!error) error = closeError; }
      }
      if (error) reject(error);
      else resolve(packet);
    }
    socket.once('error', finish);
    if (tcp) {
      const length = Buffer.alloc(2);
      length.writeUInt16BE(query.length);
      let data = Buffer.alloc(0);
      socket.once('connect', () => socket.write(Buffer.concat([length, query])));
      socket.once('end', () => finish(new Error('Incomplete TCP DNS reply')));
      socket.on('data', chunk => {
        if (data.length + chunk.length > 4098) { finish(new Error('Oversized TCP DNS reply')); return; }
        data = Buffer.concat([data, chunk]);
        if (data.length < 2) return;
        const size = data.readUInt16BE(0);
        if (size < 12 || size > 4096 || data.length > size + 2) finish(new Error('Invalid TCP DNS frame'));
        else if (data.length === size + 2) finish(null, data.subarray(2));
      });
    } else {
      socket.once('message', reply => finish(null, reply));
      socket.connect(port, address, () => socket.send(query, error => { if (error) finish(error); }));
    }
  });
  return dnsAnswer(reply, query, name);
}

export function gatewayHttp(api, path, options = {}) {
  const { method = 'GET', headers = {}, body } = options;
  return new Promise((resolve, reject) => {
    const probe = request(new URL(path, api), { method, headers, agent: false, signal: AbortSignal.timeout(10000) });
    probe.once('error', reject);
    probe.once('upgrade', (_response, socket) => {
      socket.destroy();
      reject(new Error('Unexpected WebSocket upgrade'));
    });
    probe.once('response', response => {
      const chunks = [];
      let size = 0;
      response.on('data', chunk => {
        size += chunk.length;
        if (size > 65536) response.destroy(new Error('Gateway response exceeded limit'));
        else chunks.push(chunk);
      });
      response.once('error', reject);
      response.once('end', () => {
        if (!response.complete) { reject(new Error('Incomplete gateway response')); return; }
        let data;
        try { data = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { data = null; }
        resolve({ status: response.statusCode, headers: response.headers, data });
      });
    });
    probe.end(body);
  });
}

export function requireKongNoRoute(response, { head = false } = {}) {
  assert.equal(response.status, 404);
  assert.deepEqual(response.data, head ? null : { message: 'no Route matched with those values' });
  assert.match(response.headers['content-type'], /^application\/json(?:;|$)/i);
  assert.equal(response.headers.server, 'kong/2.8.1');
  assert.equal(response.headers['x-kong-upstream-latency'], undefined);
  assert.equal(response.headers.via, undefined);
}

export function requirePostgrestGraphqlDenial(response) {
  assert.equal(response.status, 406);
  assert.equal(response.data?.code, 'PGRST106');
  assert.match(response.headers['content-type'], /^application\/json(?:;|$)/i);
  assert.equal(response.headers.via, 'kong/2.8.1');
  assert.match(response.headers['x-kong-upstream-latency'], /^\d+$/);
}

export async function verifyReplacementApi({ api, key, user }, http = gatewayHttp) {
  const headers = { apikey: key, authorization: `Bearer ${user.token}`, accept: 'application/json' };
  try {
    const owner = await http(api, '/auth/v1/user', { headers });
    assert.equal(owner.status, 200);
    assert.equal(owner.data?.id, user.id);
    const invalid = await http(api, '/auth/v1/user', { headers: { ...headers, authorization: 'Bearer invalid' } });
    assert.ok([401, 403].includes(invalid.status));
    assert.match(invalid.headers['x-kong-upstream-latency'], /^\d+$/);
    const ready = await http(api, '/rest-admin/v1/ready', { method: 'HEAD', headers: { accept: 'application/json' } });
    assert.equal(ready.status, 200);
    assert.match(ready.headers['x-kong-upstream-latency'], /^\d+$/);
    requireKongNoRoute(await http(api, '/rest-admin/v1/ready', { headers }));
    for (const path of ['/rest-admin/v1/', '/rest-admin/v1/ready/', '/rest-admin/v1/ready-extra']) {
      const response = await http(api, path, { method: 'HEAD', headers: { accept: 'application/json' } });
      // A HEAD response has no body, including Kong's router-generated 404.
      requireKongNoRoute(response, { head: true });
    }
    for (const profile of [{}, { 'content-profile': 'editlow_api' }]) {
      const graph = await http(api, '/graphql/v1', { method: 'POST',
        headers: { ...headers, ...profile, 'content-type': 'application/json' },
        body: JSON.stringify({ query: '{ __schema { queryType { fields { name } } } }' }) });
      requirePostgrestGraphqlDenial(graph);
    }
    for (const path of ['/realtime/v1', '/realtime/v1/', '/realtime/v1/api', '/realtime/v1/websocket']) {
      requireKongNoRoute(await http(api, path, { headers }));
    }
    const endpoint = `/realtime/v1/websocket?${new URLSearchParams({ vsn: '1.0.0', apikey: key })}`;
    requireKongNoRoute(await http(api, endpoint, { headers: { ...headers, origin: api, connection: 'Upgrade',
      upgrade: 'websocket', 'sec-websocket-version': '13', 'sec-websocket-key': randomBytes(16).toString('base64') } }));
  } catch {
    throw new GatewayVerificationError('KONG_REPLACEMENT_API');
  }
}

function containerIdentity(container) {
  assert.match(container.Id, /^[a-f0-9]{64}$/);
  assert.ok(container.State.Running && container.State.Pid > 0 && Number.isFinite(Date.parse(container.State.StartedAt)));
  return [container.Id, container.Image, container.State.Pid, container.State.StartedAt];
}

export function backendEndpointSnapshot(project, containers) {
  const bridge = `supabase_network_${project}`;
  return Object.fromEntries(['db', 'auth', 'rest'].map(service => {
    const container = containers.find(entry => entry.Name === `/supabase_${service}_${project}`);
    const networks = container.NetworkSettings.Networks;
    assert.deepEqual(Object.keys(networks), [bridge]);
    const endpoint = structuredClone(networks[bridge]);
    assert.match(endpoint.EndpointID, /^[a-f0-9]{64}$/);
    assert.match(endpoint.NetworkID, /^[a-f0-9]{64}$/);
    assert.equal(isIP(endpoint.IPAddress), 4);
    for (const key of ['Aliases', 'DNSNames', 'Links']) {
      if (Array.isArray(endpoint[key])) endpoint[key].sort();
      else assert.ok(endpoint[key] == null);
    }
    return [service, endpoint];
  }));
}

export function verifyRecreation(project, before, after, oldAbsent) {
  gatewayCheck('KONG_REPLACEMENT_RECREATION', () => {
    const identities = containers => Object.fromEntries(containers.map(container => [container.Name, containerIdentity(container)]));
    const first = identities(before);
    const second = identities(after);
    const name = `/supabase_kong_${project}`;
    assert.equal(before.length, 4);
    assert.equal(after.length, 4);
    assert.deepEqual(Object.keys(first).sort(), Object.keys(second).sort());
    assert.equal(Object.keys(second).length, 4);
    assert.equal(oldAbsent, true);
    assert.notEqual(first[name][0], second[name][0]);
    assert.notEqual(first[name][3], second[name][3]);
    assert.equal(first[name][1], second[name][1]);
    assert.deepEqual(backendEndpointSnapshot(project, before), backendEndpointSnapshot(project, after));
    delete first[name];
    delete second[name];
    assert.deepEqual(first, second);
  });
}

// The caller verifies the running Stage 2A container before using its launch contract.
export function recreateReplacementGateway({ project, root, gateway, command }) {
  return gatewayCheck('KONG_REPLACEMENT_RECREATION', () => {
    const { kong } = validateImageLock().images;
    const reference = `${kong.repository}@${kong.digest}`;
    const source = join(root, 'kong.json');
    verifyMountedConfig(readFileSync(source), renderConfig(project).digest);
    const name = `supabase_kong_${project}`;
    assert.equal(gateway.Name, `/${name}`);
    assert.equal(gateway.Image, kong.configDigest);
    assert.equal(gateway.Config.Image, reference);
    const run = (...args) => command('docker', args);
    const oldId = containerIdentity(gateway)[0];
    assert.equal(run('container', 'rm', '--force', oldId), oldId);
    assert.equal(run('container', 'ls', '--all', '--quiet', '--no-trunc', '--filter', `id=${oldId}`), '');
    const env = gateway.Config.Env.filter(value => /^(KONG_|EDITLOW_)/.test(value) && !value.startsWith('KONG_VERSION='));
    const id = run('container', 'create', '--pull', 'never', '--platform', 'linux/amd64', '--name', name,
      '--network', `supabase_network_${project}`, '--label', `com.supabase.cli.project=${project}`,
      '--label', `com.docker.compose.project=${project}`, '--publish', '127.0.0.1:54321:8000',
      '--mount', `type=bind,source=${source},destination=${replacementConfig},readonly`,
      ...env.flatMap(value => ['--env', value]), '--entrypoint', gateway.Config.Entrypoint[0], reference, ...gateway.Config.Cmd);
    assert.match(id, /^[a-f0-9]{64}$/);
    assert.notEqual(id, oldId);
    const [created] = JSON.parse(run('container', 'inspect', id));
    assert.equal(created.Id, id);
    assert.equal(created.Name, gateway.Name);
    assert.equal(created.Image, kong.configDigest);
    assert.equal(created.State.Status, 'created');
    assert.equal(created.State.Pid, 0);
    for (const field of ['Image', 'Entrypoint', 'Cmd', 'Env', 'Labels']) assert.deepEqual(created.Config[field], gateway.Config[field]);
    assert.deepEqual(created.Mounts, gateway.Mounts);
    assert.deepEqual(created.HostConfig, gateway.HostConfig);
    verifyMountedConfig(readFileSync(source), renderConfig(project).digest);
    assert.equal(run('container', 'start', id), id);
    return { id, oldId };
  });
}
