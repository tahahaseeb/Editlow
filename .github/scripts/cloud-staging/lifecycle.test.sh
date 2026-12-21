#!/usr/bin/env bash
set -euo pipefail

RUNNER_TEMP=$(mktemp -d)
EDITLOW_STAGE_PROJECT=editlow-ci-11-1
RUNNER_ENVIRONMENT=github-hosted
RUNNER_OS=Linux
GITHUB_WORKSPACE=$PWD
export RUNNER_TEMP EDITLOW_STAGE_PROJECT RUNNER_ENVIRONMENT RUNNER_OS GITHUB_WORKSPACE
root=$RUNNER_TEMP/editlow-cloud-11-1
mkdir "$root"
trap 'rm -f -- "$RUNNER_TEMP/seen"; rmdir -- "$root" "$RUNNER_TEMP"' EXIT

psql() { return 0; }
supabase() {
  [[ ${1:-} == --version ]] || return 99
  case $failed_query in
    supabase-version-exit) echo 2.84.2; return 42 ;;
    supabase-version-empty) return 0 ;;
    supabase-version-unexpected) echo 2.84.1 ;;
    *) echo 2.84.2 ;;
  esac
}
sudo() { return 99; } # Reaching daemon reconfiguration is a test failure.
docker() {
  local resource
  case "$*" in
    'version --format {{.Server.Version}}')
      if [[ $failed_query == version ]]; then return 125; fi
      echo 28.0.4
      ;;
    'ps -aq') return 125 ;;
    'ps -aq --filter label=com.supabase.cli.project=editlow-ci-11-1'|\
    'volume ls -q --filter label=com.supabase.cli.project=editlow-ci-11-1'|\
    'network ls -q --filter label=com.supabase.cli.project=editlow-ci-11-1')
      resource=$1
      if [[ $resource == "$failed_query" ]]; then
        return 125
      fi
      ;;
    *) return 99 ;;
  esac
}
node() { [[ ${2:-} == cleanup ]]; }
export -f psql supabase sudo docker node

for failed_query in version startup-ps ps volume network; do
  export failed_query
  rm -f -- "$RUNNER_TEMP/seen"
  case $failed_query in
    version|startup-ps) step=start ;;
    *) step=stop ;;
  esac
  if output=$("$BASH" .github/scripts/cloud-staging/lifecycle.sh "$step" 2>&1); then
    echo "FAIL: $step accepted a failed Docker query."
    exit 1
  fi
  [[ $output == *'FAIL: could not verify Docker state.'* && $output != *'PASS:'* ]]
  echo "PASS: $step rejects a $failed_query error with empty stdout."
done

# The existing gate requires exact stdout for the original eight fixtures.
# Stage 2A assertions run as well, and emit details only when requested or failing.
if ! stage2a_output=$(command node --input-type=module - <<'JS'
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanupProject, prepareGateway, verifyStartedStack } from './.github/scripts/cloud-staging/kong-runtime.mjs';
import { renderConfig, validateImageLock } from './.github/scripts/cloud-staging/kong-bootstrap.mjs';

const project = 'editlow-ci-11-1';
const label = 'com.supabase.cli.project';
const projectLabels = { [label]: project, 'com.docker.compose.project': project };
const networkName = `supabase_network_${project}`;
const lock = validateImageLock();
const imageRef = entry => `${entry.repository}@${entry.digest}`;
const names = { kong: 'kong', postgres: 'db', auth: 'auth', postgrest: 'rest' };
const id = digit => digit.repeat(64);

