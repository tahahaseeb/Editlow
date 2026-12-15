// Run from the checkout with Playwright already available. Only --production contacts Pages.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { chromium } from 'playwright';

const previous = 'a536d979ac6714fed6bafb9679124986546872f9';
const pages = ['index.html', 'clients.html', 'videos.html', 'deadlines.html'];
let maintenance = false;
const server = createServer(async (request, response) => {
  try {
    const path = new URL(request.url, 'http://localhost').pathname;
    const file = path.slice(1) || 'index.html';
    const artwork = file === 'mark.svg' || file === 'landscape.svg';
    if (!artwork && !allowed(file)) throw new Error('Unknown asset');
    const body = await readFile(file);
    const type = artwork ? 'image/svg+xml' :
      file.endsWith('.mjs') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html';
    response.writeHead(200, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store' }).end(body);
  } catch {
    response.writeHead(404).end();
  }
});
function allowed(file) {
  return [...pages, 'recovery.html', 'styles.css', 'src/view-refresh.mjs'].includes(file) || /^src\/[a-z]+\.mjs$/.test(file);
}

const production = process.argv[2] === '--production';
assert.ok(process.argv.length === 2 || (production && process.argv.length === 3));
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
if (!production) await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const root = production ? 'https://tahahaseeb.github.io/Editlow/' : 'http://127.0.0.1:' + server.address().port + '/';

// Only the historical tab and the read-only maintenance simulation use fixtures.
// All ordinary application and recovery requests go to the selected site.
async function fixtures(context) {
  await context.route(root + 'src/app.mjs', route => maintenance ? route.abort() : route.continue());
  await context.route(root + 'old/**', route => {
    const file = route.request().url().slice((root + 'old/').length).split('?')[0];
    if (!allowed(file)) return route.abort();
    const contentType = file.endsWith('.mjs') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html';
    return route.fulfill({ contentType, body: execFileSync('git', ['show', previous + ':' + file]) });
  });
  for (const path of [...pages, 'recovery.html']) {
    await context.route(root + path, async route => {
      if (!maintenance) return route.continue();
      const response = await context.request.get(root + 'recovery.html', { maxRedirects: 0 });
      const html = await response.text();
      if (response.status() !== 200 || !html.includes(' data-allow-continuation')) return route.abort();
      await route.fulfill({ contentType: 'text/html', body: html.replace(' data-allow-continuation', '') });
    });
  }
}

async function isolated(check) {
  const context = await browser.newContext({ serviceWorkers: 'block', acceptDownloads: true });
  const errors = [];
  context.on('page', page => page.on('pageerror', error => errors.push(error.message)));
  async function open(path, init) {
    const page = await context.newPage();
    if (init) await page.addInitScript(init);
    const response = await page.goto(root + path);
    assert.equal(response.status(), 200);
    assert.equal(page.url(), root + path);
    return page;
  }
  try {
    await fixtures(context);
    await check(open);
    assert.deepEqual(errors, []);
  } finally {
    maintenance = false;
    await context.close();
    assert.equal(browser.contexts().length, 0);
    console.log('PASS isolated context and download cleanup');
  }
}

const legacy = page => page.evaluate(() => localStorage.getItem('editlow'));
const inspect = page => page.evaluate(async () => {
  const { openDatabase } = await import('./src/indexeddb.mjs');
  const { createStorage } = await import('./src/storage.mjs');
  const database = await openDatabase(indexedDB, { existingOnly: true });
  try {
    return await createStorage(database, () => localStorage.editlow).inspect();
  } finally {
    database.close();
  }
});
async function add(page, name) {
  await page.fill('#client-name', name);
  await page.click('#client-form [type=submit]');
  await page.getByRole('link', { name, exact: true }).waitFor();
}
async function download(page, name, expected) {
  const [file] = await Promise.all([
    page.waitForEvent('download'), page.getByRole('button', { name, exact: true }).click(),
  ]);
  const contents = await readFile(await file.path(), 'utf8');
  assert.equal(contents, expected);
  assert.deepEqual(JSON.parse(contents), JSON.parse(expected));
}
async function confirm(page) {
  await page.waitForSelector('form:not([hidden])');
  for (const checkbox of await page.getByRole('checkbox').all()) await checkbox.check();
  await page.click('form [type=submit]');
}

// Interrupt after archive insertion, before the native transaction can commit.
function interruptArchive() {
  const add = IDBObjectStore.prototype.add;
  IDBObjectStore.prototype.add = function (value, key) {
    const request = add.call(this, value, key);
    if (key.startsWith('recovery:')) request.onsuccess = () => {
      const hold = () => { this.get('main').onsuccess = hold; };
      hold();
      window.staged = true;
    };
    return request;
  };
}

async function staleDownloads(open) {
  const old = await open('old/clients.html');
  await add(old, 'Demo Studio A');
  const current = await open('clients.html');
  await current.waitForSelector('#client-form [type=submit]:enabled');
  const review = await open('recovery.html');
  await review.waitForSelector('text=Export Current IndexedDB');
  const unexpected = [];
  review.on('download', file => unexpected.push(file.suggestedFilename()));
  await add(current, 'Demo Studio B');
  await review.click('text=Export Current IndexedDB');
  await review.waitForSelector('[role=status]:has-text("Saved copy changed")');
  await review.reload();
  await review.waitForSelector('[role=status]:has-text("No unresolved")');
  await add(old, 'Demo Studio B');
  await review.click('text=Export Legacy localStorage');
  await review.waitForSelector('[role=status]:has-text("Saved copy changed")');
  await review.close();
  assert.deepEqual(unexpected, []);
  const fresh = await open('recovery.html');
  await download(fresh, 'Export Current IndexedDB', (await inspect(current)).row.raw);
  await download(fresh, 'Export Legacy localStorage', await legacy(old));
  console.log('PASS stale downloads refused and refreshed exports match each live source');
}

async function mixed(open) {
  const old = await open('old/clients.html');
  await add(old, 'Demo Studio A');
  const current = await open('clients.html');
  await add(current, 'Demo Studio B');
  const original = (await inspect(current)).row;
  assert.deepEqual(JSON.parse(original.raw).clients.map(client => client.name), ['Demo Studio A', 'Demo Studio B']);
  await current.fill('#client-name', 'Demo Studio A');
  await old.click('text=Rename');
  await old.fill('#client-name', 'Demo Studio B');
  await old.click('form [type=submit]');
  const divergent = await legacy(old);
  assert.equal(JSON.parse(divergent).clients[0].name, 'Demo Studio B');
  await current.waitForSelector('#client-form [type=submit]:disabled');
  await current.waitForSelector('[data-storage-error]:has-text("Older Editlow")');
  assert.equal(await current.inputValue('#client-name'), 'Demo Studio A');
  await current.evaluate(() => document.querySelector('form').requestSubmit());
  await old.close();
  const before = await inspect(current);
  assert.deepEqual(before.row, original);
  assert.equal(before.state.paused, true);

  const readOnlyReview = await open('recovery.html');
  await readOnlyReview.getByRole('button', { name: 'Remain read-only', exact: true }).press('Enter');
  const status = readOnlyReview.getByRole('status');
  assert.equal(await status.textContent(), 'No decision recorded. Both copies are unchanged.');
  assert.equal(await status.isVisible(), true);
  assert.equal(await status.evaluate(element => element === document.activeElement), true);
  assert.equal(await readOnlyReview.locator('form').isHidden(), true);
  assert.deepEqual(await inspect(readOnlyReview), before);
  assert.equal(await legacy(readOnlyReview), divergent);
  await readOnlyReview.close();
  console.log('PASS Remain read-only moves keyboard focus to the visible status and preserves both copies and the pause');

  const interrupted = await open('recovery.html', interruptArchive);
  await download(interrupted, 'Export Current IndexedDB', original.raw);
  await download(interrupted, 'Export Legacy localStorage', divergent);
  await confirm(interrupted);
  await interrupted.waitForFunction(() => window.staged);
  await interrupted.close();
  assert.deepEqual(await inspect(current), before);
  assert.equal(await legacy(current), divergent);

  const recovery = await open('recovery.html');
  await recovery.click('form [type=submit]');
  assert.deepEqual(await inspect(current), before);
  const concurrent = await open('recovery.html');
  await concurrent.waitForSelector('form:visible');
  await confirm(recovery);
  await recovery.waitForSelector('[role=status]:has-text("Copies preserved")');
  await current.waitForSelector('#client-form [type=submit]:enabled');
  await confirm(concurrent);
  await concurrent.waitForSelector('[role=status]:has-text("No decision saved")');
  await concurrent.close();
  const after = await inspect(current);
  assert.deepEqual(after.row, original);
  assert.equal(after.archives.length, 1);
  assert.equal(after.archives[0].legacy, divergent);
  assert.equal(after.archives[0].current, original.raw);
  assert.equal(await legacy(current), divergent);
  await recovery.close();
  await current.close();

  maintenance = true;
  for (const path of [...pages, 'recovery.html']) {
    const rollback = await open(path);
    await rollback.waitForSelector('[role=status]:has-text("Read-only rollback")');
    assert.equal(await rollback.locator('form:visible').count(), 0);
    assert.equal(await rollback.locator('script[src$="app.mjs"]').count(), 0);
    assert.deepEqual(await inspect(rollback), after);
    assert.equal(await legacy(rollback), divergent);
    if (path === 'index.html') {
      await download(rollback, 'Export Current IndexedDB', original.raw);
      const label = after.archives[0].createdAt + ' · revision ' + original.revision;
      await download(rollback, 'Export IndexedDB ' + label, original.raw);
      await download(rollback, 'Export Legacy ' + label, divergent);
    }
    await rollback.close();
  }
  maintenance = false;
  const fresh = await open('clients.html');
  await fresh.waitForSelector('#client-form [type=submit]:enabled');
  assert.deepEqual((await inspect(fresh)).row, original);
  // Negative control: bypassing the policy really can start the previous binary.
  const unsafe = await open('old/clients.html');
  await add(unsafe, 'Demo Studio A');
  await fresh.waitForSelector('[data-storage-error]:has-text("Older Editlow")');
  assert.equal(await fresh.isDisabled('form [type=submit]'), true);
  assert.deepEqual((await inspect(fresh)).row, original);
  console.log('PASS separate old write, pause, two exports, interrupted archive, explicit retry, five maintenance routes, fresh read, repeat divergence');
  console.log('LIMIT unrestricted legacy build still writes when served directly outside maintenance');
}

async function unavailable(open) {
  const empty = await open('recovery.html');
  await empty.waitForSelector('[role=status]:has-text("No existing")');
  assert.deepEqual(await empty.evaluate(() => indexedDB.databases()), []);
  const old = await open('old/clients.html');
  await add(old, 'Demo Studio A');
  const raw = await legacy(old);
  const denied = await open('recovery.html', () => Object.defineProperty(window, 'indexedDB', { value: undefined }));
  await download(denied, 'Export Legacy localStorage', raw);
  assert.deepEqual(await old.evaluate(() => indexedDB.databases()), []);
  const updated = await open('clients.html');
  await updated.waitForSelector('#client-form [type=submit]:enabled');
  const before = await inspect(updated);
  for (const invalid of ['{', '{"schemaVersion":1,"clients":[]}']) {
    await old.evaluate(value => localStorage.setItem('editlow', value), invalid);
    const page = await open('recovery.html');
    await page.waitForSelector('[role=status]:has-text("Invalid legacy")');
    assert.equal(await page.locator('#copies button').count(), 1);
    await download(page, 'Export Current IndexedDB', before.row.raw);
    assert.equal(await legacy(page), invalid);
    assert.equal(await page.locator('form:visible').count(), 0);
    await page.close();
  }
  await updated.evaluate(async () => {
    const { openDatabase } = await import('./src/indexeddb.mjs');
    const database = await openDatabase();
    await database.run('readwrite', row => ({ write: { ...row, raw: '{"schemaVersion":1}' } }));
    database.close();
  });
  const invalid = await open('recovery.html');
  await invalid.waitForSelector('[role=status]:has-text("Read-only inspection")');
  assert.equal(await invalid.locator('#copies button').count(), 0);
  console.log('PASS absent database, denied IndexedDB, malformed and incomplete legacy export rejection');
}

// Hold a real IndexedDB transaction after its last verification read. An old
// page can still submit feedback while the updated writer awaits completion.
async function lateWrite(open) {
  const old = await open('old/clients.html');
  await add(old, 'Demo Studio A');
  await old.click('text=Demo Studio A');
  await old.fill('input[name=title]', 'Sample Cut 1');
  await old.click('#video-form [type=submit]');
  await old.click('summary');
  await old.fill('textarea', 'Trim intro');
  const current = await open('clients.html');
  await current.waitForSelector('form [type=submit]:enabled');
  await current.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      const request = put.call(this, value, key);
      if (key === 'main') request.addEventListener('success', () => {
        const hold = () => {
          window.verified = true;
          if (!window.release) this.get('main').onsuccess = hold;
        };
        this.get('main').onsuccess = hold;
      });
      return request;
    };
  });
  await current.fill('#client-name', 'Demo Studio B');
  await current.evaluate(() => document.querySelector('form').requestSubmit());
  await current.waitForFunction(() => window.verified);
  await old.click('details form [type=submit]');
  await current.waitForFunction(() => JSON.parse(localStorage.editlow).videos[0].revisionNotes.length === 1);
  await current.evaluate(() => { window.release = true; });
  await current.waitForSelector('[data-storage-error]:has-text("Older Editlow")');
  await current.waitForFunction(() => !document.querySelector('form').inert);
  const { row, state } = await inspect(current);
  assert.equal(row.revision, 1);
  assert.equal(JSON.parse(row.raw).clients.length, 2);
  assert.equal(JSON.parse(row.raw).videos[0].revisionNotes.length, 0);
  assert.equal(JSON.parse(state.pending).videos[0].revisionNotes[0].text, 'Trim intro');
  assert.ok(await current.isDisabled('form [type=submit]'));
  console.log('PASS late legacy note during commit, newer client retained, separate note preserved, further saves blocked');
}

