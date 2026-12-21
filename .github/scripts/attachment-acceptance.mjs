// Serve the checkout on loopback port 18365. The video is generated in Chromium.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';

const { chromium } = createRequire(import.meta.url)('playwright');
const root = 'http://127.0.0.1:18365/';
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const fixture = {
  schemaVersion: 1,
  clients: [{ id: 'studio', name: 'Demo Studio' }],
  videos: ['first', 'second'].map(id => ({
    id, clientId: 'studio', title: 'Demo ' + id, status: 'Pending', deadline: null, revisionNotes: [],
  })),
};
const raw = JSON.stringify(fixture);

try {
  const context = await browser.newContext({ acceptDownloads: true });
  const errors = [];
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror', error => errors.push(error.message));
  const probe = await context.newPage();
  await context.route(root + 'attachment-probe', route => route.fulfill({ contentType: 'text/html', body: '<title>Test database</title>' }));
  await probe.goto(root + 'attachment-probe');
  await probe.evaluate(raw => new Promise((resolve, reject) => {
    const open = indexedDB.open('editlow', 1);
    open.onupgradeneeded = () => {
      const documents = open.result.createObjectStore('documents');
      documents.add({ raw, legacy: null, revision: 0 }, 'main');
      documents.add({ id: 'sample', createdAt: '2026-01-01T00:00:00.000Z', revision: 0, current: raw, legacy: null }, 'recovery:sample');
    };
    open.onerror = () => reject(open.error);
    open.onsuccess = () => { window.oldConnection = open.result; resolve(); };
  }), raw);

  await page.goto(root + 'recovery.html');
  await page.getByText('No unresolved difference from the accepted legacy copy.').waitFor();
  assert.equal(await probe.evaluate(() => oldConnection.version), 1);
  assert.deepEqual(await probe.evaluate(() => Array.from(oldConnection.objectStoreNames)), ['documents']);
  await page.goto(root);
  await page.getByText('Close other Editlow tabs and reload to open the database.', { exact: true }).waitFor();
  await probe.evaluate(() => oldConnection.close());
  await page.reload();
  await page.locator('body[data-storage="ready"]').waitFor();
  const stale = await probe.evaluate(() => new Promise(resolve => {
    const request = indexedDB.open('editlow', 1);
    request.onerror = () => resolve(request.error.name);
    request.onsuccess = () => { request.result.close(); resolve('opened'); };
  }));
  assert.equal(stale, 'VersionError');
  console.log('PASS version 1 read-only inspection, blocked upgrade, retry and stale version rejection');

  await page.addInitScript(() => {
    const create = URL.createObjectURL.bind(URL);
    const revoke = URL.revokeObjectURL.bind(URL);
    window.mediaUrls = { created: [], revoked: [] };
    URL.createObjectURL = blob => {
      const url = create(blob);
      if (blob.type.startsWith('video/')) mediaUrls.created.push(url);
      return url;
    };
    URL.revokeObjectURL = url => { mediaUrls.revoked.push(url); revoke(url); };
  });
  const detail = id => root + 'videos.html?clientId=studio&videoId=' + id;
  await page.goto(detail('first'));
  const picker = page.locator('.video-attachment input');
  const player = page.locator('.video-attachment video');
  const fileInfo = page.locator('[data-attachment-file]');
  const status = page.locator('[data-attachment-status]');
  const error = page.locator('[data-attachment-error]');
  const download = page.getByRole('link', { name: 'Download attached video' });
  async function openPicker(tab) {
    const input = tab.locator('.video-attachment input:enabled');
    const [chooser] = await Promise.all([
      tab.waitForEvent('filechooser'),
      input.press('Enter'),
    ]);
    return chooser;
  }

  async function selectVideo(name, color = 'purple', size = 0) {
    await openPicker(page);
    await page.evaluate(async ({ name, color, size }) => {
      if (!window.testClip) {
        const canvas = document.createElement('canvas');
        canvas.width = 160; canvas.height = 90;
        const ctx = canvas.getContext('2d');
        const stream = canvas.captureStream(15);
        const recorder = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp8' });
        const parts = [];
        recorder.ondataavailable = event => parts.push(event.data);
        const stopped = new Promise(resolve => { recorder.onstop = resolve; });
        recorder.start();
        for (let i = 0; i < 12; i++) {
          ctx.fillStyle = i % 2 ? color : 'black';
          ctx.fillRect(0, 0, 160, 90);
          await new Promise(resolve => setTimeout(resolve, 67));
        }
        recorder.stop();
        await stopped;
        stream.getTracks().forEach(track => track.stop());
        window.testClip = new Blob(parts, { type: 'video/webm' });
      }
      const bytes = [testClip];
      if (size) {
        // Pad with a valid WebM Void element so the boundary case is still playable.
        const length = size - testClip.size - 5;
        bytes.push(Uint8Array.of(0xec, 0x10 | (length >>> 24), length >>> 16, length >>> 8, length), new Uint8Array(length));
      }
      const transfer = new DataTransfer();
      transfer.items.add(new File(bytes, name, {type:'video/webm'}));
      const input = document.querySelector('.video-attachment input');
      input.files = transfer.files;
      input.dispatchEvent(new Event('change'));
    }, { name, color, size });
  }

  await selectVideo('original.webm');
  await status.getByText('Video attached.', {exact:true}).waitFor();
  await page.locator('[data-attachment-metadata]').getByText(/160 × 90/).waitFor();
  assert.match(await fileInfo.innerText(), /original\.webm · [\d.]+ KiB/);
  assert.equal(await player.getAttribute('autoplay'), null);
  assert.ok(await player.evaluate(video => video.paused && video.controls));
  await player.evaluate(video => video.play());
  await page.waitForFunction(() => document.querySelector('.video-attachment video').currentTime > 0);
  const [saved] = await Promise.all([page.waitForEvent('download'), download.click()]);
  assert.equal(saved.suggestedFilename(), 'original.webm');
  const sourceBytes = await page.evaluate(async () => [...new Uint8Array(await testClip.arrayBuffer())]);
  assert.deepEqual(await readFile(await saved.path()), Buffer.from(sourceBytes));
  await page.reload();
  await fileInfo.getByText(/original.webm/).waitFor();
  const other = await context.newPage();
  await other.goto(detail('second'));
  await other.getByLabel('Attach video', {exact:true}).waitFor();
  assert.ok(await other.locator('[data-attachment-current]').isHidden());
  console.log('PASS keyboard file chooser, native playback, metadata, download, reload and project isolation');

  other.on('pageerror', error => errors.push(error.message));
  await openPicker(other);
  const checking = await other.evaluate(async bytes => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([Uint8Array.from(bytes)], 'interrupted.webm', { type: 'video/webm' }));
    const input = document.querySelector('.video-attachment input');
    input.files = transfer.files;
    input.dispatchEvent(new Event('change'));
    const temporaryStatus = document.querySelector('[data-attachment-status]').textContent;
    window.dispatchEvent(new PageTransitionEvent('pagehide'));
    await new Promise(resolve => setTimeout(resolve, 0));
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    return temporaryStatus;
  }, sourceBytes);
  assert.equal(checking, 'Checking video playback…');
  const otherPicker = other.locator('.video-attachment input');
  await other.waitForFunction(() => !document.querySelector('.video-attachment input').disabled);
  const interrupted = {
    message: await other.locator('[data-attachment-status]').textContent(),
    enabled: await otherPicker.isEnabled(),
  };
  await other.reload();
  await other.locator('.video-attachment input:enabled').waitFor();
  interrupted.noSavedFile = await other.locator('[data-attachment-current]').isHidden();

  const writer = await context.newPage();
  writer.on('pageerror', error => errors.push(error.message));
  await writer.goto(detail('second'));
  const pending = await openPicker(other);
  const videoFile = name => ({ name, mimeType: 'video/webm', buffer: Buffer.from(sourceBytes) });
  await (await openPicker(writer)).setFiles(videoFile('saved-in-tab-b.webm'));
  await other.locator('[data-attachment-file]').getByText(/saved-in-tab-b\.webm/).waitFor();
  await pending.setFiles(videoFile('stale-tab-a.webm'));
  const race = await other.waitForFunction(() => {
    const message = document.querySelector('[data-attachment-error]').textContent;
    const status = document.querySelector('[data-attachment-status]').textContent;
    if (message || status === 'Video attached.') return { message, status };
  }).then(result => result.jsonValue());
  await writer.reload();
  await writer.getByLabel('Replace video', { exact: true }).waitFor();
  race.savedFile = await writer.locator('[data-attachment-file]').innerText();
  console.log('Attachment review regressions:', JSON.stringify({ interrupted, race }));
  assert.doesNotMatch(interrupted.message, /Checking video playback/);
  assert.equal(interrupted.enabled, true);
  assert.equal(interrupted.noSavedFile, true);
  assert.match(race.message, /changed in another tab.*try again/i);
  assert.match(race.savedFile, /^saved-in-tab-b\.webm ·/);
  await (await openPicker(other)).setFiles(videoFile('explicit-retry.webm'));
  await writer.locator('[data-attachment-file]').getByText(/explicit-retry\.webm/).waitFor();
  await writer.close();
  console.log('PASS interrupted validation clears its message, re-enables the picker and saves no attachment');
  console.log('PASS a stale pending picker preserves tab B’s file until tab A explicitly retries');

  await (await openPicker(page)).setFiles({ name: 'broken.webm', mimeType: 'video/webm', buffer: Buffer.from('not video') });
  await error.getByText(/unsupported or damaged/).waitFor();
  assert.match(await fileInfo.innerText(), /original.webm/);
  // A valid PCM WAV has playable audio and no video frames.
  const wav = Buffer.alloc(44 + 1600);
  wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
  wav.write('data', 36); wav.writeUInt32LE(1600, 40);
  await (await openPicker(page)).setFiles({ name: 'audio-only.wav', mimeType: 'audio/wav', buffer: wav });
  await error.getByText(/unsupported or damaged/).waitFor();
  await selectVideo('too-large.webm', 'purple', 50 * 1024 * 1024 + 1);
  await error.getByText(/up to 50 MiB/).waitFor();
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'attachments') throw new DOMException('Injected storage quota failure', 'QuotaExceededError');
      return put.apply(this, args);
    };
  });
  await selectVideo('quota.webm');
  await error.getByText(/Browser storage is full/).waitFor();
  await page.reload();
  await fileInfo.getByText(/original.webm/).waitFor();
  console.log('PASS corrupt, audio-only and oversized files rejected, quota failure rolled back and original retained after reload');

  const staleId = await other.evaluate(async () => {
    const { openDatabase } = await import('./src/indexeddb.mjs');
    const { createStorage } = await import('./src/storage.mjs');
    const database = await openDatabase();
    try {
      const storage = createStorage(database, () => localStorage.getItem('editlow'));
      return (await storage.getAttachment('studio', 'first')).id;
    } finally { database.close(); }
  });
  const originalUrl = await player.getAttribute('src');
  await selectVideo('replacement.webm', 'blue', 50 * 1024 * 1024);
  await status.getByText('Video attached.', {exact:true}).waitFor();
  await fileInfo.getByText(/replacement.webm/).waitFor();
  assert.ok(await page.evaluate(url => mediaUrls.revoked.includes(url), originalUrl));
  const url = await player.getAttribute('src');
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')));
  assert.ok(await page.evaluate(url => mediaUrls.revoked.includes(url), url));
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', {persisted:true})));
  await page.waitForFunction(url => {
    const value = document.querySelector('.video-attachment video').getAttribute('src');
    return value?.startsWith('blob:') && value !== url;
  }, url);
  console.log('PASS 50 MiB boundary, replacement and object URL cleanup on replacement and page hide');

  const staleRemoval = await other.evaluate(async id => {
    const { openDatabase } = await import('./src/indexeddb.mjs');
    const { createStorage } = await import('./src/storage.mjs');
    const database = await openDatabase();
    try {
      const storage = createStorage(database, () => localStorage.getItem('editlow'));
      await storage.updateAttachment('studio', 'first', id, null);
      return 'unexpectedly removed';
    } catch (problem) { return problem.message; }
    finally { database.close(); }
  }, staleId);
  assert.match(staleRemoval, /changed in another tab/);
  assert.match(await fileInfo.innerText(), /replacement.webm/);
  console.log('PASS stale attachment mutations cannot remove a replacement');

  await other.goto(root);
  const [backup] = await Promise.all([other.waitForEvent('download'), other.getByRole('button', {name:'Export backup'}).click()]);
  assert.equal(await readFile(await backup.path(), 'utf8'), raw);
  await other.goto(root + 'recovery.html');
  await other.getByText(/exclude video attachments/).waitFor();
  await other.getByRole('button', {name:'Export Current IndexedDB', exact:true}).waitFor();
  const [archive] = await Promise.all([other.waitForEvent('download'), other.getByRole('button', {name:/Export IndexedDB 2026/}).click()]);
  assert.equal(await readFile(await archive.path(), 'utf8'), raw);
  console.log('PASS project JSON and preserved recovery snapshot remain byte-for-byte identical');

  await page.getByLabel('Video title', {exact:true}).fill('Edited demo video');
  await page.getByRole('button', {name:'Save changes'}).click();
  await page.getByText('Video details saved.').waitFor();
  await page.getByRole('textbox', {name:'New revision note for Edited demo video'}).fill('Synthetic feedback');
  await page.getByRole('button', {name:'Add note for Edited demo video'}).click();
  await page.getByText('Synthetic feedback', {exact:true}).waitFor();
  assert.match(await fileInfo.innerText(), /replacement.webm/);

  const previewUrl = await player.getAttribute('src');
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', {name:'Remove attachment'}).press('Enter');
  await status.getByText('Attachment removed.', {exact:true}).waitFor();
  await page.waitForFunction(() => document.activeElement.matches('.video-attachment input'));
  assert.ok(await page.evaluate(url => mediaUrls.revoked.includes(url), previewUrl));
  await page.reload();
  await page.getByLabel('Attach video', {exact:true}).waitFor();
  assert.ok(await page.locator('[data-attachment-current]').isHidden());
  assert.ok(await page.getByText('Synthetic feedback', {exact:true}).isVisible());
  await other.evaluate(raw => localStorage.setItem('editlow', raw), raw);
  await page.locator('body[data-storage="paused"]').waitFor();
  assert.ok(await picker.isDisabled());
  assert.deepEqual(errors, []);
  console.log('PASS edits and notes survive attachment changes, keyboard removal persists, and recovery pauses attachment writes');
} finally {
  await browser.close();
}