function fixture(scenario, root) {
  const trace = [];
  const networks = new Map();
  const volumes = new Map();
  const containers = new Map();
  const aliases = new Map();
  const network = {
    Id: id('1'), Name: networkName, Driver: 'bridge', Scope: 'local', EnableIPv6: false, Labels: projectLabels,
    Options: { 'com.docker.network.bridge.host_binding_ipv4': '127.0.0.1' }, Containers: {},
  };
  function installBackends() {
    for (const [name, tag, digit] of [['postgres', 'db', '3'], ['auth', 'auth', '4'], ['postgrest', 'rest', '5']]) {
      const image = lock.images[name];
      const ref = `${image.repository}:${image.version}`;
      const containerId = id(digit);
      containers.set(containerId, {
        Id: containerId, Name: `/supabase_${tag}_${project}`,
        Image: scenario === 'backend-image-id' && name === 'auth' ? id('0') : image.configDigest,
        Config: { Image: ref, Labels: projectLabels }, State: { Running: true, Pid: 20 }, Mounts: [],
        NetworkSettings: { Networks: { [networkName]: { NetworkID: network.Id } },
          Ports: name === 'postgres' ? { '5432/tcp': [{ HostIp: '127.0.0.1', HostPort: '54322' }] } : {} },
      });
      network.Containers[containerId] = {};
    }
  }
  function run(args, options) {
    trace.push(args);
    const [kind, op, ...rest] = args;
    const storage = { network: networks, container: containers, volume: volumes }[kind];
    if (op === 'ls' && storage) return [...storage.keys()].join('\n');
    if (op === 'inspect' && storage) return JSON.stringify(rest.map(key => {
      if (kind !== 'network' || key !== network.Name) return storage.get(key);
      return scenario === 'network-replaced' ? { ...network, Id: id('9') } : network;
    }));
    if (kind === 'image' && op === 'pull') {
      assert.deepEqual(rest.slice(0, 2), ['--platform', 'linux/amd64']);
      const item = Object.values(lock.images).find(entry => imageRef(entry) === rest[2]);
      assert.ok(item, 'Pulled a mutable or unexpected image');
      aliases.set(rest[2], item);
      return '';
    }
    if (kind === 'image' && op === 'tag') {
      const item = aliases.get(rest[0]);
      assert.equal(rest[1], `${item.repository}:${item.version}`);
      aliases.set(rest[1], item);
      return '';
    }
    if (kind === 'image' && op === 'inspect') {
      const item = aliases.get(rest[0]);
      assert.ok(item);
      return JSON.stringify([{ Id: scenario === 'image-id' ? id('0') : item.configDigest,
        RepoDigests: [scenario === 'image-digest' ? `${item.repository}@${item.tagDigest}` : imageRef(item)],
        Os: 'linux', Architecture: 'amd64' }]);
    }
    if (kind === 'network' && op === 'create') {
      assert.equal(rest.at(-1), networkName);
      assert.ok(rest.includes(`${label}=${project}`));
      if (scenario === 'network-name') network.Name = 'wrong-name';
      if (scenario === 'network-label') network.Labels = { [label]: 'foreign' };
      networks.set(network.Id, network);
      return network.Id;
    }
    if (kind === 'run') {
      assert.ok(args.includes('none') && args.includes('--no-healthcheck') && args.includes(imageRef(lock.images.kong)));
      assert.deepEqual(options.input, renderConfig(project).bytes);
      if (scenario === 'preflight') throw Error('mock native parser failed');
      return '';
    }
    if (kind === 'container' && op === 'create') {
      const image = lock.images.kong;
      const ref = imageRef(image);
      assert.ok(rest.includes(ref) && rest.includes('never'));
      const path = join(root, 'kong.json');
      const selected = flag => rest[rest.indexOf(flag) + 1];
      const env = rest.flatMap((value, i) => value === '--env' ? [rest[i + 1]] : []);
      const mapping = [{ HostIp: '127.0.0.1', HostPort: '54321' }];
      const container = {
        Id: id('2'), Name: `/${selected('--name')}`, Image: image.configDigest,
        Config: { Image: scenario === 'mutable-reference' ? `${image.repository}:${image.version}` : ref,
          Labels: projectLabels, Entrypoint: [selected('--entrypoint')], Cmd: rest.slice(rest.indexOf(ref) + 1),
          Env: [...env, 'KONG_VERSION=2.8.1'] },
        HostConfig: { NetworkMode: selected('--network'), PortBindings: { '8000/tcp': mapping },
          PublishAllPorts: false, Privileged: false },
        Mounts: [{ Type: 'bind', Source: path, Destination: '/etc/kong/editlow.json', RW: scenario === 'writable-mount' }],
        State: { Running: false, Pid: 0, Status: 'created' },
        NetworkSettings: { Networks: { [networkName]: { NetworkID: network.Id } }, Ports: { '8000/tcp': mapping } },
      };
      if (scenario === 'extra-mount') container.Mounts.push({ Type: 'bind', Source: path, Destination: '/etc/hosts', RW: false });
      if (scenario === 'extra-port') container.HostConfig.PortBindings['8001/tcp'] = mapping;
      if (scenario === 'extra-listener') container.Config.Env.push('KONG_STATUS_LISTEN=0.0.0.0:8100');
      if (scenario === 'changed-mount') {
        chmodSync(path, 0o644);
        writeFileSync(path, '{}');
        chmodSync(path, 0o444);
      }
      containers.set(container.Id, container);
      return container.Id;
    }
    if (kind === 'container' && op === 'start') {
      const item = containers.get(rest[0]);
      item.State = { Running: true, Pid: 20 };
      network.Containers[item.Id] = {};
      return item.Id;
    }
    if (kind === 'container' && op === 'exec') {
      assert.deepEqual(rest.slice(1), ['kong', 'health']);
      assert.ok(containers.get(rest[0]).State.Running);
      return '';
    }
    if (op === 'rm' && storage) {
      for (const key of rest.filter(key => key !== '--force')) {
        if (scenario === 'cleanup-failure' && kind === 'container') throw Error('mock removal failed');
        storage.delete(key);
        if (kind === 'container') delete network.Containers[key];
      }
      return '';
    }
    throw Error(`Unexpected mock operation ${args.join(' ')}`);
  }
  return { run, trace, network, networks, containers, volumes, installBackends };
}

