#!/usr/bin/env bash
set -euo pipefail
umask 077

project=${EDITLOW_STAGE_PROJECT:?Missing disposable project ID}
[[ ${RUNNER_ENVIRONMENT:-} == github-hosted && ${RUNNER_OS:-} == Linux ]]
[[ $project =~ ^editlow-ci-[1-9][0-9]{0,19}-[1-9][0-9]{0,9}$ ]]
root=${RUNNER_TEMP:?Missing runner temporary directory}/editlow-cloud-${project#editlow-ci-}
runtime=${GITHUB_WORKSPACE:?Missing workflow checkout}/.github/scripts/cloud-staging/kong-runtime.mjs
export DOCKER_HOST=unix:///var/run/docker.sock
unset DOCKER_CONTEXT

docker_output() {
  local output
  if ! output=$(docker "$@"); then
    echo 'FAIL: could not verify Docker state.' >&2
    return 1
  fi
  printf '%s' "$output"
}

case ${1:-} in
  start)
    migration=${GITHUB_WORKSPACE:?Missing workflow checkout}/docs/cloud-phase-01-proposed.sql
    if [[ ! -f $migration || ! -s $migration ]]; then
      echo 'FAIL: required Phase 1 migration is missing or empty.' >&2
      exit 1
    fi
    command -v psql >/dev/null
    # setup-cli defaults to GHCR for this CLI version. Keep the CLI on its ECR default
    # so it resolves the verified backend aliases prepared by kong-runtime.mjs.
    if [[ ${SUPABASE_INTERNAL_IMAGE_REGISTRY:-} == ghcr.io ]]; then
      unset SUPABASE_INTERNAL_IMAGE_REGISTRY
    fi
    if [[ -n ${SUPABASE_ACCESS_TOKEN:-}${INTERNAL_IMAGE_REGISTRY:-}${SUPABASE_INTERNAL_IMAGE_REGISTRY:-} ]]; then
      echo 'FAIL: hosted Supabase credentials or an unexpected image registry override are not allowed.' >&2
      exit 1
    fi
    if ! supabase_version=$(supabase --version); then
      echo 'FAIL: could not read the Supabase CLI version.' >&2
      exit 1
    fi
    if [[ $supabase_version != 2.84.2 ]]; then
      echo 'FAIL: expected Supabase CLI version 2.84.2.' >&2
      exit 1
    fi
    docker_version=$(docker_output version --format '{{.Server.Version}}')
    [[ $docker_version =~ ^[0-9]+\. && ${docker_version%%.*} -ge 28 ]]
    # A new host runner is required. Do not change a shared Docker daemon.
    containers=$(docker_output ps -aq)
    [[ -z $containers ]]
    mkdir "$root"
    # The pinned CLI leaves HostIP blank. Set both Docker bridge defaults
    # before any service publishes a port, including the migration database.
    sudo python3 - <<'PY'
import json
from pathlib import Path

path = Path('/etc/docker/daemon.json')
path.parent.mkdir(parents=True, exist_ok=True)
settings = json.loads(path.read_text()) if path.exists() else {}
settings['ip'] = '127.0.0.1'
settings.setdefault('default-network-opts', {}).setdefault('bridge', {})[
    'com.docker.network.bridge.host_binding_ipv4'
] = '127.0.0.1'
path.write_text(json.dumps(settings) + '\n')
PY
    sudo systemctl restart docker
    docker info >/dev/null
    cd "$root"
    if ! supabase init >init.log 2>&1; then
      echo 'FAIL: could not initialize the disposable project.' >&2; exit 1
    fi
    python3 - "$project" <<'PY'
import re
import sys
import tomllib
from pathlib import Path

path = Path('supabase/config.toml')
text = path.read_text()
sections = re.split(r'(?m)^(\[[^\n]+\]\s*\n)', text)
settings = {
    '': {'project_id': f'"{sys.argv[1]}"'},
    '[api]': {'enabled': 'true', 'schemas': '["editlow_api"]', 'extra_search_path': '["extensions"]', 'port': '54321'},
    '[db]': {'port': '54322', 'major_version': '17'},
    '[db.migrations]': {'enabled': 'true'},
    '[auth]': {'enabled': 'true', 'enable_signup': 'true', 'enable_anonymous_sign_ins': 'false'},
    '[auth.email]': {'enable_signup': 'true', 'enable_confirmations': 'false'},
    '[db.seed]': {'enabled': 'false'},
    '[db.pooler]': {'enabled': 'false'},
    '[realtime]': {'enabled': 'false'},
    '[studio]': {'enabled': 'false'},
    '[inbucket]': {'enabled': 'false'},
    '[storage]': {'enabled': 'false'},
    '[analytics]': {'enabled': 'false'},
    '[edge_runtime]': {'enabled': 'false'},
}
blocks = {'': sections[0]}
blocks.update({sections[i].strip(): sections[i + 1] for i in range(1, len(sections), 2)})
for section, values in settings.items():
    block = blocks.get(section, '')
    for key, value in values.items():
        block, count = re.subn(rf'(?m)^{re.escape(key)}\s*=.*$', f'{key} = {value}', block)
        if not count:
            block = f'{key} = {value}\n' + block
    blocks[section] = block
text = '\n'.join(f'{section}\n{body}' for section, body in blocks.items())
tomllib.loads(text)
path.write_text(text)
PY
    mkdir -p supabase/migrations
    cp "$migration" supabase/migrations/20260101000000_editlow.sql
    [[ ! -e supabase/.temp/project-ref && ! -L supabase/.temp/project-ref ]]
    node "$runtime" prepare "$project" "$root"
    if ! supabase start --exclude kong >startup.log 2>&1; then
      echo 'FAIL: local startup or first migration failed. Raw CLI logs are withheld.' >&2; exit 1
    fi
    node "$runtime" verify "$project" "$root"
    if ! supabase status -o json >status.json 2>status.log; then
      echo 'FAIL: could not read local stack status.' >&2; exit 1
    fi
    echo 'PASS: CLI startup and migration step completed for the disposable project.'
    ;;
  stop)
    if [[ ! -e $root && ! -L $root ]]; then exit 0; fi
    [[ -d $root && ! -L $root ]]
    # Stop and remove only inspected project IDs. Do not let a label-only CLI
    # cleanup remove an unexpected resource or create a backup on this runner.
    node "$runtime" cleanup "$project" "$root"
    label="label=com.supabase.cli.project=$project"
    containers=$(docker_output ps -aq --filter "$label")
    volumes=$(docker_output volume ls -q --filter "$label")
    networks=$(docker_output network ls -q --filter "$label")
    [[ -z $containers && -z $volumes && -z $networks ]]
    rm -f -- "$root/status.json" "$root/startup.log" "$root/status.log" "$root/init.log" \
      "$root/kong.json" "$root/kong.sha256" "$root/kong.ownership"
    echo 'PASS: disposable project containers, volumes, and network are absent.'
    ;;
  *) exit 2 ;;
esac
