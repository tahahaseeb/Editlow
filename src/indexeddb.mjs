const STATE = 'recovery-state';
const archiveRange = () => IDBKeyRange.bound('recovery:', 'recovery;', false, true);

// Inspection must never create a database, object store or migration marker.
export function openDatabase(factory = globalThis.indexedDB, { existingOnly = false, onVersionChange } = {}) {
  return new Promise((resolve, reject) => {
    if (!factory) throw new Error('IndexedDB is unavailable. Saving is disabled.');
    const request = existingOnly ? factory.open('editlow') : factory.open('editlow', 2);
    let blocked = false;
    request.onblocked = () => {
      blocked = true;
      reject(new Error('Close other Editlow tabs and reload to open the database.'));
    };
    request.onerror = () => reject(request.error);
    request.onupgradeneeded = ({ oldVersion }) => {
      if (existingOnly || blocked) {
        request.transaction.abort();
        reject(new Error('No existing Editlow database.'));
        return;
      }
      if (oldVersion === 0) request.result.createObjectStore('documents').add('pending', 'main');
      request.result.createObjectStore('attachments');
    };
    request.onsuccess = () => {
      const db = request.result;
      if (blocked) return db.close();
      if (db.version > 2) {
        db.close();
        reject(new Error('This version of Editlow cannot inspect the stored database version.'));
        return;
      }
      db.onversionchange = () => {
        db.close();
        onVersionChange?.();
      };
      resolve({
        run: (mode, operation, archives = false, videoId) => transact(db, mode, operation, archives, videoId),
        close: () => db.close(),
      });
    };
  });
}

function transact(db, mode, operation, archives, videoId) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(videoId === undefined ? 'documents' : ['documents', 'attachments'], mode);
    const store = tx.objectStore('documents');
    const media = videoId === undefined ? null : tx.objectStore('attachments');
    let result;
    let failure;
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(failure ?? Object.assign(new Error(
      'Editlow transaction aborted. No changes saved. ' + (tx.error?.name ?? '')
    ), { name: tx.error?.name ?? 'Error' }));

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
    const attachment = media?.get(videoId);
    (attachment ?? history ?? state).onsuccess = guarded(() => {
      const change = operation(main.result, state.result, history?.result, attachment?.result);
      result = change.result;
      const writes = [];
      if (change.write) writes.push(['main', change.write]);
      if (change.archive) writes.push(['recovery:' + change.archive.id, change.archive]);
      if (change.state) writes.push([STATE, change.state]);
      for (const [key, value] of writes) {
        if (key.startsWith('recovery:')) store.add(value, key);
        else store.put(value, key);
      }
      if (media && Object.hasOwn(change, 'attachment')) {
        const value = change.attachment;
        if (value === null) media.delete(videoId);
        else media.put(value, videoId);
        const verify = media.get(videoId);
        verify.onsuccess = guarded(() => {
          const actual = verify.result;
          // Blob bytes do not serialize to JSON. Check the committed record and Blob metadata.
          if (value === null ? actual !== undefined :
            actual?.id !== value.id || actual?.name !== value.name ||
            !(actual?.blob instanceof Blob) || actual.blob.size !== value.blob.size ||
            actual.blob.type !== value.blob.type) {
            throw new Error('Saved attachment verification failed. No changes saved.');
          }
          change.verify?.();
        });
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
