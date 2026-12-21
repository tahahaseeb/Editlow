// Run against an isolated loopback server serving this checkout. No live-site mode.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const root = 'http://127.0.0.1:18471/';
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const fixture = {
  schemaVersion: 1,
  clients: [{ id: 'a', name: 'Demo Studio A' }, { id: 'b', name: 'Demo Studio B' }],
  videos: [{
    id: 'one', clientId: 'b', title: 'Sample Cut 1', status: 'Revision', deadline: '2028-02-29',
    revisionNotes: [{ id: 'note', text: 'Café 🎬\nTrim intro', createdAt: '2026-12-01T10:00:00.123Z' }],
  }],
};
const legacy = JSON.stringify(fixture, null, 2);

async function isolated(check) {
  const context = await browser.newContext();
  const errors = [];
  context.on('page', page => page.on('pageerror', error => errors.push(error.message)));
  await context.route(root + 'probe', route => route.fulfill({ contentType: 'text/html', body: '<title>Probe</title>' }));
  const open = async (path = 'probe') => {
    const page = await context.newPage();
    const response = await page.goto(root + path);
    assert.ok(response.ok());
    return page;
  };
  try {
    await check(open);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}

// Open separate native connections. Every writer uses the actual application adapter.
async function connect(page) {
  await page.evaluate(async () => {
    const { openDatabase } = await import('./src/indexeddb.mjs');
    const { createStorage } = await import('./src/storage.mjs');
    window.db = await openDatabase();
    window.adapter = createStorage(db, () => localStorage.getItem('editlow'));
  });
}

async function read(page) {
  return page.evaluate(async () => {
    const { openDatabase } = await import('./src/indexeddb.mjs');
    const database = await openDatabase();
    try {
      return await database.run('readonly', row => ({ result: row }));
    } finally {
      database.close();
    }
  });
}

async function exportCheck(page) {
  const before = await read(page);
  const [file] = await Promise.all([page.waitForEvent('download'), page.click('#export-backup')]);
  assert.equal(await readFile(await file.path(), 'utf8'), before.raw);
  assert.deepEqual(await read(page), before);
}

async function stress(open, round, batch) {
  const pages = await Promise.all([open(), open()]);
  await Promise.all(pages.map(connect));
  await Promise.all(pages.map(page => page.evaluate(() => adapter.initialize())));
  const groups = ['A', 'B'].map(letter => Array.from({ length: 100 }, (_, i) => ({
    id: round + '-' + letter + '-' + i, name: 'Demo Studio ' + letter,
  })));
  const expected = groups.flat();
  async function concurrent(edit) {
    const gate = Promise.withResolvers();
    let arrived = 0;
    const start = edit ? 'editStart' : 'insertStart';
    await Promise.all(pages.map(page => page.exposeFunction(start, () => {
      if (++arrived === 2) gate.resolve();
      return gate.promise;
    })));
    await Promise.all(pages.map((page, i) => page.evaluate(async ({ rows, start, batch, edit }) => {
      const { renameIfCurrent } = await import('./src/model.mjs');
      const write = row => adapter.update(data => edit
        ? renameIfCurrent(data, row, row.id)
        : { ...data, clients: [...data.clients, row] });
      await window[start]();
      if (batch) await Promise.all(rows.map(write));
      else for (const row of rows) await write(row);
    }, { rows: groups[i], start, batch, edit })));
  }
  async function verify(revision) {
    await Promise.all(pages.map(page => page.reload()));
    const fresh = await open();
    const byId = (a, b) => a.id.localeCompare(b.id);
    for (const page of [...pages, fresh]) {
      const row = await read(page);
      assert.equal(row.revision, revision);
      const data = JSON.parse(row.raw);
      assert.equal(new Set(data.clients.map(client => client.id)).size, 200);
      assert.deepEqual(data.clients.sort(byId), expected.toSorted(byId));
    }
    await fresh.close();
    console.log('PASS', batch ? 'batch' : 'paced', round, '200/200 both reloads + fresh tab, revision', revision);
  }
  await concurrent(false);
  await verify(200);
  if (round === 20) {
    await Promise.all(pages.map(connect));
    await concurrent(true);
    for (const client of expected) client.name = client.id;
    await verify(400);
    await pages[0].goto(root);
    await exportCheck(pages[0]);
  }
}

// Fault injection runs only in an isolated browser page. Stage a real native put,
// then abort, or hold the transaction open until the tab is closed.
async function inject(page, interrupt) {
  await page.evaluate(hold => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      const request = put.apply(this, args);
      request.addEventListener('success', () => {
        window.staged = true;
        if (hold) {
          const keepActive = () => { this.get('main').onsuccess = keepActive; };
          keepActive();
        } else {
          // Abort after the adapter has queued its verification read.
          this.get('main').onsuccess = () => this.transaction.abort();
        }
      });
      return request;
    };
  }, interrupt);
}

