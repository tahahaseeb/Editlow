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
