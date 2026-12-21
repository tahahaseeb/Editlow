// Standalone live UI acceptance. Run with Node 24 and Playwright.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const local = process.argv[2] === '--local';
const site = local ? 'http://127.0.0.1:18365/' : 'https://tahahaseeb.github.io/Editlow/';
const results = Object.fromEntries([1,2,3,4,5].map(i => ['AC-0'+i,'BLOCKED']));
let browser, context, current, fault;
const mode = local ? 'LOCAL ONLY' : 'LIVE';
console.log(mode, site, process.version);
function problem(kind, message) {
  console.error(kind, message);
  fault ??= Object.assign(new Error(message), {kind});
}
const title = n => 'Sample Cut '+n;
const studio = letter => 'Demo Studio '+letter;
function check(actual, expected) {
  console.log(current || 'Setup', JSON.stringify(actual));
  assert.deepEqual(actual, expected);
}
async function criterion(id, run) {
  current = id;
  await run();
  if (fault) throw fault;
  results[id] = 'PASS';
  current = undefined;
}

try {
  const { chromium } = createRequire(import.meta.url)('playwright');
  browser = await chromium.launch({
    headless:true,
    executablePath: process.env.CHROMIUM_PATH ?? (process.platform==='linux' ? '/usr/bin/chromium' : undefined),
  });
  context = await browser.newContext({serviceWorkers:'block',acceptDownloads:false});
  const p = await context.newPage();
  p.setDefaultTimeout(15000);
  const icon = new URL('/favicon.ico',site).href;
  const optionalIcon = url => url === icon;
  p.on('pageerror', e => problem('FAIL',e.message));
  p.on('console', m => {
    if (m.type() !== 'error') return;
    if (optionalIcon(m.location().url)) console.warn('Optional favicon:',m.text());
    else if (m.text().startsWith('Failed to load resource')) console.warn(m.text());
    else problem('FAIL',m.text());
  });
  p.on('requestfailed', r => {
    if (!optionalIcon(r.url())) problem('BLOCKED',r.url()+' '+r.failure()?.errorText);
  });
  p.on('response', r => {
    if (r.status()>=400 && !optionalIcon(r.url())) problem('BLOCKED',r.status()+' '+r.url());
  });
  await context.route('**/*', route => {
    const r = route.request();
    if (r.method()==='GET' && (r.url().startsWith(site) || optionalIcon(r.url()))) return route.continue();
    problem('BLOCKED','Unexpected request: '+r.method()+' '+r.url());
    return route.abort();
  });
  async function visibleTexts(items) {
    const values = [];
    for (const item of await items.all()) {
      assert(await item.isVisible(), 'Hidden element: '+item);
      values.push(await item.innerText());
    }
    return values;
  }
  const loc = s => p.locator(s);
  const rows = loc('ul[data-ready] > li');
  const card = n => rows.filter({has:p.getByText(title(n),{exact:true})});
  const nav = async name => {
    await loc('nav').getByRole('link',{name,exact:true}).click();
    await p.waitForLoadState('load');
    check(p.url(),site+({Dashboard:'index',Clients:'clients',Deadlines:'deadlines'})[name]+'.html');
  };
  async function open(letter) {
    await nav('Clients');
    await p.getByRole('link',{name:studio(letter),exact:true}).click();
    await p.getByRole('link', {name:'New video', exact:true}).waitFor();
    check(await loc('h1').innerText(),studio(letter)+' videos');
  }
  async function edit(n,status,date) {
    await card(n).getByRole('link',{name:title(n),exact:true}).click();
    await loc('[name=status]').selectOption({label:status});
    if (date !== undefined) await loc('[name=deadline]').fill(date);
    await loc('#video-form [type=submit]').click();
    await p.getByText('Video details saved.', {exact:true}).waitFor();
    await p.getByRole('link', {name:'Back to videos', exact:true}).click();
    await rows.first().waitFor();
  }
  // Page load can finish before the IndexedDB snapshot has rendered.
  async function reloadVideos() {
    await p.reload();
    await rows.first().waitFor();
  }
  async function details(n) {
    const item = card(n).locator('[data-status]');
    assert(await item.isVisible(), 'Missing video status for '+title(n));
    const date = card(n).locator('.video-row-date');
    return (await item.innerText())+' · '+((await date.getAttribute('datetime')) ?? await date.innerText());
  }
  const response = await p.goto(site,{timeout:30000});
  console.log(site,response?.status(),browser.version(),new Date().toISOString());
  if (!response?.ok() || p.url()!==site) throw Error('Unexpected live site response or redirect');
  await p.getByRole('link', {name:'Add your first client', exact:true}).waitFor();

  await criterion('AC-01', async () => {
    await nav('Clients');
    for (const letter of ['A','B']) {
      await loc('#client-name').fill(studio(letter));
      await loc('#client-form [type=submit]').click();
      await rows.getByRole('link',{name:studio(letter),exact:true}).waitFor();
    }
    check((await visibleTexts(rows.locator('a'))).sort(),[studio('A'),studio('B')]);
    const groups = [['A',[1,2]],['B',[3,4]]];
    for (const [letter,ids] of groups) {
      await open(letter);
      await p.getByRole('link', {name:'New video', exact:true}).click();
      for (const n of ids) {
        await loc('[name=title]').fill(title(n));
        await loc('#video-form [type=submit]').click();
        await card(n).waitFor();
      }
      check((await visibleTexts(rows.locator('a'))).sort(),ids.map(title));
    }
    for (const [letter,ids] of groups) {
      await open(letter);
      await reloadVideos();
      check(await loc('h1').innerText(),studio(letter)+' videos');
      check((await visibleTexts(rows.locator('a'))).sort(),ids.map(title));
    }
  });
  await criterion('AC-02', async () => {
    await open('A');
    check(await details(1),'Pending · No deadline');
    for (const status of ['Editing','Revision','Done','Pending']) {
      await edit(1,status);
      await reloadVideos();
      check(await details(1),status+' · No deadline');
    }
  });
  await criterion('AC-03', async () => {
    await card(1).getByRole('link', {name:title(1), exact:true}).click();
    const video = p.getByRole('region', {name:'Revision notes', exact:true});
    const notes = ['Trim intro','Adjust color','Fade out'];
    for (const note of notes) {
      if (note !== notes[0]) await p.waitForTimeout(1100);
      await video.locator('textarea').fill(note);
      await video.getByRole('button',{name:'Add note for '+title(1),exact:true}).click();
      await video.locator('ol').getByText(note,{exact:true}).waitFor();
    }
    await p.reload();
    await video.waitFor();
    const history = video.locator('ol li');
    check(await history.count(),3);
    check(await visibleTexts(history.locator('p')),notes.slice().reverse());
    let previous = Infinity;
    for (const item of await history.all()) {
      check(await item.locator('p').count(),1);
      const time = item.locator('time');
      check(await time.count(),1);
      const stamp = await time.getAttribute('datetime');
      const label = await time.innerText();
      console.log(stamp,label);
      assert.equal(new Date(stamp).toISOString(),stamp);
      check(label,await time.evaluate(t=>new Date(t.dateTime).toLocaleString()));
      assert(await time.isVisible() && label.trim() && Date.parse(stamp)<previous);
      previous = Date.parse(stamp);
    }
    check(await history.locator('time').count(),3);
  });
  await criterion('AC-04', async () => {
    async function dashboard(Pending,Editing) {
      await nav('Dashboard');
      await loc('dl dd').first().waitFor();
      check(await loc('#counts > div').count(),6);
      check((await visibleTexts(loc('#counts dt'))).length,6);
      check((await visibleTexts(loc('#counts dd'))).length,6);
      const values = await loc('dl > div').evaluateAll(items=>Object.fromEntries(
        items.map(el=>[el.querySelector('dt').innerText,el.querySelector('dd').innerText])));
      check(values,{Pending,Editing,Revision:'1',Done:'1','Total videos':'4',Clients:'2'});
    }
    await open('A');
    await edit(2,'Editing');
    await open('B');
    await edit(3,'Revision');
    await edit(4,'Done');
    async function verifyStatuses(first) {
      await open('B');
      check([await details(3),await details(4)],['Revision · No deadline','Done · No deadline']);
      await open('A');
      check([await details(1),await details(2)],[first+' · No deadline','Editing · No deadline']);
    }
    await verifyStatuses('Pending');
    await dashboard('1','1');
    await open('A');
    await edit(1,'Editing');
    await verifyStatuses('Editing');
    await dashboard('0','2');
  });
  await criterion('AC-05', async () => {
    const dates = () => p.evaluate(()=> {
      const now = new Date();
      return [-1,0,1].map(offset=>{
        const d = new Date(now.getFullYear(),now.getMonth(),now.getDate()+offset,12);
        return [d.getFullYear(),d.getMonth()+1,d.getDate()].map(x=>String(x).padStart(2,'0')).join('-');
      });
    });
    const [yesterday,today,tomorrow] = await dates();
    await open('A');
    await edit(1,'Editing',tomorrow);
    await edit(2,'Editing',yesterday);
    await reloadVideos();
    check([await details(1),await details(2)],['Editing · '+tomorrow,'Editing · '+yesterday]);
    await open('B');
    await edit(4,'Done',today);
    await reloadVideos();
    check(await details(3),'Revision · No deadline');
    check(await details(4),'Done · '+today);
    await nav('Deadlines');
    await p.reload();
    await rows.first().waitFor();
    if ((await dates())[1]!==today) throw Error('Local date changed during test. Rerun.');
    check(await rows.count(),2);
    for (const [index,n,date] of [[0,2,yesterday],[1,1,tomorrow]]) {
      const row = rows.nth(index);
      check(await visibleTexts(row.locator('a')),[title(n)]);
      check(await visibleTexts(row.locator('span')),[studio('A')]);
      check(await visibleTexts(row.locator('time')),[date]);
      check(await visibleTexts(row.locator('strong')),index===0 ? ['Overdue'] : []);
      check((await row.innerText()).includes('Overdue'),index===0);
    }
  });
} catch (e) {
  console.error(current || 'Setup',e.stack);
  if (current) results[current] = fault?.kind ??
    (e.code==='ERR_ASSERTION' || /strict mode violation|locator\..*: Timeout/.test(e.message)
      ? 'FAIL' : 'BLOCKED');
  process.exitCode=1;
} finally {
  for (const resource of [context,browser]) {
    try { await resource?.close(); }
    catch (e) { console.error('Cleanup failed',e.message); process.exitCode=1; }
  }
  if (fault) process.exitCode=1;
  console.table(results);
  console.log(mode,process.exitCode ? 'INCOMPLETE OR FAILED' : '5/5 PASS');
}
