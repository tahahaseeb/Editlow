#!/usr/bin/env bash
set -euo pipefail

RUNNER_TEMP=$(mktemp -d)
EDITLOW_STAGE_PROJECT=editlow-ci-11-1
RUNNER_ENVIRONMENT=github-hosted
RUNNER_OS=Linux
export RUNNER_TEMP EDITLOW_STAGE_PROJECT RUNNER_ENVIRONMENT RUNNER_OS
root=$RUNNER_TEMP/editlow-cloud-11-1
mkdir "$root"
trap 'rm -f -- "$RUNNER_TEMP/seen"; rmdir -- "$root" "$RUNNER_TEMP"' EXIT

psql() { return 0; }
supabase() { [[ ${1:-} == --version ]] && echo 2.84.2; }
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
        if [[ -e $RUNNER_TEMP/seen ]]; then return 125; fi
        : > "$RUNNER_TEMP/seen"
      fi
      ;;
    *) return 99 ;;
  esac
}
export -f psql supabase sudo docker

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
