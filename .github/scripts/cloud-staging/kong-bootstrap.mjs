import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const templateUrl = new URL('./kong-staging.json', import.meta.url);
const lockUrl = new URL('./kong-images.json', import.meta.url);
const digestPattern = /^sha256:[0-9a-f]{64}$/;
const dockerNamePattern = /^[a-z][a-z0-9_-]{0,62}$/;
// Offline trust anchor. These tuples were verified against public registry tag indexes,
// platform manifests and config blobs. Re-verify all three before approving a new tuple.
// The lock file cannot expand this allowlist, and preflight makes no registry requests.
const approvedImageLock = {
  platform: 'linux/amd64',
  supabaseCliVersion: '2.84.2',
  verificationMethod: 'OCI Registry HTTP API v2: resolve tag, select linux/amd64, verify manifest and config SHA-256 and image platform',
  images: {
    kong: {
      repository: 'docker.io/library/kong',
      version: '2.8.1',
      source: 'https://registry-1.docker.io/v2/library/kong/manifests/2.8.1',
      tagDigest: 'sha256:1b53405d8680a09d6f44494b7990bf7da2ea43f84a258c59717d4539abf09f6d',
      digest: 'sha256:e21b0b793879ab96720ed4188f9441260273f4bf775bcbff8d435e019ffb759a',
      configDigest: 'sha256:3cefb958bcd694597b65adc00053a762b1f9a6df3c6031af528d052d75a64e1a',
    },
    postgres: {
      repository: 'public.ecr.aws/supabase/postgres',
      version: '17.6.1.095',
      source: 'https://public.ecr.aws/v2/supabase/postgres/manifests/17.6.1.095',
      tagDigest: 'sha256:965e2dfb5a23a0d6541b6106541e777b303656ebabd4e878746b189d550c0a66',
      digest: 'sha256:4c087262afbfbb47da86e2863a52d7e424eb21ab589f732d77eeaab51be8e521',
      configDigest: 'sha256:972aabc75779f6e535f87e1669f36edbab02cdf8bf3f47d13579963c119adefb',
    },
    auth: {
      repository: 'public.ecr.aws/supabase/gotrue',
      version: 'v2.188.1',
      source: 'https://public.ecr.aws/v2/supabase/gotrue/manifests/v2.188.1',
      tagDigest: 'sha256:87db8c737af49a64236c461882ed3925f8b1e5c2c47176c64694dedc65153573',
      digest: 'sha256:61f1099e790c4f364b70d6fb92cc07e5f90275abf2cf690ff045c63f1d96ee4b',
      configDigest: 'sha256:b061f1fa636f31bc01de0a791986352e82772760cce8e1d55bbec6f552930a1e',
    },
    postgrest: {
      repository: 'public.ecr.aws/supabase/postgrest',
      version: 'v14.7',
      source: 'https://public.ecr.aws/v2/supabase/postgrest/manifests/v14.7',
      tagDigest: 'sha256:8b53afca2e239bc90a0facdb880710232886c38dae5743a57d66056e96d5596a',
      digest: 'sha256:1791139f50b4939d738c5b0009329aa9e9d4be0a960b6b580c4944b16e157b95',
      configDigest: 'sha256:dfbce466e2fc4abe7d9bbd81284144b7acc50e220e033edbf85f2071f565ceee',
    },
  },
};

function parseSourceJson(source) {
  // Scan object scopes and whole string tokens before JSON.parse can discard a member.
  // JSON.parse still validates the full grammar, including arrays and malformed tokens.
  const scopes = [];
  const tokens = /"(?:[^"\\]|\\[\s\S])*"([ \t\r\n]*:)?|[{}]/g;
  for (const [token, separator] of source.matchAll(tokens)) {
    if (token === '{') scopes.push(new Set());
    else if (token === '}') scopes.pop();
    else if (separator && scopes.length) {
      const name = JSON.parse(token.slice(0, -separator.length));
      const names = scopes.at(-1);
      if (names.has(name)) throw new Error('DUPLICATE_JSON_PROPERTY');
      names.add(name);
    }
  }
  return JSON.parse(source);
}

function readJson(path) {
  return parseSourceJson(readFileSync(path, 'utf8'));
}

export function serviceNames(project) {
  if (typeof project !== 'string' || !/^editlow-ci-[1-9][0-9]{0,19}-[1-9][0-9]{0,9}$/.test(project)) {
    throw new Error('INVALID_STAGING_PROJECT');
  }
  const names = { auth: `supabase_auth_${project}`, rest: `supabase_rest_${project}` };
  if (Object.values(names).some((name) => !dockerNamePattern.test(name))) {
    throw new Error('INVALID_STAGING_SERVICE_NAME');
  }
  return names;
}

