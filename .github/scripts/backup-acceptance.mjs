import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const site = 'https://tahahaseeb.github.io/Editlow/';
const fixture = {
  schemaVersion: 1,
  clients: [
    { id: 'a', name: 'Demo Studio A' },
    { id: 'b', name: 'Demo Studio B' },
  ],
  videos: [
    {
      id: 'one', clientId: 'a', title: 'Sample Cut 1', status: 'Revision',
      deadline: '2026-12-15',
      revisionNotes: [
        { id: 'n1', text: 'Trim intro', createdAt: '2026-12-01T10:00:00.123Z' },
        { id: 'n2', text: 'Fade out', createdAt: '2026-12-02T11:00:00.456Z' },
      ],
    },
    {
      id: 'two', clientId: 'b', title: 'Sample Cut 2', status: 'Editing',
      deadline: null,
      revisionNotes: [
        { id: 'n3', text: 'Adjust color', createdAt: '2026-12-03T12:00:00.789Z' },
      ],
    },
  ],
};

let browser;
let context;
let step = 'Chromium startup';
let outcome = 'BLOCKED';
let cleaned = true;
try {
  browser = await chromium.launch();
  console.log('Chromium', browser.version());
  context = await browser.newContext({ acceptDownloads: true });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const snapshot = () => page.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open('editlow', 1);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('documents');
      const row = tx.objectStore('documents').get('main');
      tx.oncomplete = () => resolve({ document: row.result, legacy: localStorage.getItem('editlow') });
      tx.onabort = () => reject(tx.error);
      db.close();
    };
  }));
  step = 'production access';
  const response = await page.goto(site);
  console.log('Dashboard HTTP', response.status());
  assert.ok(response.ok());
  assert.equal(page.url(), site);

  outcome = 'FAIL';
  step = 'Dashboard and empty initial storage';
  const button = page.getByRole('button', { name: 'Export backup', exact: true });
  await page.getByRole('heading', { name: 'Dashboard', exact: true }).waitFor();
  await button.waitFor();
  assert.deepEqual(JSON.parse((await snapshot()).document.raw), { schemaVersion: 1, clients: [], videos: [] });
  console.log('PASS', step);

  step = 'synthetic records after reload';
  const raw = JSON.stringify(fixture);
  await page.evaluate(async data => {
    const { openDatabase } = await import('./src/indexeddb.mjs');
    const { createStorage } = await import('./src/storage.mjs');
    const database = await openDatabase();
    try {
      await createStorage(database, () => localStorage.getItem('editlow')).update(current => {
        if (current.clients.length || current.videos.length) throw new Error('Expected empty test context');
        return data;
      });
    } finally {
      database.close();
    }
  }, fixture);
  const reload = await page.reload();
  assert.ok(reload.ok());
  assert.equal(page.url(), site);
  await button.waitFor();
  const summary = page.getByRole('region', { name: 'Workspace summary', exact: true });
  const videoCount = summary.getByText('Total videos', { exact: true }).locator('+ dd');
  assert.equal(await videoCount.innerText(), String(fixture.videos.length));
  const before = await snapshot();
  assert.equal(before.document.raw, raw);
  console.log('PASS', step);

  step = 'backup download';
  const [download] = await Promise.all([page.waitForEvent('download'), button.click()]);
  assert.equal(await download.failure(), null);
  const filename = download.suggestedFilename();
  assert.match(filename, /^editlow-backup-[0-9TZ-]+\.json$/);
  const contents = await readFile(await download.path(), 'utf8');
  console.log('PASS', step, filename);

  step = 'unchanged IndexedDB and legacy storage';
  assert.deepEqual(await snapshot(), before);
  console.log('PASS', step);
  step = 'valid JSON';
  const backup = JSON.parse(contents);
  console.log('PASS', step);
  step = 'schemaVersion 1';
  assert.equal(backup.schemaVersion, 1);
  console.log('PASS', step);
  step = '2 clients, 2 videos, 3 revisions, IDs, relationships and timestamps';
  assert.deepEqual(backup, fixture);
  console.log('PASS', step);
  outcome = 'PASS';
} catch (error) {
  // Assertion messages can contain the full document. Log only the failing check.
  console.log(outcome, step, error.name);
} finally {
  // Closing a nonpersistent context discards its storage and temporary downloads.
  for (const resource of [context, browser]) {
    if (!resource) continue;
    try {
      await resource.close();
    } catch {
      console.log('FAIL cleanup');
      cleaned = false;
      outcome = 'FAIL';
    }
  }
  if (context && cleaned) console.log('PASS isolated context and download cleanup');
}
console.log('10G-B', outcome);
if (outcome !== 'PASS') process.exitCode = 1;