const incidents = ['stale-network', 'image-id', 'image-digest', 'network-name', 'network-label', 'network-replaced', 'preflight', 'changed-mount',
  'extra-mount', 'writable-mount', 'extra-port', 'extra-listener', 'mutable-reference'];
const cleanupFailures = ['cleanup-failure', 'foreign-member', 'foreign-label', 'foreign-volume'];
for (const scenario of ['ok', 'backend-image-id', ...cleanupFailures, ...incidents]) {
  const root = mkdtempSync(join(tmpdir(), 'editlow-kong-runtime-test-'));
  const state = fixture(scenario, root);
  const { run, trace } = state;
  try {
    if (incidents.includes(scenario)) {
      if (scenario === 'stale-network') state.networks.set(state.network.Id, state.network);
      assert.throws(() => prepareGateway(project, root, run), undefined, scenario);
      assert.ok(!trace.some(args => args[1] === 'start'), `${scenario} reached container start`);
      if (scenario === 'stale-network') {
        assert.throws(() => cleanupProject(project, root, run));
        assert.ok(!trace.some(args => args[1] === 'rm'));
      }
    } else {
      prepareGateway(project, root, run);
      assert.equal(trace.filter(args => args[0] === 'image' && args[1] === 'pull').length, 4);
      const preflight = trace.findIndex(args => args[0] === 'run');
      const create = trace.findIndex(args => args[0] === 'container' && args[1] === 'create');
      const start = trace.findIndex(args => args[0] === 'container' && args[1] === 'start');
      assert.ok(preflight > 0 && preflight < create && create < start);
      state.installBackends();
      if (scenario === 'backend-image-id') assert.throws(() => verifyStartedStack(project, root, run));
      else verifyStartedStack(project, root, run);
      const volume = `supabase_${names.postgres}_${project}`;
      state.volumes.set(volume, { Name: volume, Labels: projectLabels });
      if (scenario === 'foreign-member') state.network.Containers[id('9')] = {};
      if (scenario === 'foreign-label') state.containers.get(id('3')).Config.Labels = { [label]: 'foreign' };
      if (scenario === 'foreign-volume') state.containers.set(id('9'), {
        Id: id('9'), Name: '/foreign', Config: { Labels: {} }, Mounts: [{ Type: 'volume', Name: volume }],
      });
      if (cleanupFailures.includes(scenario)) {
        assert.throws(() => cleanupProject(project, root, run));
        if (scenario !== 'cleanup-failure') assert.ok(!trace.some(args => args[1] === 'rm'));
      } else {
        cleanupProject(project, root, run);
        assert.equal(state.containers.size + state.networks.size + state.volumes.size, 0);
      }
    }
    console.log(`PASS: Stage 2A runtime ${scenario}.`);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
JS
); then
  printf '%s\n' "$stage2a_output" >&2
  exit 1
fi
if [[ ${1:-} == --stage-2a-report ]]; then printf '%s\n' "$stage2a_output"; fi

for failed_query in supabase-version-exit supabase-version-empty supabase-version-unexpected; do
  export failed_query
  if output=$("$BASH" .github/scripts/cloud-staging/lifecycle.sh start 2>&1); then
    echo "FAIL: start accepted $failed_query."
    exit 1
  else
    [[ $? -eq 1 ]]
  fi
  case $failed_query in
    supabase-version-exit)
      [[ $output == 'FAIL: could not read the Supabase CLI version.' ]]
      echo 'PASS: start rejects a Supabase version command that prints 2.84.2 and exits nonzero.'
      ;;
    supabase-version-empty)
      [[ $output == 'FAIL: expected Supabase CLI version 2.84.2.' ]]
      echo 'PASS: start rejects empty Supabase version output.'
      ;;
    supabase-version-unexpected)
      [[ $output == 'FAIL: expected Supabase CLI version 2.84.2.' ]]
      echo 'PASS: start rejects an unexpected Supabase version.'
      ;;
  esac