function allowedService(name, host, port, path, routePath, constraints = {}) {
  return {
    name, host, port, path, protocol: 'http',
    routes: [{
      name, paths: [routePath], protocols: ['http'],
      strip_path: true, preserve_host: false, path_handling: 'v0', ...constraints,
    }],
  };
}

export function validateInventory(config, project) {
  const { auth, rest } = serviceNames(project);
  const contentProfile = { headers: ['content-profile:graphql_public'] };
  const allowed = {
    _format_version: '2.1',
    services: [
      allowedService('auth-v1', auth, 9999, '/', '/auth/v1/'),
      allowedService('rest-v1', rest, 3000, '/', '/rest/v1/'),
      // CLI 2.84.2 probes HEAD; Kong 2.8.1 treats the trailing $ as a regex anchor.
      allowedService('rest-ready', rest, 3001, '/ready', '/rest-admin/v1/ready$', { methods: ['HEAD'] }),
      // The fixed schema header makes PostgREST reject the GraphQL schema when only editlow_api is exposed.
      allowedService('graphql-denial', rest, 3000, '/rpc/graphql', '/graphql/v1$', {
        methods: ['POST'],
        plugins: [{ name: 'request-transformer', config: { replace: contentProfile, add: contentProfile } }],
      }),
    ],
    upstreams: [],
    plugins: [],
  };
  if (!isDeepStrictEqual(config, allowed)) throw new Error('KONG_INVENTORY_MISMATCH');
}