async function noLegacy(open) {
  const current = await open('clients.html');
  await add(current, 'Demo Studio A');
  const before = await inspect(current);
  assert.equal(await legacy(current), null);
  await current.close();
  maintenance = true;
  const rollback = await open('index.html');
  await download(rollback, 'Export Current IndexedDB', before.row.raw);
  assert.equal(await legacy(rollback), null);
  assert.deepEqual(await inspect(rollback), before);
  maintenance = false;
  const fresh = await open('clients.html');
  await fresh.waitForSelector('form [type=submit]:enabled');
  const old = await open('old/clients.html');
  await fresh.waitForSelector('[data-storage-error]:has-text("Older Editlow")');
  assert.equal(JSON.parse(await legacy(old)).clients.length, 0);
  assert.deepEqual((await inspect(fresh)).row, before.row);
  console.log('PASS maintenance left absent key untouched, bypass created empty legacy copy and was detected');
}

try {
  console.log('Chromium', browser.version(), 'legacy commit', previous);
  console.log(production ? 'Production' : 'Local candidate', root);
  let blockedStatus;
  await isolated(async open => {
    const page = await open('');
    await page.getByRole('heading', { name: 'Dashboard', exact: true }).waitFor();
    const response = await page.request.get(root + 'recovery.html', { maxRedirects: 0 });
    console.log('Dashboard HTTP 200, recovery.html HTTP', response.status());
    if (response.status() !== 200) {
      console.error('BLOCKED recovery page unavailable at target');
      blockedStatus = response.status();
      return;
    }
    await page.getByRole('button', { name: 'Export backup', exact: true }).waitFor();
    const { row } = await inspect(page);
    assert.deepEqual(JSON.parse(row.raw), { schemaVersion: 1, clients: [], videos: [] });
    console.log('PASS Dashboard and fresh IndexedDB initialization');
  });
  // Report only after isolated() has verified disposal, even when raw logs are unavailable.
  if (blockedStatus !== undefined) {
    const reason = 'BLOCKED Dashboard HTTP 200, recovery.html HTTP ' + blockedStatus +
      '. Fresh context closed, zero contexts remain. No record fixtures created.';
    if (process.env.GITHUB_ACTIONS) console.log('::error::' + reason);
    throw new Error(reason);
  }
  console.log('Historical tab uses pinned Git assets. Restricted rollback is simulated in the browser only.');
  await isolated(staleDownloads);
  await isolated(lateWrite);
  await isolated(noLegacy);
  await isolated(unavailable);
  for (let run = 1; run <= 3; run++) {
    console.log('Mixed run', run);
    await isolated(mixed);
  }
} finally {
  if (server.listening) server.close();
  await browser.close();
}
