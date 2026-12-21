import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { preflightArgs, renderConfig, serviceNames, validateImageLock, verifyMountedConfig } from './kong-bootstrap.mjs';

const projectLabel = 'com.supabase.cli.project';
const composeLabel = 'com.docker.compose.project';
const binding = 'com.docker.network.bridge.host_binding_ipv4';
const configTarget = '/etc/kong/editlow.json';
const socket = 'unix:///var/run/docker.sock';
const launch = `printf '%s  %s\\n' "$EDITLOW_CONFIG_SHA256" '${configTarget}' | sha256sum -c - >/dev/null && exec /docker-entrypoint.sh kong docker-start`;
const ports = [{ HostIp: '127.0.0.1', HostPort: '54321' }];
const idPattern = /^[a-f0-9]{64}$/;

function docker(args, options = {}) {
  return execFileSync('docker', ['--host', socket, ...args], {
    encoding: 'utf8', stdio: 'pipe', timeout: 30000, ...options,
  }).trim();
}

function contract(project) {
  const { auth, rest } = serviceNames(project);
  return {
    project, network: `supabase_network_${project}`, preflight: `editlow_kong_preflight_${project}`,
    names: { kong: `supabase_kong_${project}`, postgres: `supabase_db_${project}`, auth, postgrest: rest },
  };
}

function single(run, args) {
  const result = JSON.parse(run(args));
  assert.ok(Array.isArray(result) && result.length === 1);
  return result[0];
}

function inspectAll(run, type) {
  const listed = run([type, 'ls', ...(type === 'container' ? ['--all'] : []), '--quiet',
    ...(type === 'volume' ? [] : ['--no-trunc'])]);
  if (!listed) return [];
  const ids = listed.split(/\s+/);
  const pattern = type === 'volume' ? /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/ : idPattern;
  assert.ok(new Set(ids).size === ids.length && ids.every(id => pattern.test(id)));
  const entries = JSON.parse(run([type, 'inspect', ...ids]));
  assert.ok(Array.isArray(entries));
  assert.deepEqual(entries.map(item => type === 'volume' ? item.Name : item.Id).sort(), ids.sort());
  return entries;
}

function ownedResources(run, spec) {
  const allContainers = inspectAll(run, 'container');
  function select(entries, allowed, name, labels) {
    return entries.filter(item => {
      const expectedName = allowed.includes(name(item));
      const hasLabel = labels(item)?.[projectLabel] === spec.project;
      assert.equal(expectedName, hasLabel, 'Project resource name or label mismatch');
      return expectedName;
    });
  }
  const containers = select(allContainers, [...Object.values(spec.names), spec.preflight],
    item => item.Name.slice(1), item => item.Config.Labels);
  const networks = select(inspectAll(run, 'network'), [spec.network], item => item.Name, item => item.Labels);
  const volumes = select(inspectAll(run, 'volume'), [spec.names.postgres], item => item.Name, item => item.Labels);
  const ids = new Set(containers.map(item => item.Id));
  for (const network of networks) {
    assert.ok(Object.keys(network.Containers ?? {}).every(id => ids.has(id)), 'Foreign project network member');
  }
  const volumeNames = new Set(volumes.map(item => item.Name));
  for (const container of allContainers.filter(item => !ids.has(item.Id))) {
    assert.ok(!(container.Mounts ?? []).some(mount => mount.Type === 'volume' && volumeNames.has(mount.Name)),
      'Foreign project volume user');
  }
  for (const container of containers) {
    const networks = Object.keys(container.NetworkSettings.Networks ?? {});
    assert.ok(networks.every(name => name === (container.Name === `/${spec.preflight}` ? 'none' : spec.network)),
      'Project container attached to unexpected network');
  }
  return { containers, networks, volumes };
}