async function migration(open) {
  const victim = await open();
  await victim.evaluate(raw => localStorage.setItem('editlow', raw), legacy);
  await connect(victim);
  await inject(victim, true);
  await victim.evaluate(() => { window.pending = adapter.initialize(); });
  await victim.waitForFunction(() => window.staged);
  await victim.close();
  const a = await open();
  assert.equal(await read(a), 'pending');
  assert.equal(await a.evaluate(() => localStorage.editlow), legacy);
  const b = await open();
  await Promise.all([a, b].map(page => page.goto(root)));
  await Promise.all([a, b].map(page => page.waitForSelector('#export-backup')));
  const initial = { raw: legacy, legacy, revision: 0 };
  assert.deepEqual(await read(a), initial);
  assert.deepEqual(await read(b), initial);
  await exportCheck(a);
  const writer = await open();
  await connect(writer);
  await inject(writer, false);
  await assert.rejects(writer.evaluate(() => adapter.update(data => ({ ...data, videos: [] }))), /transaction aborted/);
  assert.equal(await writer.evaluate(() => window.staged), true);
  assert.deepEqual(await read(b), initial);
  await connect(a);
  await a.evaluate(() => adapter.update(data => ({ ...data, clients: [...data.clients, { id: 'c', name: 'Demo Studio A' }] })));
  await b.reload();
  await b.waitForSelector('#export-backup');
  const latest = await read(b);
  assert.equal(latest.revision, 1);
  assert.equal(JSON.parse(latest.raw).clients.length, 3);
  assert.deepEqual(JSON.parse(latest.raw).videos, fixture.videos);
  assert.equal(await b.evaluate(() => localStorage.editlow), legacy);
  await exportCheck(b);
  await b.evaluate(() => localStorage.setItem('editlow', '{'));
  await a.waitForSelector('[data-storage-error]:has-text("Older Editlow")');
  await assert.rejects(a.evaluate(() => adapter.update(data => data)), /Older Editlow/);
  assert.deepEqual(await read(b), latest);
  console.log('PASS interrupted migration, concurrent retry, abort, recovery, reload, exact backup and divergence');
}

async function malformed(open) {
  const page = await open();
  await page.evaluate(() => localStorage.setItem('editlow', '{'));
  await page.goto(root);
  await page.waitForSelector('[data-storage-error]:has-text("malformed")');
  assert.equal(await read(page), 'pending');
  assert.equal(await page.evaluate(() => localStorage.editlow), '{');
  console.log('PASS invalid legacy data preserved without initializing an empty document');
}

