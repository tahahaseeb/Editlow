import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { statSync } from 'node:fs';

export const stagingRunner = 'docs/cloud-phase-01-staging-check.mjs';
const migration = 'docs/cloud-phase-01-proposed.sql';
const staging = '.github/scripts/cloud-staging';
const appTests = ['test/model.test.mjs', 'test/storage.test.mjs', 'test/view-refresh.test.mjs'];
const hardeningTests = `${staging}/hardening.test.mjs`;
const dockerTests = `${staging}/lifecycle.test.sh`;
const offlineImportCases = [
  'Offline import fixture matches the current Editlow backup format',
  'Offline confirmation binds the exact UTF-8 bytes, including Unicode and formatting',
];
const dockerCases = [
  'PASS: start rejects a version error with empty stdout.',
  'PASS: start rejects a startup-ps error with empty stdout.',
  'PASS: stop rejects a ps error with empty stdout.',
  'PASS: stop rejects a volume error with empty stdout.',
  'PASS: stop rejects a network error with empty stdout.',
];
const supabaseVersionCases = [
  'PASS: start rejects a Supabase version command that prints 2.84.2 and exits nonzero.',
  'PASS: start rejects empty Supabase version output.',
  'PASS: start rejects an unexpected Supabase version.',
];

function requireFiles(files) {
  for (const file of files) {
    const entry = statSync(file, { throwIfNoEntry: false });
    assert.ok(entry?.isFile() && entry.size > 0, `Required file is missing, empty, or not a regular file: ${file}`);
  }
}

function run(command, args, env) {
  return spawnSync(command, args, { env, encoding: 'utf8', maxBuffer: 2 ** 20, timeout: 180000 });
}

