// A new database starts with an explicit marker. A missing row in an existing
// store must never be mistaken for permission to re-import an old snapshot.
export function openDatabase(factory = globalThis.indexedDB) {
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
      if (blocked) return request.transaction.abort();
      request.result.createObjectStore('documents').add('pending', 'main');
    };
    request.onsuccess = () => {
      const db = request.result;
      if (blocked) return db.close();
      db.onversionchange = () => db.close();
      resolve({
        run: (mode, operation) => transact(db, mode, operation),
        close: () => db.close(),
      });
    };
  });
}

function transact(db, mode, operation) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('documents', mode);
    const store = tx.objectStore('documents');
    let result;
    let failure;
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(failure ?? new Error(
      'Editlow transaction aborted. No changes saved. ' + (tx.error?.name ?? '')
    ));

    // Keep every request in the same transaction. Awaiting unrelated promises
    // here could allow automatic commitment before verification.
    const read = store.get('main');
    read.onsuccess = () => {
      try {
        const change = operation(read.result);
        result = change.result;
        if (!change.write) return;
        const write = store.put(change.write, 'main');
        write.onsuccess = () => {
          const verify = store.get('main');
          verify.onsuccess = () => {
            const actual = verify.result;
            const expected = change.write;
            try {
              if (actual?.raw !== expected.raw || actual.legacy !== expected.legacy ||
                  actual.revision !== expected.revision) {
                throw new Error('Saved data verification failed. No changes saved.');
              }
              change.verify?.(actual);
            } catch (problem) {
              failure = problem;
              tx.abort();
            }
          };
        };
      } catch (problem) {
        failure = problem;
        tx.abort();
      }
    };
  });
}
