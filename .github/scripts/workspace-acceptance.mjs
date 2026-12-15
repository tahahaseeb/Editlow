// Serve the checkout on loopback port 18365. No production mode or persistent profile.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)('playwright');
const root = 'http://127.0.0.1:18365/';
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const errors = [];
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', response => {
    if (!response.ok() && response.status() !== 304) errors.push(response.url());
  });
  page.setDefaultTimeout(8000);
  const nav = label => page.locator('nav').getByRole('link', { name: label, exact: true }).click();
  const focused = selector => page.waitForFunction(s => document.activeElement.matches(s), selector);
  async function fits() {
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), page.url());
  }

  for (const query of ['clientId=', 'videoId=missing', 'clientId=missing']) {
    await page.goto(root + 'videos.html?' + query);
    await page.getByText('Select a client from All clients to view or add videos.', { exact: true }).waitFor();
    assert.ok(await page.locator('.back').isVisible());
    assert.ok(await page.locator('#video-form').isHidden());
    assert.equal(await page.locator('.all-videos, [data-storage-status] a').count(), 0);
    assert.equal(await page.innerText('[data-storage-error]'), '');
  }
  console.log('PASS invalid client links stay distinct from all videos and storage errors');
  await page.goto(root);
  await page.waitForSelector('body[data-storage="ready"] .welcome');
  assert.equal(await page.locator('.feed li').count(), 0);
  assert.ok(await page.locator('#due + .empty').isVisible());
  assert.ok(await page.locator('#activity + .empty').isVisible());
  assert.equal(await page.innerText('[data-last]'), 'Unknown');
  assert.equal(await page.innerText('.plot output'), '0%');
  assert.equal(await page.locator('.alerts.unread').count(), 0);
  const phone = page.frameLocator('.phone iframe');
  await phone.locator('body[data-storage="ready"]').waitFor();
  for (const width of [360, 430, 390]) {
    await page.selectOption('.preview select', String(width));
    assert.equal(await phone.locator('body').evaluate(node => node.clientWidth), width);
    assert.equal(await phone.locator('iframe').count(), 0);
  }
  await page.click('.theme');
  assert.equal(await page.locator('.theme').getAttribute('aria-pressed'), 'true');
  await page.click('.theme');
  await page.click('.sidebar-tools [data-settings]');
  await page.fill('#settings input', 'Demo <b>A</b>');
  await page.click('#save-profile');
  assert.equal(await page.innerText('#welcome-title'), 'Welcome back, Demo <b>A</b>!');
  assert.equal(await page.locator('#welcome-title b').count(), 0);
  console.log('PASS mobile preview widths, empty metrics, theme and literal local profile');
  assert.ok(await page.locator('.shortcuts').isVisible());
  assert.equal(await page.innerText('[data-database]'), 'IndexedDB connected');
  assert.equal(await page.innerText('[data-export]'), 'JSON export available');
  await page.click('.shortcuts [data-choose-client]');
  await page.waitForSelector('#finder p:has-text("Add a client")');
  await page.keyboard.press('Escape');
  await page.click('.toggle');
  assert.ok(await page.locator('nav').isHidden());
  await page.click('.toggle');
  await page.click('.help');
  await page.keyboard.press('Escape');
  await focused('.help');
  await page.click('#new-button');
  await page.click('#create-menu button');
  await page.waitForSelector('#finder p:has-text("Add a client")');
  await page.click('#finder > a');
  await focused('#client-name');
  await page.fill('#client-name', 'Demo Studio A');
  await page.click('#client-form [type=submit]');
  await page.waitForSelector('.clients a');
  console.log('PASS empty states, sidebar, help, New menu and first client');

  await nav('Dashboard');
  await page.click('.shortcuts [data-choose-client]');
  await page.fill('#finder input', 'studio a');
  await page.keyboard.press('Enter');
  await focused('[name=title]');
  const title = 'Sample Cut 1 <i>draft</i>';
  await page.fill('[name=title]', title);
  await page.fill('[name=deadline]', '2020-01-01');
  await page.click('#video-form [type=submit]');
  await page.click('summary');
  const videoLabel = title + ' (video 1)';
  await page.getByRole('textbox', { name: 'New revision note for ' + videoLabel, exact: true }).fill('Trim intro <b>here</b>');
  await page.getByRole('button', { name: 'Add note for ' + videoLabel, exact: true }).click();
  await page.waitForSelector('ol time');
  await nav('Dashboard');
  await page.waitForSelector('#activity time');
  assert.ok(await page.locator('.shortcuts').isVisible());
  assert.deepEqual(await page.locator('.stats strong').allTextContents(), ['1','1','1','Unknown']);
  for (const days of [7, 90, 30]) {
    await page.click('.periods button[value="' + days + '"]');
    assert.equal(await page.innerText('.plot output'), Math.round(100 / days) + '%');
  }
  await page.click('.alerts.unread');
  assert.ok((await page.innerText('#alerts a')).includes(title));
  await page.keyboard.press('Escape');
  await page.click('.shortcuts [data-deadline]');
  await page.click('#finder .results a');
  await focused('[name=deadline]');
  assert.equal(await page.inputValue('[name=title]'), title);
  await nav('Dashboard');
  await page.waitForSelector('#activity time');
  console.log('PASS real statistics, chart ranges, deadline notifications and editing shortcut');
  assert.equal(await page.innerText('#due strong'), title);
  assert.match(await page.innerText('#due .overdue'), /Overdue/);
  assert.equal(await page.innerText('#activity small'), 'Trim intro <b>here</b>');
  assert.equal(await page.locator('.feed i, .feed b').count(), 0);
  await page.click('#activity a');
  await focused('summary');
  assert.ok(await page.locator('ol time').isVisible());
  console.log('PASS client picker, real deadlines, literal note text and revision link');

  for (const text of ['Adjust color', 'Trim shot', 'Fade out']) {
    await page.fill('textarea', text);
    await page.click('.revisions [type=submit]');
    await page.getByText(text, { exact: true }).waitFor();
  }
  await nav('Dashboard');
  await page.click('#see-all');
  assert.equal(await page.locator('#activity li').count(), 3);
  assert.equal(await page.locator('#history li').count(), 4);
  assert.equal(await page.locator('#history small').first().innerText(), 'Fade out');
  await page.keyboard.press('Escape');
  await focused('#see-all');
  console.log('PASS full activity timeline and keyboard return');

  await page.keyboard.press('Control+k');
  await focused('#finder input');
  await page.fill('#finder input', '  CUT 1 ');
  assert.equal(await page.locator('#finder .results a').count(), 1);
  await page.keyboard.press('Enter');
  await page.waitForSelector('#video-form [name=status]:enabled');
  assert.equal(await page.inputValue('[name=title]'), title);
  await page.setViewportSize({ width: 320, height: 650 });
  await fits();
  for (const label of ['Clients', 'Videos', 'Deadlines', 'Dashboard']) {
    await nav(label);
    await page.waitForSelector('[data-ready]');
    assert.equal(await page.innerText('nav [aria-current]'), label);
    if (label === 'Videos') {
      assert.equal(await page.innerText('.all-videos a'), title);
      assert.equal(await page.innerText('.all-videos span'), 'Demo Studio A');
    }
    await fits();
  }
  await page.click('.search');
  await focused('#finder input');
  await fits();
  await page.keyboard.press('Escape');
  console.log('PASS keyboard search, video editor, all videos and 320px navigation');
  // Playwright's clock applies to the whole context. Keep the backup and tab checks on real time.
  const clockContext = await browser.newContext({
    serviceWorkers: 'block',
    storageState: await context.storageState({ indexedDB: true }),
  });
  const rollover = await clockContext.newPage();
  rollover.on('pageerror', error => errors.push(error.message));
  const midnight = await rollover.evaluate(() => new Date(2020, 0, 2).getTime());
  await rollover.clock.install({ time: midnight - 120_000 });
  await rollover.clock.pauseAt(midnight - 10_000);
  await rollover.goto(root);
  await rollover.locator('body[data-storage="ready"] #due time').waitFor();
  assert.equal(await rollover.innerText('#due time'), '2020-01-01');
  await rollover.clock.fastForward(15_000);
  await rollover.locator('#due time.overdue').waitFor();
  assert.equal(await rollover.innerText('#due time'), 'Overdue · 2020-01-01');
  await clockContext.close();
  console.log('PASS dashboard marks an open deadline overdue at local midnight without reloading');
  await Promise.all([page.waitForEvent('download'), page.click('#export-backup')]);
  assert.equal(await page.innerText('[data-export]'), 'Download requested');
  assert.equal(await page.innerText('[data-last]'), 'Requested');
  await page.reload();
  await page.waitForSelector('body[data-storage="ready"]');
  assert.match(await page.innerText('#last-request'), /Requested in this tab/);
  const other = await context.newPage();
  await other.goto(root);
  await other.waitForSelector('body[data-storage="ready"]');
  await other.evaluate(() => localStorage.setItem('editlow', '{'));
  await page.waitForSelector('[data-recovery]:has-text("Review conflicting copies")');
  assert.equal(await page.innerText('[data-database]'), 'Editing paused');
  await fits();
  assert.deepEqual(errors, []);
  console.log('PASS backup request status and cross-tab recovery warning');
  await context.close();
} finally {
  await browser.close();
}
