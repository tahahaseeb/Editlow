import assert from 'node:assert/strict';
import test from 'node:test';
import { setupViewRefresh } from '../src/view-refresh.mjs';

function fixture(time) {
  const clock = { time, queued: [] };
  const pending = new Map();
  const document = Object.assign(new EventTarget(), { hidden: false });
  let refreshes = 0;
  let nextId = 0;
  const view = Object.assign(new EventTarget(), {
    document,
    Date: class extends Date {
      constructor() {
        super(clock.queued.shift() ?? clock.time);
      }
    },
    setTimeout(callback, delay) {
      const id = ++nextId;
      pending.set(id, { callback, delay });
      return id;
    },
    clearTimeout(id) {
      pending.delete(id);
    },
  });

  setupViewRefresh(() => { refreshes++; }, true, view);

  return {
    clock,
    view,
    get refreshes() { return refreshes; },
    get delays() { return [...pending.values()].map(timer => timer.delay); },
    tick() {
      assert.equal(pending.size, 1);
      const [id, timer] = pending.entries().next().value;
      pending.delete(id);
      timer.callback();
    },
    setHidden(hidden) {
      document.hidden = hidden;
      document.dispatchEvent(new Event('visibilitychange'));
    },
  };
}

test('a callback immediately before midnight cannot rearm against the next date', () => {
  const midnight = new Date(2028, 0, 1).getTime();
  const browser = fixture(midnight - 2);
  assert.deepEqual(browser.delays, [2]);

  // A second read in the same callback would observe the next calendar day.
  browser.clock.queued.push(midnight - 1, midnight);
  browser.tick();
  assert.equal(browser.refreshes, 0);
  assert.deepEqual(browser.clock.queued, [midnight]);
  assert.deepEqual(browser.delays, [1]);

  browser.clock.time = midnight;
  browser.tick();
  assert.equal(browser.refreshes, 1);
  assert.deepEqual(browser.delays, [60_000]);
});

test('a visible deadline view refreshes when the time zone changes its date', t => {
  const previousZone = process.env.TZ;
  t.after(() => {
    if (previousZone === undefined) delete process.env.TZ;
    else process.env.TZ = previousZone;
  });
  process.env.TZ = 'Etc/UTC';
  const browser = fixture(Date.UTC(2028, 0, 1, 2));
  assert.deepEqual(browser.delays, [60_000]);

  process.env.TZ = 'America/New_York';
  browser.tick();
  assert.equal(browser.refreshes, 1);
  assert.deepEqual(browser.delays, [60_000]);
  browser.tick();
  assert.equal(browser.refreshes, 1);
});

test('a delayed visibility resume refreshes immediately and keeps one timer', () => {
  const browser = fixture(new Date(2027, 11, 31, 23, 59).getTime());
  browser.setHidden(true);
  assert.deepEqual(browser.delays, []);
  assert.equal(browser.refreshes, 0);

  browser.clock.time = new Date(2028, 0, 2, 8).getTime();
  browser.setHidden(false);
  assert.equal(browser.refreshes, 1);
  assert.deepEqual(browser.delays, [60_000]);
  browser.view.dispatchEvent(new Event('focus'));
  assert.deepEqual(browser.delays, [60_000]);

  browser.view.dispatchEvent(new Event('pagehide'));
  assert.deepEqual(browser.delays, []);
  const restored = Object.assign(new Event('pageshow'), { persisted: true });
  browser.view.dispatchEvent(restored);
  assert.equal(browser.refreshes, 3);
  assert.deepEqual(browser.delays, [60_000]);
});
