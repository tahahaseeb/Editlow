// Serve the checkout on loopback port 18365. No production mode or persistent profile.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)('playwright');
const root = 'http://127.0.0.1:18365/';
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const errors = [];
  function watchErrors(page) {
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
      if (message.type() === 'error') errors.push(message.text());
    });
  }
  const page = await context.newPage();
  watchErrors(page);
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
  await page.waitForSelector('body[data-storage="ready"] .first-run');
  assert.match(await page.locator('.dashboard-intro').innerText(), /client videos, revision feedback and delivery deadlines/);
  assert.ok(await page.getByRole('link', { name: 'Add your first client', exact: true }).isVisible());
  assert.ok(await page.locator('#counts').isHidden());
  assert.equal(await page.locator('iframe, .plot').count(), 0);
  assert.equal(await page.locator('.alerts.unread').count(), 0);
  const notifications = state => page.getByRole('button', { name: 'Deadline notifications, ' + state, exact: true });
  await notifications('none due').waitFor();
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 820 });
    await fits();
    assert.ok(await page.getByRole('link', { name: 'Add your first client', exact: true }).isVisible());
    const introduction = page.locator('.first-run').getByText(/For freelance video editors/);
    assert.ok(await introduction.isVisible());
    assert.match(await introduction.innerText(), /client, then add a video project.*Attach footage.*revision feedback.*deadlines and pending work/);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  async function tabTo(selector, maxTabs = 32) {
    for (let i = 0; i < maxTabs; i++) {
      if (await page.evaluate(s => document.activeElement.matches(s), selector)) return;
      await page.keyboard.press('Tab');
    }
    assert.fail('Could not reach ' + selector + ' with Tab');
  }
  await page.click('.theme');
  assert.equal(await page.locator('.theme').getAttribute('aria-pressed'), 'true');
  await page.click('.theme');
  await page.click('.sidebar-tools [data-settings]');
  await page.fill('#settings input', 'Demo <b>A</b>');
  await page.click('#save-profile');
  assert.equal(await page.innerText('[data-profile]'), 'Demo <b>A</b>');
  assert.equal(await page.locator('[data-profile] b').count(), 0);
  console.log('PASS onboarding at desktop and mobile widths, theme and literal local profile');
  assert.equal(await page.innerText('[data-database]'), 'IndexedDB connected');
  assert.equal(await page.innerText('[data-export]'), 'JSON export available');
  await page.click('.toggle');
  assert.ok(await page.locator('nav').isHidden());
  await page.click('.toggle');
  await page.click('.help');
  const help = page.getByRole('dialog', { name: 'Workspace help' });
  assert.match(await help.innerText(), /Select a video by its title\. Under Video details.*Save changes\. In Revision notes.*Add note/);
  await page.keyboard.press('Escape');
  await focused('.help');
  await tabTo('[data-first-client]');
  await page.keyboard.press('Enter');
  await focused('#client-name');
  await page.fill('#client-name', 'Demo Studio A');
  await page.keyboard.press('Enter');
  await page.locator('.client-next').waitFor();
  const firstVideoLink = await page.getByRole('link', { name: 'Add your first video', exact: true }).getAttribute('href');
  assert.match(firstVideoLink, /^videos\.html\?clientId=[^#]+#video-form$/);
  await nav('Dashboard');
  await page.locator('[data-first-video]').waitFor();
  assert.equal(await page.locator('[data-first-video]').getAttribute('href'), firstVideoLink);
  await page.setViewportSize({ width: 390, height: 820 });
  await fits();
  await tabTo('[data-first-video]');
  await page.keyboard.press('Enter');
  await focused('[name=title]');
  assert.ok(await page.locator('[data-new-video]').isHidden());
  assert.ok(await page.locator('[data-empty-new]').isHidden());
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await focused('[data-new-video]');
  await page.keyboard.press('Enter');
  await focused('[name=title]');
  assert.match(page.url(), /#video-form$/);
  for (const width of [1440, 768, 320, 390]) {
    await page.setViewportSize({ width, height: 820 });
    await fits();
    assert.ok(await page.locator('[data-new-video]').isHidden());
    assert.ok(await page.locator('[data-empty-new]').isHidden());
    assert.ok(await page.getByRole('button', {name: 'Add video', exact: true}).isVisible());
  }
  console.log('PASS keyboard first-client and first-video handoff at 390px');
  const title = 'Sample Cut 1 <i>draft</i>';
  await page.fill('[name=title]', title);
  await page.fill('[name=deadline]', '2020-01-01');
  await page.keyboard.press('Enter');
  await page.getByRole('link', { name: title, exact: true }).click();
  await page.getByRole('textbox', { name: 'New revision note for ' + title, exact: true }).fill('Trim intro <b>here</b>');
  await page.getByRole('button', { name: 'Add note for ' + title, exact: true }).click();
  await page.waitForSelector('ol time');
  await nav('Dashboard');
  await page.waitForSelector('#activity time');
  assert.ok(await page.locator('.first-run').isHidden());
  assert.deepEqual(await page.locator('#counts dd').allTextContents(), ['1','0','0','0','1','1']);
  assert.equal(await page.locator('iframe').count(), 0);
  await notifications('1 due or overdue').waitFor();
  await page.click('.alerts.unread');
  assert.ok((await page.innerText('#alerts a')).includes(title));
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Set a deadline' }).click();
  await page.click('#finder .results a');
  await focused('[name=deadline]');
  assert.equal(await page.inputValue('[name=title]'), title);
  await nav('Dashboard');
  await page.waitForSelector('#activity time');
  console.log('PASS workspace summary, deadline notifications and editing shortcut');
  assert.equal(await page.innerText('#overdue strong'), title);
  assert.ok(await page.locator('[data-overdue-preview]').isHidden());
  assert.match(await page.innerText('#overdue .overdue'), /Overdue/);
  assert.equal(await page.innerText('#activity small'), 'Trim intro <b>here</b>');
  assert.equal(await page.locator('.feed i, .feed b').count(), 0);
  await page.click('#activity a');
  await focused('#video-notes-title');
  assert.ok(await page.locator('ol time').isVisible());
  console.log('PASS client picker, real deadlines, literal note text and revision link');

  for (const text of ['Adjust color', 'Trim shot', 'Fade out']) {
    await page.fill('textarea', text);
    await page.click('#notes [type=submit]');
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
      assert.equal(await page.innerText('.video-rows a'), title);
      assert.equal(await page.innerText('.video-row-client'), 'Demo Studio A');
    }
    await fits();
  }
  await page.click('.search');
  await focused('#finder input');
  await fits();
  await page.keyboard.press('Escape');
  console.log('PASS keyboard search, video editor, all videos and 320px navigation');
  for (const width of [320, 360, 390, 430]) {
    await page.setViewportSize({ width, height: 650 });
    await page.click('#new-button');
    await page.keyboard.press('Tab');
    await focused('#create-menu a');
    await page.keyboard.press('Tab');
    await focused('#create-menu button');
    const menu = await page.locator('#create-menu').boundingBox();
    const bar = await page.locator('.sidebar').boundingBox();
    assert.ok(menu.x >= 0 && menu.x + menu.width <= width, 'New menu clipped at ' + width);
    assert.ok(menu.y >= 0 && menu.y + menu.height <= bar.y, 'New menu overlaps navigation at ' + width);
    await page.keyboard.press('Escape');
    await focused('#new-button');
  }
  console.log('PASS mobile New menu bounds, both keyboard actions and Escape at 320/360/390/430px');
  // Playwright's clock applies to the whole context. Keep the backup and tab checks on real time.
  const clockContext = await browser.newContext({
    serviceWorkers: 'block',
    storageState: await context.storageState({ indexedDB: true }),
  });
  const rollover = await clockContext.newPage();
  watchErrors(rollover);
  const midnight = await rollover.evaluate(() => new Date(2020, 0, 2).getTime());
  await rollover.clock.install({ time: midnight - 120_000 });
  await rollover.clock.pauseAt(midnight - 10_000);
  await rollover.goto(root);
  await rollover.locator('body[data-storage="ready"] #due time').waitFor();
  assert.equal(await rollover.innerText('#due time'), 'Today · 2020-01-01');
  await rollover.getByRole('button', { name: 'Deadline notifications, 1 due or overdue' }).click();
  await rollover.keyboard.press('Tab');
  await rollover.locator('#alerts .results a:focus').waitFor();
  await rollover.clock.fastForward(15_000);
  await rollover.locator('#overdue time.overdue').waitFor();
  assert.equal(await rollover.innerText('#overdue time'), 'Overdue · 2020-01-01');
  assert.ok(await rollover.locator('#alerts .results a:focus').isVisible());
  await clockContext.close();
  console.log('PASS dashboard marks an open deadline overdue at local midnight without reloading');
  const backup = page.getByRole('button', { name: 'Export backup', exact: true });
  assert.equal(await backup.innerText(), 'Export backup');
  assert.equal(await backup.getAttribute('aria-describedby'), 'privacy');
  const backupCard = page.getByRole('region', { name: 'Backup & recovery', exact: true });
  assert.ok(await backupCard.getByText('Editlow cannot restore a downloaded JSON backup.', {exact: true}).isVisible());
  assert.equal(await backupCard.getByRole('link', {name: 'No conflicts detected', exact: true}).count(), 0);
  const recoveryLink = backupCard.getByRole('link', {name: 'Review saved copies', exact: true});
  const [recovery] = await Promise.all([page.waitForEvent('popup'), recoveryLink.click()]);
  watchErrors(recovery);
  await recovery.waitForURL(root + 'recovery.html');
  await recovery.getByRole('heading', {name: 'Review saved copies', exact: true}).waitFor();
  await recovery.close();
  await Promise.all([page.waitForEvent('download'), backup.click()]);
  assert.equal(await page.innerText('[data-export]'), 'Download requested');
  await page.reload();
  await page.waitForSelector('body[data-storage="ready"]');
  assert.match(await page.innerText('#last-request'), /Requested in this tab/);
  const other = await context.newPage();
  watchErrors(other);
  const firstUrl = new URL(await page.getAttribute('#overdue a', 'href'), root);
  const client = new URL(firstUrl);
  client.searchParams.delete('videoId');
  client.hash = 'video-form';
  await other.goto(client.href);
  await other.waitForSelector('body[data-storage="ready"]');
  async function saveDeadline(date) {
    await other.fill('[name=deadline]', date);
    await other.click('#video-form [type=submit]');
  }
  await other.fill('[name=title]', 'Sample Cut 2');
  await saveDeadline('2020-01-02');
  await notifications('2 due or overdue').click();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await focused('#alerts .results a:nth-child(2)');
  const target = await page.getAttribute('#alerts .results a:focus', 'href');
  const secondLink = other.getByRole('link', { name: 'Sample Cut 2', exact: true });
  const secondUrl = new URL(await secondLink.getAttribute('href'), root).href;
  await secondLink.click();
  await saveDeadline('2019-12-31');
  await page.locator('#alerts .results a:first-child').filter({ hasText: '2019-12-31' }).waitFor();
  assert.equal(await page.getAttribute('#alerts .results a:focus', 'href'), target);
  await saveDeadline('');
  await page.locator('#alerts .results a:only-child').waitFor();
  assert.ok((await page.innerText('#alerts .results a:focus')).includes(title));
  await other.goto(firstUrl.href);
  await saveDeadline('');
  await page.getByText('Nothing overdue or due today.', { exact: true }).waitFor();
  await focused('#alerts button[aria-label="Close"]');
  await other.goto(secondUrl);
  await saveDeadline('2020-01-02');
  await page.locator('#alerts .results a').waitFor();
  await focused('#alerts button[aria-label="Close"]');
  await page.keyboard.press('Escape');
  await notifications('1 due or overdue').waitFor();
  await focused('.alerts');
  console.log('PASS cross-tab alert counts, focus after reordering, removal, empty list and control retention');
  await other.evaluate(() => localStorage.setItem('editlow', '{'));
  await page.waitForSelector('[data-recovery]:has-text("Conflicting copies detected")');
  assert.ok(await recoveryLink.isVisible());
  assert.equal(await page.innerText('[data-database]'), 'Editing paused');
  await fits();
  assert.deepEqual(errors, []);
  console.log('PASS backup request status and cross-tab recovery warning');
  await context.close();

  const attention = await browser.newContext({ viewport: { width: 390, height: 820 }, reducedMotion: 'reduce' });
  const review = await attention.newPage();
  watchErrors(review);
  await review.addInitScript(() => {
    if (localStorage.getItem('editlow')) return;
    localStorage.setItem('editlow', JSON.stringify({ schemaVersion: 1, clients: [{id: 'demo', name: 'Demo Studio'}], videos: [
      {id: 'old', clientId: 'demo', title: 'Overdue sample', status: 'Editing', deadline: '2000-01-01', revisionNotes: []},
      {id: 'later', clientId: 'demo', title: 'Later delivery', status: 'Pending', deadline: '2099-02-01', revisionNotes: []},
      {id: 'next', clientId: 'demo', title: 'Next delivery', status: 'Pending', deadline: '2099-01-01', revisionNotes: []},
      {id: 'revision', clientId: 'demo', title: 'Revision sample', status: 'Revision', deadline: null, revisionNotes: []},
      {id: 'another-revision', clientId: 'demo', title: 'Another revision', status: 'Revision', deadline: null, revisionNotes: []},
      {id: 'done', clientId: 'demo', title: 'Completed sample', status: 'Done', deadline: '2000-01-01', revisionNotes: []},
      ...Array.from({length: 6}, (_, index) => ({
        id: 'overdue-' + index, clientId: 'demo', title: 'Overdue delivery ' + index,
        status: 'Editing', deadline: '2000-02-0' + (index + 1), revisionNotes: [],
      })),
    ] }));
  });
  await review.goto(root);
  const revisionQueue = review.getByRole('list', { name: 'Needs revision' });
  const revisionLink = revisionQueue.getByRole('link', { name: 'Revision sample Demo Studio Revision', exact: true });
  await revisionLink.waitFor();
  const previews = review.locator('[data-overdue-preview]');
  for (const width of [1440, 768, 390, 320]) {
    await review.setViewportSize({ width, height: 820 });
    assert.equal(await review.locator('#overdue strong').first().innerText(), 'Overdue sample');
    assert.equal(await review.locator('#overdue a').count(), 5);
    assert.equal(await previews.locator('span').innerText(), '5 of 7 overdue');
    assert.deepEqual(await review.locator('#due strong').allTextContents(), ['Next delivery', 'Later delivery']);
    assert.equal(await revisionLink.locator('strong').innerText(), 'Revision sample');
    assert.equal(await revisionLink.locator('.status-tag').innerText(), 'Revision');
    assert.ok(await review.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  assert.equal(await revisionLink.getAttribute('href'), 'videos.html?clientId=demo&videoId=revision#notes');
  assert.equal(await review.locator('button').first().evaluate(node => getComputedStyle(node).transitionDuration), '0s');
  assert.ok(await review.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await previews.getByRole('link', {name: 'See full deadlines list', exact: true}).click();
  await review.locator('body[data-storage="ready"] .deadline-list').waitFor();
  assert.equal(await review.locator('.deadline-list strong').count(), 7);
  await review.goBack();
  await revisionLink.press('Enter');
  await review.waitForFunction(() => document.activeElement.matches('#video-notes-title'));
  assert.deepEqual(errors, []);
  console.log('PASS mobile work queues, overdue and upcoming ordering, revision deep link and reduced motion');

  await review.goto(root);
  await revisionLink.focus();
  const editor = await attention.newPage();
  watchErrors(editor);
  const editorUrl = root + 'videos.html?clientId=demo&videoId=revision';
  await editor.goto(editorUrl);
  const editorForm = editor.locator('#video-form');
  await editorForm.locator('[name=title]').fill('Updated revision sample');
  await review.bringToFront();
  await editorForm.evaluate(form => form.requestSubmit());
  const updated = revisionQueue.getByRole('link', { name: 'Updated revision sample Demo Studio Revision', exact: true });
  await updated.waitFor();
  assert.ok(await updated.evaluate(link => link === document.activeElement));

  await editor.goto(editorUrl);
  await editorForm.locator('[name=status]').selectOption('Done');
  await review.bringToFront();
  await editorForm.evaluate(form => form.requestSubmit());
  await updated.waitFor({ state: 'detached' });
  const revisionHeading = review.getByRole('heading', { name: 'Needs revision', exact: true });
  assert.equal(await revisionHeading.evaluate(heading => document.activeElement === heading ? 'heading' : document.activeElement.tagName), 'heading');
  await review.keyboard.press('Tab');
  const remaining = revisionQueue.getByRole('link', { name: 'Another revision Demo Studio Revision', exact: true });
  assert.ok(await remaining.evaluate(link => link === document.activeElement));
  assert.deepEqual(errors, []);
  console.log('PASS cross-tab Revision queue keeps focus for retained items and restores it to the heading on removal');
  await attention.close();

  const library = await browser.newContext();
  const videos = await library.newPage();
  watchErrors(videos);
  await videos.addInitScript(() => {
    if (localStorage.getItem('editlow')) return;
    const make = (id, clientId, title, status, deadline) => ({id, clientId, title, status, deadline, revisionNotes: []});
    localStorage.setItem('editlow', JSON.stringify({
      schemaVersion: 1,
      clients: [{id: 'a', name: 'Demo Studio'}, {id: 'b', name: 'Demo Studio'}],
      videos: [
        make('first', 'a', 'Shared title', 'Revision', '2030-01-02'),
        make('tie', 'a', 'Shared title', 'Revision', '2030-01-02'),
        make('other', 'b', 'Shared title', 'Revision', null),
        make('done', 'a', 'Completed sample', 'Done', '2000-01-01'),
        make('open', 'a', 'Open sample', 'Editing', null),
        make('past', 'b', 'Late sample', 'Editing', '2030-01-01'),
        make('future', 'b', 'Scheduled sample', 'Pending', '2030-01-03'),
      ],
    }));
  });
  const midnightInList = await videos.evaluate(() => new Date(2030, 0, 3).getTime());
  await videos.clock.install({ time: midnightInList - 120_000 });
  await videos.clock.pauseAt(midnightInList - 10_000);
  await videos.goto(root + 'videos.html');
  const rowIds = () => videos.locator('.video-rows > li').evaluateAll(rows => rows.map(row => row.dataset.recordId));
  const resultCount = videos.locator('.video-result-count');
  const query = videos.getByRole('searchbox', {name: 'Search videos'});
  const clientFilter = videos.getByRole('combobox', {name: 'Client', exact: true});
  const statusFilter = videos.getByRole('combobox', {name: 'Status', exact: true});
  const sortBy = videos.getByRole('combobox', {name: 'Sort', exact: true});
  await resultCount.filter({hasText:/^7 videos$/}).waitFor();
  assert.deepEqual(await clientFilter.locator('option').allTextContents(), ['All clients','Demo Studio (1)','Demo Studio (2)']);
  assert.equal(await sortBy.inputValue(), 'priority');
  assert.deepEqual(await rowIds(), ['past','first','tie','future','other','open','done']);
  await sortBy.selectOption('deadline');
  assert.deepEqual(await rowIds(), ['done','past','first','tie','future','other','open']);
  await sortBy.selectOption('priority');
  assert.equal(await videos.locator('[data-record-id="done"] time').innerText(), '2000-01-01');
  assert.equal(await videos.locator('[data-record-id="open"] .video-row-date').innerText(), 'No deadline');
  assert.equal(await videos.locator('[data-record-id="first"] time').innerText(), 'Today · 2030-01-02');
  await videos.clock.fastForward(15_000);
  await videos.locator('[data-record-id="first"] [data-urgency="Overdue"]').waitFor();
  assert.equal(await videos.locator('[data-record-id="future"] time').innerText(), 'Today · 2030-01-03');
  assert.deepEqual(await rowIds(), ['past','first','tie','future','other','open','done']);
  await clientFilter.selectOption('a');
  await statusFilter.selectOption('Revision');
  await query.fill('  SHARED ');
  await sortBy.selectOption('title');
  assert.deepEqual(await rowIds(), ['first','tie']);
  await query.fill('no matching title');
  await videos.getByRole('heading', {name: 'No videos match'}).waitFor();
  await videos.getByRole('button', {name: 'Clear filters'}).click();
  assert.ok(await query.evaluate(input => input === document.activeElement));
  await clientFilter.selectOption('a');
  await statusFilter.selectOption('Revision');
  await query.fill('Shared');

  for (const width of [1440, 768, 390, 320]) {
    await videos.setViewportSize({width,height:820});
    assert.ok(await videos.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  const selected = videos.locator('[data-record-id="first"] a');
  await selected.press('Enter');
  await videos.locator('h1:focus').waitFor();
  for (const width of [1440, 768, 390, 320]) {
    await videos.setViewportSize({width,height:820});
    assert.ok(await videos.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  await videos.goBack();
  await videos.locator('[data-record-id="first"] a:focus').waitFor();
  assert.deepEqual(await rowIds(), ['first','tie']);
  await videos.goForward();
  await videos.locator('#video-form [type="submit"]:enabled').waitFor();
  assert.match(videos.url(), /videoId=first$/);

  const note = videos.locator('#notes textarea');
  await note.fill('Unsaved feedback');
  await note.press('End');
  await videos.locator('#video-form [name="status"]').selectOption('Done');
  const goBack = videos.getByRole('link', {name:'Back to videos',exact:true});
  const dismissed = videos.waitForEvent('dialog').then(async dialog => {
    assert.equal(dialog.type(), 'beforeunload');
    await dialog.dismiss();
  });
  await goBack.click({noWaitAfter:true});
  await dismissed;
  assert.match(videos.url(), /videoId=first$/);
  assert.equal(await note.inputValue(), 'Unsaved feedback');
  assert.equal(await videos.locator('#video-form [name="status"]').inputValue(), 'Done');
  await videos.getByRole('button', {name:'Save changes',exact:true}).click();
  await videos.getByText('Video details saved.', {exact:true}).waitFor();
  assert.equal(await note.inputValue(), 'Unsaved feedback');
  await videos.getByRole('button', {name:'Add note for Shared title',exact:true}).click();
  await videos.getByRole('list', {name:'Revision history'}).getByText('Unsaved feedback', {exact:true}).waitFor();
  await goBack.click();
  await resultCount.filter({hasText:/^1 video$/}).waitFor();
  assert.deepEqual(await rowIds(), ['tie']);
  assert.ok(await query.evaluate(input => input === document.activeElement));
  assert.equal(await query.inputValue(), 'Shared');
  assert.equal(await sortBy.inputValue(), 'title');
  await videos.goto(root + 'videos.html?clientId=b&videoId=first');
  await videos.getByText('Video not found for this client.', {exact:false}).waitFor();
  assert.ok(await videos.locator('#video-form').isHidden());
  assert.equal(await videos.locator('[data-storage-status] a').count(), 0);
  assert.deepEqual(errors, []);
  console.log('PASS video filters, duplicate identities, stable sorting, midnight, responsive detail, history, draft warning and filtered return');
  await library.close();

  const handoffContext = await browser.newContext({ viewport: { width: 390, height: 820 } });
  const handoffPage = await handoffContext.newPage();
  watchErrors(handoffPage);
  await handoffPage.goto(root);
  await handoffPage.getByRole('link', { name: 'Add your first client' }).click();
  await handoffPage.getByLabel('Client name').fill('Handoff test studio');
  await handoffPage.getByRole('button', { name: 'Add client', exact: true }).click();
  await handoffPage.getByRole('link', { name: 'Add your first video' }).click();
  const titleInput = handoffPage.getByLabel('Video title');
  const openVideo = handoffPage.getByRole('link', { name: 'Open video', exact: true });
  const add = handoffPage.getByRole('button', { name: 'Add video', exact: true });
  const rows = handoffPage.getByRole('link', { name: 'Same title', exact: true });
  assert.equal(await openVideo.count(), 0);
  await titleInput.fill('Same title');
  await add.press('Enter');
  await openVideo.waitFor();
  const firstHref = await openVideo.getAttribute('href');
  assert.equal(firstHref, await rows.first().getAttribute('href'));
  assert.equal(await titleInput.inputValue(), '');
  assert.ok(await add.isEnabled());
  assert.ok(await handoffPage.getByText('Open this video to attach footage, update its details, and add revision notes.').isVisible());
  await titleInput.fill('Same title');
  await add.press('Enter');
  await handoffPage.waitForFunction(firstHref => {
    const link = document.querySelector('[data-open-video]');
    return !link.closest('[hidden]') && link.getAttribute('href') !== firstHref;
  }, firstHref);
  const latestHref = await openVideo.getAttribute('href');
  assert.equal(await rows.count(), 2);
  assert.deepEqual(new Set(await rows.evaluateAll(links => links.map(link => link.getAttribute('href')))), new Set([firstHref, latestHref]));
  assert.ok(await titleInput.evaluate(input => input === document.activeElement));
  for (let i = 0; i < 12; i++) {
    if (await openVideo.evaluate(link => link === document.activeElement)) break;
    await handoffPage.keyboard.press('Tab');
  }
  assert.ok(await openVideo.evaluate(link => link === document.activeElement && getComputedStyle(link).outlineStyle === 'solid'));
  await handoffPage.keyboard.press('Enter');
  await handoffPage.waitForURL(new URL(latestHref, root).href);
  await handoffPage.getByLabel('Attach video', { exact: true }).waitFor();
  await handoffPage.getByRole('textbox', { name: 'New revision note for Same title' }).waitFor();
  assert.deepEqual(errors, []);
  await handoffContext.close();
  console.log('PASS keyboard creation handoff opens the exact latest saved video with duplicate titles and retains the creation form');
} finally {
  await browser.close();
}
