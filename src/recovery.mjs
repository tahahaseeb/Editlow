import { openDatabase } from './indexeddb.mjs';
import { createStorage, describeDocument, STORAGE_KEY } from './storage.mjs';

const status = document.querySelector('[role="status"]');
const form = document.querySelector('form');
const copies = document.querySelector('#copies');
const history = document.querySelector('#archives');
const readLegacy = () => localStorage.getItem(STORAGE_KEY);
const readOnly = !form.hasAttribute('data-allow-continuation') || !location.pathname.endsWith('/recovery.html');
let storage;
let review;

function showCopy(container, source, label, raw, problem) {
  const section = document.createElement('section');
  const heading = document.createElement('h3');
  heading.textContent = label;
  const info = document.createElement('p');
  const description = describeDocument(raw);
  info.textContent = problem || description.message;
  section.append(heading, info);
  container.append(section);
  if (!description.valid || problem) return;

  const button = document.createElement('button');
  button.textContent = 'Export ' + label;
  button.addEventListener('click', async () => {
    try {
      // Historical copies are fixed. Live downloads must match the reviewed bytes.
      if ((source === 'current' && (await storage.inspect()).row?.raw !== raw) ||
          (source === 'legacy' && readLegacy() !== raw)) {
        status.textContent = 'Saved copy changed. Reload recovery and review it before downloading.';
        return;
      }
      const link = document.createElement('a');
      const url = URL.createObjectURL(new Blob([raw], { type: 'application/json;charset=utf-8' }));
      link.href = url;
      link.download = 'editlow-' + source + '-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json';
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      link.click();
    } catch {
      status.textContent = 'Download failed. Stay read-only and retry.';
    }
  });
  section.append(button);
}

// A blocked database open must not prevent legacy inspection or export.
let legacy;
let legacyError;
try {
  legacy = readLegacy();
} catch {
  legacyError = 'Legacy storage unavailable.';
}
showCopy(copies, 'legacy', 'Legacy localStorage', legacy, legacyError);

try {
  const database = await openDatabase(globalThis.indexedDB, { existingOnly: true });
  storage = createStorage(database, readLegacy);
  const { row, state, archives, error } = await storage.inspect();
  showCopy(copies, 'current', 'Current IndexedDB', row?.raw);
  if (state?.pending != null && state.pending !== legacy) {
    showCopy(copies, 'observed', 'Earlier conflicting copy', state.pending);
  }
  for (const entry of archives) {
    const label = entry.createdAt + ' · revision ' + entry.revision;
    showCopy(history, entry.id + '-current', 'IndexedDB ' + label, entry.current);
    showCopy(history, entry.id + '-legacy', 'Legacy ' + label, entry.legacy);
    if (entry.observed != null && entry.observed !== entry.legacy) {
      showCopy(history, entry.id + '-observed', 'Earlier conflict ' + label, entry.observed);
    }
  }
  if (!archives.length) history.textContent = 'No preserved snapshots.';
  if (error || legacyError) throw new Error(error || legacyError);
  const baseline = state === undefined ? row.legacy : state.baseline;
  if (readOnly) {
    status.textContent = 'Read-only rollback inspection. No editing or continuation is available.';
  } else if (!state?.paused && legacy === baseline) {
    status.textContent = 'No unresolved difference from the accepted legacy copy.';
  } else if (legacy !== null && !describeDocument(legacy).valid) {
    status.textContent = 'Invalid legacy document. Saving stays paused. Keep the original and seek recovery assistance.';
  } else {
    review = { row, state, legacy };
    status.textContent = 'Saving paused. Review the copies above before deciding.';
    form.hidden = false;
  }
} catch (problem) {
  status.textContent = 'Read-only inspection. ' + problem.message;
}

form.querySelector('[type="button"]').onclick = () => {
  form.hidden = true;
  status.textContent = 'No decision recorded. Both copies are unchanged.';
  status.focus();
};

form.onsubmit = async event => {
  event.preventDefault();
  if (readOnly || form.hidden || !review || !form.reportValidity()) return;
  form.hidden = true;
  status.textContent = 'Preserving copies…';
  try {
    await storage.preserve(review);
  } catch (error) {
    status.textContent = 'No decision saved. Reload and review both copies. ' + error.message;
    return;
  }
  try {
    await storage.checkSource();
    status.textContent = 'Copies preserved. Return to the updated Editlow tab. Reload this review to see the archive.';
  } catch (error) {
    status.textContent = 'Copies preserved. Editing remains paused. ' + error.message;
  }
  if (typeof BroadcastChannel === 'function') {
    const channel = new BroadcastChannel('editlow:changes');
    channel.postMessage('reviewed');
    channel.close();
  }
};