function verifyNetwork(network, spec) {
  assert.match(network.Id, idPattern);
  assert.equal(network.Name, spec.network);
  assert.equal(network.Labels?.[projectLabel], spec.project);
  assert.equal(network.Labels?.[composeLabel], spec.project);
  assert.equal(network.Driver, 'bridge');
  assert.equal(network.Scope, 'local');
  assert.equal(network.EnableIPv6, false);
  assert.equal(network.Options?.[binding], '127.0.0.1');
}

function imageReference(image) {
  return `${image.repository}@${image.digest}`;
}

function inspectImage(run, reference, image) {
  const inspected = single(run, ['image', 'inspect', reference]);
  assert.equal(inspected.Id, image.configDigest);
  assert.equal(inspected.Os, 'linux');
  assert.equal(inspected.Architecture, 'amd64');
  // Docker may omit the implicit docker.io registry from an official image reference.
  const accepted = [imageReference(image)];
  if (image.repository === 'docker.io/library/kong') {
    accepted.push(`kong@${image.digest}`, `library/kong@${image.digest}`);
  }
  assert.ok(inspected.RepoDigests?.some(digest => accepted.includes(digest)), 'Approved repository digest is missing');
  return inspected;
}

function stageImages(run, images) {
  for (const [name, image] of Object.entries(images)) {
    const reference = imageReference(image);
    run(['image', 'pull', '--platform', 'linux/amd64', reference], { timeout: 120000 });
    inspectImage(run, reference, image);
    if (name === 'kong') continue;
    const tag = `${image.repository}:${image.version}`;
    run(['image', 'tag', reference, tag]);
    inspectImage(run, tag, image);
  }
}

function environment(digest) {
  return [
    'KONG_DATABASE=off', 'KONG_ROLE=traditional', `KONG_DECLARATIVE_CONFIG=${configTarget}`,
    'KONG_PROXY_LISTEN=0.0.0.0:8000', 'KONG_ADMIN_LISTEN=127.0.0.1:8001',
    'KONG_STREAM_LISTEN=off', 'KONG_STATUS_LISTEN=off', 'KONG_CLUSTER_LISTEN=off',
    'KONG_PLUGINS=request-transformer', 'KONG_DNS_ORDER=LAST,A,CNAME', 'KONG_ANONYMOUS_REPORTS=off',
    `EDITLOW_CONFIG_SHA256=${digest.slice('sha256:'.length)}`,
  ];
}

function verifyGateway(container, spec, network, image, source, digest, running) {
  assert.match(container.Id, idPattern);
  assert.equal(container.Image, image.configDigest);
  assert.equal(container.Config.Image, imageReference(image));
  assert.equal(container.Name, `/${spec.names.kong}`);
  assert.equal(container.Config.Labels?.[projectLabel], spec.project);
  assert.equal(container.Config.Labels?.[composeLabel], spec.project);
  assert.deepEqual(container.Config.Entrypoint, ['/bin/sh']);
  assert.deepEqual(container.Config.Cmd, ['-ec', launch]);
  assert.deepEqual(container.Config.Env.filter(value => /^(KONG_|EDITLOW_)/.test(value)).sort(),
    [...environment(digest), 'KONG_VERSION=2.8.1'].sort());
  assert.ok(!container.Config.Env.some(value => /^(LOCALDOMAIN|RES_OPTIONS|HOSTALIASES|RESOLV_CONF|LD_PRELOAD|LD_LIBRARY_PATH)=/.test(value)));
  assert.equal(container.HostConfig.NetworkMode, spec.network);
  const endpoints = container.NetworkSettings.Networks;
  assert.deepEqual(Object.keys(endpoints), [spec.network]);
  if (running) assert.equal(endpoints[spec.network].NetworkID, network.Id);
  assert.deepEqual(container.HostConfig.PortBindings, { '8000/tcp': ports });
  assert.equal(container.HostConfig.PublishAllPorts, false);
  assert.equal(container.HostConfig.Privileged, false);
  assert.ok(!container.HostConfig.ExtraHosts?.length && !container.HostConfig.Dns?.length
    && !container.HostConfig.DnsSearch?.length && !container.HostConfig.DnsOptions?.length);
  assert.ok(!Object.keys(container.HostConfig.Tmpfs ?? {}).length);
  assert.deepEqual(container.Mounts.map(({ Type, Source, Destination, RW }) => [Type, Source, Destination, RW]),
    [['bind', source, configTarget, false]]);
  assert.equal(container.State.Running, running);
  if (running) {
    assert.ok(container.State.Pid > 0);
    assert.deepEqual(Object.fromEntries(Object.entries(container.NetworkSettings.Ports).filter(([, value]) => value)),
      { '8000/tcp': ports });
  } else {
    assert.equal(container.State.Status, 'created');
    assert.equal(container.State.Pid, 0);
  }
}

