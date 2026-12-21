import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { statSync } from 'node:fs';

export const stagingRunner = 'docs/cloud-phase-01-staging-check.mjs';
const migration = 'docs/cloud-phase-01-proposed.sql';
const staging = '.github/scripts/cloud-staging';
const appTests = ['test/model.test.mjs', 'test/storage.test.mjs', 'test/view-refresh.test.mjs'];
const hardeningTests = `${staging}/hardening.test.mjs`;
const dockerTests = `${staging}/lifecycle.test.sh`;
const bootstrap = `${staging}/kong-bootstrap.mjs`;
const bootstrapCases = [
  'renders project-scoped Auth and PostgREST with exact readiness and GraphQL routes',
  'rejects malformed and non-staging project identifiers',
  'rejects an additional Realtime route', 'rejects a catch-all route', 'rejects an extra Realtime service',
  'rejects a named upstream', 'rejects a global destination-changing plugin',
  'rejects a scoped destination-changing plugin field', 'rejects an injected authorization header',
  'rejects an extra listener', 'rejects a custom Nginx include', 'rejects an unknown nested key',
  'rejects a widened readiness route', 'rejects a readiness path mapped to the wrong port',
  'rejects an upstream outside the project', 'rendered bytes and digest are stable and specific to a project',
  'image lock rejects missing or extra images, mutable digests, wrong registries and platform',
  'image lock rejects real digests from the wrong index, manifest or config relationship',
  'source JSON rejects a duplicate top-level property before rendering',
  'source JSON rejects nested duplicates, including escaped spellings',
  'preflight uses a digest-pinned image, no network and only the parse command',
  'preflight disables the inherited image health check and runs the verified Kong manifest',
  'preflight passes the exact approved file bytes over stdin and rejects substitutions before running',
  'preflight fails when the parser exits nonzero or cannot run',
];
const replacementCases = [
  'replacement inventory rejects shadow routes, wrong relationships and unexpected transformations',
  'replacement Admin pagination rejects omitted, malformed, repeated and redirected continuation',
  'replacement probes distinguish the Kong no-route response from generic 404s',
  'replacement GraphQL denial requires the PostgREST code and Kong upstream evidence',
  'replacement live-shaped HTTP controls reject unexpected WebSocket and readiness outcomes',
  'replacement recreation rejects stale gateway evidence and changes to a backend identity',
  'replacement recreation checks the new container before starting it',
];
const stockCases = [
  'Realtime proof requires active project routes, no target alias, and working isolated DNS',
  'gateway evidence collection fails closed on Docker, Admin API, and DNS command errors',
  'Realtime DNS recognizes only definitive negative answers and keeps positive records',
  'Realtime refuses upgrades and ambiguous failures even with disablement evidence',
  'the actual loopback handshake sends authorization and fails on an upgrade or lost connection',
  'role inventory rejects unexpected principals, attributes, inheritance, assumption and delegation',
  'policy inventory rejects a weakened receipt owner predicate with the same command and role',
  'required test gate reconciles records, numbering, plans and summaries even on exit zero',
  'required offline titles match exactly and repeated or missing titles fail',
  'required live IDs accept Node nested TAP with diagnostics and reused numbers in different scopes',
  'offline CI exits 1 before running tests if the migration or required test file is missing',
];
const repairCases = [
  'replacement Admin collector rejects duplicate properties on initial and continuation responses',
  'TAP rejects interior plans and malformed or contradictory diagnostics',
  'offline accounting rejects substitution of an original hardening or lifecycle case',
  'replacement backend DNS rejects Auth substitution and competing backend names',
  'replacement listener inventory requires approved sockets and verified Docker DNS rules',
  'TAP diagnostics require valid scalars and a child plan for suites',
  'replacement socket inventory rejects truncated rows and distinct sockets at one endpoint',
  'replacement DNS requires complete NAT rules and independent TCP and UDP answers',
  'replacement socket evidence rejects cross-protocol inode reuse and invalid peers',
  'TAP diagnostics reject duplicate flow keys and literal NULs',
  'required case reporting waits for process success and TAP reconciliation',
  'replacement DNS rejects the reserved Z bit on TCP and UDP',
];
export const hardeningCases = Object.freeze([...stockCases, ...replacementCases, ...repairCases]);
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
const stage2aRuntimeCases = [
  'ok', 'backend-image-id', 'cleanup-failure', 'foreign-member', 'foreign-label', 'foreign-volume', 'stale-network',
  'image-id', 'image-digest', 'network-name', 'network-label', 'network-replaced', 'preflight', 'changed-mount',
  'extra-mount', 'writable-mount', 'extra-port', 'extra-listener', 'mutable-reference',
].map(name => `PASS: Stage 2A runtime ${name}.`);
const stage2aLifecycleCases = ['success', 'cli-failure', 'prepare-failure'].map(name => `PASS: Stage 2A lifecycle ${name}.`);
export const lifecycleCases = Object.freeze([...dockerCases, ...stage2aRuntimeCases, ...supabaseVersionCases, ...stage2aLifecycleCases]);