export function sha256(bytes) {
  return `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
}

export function renderConfig(project, template = readJson(templateUrl)) {
  const { auth, rest } = serviceNames(project);
  const config = structuredClone(template);
  if (!Array.isArray(config?.services)) throw new Error('KONG_INVENTORY_MISMATCH');
  for (const service of config.services) {
    if (service?.host === '${AUTH_HOST}') service.host = auth;
    if (service?.host === '${REST_HOST}') service.host = rest;
  }
  validateInventory(config, project);
  const bytes = Buffer.from(`${JSON.stringify(config, null, 2)}\n`, 'utf8');
  return { bytes, digest: sha256(bytes) };
}

export function verifyMountedConfig(bytes, expectedDigest) {
  if (typeof expectedDigest !== 'string' || !digestPattern.test(expectedDigest) || sha256(bytes) !== expectedDigest) {
    throw new Error('KONG_CONFIG_DIGEST_MISMATCH');
  }
}

export function validateImageLock(lock = readJson(lockUrl)) {
  if (!isDeepStrictEqual(lock, approvedImageLock)) throw new Error('KONG_IMAGE_LOCK_MISMATCH');
  return structuredClone(approvedImageLock);
}

export function preflightArgs(lock) {
  const { platform, images: { kong } } = validateImageLock(lock);
  // Feed the checked bytes over stdin, without mounting a mutable host file or running the image entrypoint.
  return [
    '--host', 'unix:///var/run/docker.sock',
    'run', '--rm', '--interactive', '--network', 'none', '--pull', 'never', '--platform', platform,
    '--no-healthcheck',
    '--env', 'KONG_DATABASE=off', '--env', 'KONG_PLUGINS=request-transformer', '--entrypoint', '/bin/sh',
    `${kong.repository}@${kong.digest}`,
    '-c', 'cat > /tmp/editlow-kong.json && exec kong config parse /tmp/editlow-kong.json',
  ];
}

function preflight(project, bytes, expectedDigest, run = spawnSync) {
  verifyMountedConfig(bytes, expectedDigest);
  if (!bytes.equals(renderConfig(project).bytes)) throw new Error('KONG_INVENTORY_MISMATCH');
  const result = run('docker', preflightArgs(), { input: bytes, timeout: 30_000 });
  if (result.error || result.status !== 0) throw new Error('KONG_NATIVE_PREFLIGHT_FAILED');
}

// Opt-in because Stage 1 is restricted to these three files. Run `node kong-bootstrap.mjs self-test`.
async function selfTest() {
  const { default: test } = await import('node:test');
  const { default: assert } = await import('node:assert/strict');
  const project = 'editlow-ci-50545055321-1';
  const expected = renderConfig(project);

  test('renders project-scoped Auth and PostgREST with exact readiness and GraphQL routes', () => {
    const { services } = JSON.parse(expected.bytes);
    assert.deepEqual(services.map(({ host, port, path }) => [host, port, path]), [
      [`supabase_auth_${project}`, 9999, '/'], [`supabase_rest_${project}`, 3000, '/'],
      [`supabase_rest_${project}`, 3001, '/ready'], [`supabase_rest_${project}`, 3000, '/rpc/graphql'],
    ]);
    assert.deepEqual(services[2].routes[0].methods, ['HEAD']);
    assert.deepEqual(services[2].routes[0].paths, ['/rest-admin/v1/ready$']);
    assert.deepEqual(services[3].routes[0].methods, ['POST']);
    assert.deepEqual(services[3].routes[0].plugins[0].config.replace.headers, ['content-profile:graphql_public']);
  });

  test('rejects malformed and non-staging project identifiers', () => {
    for (const value of [null, '', 'production', 'editlow-ci-0-1', 'editlow-ci-123-1\n',
      'editlow-ci-123-1/other', 'editlow-ci-123-1.example', 'editlow-ci-123-1;echo', `editlow-ci-${'9'.repeat(21)}-1`]) {
      assert.throws(() => renderConfig(value), /INVALID_STAGING_PROJECT/);
    }
  });

  const invalidInventories = {
    'an additional Realtime route': (config) => config.services[1].routes.push({ name: 'alternate', paths: ['/realtime/v1/'] }),
    'a catch-all route': (config) => { config.services[1].routes[0].paths = ['/']; },
    'an extra Realtime service': (config) => config.services.push({ name: 'realtime', host: 'realtime-dev', port: 4000 }),
    'a named upstream': (config) => config.upstreams.push({ name: 'realtime-dev' }),
    'a global destination-changing plugin': (config) => config.plugins.push({ name: 'pre-function' }),
    'a scoped destination-changing plugin field': (config) => {
      config.services[3].routes[0].plugins[0].config.replace.uri = '/other';
    },
    'an injected authorization header': (config) => {
      config.services[3].routes[0].plugins[0].config.add.headers.push('authorization:unexpected');
    },
    'an extra listener': (config) => { config.proxy_listen = '0.0.0.0:4000'; },
    'a custom Nginx include': (config) => { config.nginx_http_include = '/tmp/extra.conf'; },
    'an unknown nested key': (config) => { config.services[0].routes[0].unexpected = true; },
    'a widened readiness route': (config) => { config.services[2].routes[0].paths = ['/rest-admin/v1/']; },
    'a readiness path mapped to the wrong port': (config) => { config.services[2].port = 3000; },
    'an upstream outside the project': (config) => { config.services[1].host = 'rest.example.com'; },
  };
  for (const [description, mutate] of Object.entries(invalidInventories)) {
    test(`rejects ${description}`, () => {
      const candidate = readJson(templateUrl);
      mutate(candidate);
      assert.throws(() => renderConfig(project, candidate), /KONG_INVENTORY_MISMATCH/);
    });
  }

  test('rendered bytes and digest are stable and specific to a project', () => {
    assert.deepEqual(renderConfig(project), expected);
    assert.notEqual(renderConfig('editlow-ci-50545055321-2').digest, expected.digest);
    verifyMountedConfig(expected.bytes, expected.digest);
    assert.throws(() => verifyMountedConfig(Buffer.concat([expected.bytes, Buffer.from(' ')]), expected.digest),
      /KONG_CONFIG_DIGEST_MISMATCH/);
    assert.throws(() => verifyMountedConfig(expected.bytes, `${expected.digest}\n`), /KONG_CONFIG_DIGEST_MISMATCH/);
  });

  test('image lock rejects missing or extra images, mutable digests, wrong registries and platform', () => {
    const lock = validateImageLock();
    for (const mutate of [
      (copy) => { delete copy.images.auth; },
      (copy) => { copy.images.realtime = copy.images.kong; },
      (copy) => { copy.images.kong.digest = '2.8.1'; },
      (copy) => { copy.images.kong.repository = 'example.com/library/kong'; },
      (copy) => { copy.images.kong.version = 'latest'; },
      (copy) => { copy.platform = 'linux/arm64'; },
    ]) {
      const candidate = structuredClone(lock);
      mutate(candidate);
      assert.throws(() => validateImageLock(candidate), /KONG_IMAGE_LOCK_MISMATCH/);
    }
  });

  test('image lock rejects real digests from the wrong index, manifest or config relationship', () => {
    const lock = validateImageLock();
    for (const mutate of [
      (copy) => { copy.images.kong.digest = copy.images.kong.tagDigest; },
      (copy) => { copy.images.kong.configDigest = copy.images.postgres.configDigest; },
      (copy) => { copy.images.auth.tagDigest = copy.images.postgrest.tagDigest; },
      (copy) => {
        copy.images.kong.digest = copy.images.kong.tagDigest;
        copy.images.kong.configDigest = copy.images.postgres.configDigest;
      },
    ]) {
      const candidate = structuredClone(lock);
      mutate(candidate);
      assert.throws(() => validateImageLock(candidate), /KONG_IMAGE_LOCK_MISMATCH/);
      assert.throws(() => preflightArgs(candidate), /KONG_IMAGE_LOCK_MISMATCH/);
    }
  });

  test('source JSON rejects a duplicate top-level property before rendering', () => {
    const template = readFileSync(templateUrl, 'utf8');
    const duplicate = template.replace('"upstreams": []', '"upstreams": [{"name": "unexpected"}], "upstreams": []');
    assert.notEqual(duplicate, template);
    assert.throws(() => parseSourceJson(duplicate), /DUPLICATE_JSON_PROPERTY/);
  });

  test('source JSON rejects nested duplicates, including escaped spellings', () => {
    const lock = readFileSync(lockUrl, 'utf8');
    const duplicate = lock.replace('"version": "2.8.1"', '"versi\\u006fn": "wrong", "version": "2.8.1"');
    assert.notEqual(duplicate, lock);
    assert.throws(() => parseSourceJson(duplicate), /DUPLICATE_JSON_PROPERTY/);
    assert.throws(() => parseSourceJson('{"items":[{"name":1,"name":2}]}'), /DUPLICATE_JSON_PROPERTY/);
    assert.deepEqual(parseSourceJson('{"items":[{"name":"{\\\"name\\\": }"},{"name":2}]}'),
      { items: [{ name: '{"name": }' }, { name: 2 }] });
    assert.throws(() => parseSourceJson('{"items":[}'), SyntaxError);
  });

  test('preflight uses a digest-pinned image, no network and only the parse command', () => {
    const lock = validateImageLock();
    const args = preflightArgs(lock);
    assert.deepEqual(args.slice(0, 11), ['--host', 'unix:///var/run/docker.sock', 'run', '--rm', '--interactive',
      '--network', 'none', '--pull', 'never', '--platform', 'linux/amd64']);
    assert.deepEqual(args.slice(-5), ['--entrypoint', '/bin/sh', `docker.io/library/kong@${lock.images.kong.digest}`,
      '-c', 'cat > /tmp/editlow-kong.json && exec kong config parse /tmp/editlow-kong.json']);
    assert.ok(!args.includes('--publish') && !args.includes('--mount'));
  });

  test('preflight disables the inherited image health check and runs the verified Kong manifest', () => {
    const args = preflightArgs();
    const image = 'docker.io/library/kong@sha256:e21b0b793879ab96720ed4188f9441260273f4bf775bcbff8d435e019ffb759a';
    assert.ok(args.includes(image));
    assert.ok(args.indexOf('--no-healthcheck') > args.indexOf('run'));
    assert.ok(args.indexOf('--no-healthcheck') < args.indexOf(image));
  });

  // Mock the production process boundary. These tests do not launch Docker or Kong.
  test('preflight passes the exact approved file bytes over stdin and rejects substitutions before running', () => {
    const bytes = Buffer.from(expected.bytes);
    let calls = 0;
    function run(command, args, options) {
      calls += 1;
      assert.equal(command, 'docker');
      assert.deepEqual(args, preflightArgs());
      assert.equal(options.input, bytes);
      assert.equal(sha256(options.input), expected.digest);
      return { status: 0 };
    }
    preflight(project, bytes, expected.digest, run);
    const altered = Buffer.concat([bytes, Buffer.from(' ')]);
    assert.throws(() => preflight(project, altered, expected.digest, run), /KONG_CONFIG_DIGEST_MISMATCH/);
    assert.throws(() => preflight(project, altered, sha256(altered), run), /KONG_INVENTORY_MISMATCH/);
    assert.equal(calls, 1);
  });

  test('preflight fails when the parser exits nonzero or cannot run', () => {
    for (const result of [
      { status: 17, stdout: Buffer.from('parse successful') },
      { status: null, error: new Error('spawn failed') },
    ]) {
      assert.throws(() => preflight(project, expected.bytes, expected.digest, () => result), /KONG_NATIVE_PREFLIGHT_FAILED/);
    }
  });
}

async function main([command, project, path, digest, ...extra]) {
  if (command === 'self-test' && project === undefined) return selfTest();
  if (project && path === undefined && ['render', 'digest'].includes(command)) {
    const rendered = renderConfig(project);
    process.stdout.write(command === 'render' ? rendered.bytes : `${rendered.digest}\n`);
    return;
  }
  if (command === 'preflight' && project && path && digest && extra.length === 0) {
    preflight(project, readFileSync(path), digest);
    console.log('Kong declarative config parse passed.');
    return;
  }
  throw new Error('Usage: kong-bootstrap.mjs render <project> | digest <project> | preflight <project> <json-file> <sha256:digest> | self-test');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