done

for cli_result in success cli-failure prepare-failure; do
  (
    RUNNER_TEMP=$(mktemp -d)
    export RUNNER_TEMP cli_result
    root=$RUNNER_TEMP/editlow-cloud-11-1
    trace=$RUNNER_TEMP/ordering
    export trace
    trap 'rm -f -- "$trace" "$root/init.log" "$root/startup.log" "$root/status.log" "$root/status.json" "$root/supabase/config.toml" "$root/supabase/migrations/20260101000000_editlow.sql"; rmdir -- "$root/supabase/migrations" "$root/supabase" "$root" "$RUNNER_TEMP"' EXIT
    docker() {
      case "$*" in
        'version --format {{.Server.Version}}') echo 28.0.4 ;;
        'ps -aq'|info) return 0 ;;
        *) return 99 ;;
      esac
    }
    sudo() { [[ $* == 'python3 -' || $* == 'systemctl restart docker' ]]; }
    python3() { [[ $* == '- editlow-ci-11-1' ]]; }
    supabase() {
      [[ ! -v SUPABASE_INTERNAL_IMAGE_REGISTRY ]] || return 97
      case "$*" in
        --version) echo 2.84.2 ;;
        init) mkdir supabase; : > supabase/config.toml ;;
        'start --exclude kong')
          [[ $(tail -n 1 "$trace") == prepare ]] || return 98
          echo cli >> "$trace"
          [[ $cli_result != cli-failure ]]
          ;;
        'status -o json') echo status >> "$trace"; echo '{}' ;;
        *) return 99 ;;
      esac
    }
    node() {
      [[ $1 == */kong-runtime.mjs && $3 == editlow-ci-11-1 ]] || return 99
      echo "$2" >> "$trace"
      [[ $cli_result != prepare-failure ]]
    }
    export -f docker sudo python3 supabase node
    if [[ $cli_result == success ]]; then
      # Reproduce the environment exported by the pinned setup-cli action.
      export SUPABASE_INTERNAL_IMAGE_REGISTRY=ghcr.io
    fi
    if output=$("$BASH" .github/scripts/cloud-staging/lifecycle.sh start 2>&1); then
      [[ $cli_result == success && $(cat "$trace") == $'prepare\ncli\nverify\nstatus' ]]
    else
      if [[ $cli_result == success ]]; then
        printf 'FAIL: startup rejected the pinned setup-cli registry default.\n%s\n' "$output" >&2
        exit 1
      fi
      if [[ $cli_result == cli-failure ]]; then
        [[ $(cat "$trace") == $'prepare\ncli' && $output == *'local startup or first migration failed'* ]]
      else
        [[ $(cat "$trace") == prepare ]]
      fi
    fi
    if [[ $cli_result == success ]]; then
      for restriction in SUPABASE_INTERNAL_IMAGE_REGISTRY=registry.invalid INTERNAL_IMAGE_REGISTRY=ghcr.io \
        SUPABASE_ACCESS_TOKEN=disposable-test-placeholder; do
        if output=$(env "$restriction" "$BASH" .github/scripts/cloud-staging/lifecycle.sh start 2>&1); then
          echo "FAIL: start accepted a prohibited environment setting."
          exit 1
        else
          [[ $? -eq 1 && $output == "FAIL: hosted Supabase credentials or an unexpected image registry override are not allowed." ]]
        fi
      done
    fi
    if [[ ${1:-} == --stage-2a-report ]]; then printf 'PASS: Stage 2A lifecycle %s.\n' "$cli_result"; fi
  )
done