export function requireLifecycleResults({ error, status, stdout }) {
  assert.ok(!error && status === 0, 'Mocked lifecycle test process failed');
  assert.deepEqual((stdout ?? '').replace(/\r?\n$/, '').split(/\r?\n/),
    lifecycleCases,
    'Required mocked lifecycle cases did not all run exactly once');
}

function requireFiles(files) {
  for (const file of files) {
    const entry = statSync(file, { throwIfNoEntry: false });
    assert.ok(entry?.isFile() && entry.size > 0, `Required file is missing, empty, or not a regular file: ${file}`);
  }
}

function run(command, args, env) {
  return spawnSync(command, args, { env, encoding: 'utf8', maxBuffer: 2 ** 20, timeout: 180000 });
}

function diagnosticScalar(value) {
  if (value.startsWith('"') || value.startsWith('[') || value.startsWith('{')) {
    // Node's common quoted scalars and JSON flow values have a closed grammar.
    // YAML also permits literal tabs inside double-quoted strings.
    const quotedString = /"(?:[^"\\]|\\[\s\S])*"/g;
    const json = value.replace(quotedString, quoted => quoted.replace(/\\[\s\S]|\t/g,
      token => token === '\t' || token === '\\\t' ? '\\t' : token));
    let parsed;
    try { parsed = JSON.parse(json); } catch { throw new Error('Malformed TAP diagnostic scalar'); }
    const scopes = [];
    for (const [token, separator] of json.matchAll(/"(?:[^"\\]|\\[\s\S])*"([ \t\r\n]*:)?|[{}]/g)) {
      if (token === '{') scopes.push(new Set());
      else if (token === '}') scopes.pop();
      else if (separator) {
        const key = JSON.parse(token.slice(0, -separator.length));
        const scope = scopes.at(-1);
        assert.ok(!scope.has(key), 'Duplicate TAP diagnostic flow mapping key');
        scope.add(key);
      }
    }
    return parsed;
  }
  if (value.startsWith("'")) {
    assert.match(value, /^'(?:[^']|'')*'$/, 'Malformed TAP diagnostic string');
    return value.slice(1, -1).replace(/''/g, "'");
  }
  assert.ok(!/^[!&*|>@`%?:\]}#,]|^-(?:\s|$)|:(?:\s|$)|\s#/u.test(value),
    'Unsupported TAP diagnostic scalar');
  return value;
}

// Parse the block mappings, sequences and scalars emitted by the Node TAP reporter.
// Unsupported YAML syntax fails closed instead of becoming unchecked diagnostic text.
function readDiagnostic(rows, rootIndent) {
  let cursor = 0;
  function readBlock(indent, sequence = false) {
    const values = new Map();
    while (cursor < rows.length && rows[cursor].indent === indent) {
      const { content } = rows[cursor++];
      const match = sequence ? /^-(?:[ ]+(.*)|$)/s.exec(content) : /^([\w.-]+):(?:[ ]+(.*)|$)/s.exec(content);
      assert.ok(match && match[0] === content, 'Malformed TAP diagnostic field');
      const key = sequence ? values.size : match[1];
      assert.ok(!values.has(key), 'Duplicate TAP diagnostic field');
      const value = (match[sequence ? 1 : 2] ?? '').replace(/[ \t]+$/, '');
      const child = rows[cursor];
      if (!value && child?.indent > indent) {
        values.set(key, readBlock(child.indent, /^-(?:\s|$)/.test(child.content)));
      } else if (/^[|>](?:[+-][1-9]?|[1-9][+-]?)?$/.test(value)) {
        const explicit = value.match(/[1-9]/)?.[0];
        const minimum = explicit ? indent + Number(explicit) : child?.indent;
        while (cursor < rows.length && rows[cursor].indent > indent) {
          assert.ok(rows[cursor].indent >= minimum, 'Invalid TAP diagnostic scalar indentation');
          cursor += 1;
        }
        values.set(key, null);
      } else {
        values.set(key, diagnosticScalar(value));
      }
    }
    return values;
  }
  const fields = readBlock(rootIndent);
  assert.ok(fields.size > 0 && cursor === rows.length, 'Malformed TAP diagnostic framing');
  return fields;
}

function tapRecords(lines) {
  const scopes = [{ records: 0, plan: null }];
  const cases = [];
  let yamlIndent = null;
  let yamlRows;
  let lastRecordIndent = null;
  let versionSeen = false;
  // Node writes a separate numbered plan in each indented subtest scope.
  // Parent test records are included in Node's final aggregate counters.
  function checkPlan(scope) {
    assert.ok(scope.plan !== null && scope.plan === scope.records, 'TAP plan and test records do not match');
  }
  for (const line of lines) {
    assert.ok(!line.includes('\0'), 'Literal NUL in TAP output');
    if (yamlIndent !== null) {
      // YAML 1.2.2 c-printable, checked on the source before trimming or decoding escapes.
      assert.doesNotMatch(line, /[^\t\n\r\x20-\x7e\x85\u00a0-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/u,
        'Forbidden literal character in TAP diagnostic');
    } else if (lastRecordIndent !== null && line === `${' '.repeat(lastRecordIndent + 2)}---`) {
      // Match the raw opener so only the required ASCII-space indentation can start a diagnostic.
      yamlIndent = lastRecordIndent + 2;
      yamlRows = [];
      lastRecordIndent = null;
      continue;
    }
    if (!line.trim()) continue;
    const content = yamlIndent === null ? line.trimStart() : line.replace(/^ */, '');
    const indent = line.length - content.length;
    if (yamlIndent !== null) {
      assert.ok(indent >= yamlIndent && (indent > yamlIndent || !content.startsWith('\t')),
        'Invalid TAP diagnostic indentation');
      if (indent === yamlIndent && content === '...') {
        const fields = readDiagnostic(yamlRows, yamlIndent);
        if (fields.has('type')) {
          const type = fields.get('type');
          assert.ok(type === 'test' || type === 'suite', 'Invalid TAP diagnostic type');
          if (type === 'suite') {
            assert.ok(cases.at(-1).childPlan, 'TAP suite diagnostic has no reconciled child plan');
            cases.at(-1).suite = true;
          }
        }
        yamlIndent = null;
        continue;
      }
      assert.ok(!/^(?:(?:not )?ok(?:\s|$)|1\.\.|TAP version\b|Bail out!)/i.test(content.trimStart()),
        'TAP record inside diagnostic block');
      yamlRows.push({ indent, content });
      continue;
    }
    lastRecordIndent = null;
    if (content.startsWith('#')) {
      if (content.startsWith('# Subtest: ') && indent === scopes.length * 4) {
        assert.equal(scopes.at(-1).plan, null, 'TAP subtest appears after its parent plan');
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
    if (depth === scopes.length) {
      assert.equal(scopes.at(-1).plan, null, 'TAP subtest appears after its parent plan');
      scopes.push({ records: 0, plan: null });
    }
    let childPlan = false;
    if (depth < scopes.length - 1) {
      assert.ok(record && depth === scopes.length - 2, 'Missing parent TAP record');
      const child = scopes.pop();
      checkPlan(child);
      childPlan = child.records > 0;
    }
    assert.equal(depth, scopes.length - 1, 'Invalid TAP subtest nesting');
    const scope = scopes[depth];
    if (plan) {
      assert.equal(scope.plan, null, 'Duplicate TAP plan');
      scope.plan = Number(plan[1]);
      continue;
    }
    const [, status, number, title] = record;
    assert.equal(scope.plan, null, 'TAP result appears after the plan');
    scope.records += 1;
    assert.equal(Number(number), scope.records, 'Missing or duplicate TAP test number');
    cases.push({ status, title, directive: /\s+#\s*(SKIP|TODO)\b/i.test(title), suite: false, childPlan });
    lastRecordIndent = indent;
  }
  assert.ok(yamlIndent === null, 'Unterminated TAP diagnostic block');
  assert.ok(versionSeen && scopes.length === 1, 'Incomplete TAP stream');
  checkPlan(scopes[0]);
  return cases;
}

export function requireTestResults({ status, stdout, error }, count, names = [], { idPrefixes = false, reportCase } = {}) {
  assert.ok(!error && status === 0, 'Required Node test process failed');
  assert.ok(Number.isSafeInteger(count) && count > 0, 'Expected test count must be positive');
  const lines = (stdout ?? '').split(/\r\n?|\n/);
  const cases = tapRecords(lines);
  const passedCases = names.map(name => {
    const outcomes = cases.filter(({ title }) => title === name || (idPrefixes && title.startsWith(`${name} `)));
    return outcomes.length === 1 && outcomes[0].status === 'ok' && !outcomes[0].directive && !outcomes[0].suite;
  });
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
  for (const name of names) reportCase?.(name, 'PASS');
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
    requireFiles([migration, stagingRunner, ...appTests, hardeningTests, dockerTests, bootstrap,
      `${staging}/database.sql`, `${staging}/lifecycle.sh`, `${staging}/verify.mjs`, `${staging}/gateway.mjs`,
      `${staging}/kong-staging.json`, `${staging}/kong-images.json`, `${staging}/kong-runtime.mjs`]);
    const env = { ...process.env, EDITLOW_RUN_DISPOSABLE_LOCAL: '0', EDITLOW_LOCAL_IMPORT_FAILURE_FIXTURE: '0' };
    for (const [label, files, count, names, pattern] of [
      ['Application tests', [], 75],
      ['Staging hardening tests', [hardeningTests], hardeningCases.length, hardeningCases],
      ['Offline import tests', [stagingRunner], offlineImportCases.length, offlineImportCases, '^Offline '],
    ]) {
      runRequiredNodeTests(files, env, { count, names, pattern, printTap: true });
      console.log(`PASS: ${label} ${count}/${count}.`);
    }
    const bootstrapResult = run(process.execPath, ['--test-reporter=tap', bootstrap, 'self-test'], env);
    if (bootstrapResult.stdout) process.stdout.write(bootstrapResult.stdout);
    if (bootstrapResult.stderr) process.stderr.write(bootstrapResult.stderr);
    requireTestResults(bootstrapResult, bootstrapCases.length, bootstrapCases);
    console.log(`PASS: Kong bootstrap tests ${bootstrapCases.length}/${bootstrapCases.length}.`);
    const shell = process.platform === 'win32' ? 'sh' : 'bash';
    const docker = run(shell, [dockerTests, '--stage-2a-report'], env);
    if (docker.stdout) process.stdout.write(docker.stdout);
    if (docker.stderr) process.stderr.write(docker.stderr);
    requireLifecycleResults(docker);
    console.log('PASS: Mocked lifecycle tests 30/30.');
  } catch (error) {
    console.error(`FAIL: ${error.message}`);
    process.exitCode = 1;
  }
}
