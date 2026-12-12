const STATE = 'recovery-state';
const archiveRange = () => IDBKeyRange.bound('recovery:', 'recovery;', false, true);

// Inspection must never create a database, object store or migration marker.
export function openDatabase(factory = globalThis.indexedDB, { existingOnly = false } = {}) {
  return new Promise((resolve, reject) => {
    if (!factory) throw new Error('IndexedDB is unavailable. Saving is disabled.');
    const request = factory.open('editlow', 1);
    let blocked = false;
    request.onblocked = () => {
      blocked = true;
      reject(new Error('Close other Editlow tabs and reload to open the database.'));
    };
    request.onerror = () => reject(request.error);
    request.onupgradeneeded = () => {
      if (existingOnly || blocked) {
        request.transaction.abort();
        reject(new Error('No existing Editlow database.'));
        return;
      }
      request.result.createObjectStore('documents').add('pending', 'main');
    };
    request.onsuccess = () => {
      const db = request.result;
      if (blocked) return db.close();
      db.onversionchange = () => db.close();
      resolve({
        run: (mode, operation, archives = false) => transact(db, mode, operation, archives),
        close: () => db.close(),
      });
    };
  });
}

function transact(db, mode, operation, archives) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('documents', mode);
    const store = tx.objectStore('documents');
    let result;
    let failure;
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(failure ?? new Error(
      'Editlow transaction aborted. No changes saved. ' + (tx.error?.name ?? '')
    ));

    // Run callbacks synchronously while the transaction is active. A failed
    // request aborts by default. Explicitly abort on validation exceptions too.
    function guarded(callback) {
      return () => {
        try {
          callback();
        } catch (problem) {
          failure = problem;
          tx.abort();
        }
      };
    }

    const main = store.get('main');
    const state = store.get(STATE);
    const history = archives ? store.getAll(archiveRange()) : null;
    (history ?? state).onsuccess = guarded(() => {
      const change = operation(main.result, state.result, history?.result);
      result = change.result;
      const writes = [];
      if (change.write) writes.push(['main', change.write]);
      if (change.archive) writes.push(['recovery:' + change.archive.id, change.archive]);
      if (change.state) writes.push([STATE, change.state]);
      for (const [key, value] of writes) {
        if (key.startsWith('recovery:')) store.add(value, key);
        else store.put(value, key);
      }
      // Verify every changed key before allowing the whole transaction to commit.
      for (const [key, value] of writes) {
        const verify = store.get(key);
        verify.onsuccess = guarded(() => {
          if (JSON.stringify(verify.result) !== JSON.stringify(value)) {
            throw new Error('Saved data verification failed. No changes saved.');
          }
          if (key === 'main' || key === STATE) change.verify?.(verify.result);
        });
      }
    });
  });
}