async function narrowConflict(open) {
  const a = await open('clients.html');
  await a.fill('#client-name', 'Demo Studio A');
  await a.click('#client-form button[type=submit]');
  await a.waitForSelector('li button');
  const b = await open('clients.html');
  await b.setViewportSize({ width: 320, height: 640 });
  for (const page of [a, b]) await page.click('li button');
  const name = '<b>Demo Studio B</b>' + 'x'.repeat(140);
  await a.fill('#client-name', name);
  await a.press('#client-name', 'Enter');
  await b.getByRole('link', { name, exact: true }).waitFor();
  await b.press('#client-name', 'Enter');
  await b.waitForSelector('#name-error button');
  assert.ok((await b.innerText('#name-error')).includes(name));
  assert.equal(await b.locator('main b').count(), 0);
  assert.ok(await b.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  console.log('PASS literal conflict text fits a 320px viewport');
}

async function forms(open) {
  const [a, b] = await Promise.all([open('clients.html'), open('clients.html')]);
  async function submit(page, selector = 'form') {
    await page.locator(selector).first().locator('[type=submit]').click();
    await page.waitForFunction(s => !document.querySelector(s).inert, selector);
  }
  const title = 'input[name=title]';
  const videoLink = (page, name) => page.getByRole('link', { name, exact: true });
  await a.fill('#client-name', 'Demo Studio A');
  await a.evaluate(() => {
    const form = document.querySelector('form');
    form.requestSubmit();
    form.requestSubmit();
  });
  await b.waitForSelector('text=Demo Studio A');
  assert.equal(JSON.parse((await read(b)).raw).clients.length, 1);
  const rename = b.getByRole('button', { name: 'Rename Demo Studio A' });
  await rename.focus();
  const oldButton = await rename.elementHandle();
  await b.evaluate(() => window.dispatchEvent(new Event('focus')));
  await b.waitForFunction(button => !button.isConnected, oldButton);
  assert.ok(await rename.evaluate(button => document.activeElement === button));
  for (const page of [a, b]) await page.click('text=Rename');
  await b.fill('#client-name', 'Demo Studio A ');
  await a.fill('#client-name', 'Demo Studio B');
  await submit(a);
  await b.waitForSelector('text=Demo Studio B');
  await submit(b);
  assert.match(await b.innerText('#name-error'), /another tab/);
  assert.equal(await b.inputValue('#client-name'), 'Demo Studio A ');
  await b.getByRole('button', { name: 'Load latest' }).press('Enter');
  await b.waitForFunction(() => document.querySelector('#client-name').value === 'Demo Studio B');
  assert.ok(await b.locator('#client-name').evaluate(input => input === document.activeElement));
  const [dash, dead] = await Promise.all([open(''), open('deadlines.html')]);
  await Promise.all([a, b].map(page => page.click('text=Demo Studio B')));
  await a.getByRole('link', { name: 'New video', exact: true }).click();
  await a.fill(title, 'Sample Cut 1');
  await submit(a, '#video-form');
  await videoLink(b, 'Sample Cut 1').waitFor();
  await b.getByRole('link', { name: 'New video', exact: true }).click();
  await b.fill(title, 'Sample Cut 2');
  await submit(b, '#video-form');
  await videoLink(a, 'Sample Cut 2').waitFor();
  const secondUrl = await videoLink(a, 'Sample Cut 2').evaluate(link => link.href);
  for (const page of [a, b]) await videoLink(page, 'Sample Cut 1').click();
  await b.locator('textarea').first().fill('Trim intro');
  await b.fill(title, 'Sample Cut 3');
  await a.selectOption('select', 'Editing');
  await a.fill('[name=deadline]', '2020-01-01');
  await submit(a, '#video-form');
  await dead.waitForSelector('text=Overdue');
  await dash.waitForFunction(() => document.querySelectorAll('dd')[1]?.textContent === '1');
  await b.evaluate(() => window.dispatchEvent(new Event('focus')));
  assert.equal(await b.inputValue(title), 'Sample Cut 3');
  assert.equal(await b.inputValue('textarea'), 'Trim intro');
  await submit(b, '#video-form');
  assert.match(await b.innerText('#video-error'), /another tab/);
  assert.equal(await b.inputValue(title), 'Sample Cut 3');
  assert.equal(await b.inputValue('textarea'), 'Trim intro');
  await submit(b, '#video-form');
  assert.equal(JSON.parse((await read(b)).raw).videos[0].status, 'Editing');
  await b.getByRole('button', { name: 'Load latest' }).press('Enter');
  await b.waitForFunction(() => document.querySelector('select').value === 'Editing');
  assert.ok(await b.locator(title).evaluate(input => input === document.activeElement));
  assert.equal(await b.inputValue('textarea'), 'Trim intro');
  await a.locator('textarea').first().fill('Fade out');
  await Promise.all([a, b].map(page => submit(page, '#notes form')));
  await b.selectOption('select', 'Done');
  await submit(b, '#video-form');
  await dead.waitForSelector('text=Overdue', { state: 'hidden' });
  await a.waitForFunction(() => document.querySelector('#video-form select').value === 'Done');
  await b.goto(secondUrl);
  await a.fill(title, 'Sample Cut 3');
  await b.fill(title, 'Sample Cut 4');
  await Promise.all([a, b].map(page => submit(page, '#video-form')));
  await a.reload();
  const { videos } = JSON.parse((await read(a)).raw);
  assert.deepEqual(videos.map(video => video.title), ['Sample Cut 3', 'Sample Cut 4']);
  assert.equal(videos[0].status, 'Done');
  assert.deepEqual(videos[0].revisionNotes.map(note => note.text).sort(), ['Fade out', 'Trim intro']);
  await exportCheck(dash);
  console.log('PASS duplicate submit, stale client/video inputs, Load latest, sync, concurrent notes and edits, export');
}

try {
  console.log('Chromium', browser.version());
  await isolated(malformed);
  await isolated(migration);
  await isolated(narrowConflict);
  await isolated(forms);
  for (const batch of [true, false]) {
    for (let round = 1; round <= 20; round++) {
      await isolated(open => stress(open, round, batch));
    }
  }
} finally {
  await browser.close();
}