function checkConfig(source, digest) {
  const file = lstatSync(source);
  assert.ok(file.isFile() && (file.mode & 0o222) === 0);
  verifyMountedConfig(readFileSync(source), digest);
}

function waitForGateway(run, id) {
  const deadline = Date.now() + 15000;
  do {
    try {
      run(['container', 'exec', id, 'kong', 'health'], { timeout: 2000 });
      return;
    } catch {
      if (!single(run, ['container', 'inspect', id]).State.Running) break;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250);
    }
  } while (Date.now() < deadline);
  throw new Error('Replacement Kong did not become healthy');
}

export function prepareGateway(project, root, run = docker) {
  const spec = contract(project);
  const { images } = validateImageLock();
  assert.ok(Object.values(ownedResources(run, spec)).every(resources => resources.length === 0));
  assert.equal(run(['container', 'ls', '--all', '--quiet', '--no-trunc']), '', 'Docker runner is not empty');
  writeFileSync(join(root, 'kong.ownership'), `${project}\n`, { flag: 'wx', mode: 0o400 });
  stageImages(run, images);
  const networkId = run(['network', 'create', '--driver', 'bridge', '--label', `${projectLabel}=${project}`,
    '--label', `${composeLabel}=${project}`, '--opt', `${binding}=127.0.0.1`, spec.network]);
  assert.match(networkId, idPattern);
  const network = single(run, ['network', 'inspect', networkId]);
  verifyNetwork(network, spec);
  assert.equal(network.Id, networkId);
  assert.deepEqual(Object.keys(network.Containers ?? {}), []);

  const { bytes, digest } = renderConfig(project);
  const source = join(root, 'kong.json');
  assert.ok(!source.includes(','));
  writeFileSync(source, bytes, { flag: 'wx', mode: 0o444 });
  writeFileSync(join(root, 'kong.sha256'), `${digest}\n`, { flag: 'wx', mode: 0o400 });
  const args = preflightArgs().slice(2); // The Docker wrapper supplies the local socket.
  const preflightImage = args.indexOf(imageReference(images.kong));
  assert.ok(preflightImage >= 0);
  args.splice(preflightImage, 0, '--name', spec.preflight, '--label', `${projectLabel}=${project}`);
  run(args, { input: bytes });

  const id = run(['container', 'create', '--pull', 'never', '--platform', 'linux/amd64', '--name', spec.names.kong,
    '--network', spec.network, '--label', `${projectLabel}=${project}`, '--label', `${composeLabel}=${project}`,
    '--publish', '127.0.0.1:54321:8000', '--mount', `type=bind,source=${source},destination=${configTarget},readonly`,
    ...environment(digest).flatMap(value => ['--env', value]), '--entrypoint', '/bin/sh',
    imageReference(images.kong), '-ec', launch]);
  assert.match(id, idPattern);
  const created = single(run, ['container', 'inspect', id]);
  assert.equal(created.Id, id);
  verifyGateway(created, spec, network, images.kong, source, digest, false);
  const currentNetwork = single(run, ['network', 'inspect', spec.network]);
  verifyNetwork(currentNetwork, spec);
  assert.equal(currentNetwork.Id, network.Id);
  assert.ok(Object.keys(currentNetwork.Containers ?? {}).every(member => member === id));
  checkConfig(source, digest);
  assert.equal(run(['container', 'start', id]), id);
  waitForGateway(run, id);
  verifyGateway(single(run, ['container', 'inspect', id]), spec, network, images.kong, source, digest, true);
  for (const [name, image] of Object.entries(images)) {
    if (name !== 'kong') inspectImage(run, `${image.repository}:${image.version}`, image);
  }
}

