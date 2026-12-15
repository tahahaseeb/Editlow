import { calendarDate as localDate } from './model.mjs';

export { localDate };

export function setupViewRefresh(refresh, watchMidnight, view = globalThis) {
  const { document } = view;
  let timer;
  let active = true;

  function scheduleMidnight(now) {
    view.clearTimeout(timer);
    if (!watchMidnight || !active || document.hidden) return;
    now ??= new view.Date();
    const day = localDate(now);
    const midnight = new Date(now);
    midnight.setHours(24, 0, 0, 0);
    // Check periodically for a clock or time-zone change while still waking at midnight.
    timer = view.setTimeout(() => {
      if (!active || document.hidden) return;
      const sample = new view.Date();
      if (localDate(sample) !== day) refresh();
      scheduleMidnight(sample);
    }, Math.min(midnight - now, 60_000));
  }

  function resume() {
    scheduleMidnight();
    if (active && !document.hidden) refresh();
  }

  view.addEventListener('pageshow', event => {
    active = true;
    if (event.persisted) resume();
  });
  view.addEventListener('pagehide', () => {
    active = false;
    view.clearTimeout(timer);
  });
  document.addEventListener('visibilitychange', resume);
  view.addEventListener('focus', resume);
  scheduleMidnight();
}