function tapRecords(lines) {
  const scopes = [{ records: 0, plan: null }];
  const cases = [];
  let yamlIndent = null;
  let lastRecordIndent = null;
  let versionSeen = false;
  // Node writes a separate numbered plan in each indented subtest scope.
  // Parent test records are included in Node's final aggregate counters.
  function checkPlan(scope) {
    assert.ok(scope.plan !== null && scope.plan === scope.records, 'TAP plan and test records do not match');
  }
  for (const line of lines) {
    if (!line.trim()) continue;
    const content = line.trimStart();
    const indent = line.length - content.length;
    if (yamlIndent !== null) {
      assert.ok(indent >= yamlIndent, 'Unterminated TAP diagnostic block');
      if (indent === yamlIndent && content === '...') yamlIndent = null;
      if (indent === yamlIndent && content === "type: 'suite'") cases.at(-1).suite = true;
      continue;
    }
    if (content === '---') {
      assert.ok(lastRecordIndent !== null && indent === lastRecordIndent + 2, 'Unexpected TAP diagnostic block');
      yamlIndent = indent;
      lastRecordIndent = null;
      continue;
    }
    lastRecordIndent = null;
    if (content.startsWith('#')) {
      if (content.startsWith('# Subtest: ') && indent === scopes.length * 4) {
        scopes.push({ records: 0, plan: null });
      }
      continue;
    }
    if (line === 'TAP version 13') {
      assert.ok(!versionSeen, 'Duplicate TAP version');
      versionSeen = true;
      continue;
    }
    assert.ok(versionSeen, 'Missing TAP version');
    const record = content.match(/^(ok|not ok) ([1-9]\d*) - (\S.*)$/);
    const plan = content.match(/^1\.\.(0|[1-9]\d*)$/);
    assert.ok(record || plan, 'Malformed or unnamed TAP test record or plan');
    assert.ok(indent % 4 === 0 && /^ *$/.test(line.slice(0, indent)), 'Invalid TAP indentation');
    const depth = indent / 4;
    if (depth === scopes.length) scopes.push({ records: 0, plan: null });
    if (depth < scopes.length - 1) {
      assert.ok(record && depth === scopes.length - 2, 'Missing parent TAP record');
      checkPlan(scopes.pop());
    }
    assert.equal(depth, scopes.length - 1, 'Invalid TAP subtest nesting');
    const scope = scopes[depth];
    if (plan) {
      assert.equal(scope.plan, null, 'Duplicate TAP plan');
      scope.plan = Number(plan[1]);
      continue;
    }
    const [, status, number, title] = record;
    scope.records += 1;
    assert.equal(Number(number), scope.records, 'Missing or duplicate TAP test number');
    cases.push({ status, title, directive: /\s+#\s*(SKIP|TODO)\b/i.test(title), suite: false });
    lastRecordIndent = indent;
  }
  assert.ok(yamlIndent === null, 'Unterminated TAP diagnostic block');
  assert.ok(versionSeen && scopes.length === 1, 'Incomplete TAP stream');
  checkPlan(scopes[0]);
  return cases;
}

export function requireTestResults({ status, stdout, error }, count, names = [], { idPrefixes = false, reportCase } = {}) {
  assert.ok(Number.isSafeInteger(count) && count > 0, 'Expected test count must be positive');
  const lines = (stdout ?? '').split(/\r?\n/);
  const cases = tapRecords(lines);
  const passedCases = names.map(name => {
    const outcomes = cases.filter(({ title }) => title === name || (idPrefixes && title.startsWith(`${name} `)));
    const passed = outcomes.length === 1 && outcomes[0].status === 'ok' && !outcomes[0].directive && !outcomes[0].suite;
    reportCase?.(name, passed ? 'PASS' : outcomes.length ? 'FAIL' : 'NOT RUN');
    return passed;
  });
  assert.ok(!error && status === 0, 'Required Node test process failed');
  const suites = cases.filter(testCase => testCase.suite).length;
  assert.equal(cases.length - suites, count, 'Unexpected number of TAP test records');
  assert.ok(cases.every(testCase => testCase.status === 'ok' && !testCase.directive), 'TAP contains a failed, skipped, or TODO test');
  for (const [label, wanted] of [
    ['tests', count], ['suites', suites], ['pass', count], ['fail', 0], ['cancelled', 0], ['skipped', 0], ['todo', 0],
  ]) {
    assert.deepEqual(lines.filter(line => line.startsWith(`# ${label} `)), [`# ${label} ${wanted}`],
      `Expected TAP summary: # ${label} ${wanted}`);
  }
  const missing = passedCases.indexOf(false);
  assert.equal(missing, -1, `Required case did not pass exactly once: ${names[missing]}`);
}

export function runRequiredNodeTests(files, env, { count, names, pattern, printTap = false, idPrefixes = false, reportCase }) {
  requireFiles(files);
  const args = ['--test', '--test-reporter=tap'];
  if (pattern) args.push(`--test-name-pattern=${pattern}`);
  const result = run(process.execPath, [...args, ...files], env);
  if (printTap) {
    if (result.stdout) process.stdout.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
  }
  requireTestResults(result, count, names, { idPrefixes, reportCase });
}

if (import.meta.main) {
  try {
    requireFiles([migration, stagingRunner, ...appTests, hardeningTests, dockerTests,
      `${staging}/database.sql`, `${staging}/lifecycle.sh`, `${staging}/verify.mjs`]);
    const env = { ...process.env, EDITLOW_RUN_DISPOSABLE_LOCAL: '0', EDITLOW_LOCAL_IMPORT_FAILURE_FIXTURE: '0' };
    for (const [label, files, count, names, pattern] of [
      ['Application tests', [], 75],
      ['Staging hardening tests', [hardeningTests], 9],
      ['Offline import tests', [stagingRunner], offlineImportCases.length, offlineImportCases, '^Offline '],
    ]) {
      runRequiredNodeTests(files, env, { count, names, pattern, printTap: true });
      console.log(`PASS: ${label} ${count}/${count}.`);
    }
    const shell = process.platform === 'win32' ? 'sh' : 'bash';
    const docker = run(shell, [dockerTests], env);
    if (docker.stdout) process.stdout.write(docker.stdout);
    if (docker.stderr) process.stderr.write(docker.stderr);
    assert.ok(!docker.error && docker.status === 0, `Mocked Docker tests failed (${docker.error?.code ?? docker.status})`);
    assert.deepEqual(docker.stdout.trim().split(/\r?\n/), [...dockerCases, ...supabaseVersionCases],
      'Required mocked Docker and Supabase cases did not all run');
    console.log(`PASS: Mocked Docker tests ${dockerCases.length}/${dockerCases.length}.`);
    console.log(`PASS: Mocked Supabase version tests ${supabaseVersionCases.length}/${supabaseVersionCases.length}.`);
  } catch (error) {
    console.error(`FAIL: ${error.message}`);
    process.exitCode = 1;
  }
}
