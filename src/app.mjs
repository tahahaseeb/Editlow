import { createStorage } from './storage.mjs';

const storageStatus = document.querySelector('[data-storage-status]');
const storageError = document.querySelector('[data-storage-error]');
const emptyState = document.querySelector('[data-empty]');
const readyState = document.querySelector('[data-ready]');

storageStatus.hidden = true;

try {
  const browserStorage = createStorage({
    getItem: (key) => window.localStorage.getItem(key),
    setItem: (key, value) => window.localStorage.setItem(key, value),
  });
  const data = browserStorage.load({ initialize: true });
  const isEmpty = data[emptyState.dataset.empty].length === 0;
  emptyState.hidden = !isEmpty;
  readyState.hidden = isEmpty;
} catch (error) {
  storageError.textContent = error.message;
}