export function verifyStartedStack(project, root, run = docker) {
  const spec = contract(project);
  const { images } = validateImageLock();
  const resources = ownedResources(run, spec);
  const { containers, networks } = resources;
  assert.deepEqual(containers.map(item => item.Name.slice(1)).sort(), Object.values(spec.names).sort());
  assert.equal(networks.length, 1);
  const [network] = networks;
  verifyNetwork(network, spec);
  assert.deepEqual(Object.keys(network.Containers).sort(), containers.map(item => item.Id).sort());
  const { digest } = renderConfig(project);
  assert.equal(readFileSync(join(root, 'kong.sha256'), 'utf8'), `${digest}\n`);
  const source = join(root, 'kong.json');
  checkConfig(source, digest);
  for (const [name, image] of Object.entries(images)) {
    const container = containers.find(item => item.Name === `/${spec.names[name]}`);
    assert.equal(container.Image, image.configDigest);
    assert.ok(container.State.Running && container.State.Pid > 0);
    assert.deepEqual(Object.keys(container.NetworkSettings.Networks), [spec.network]);
    assert.equal(container.NetworkSettings.Networks[spec.network].NetworkID, network.Id);
    if (name === 'kong') {
      verifyGateway(container, spec, network, image, source, digest, true);
      continue;
    }
    assert.equal(container.Config.Image, `${image.repository}:${image.version}`);
    const expected = name === 'postgres' ? { '5432/tcp': [{ HostIp: '127.0.0.1', HostPort: '54322' }] } : {};
    assert.deepEqual(Object.fromEntries(Object.entries(container.NetworkSettings.Ports ?? {}).filter(([, value]) => value)), expected);
  }
}

export function cleanupProject(project, root, run = docker) {
  const spec = contract(project);
  const ownership = join(root, 'kong.ownership');
  const marker = lstatSync(ownership, { throwIfNoEntry: false });
  if (!marker) {
    // Freshness might have failed before this run owned any resources.
    assert.ok(Object.values(ownedResources(run, spec)).every(records => records.length === 0));
    return;
  }
  assert.ok(marker.isFile() && (marker.mode & 0o222) === 0);
  assert.equal(readFileSync(ownership, 'utf8'), `${project}\n`);
  const { containers, networks, volumes } = ownedResources(run, spec);
  let failed = false;
  for (const [type, records, flags, id] of [
    ['container', containers, ['--force'], item => item.Id],
    ['volume', volumes, [], item => item.Name],
    ['network', networks, [], item => item.Id],
  ]) {
    if (!records.length) continue;
    try { run([type, 'rm', ...flags, ...records.map(id)]); } catch { failed = true; }
  }
  const remaining = ownedResources(run, spec);
  assert.ok(!failed && Object.values(remaining).every(records => records.length === 0), 'Cleanup not verified');
}

if (import.meta.main) {
  const [action, project, root] = process.argv.slice(2);
  try {
    assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
    assert.equal(process.env.RUNNER_OS, 'Linux');
    assert.equal(project, process.env.EDITLOW_STAGE_PROJECT);
    contract(project);
    assert.equal(root, resolve(process.env.RUNNER_TEMP, `editlow-cloud-${project.slice('editlow-ci-'.length)}`));
    assert.equal(realpathSync(root), root);
    if (action === 'prepare') prepareGateway(project, root);
    else if (action === 'verify') verifyStartedStack(project, root);
    else if (action === 'cleanup') cleanupProject(project, root);
    else throw new Error('Unknown lifecycle action');
  } catch {
    console.error('FAIL: disposable Kong lifecycle check failed. Raw diagnostics are withheld.');
    process.exitCode = 1;
  }
}
