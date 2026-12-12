import assert from 'node:assert/strict';

// Model transaction ordering and failures in Node. Native scheduling, rollback
// and persistence are checked separately in Chromium.
export function memoryStorage() {
  let pending = Promise.resolve();
  let row = 'pending';
  return {
    getItem: () => row?.raw ?? null,
    setItem(key, raw) {
      assert.equal(key, 'editlow');
      row = raw === null ? undefined : { raw, revision: 0, legacy: null };
    },
    run(mode, operation) {
      const result = pending.then(() => {
        let raw;
        try {
          raw = this.getItem('editlow');
        } catch {
          throw new Error('could not read');
        }
        const change = operation(row?.raw ? { ...row, raw } : row);
        if (change.write) {
          assert.equal(mode, 'readwrite');
          change.verify?.(change.write);
          try {
            this.setItem('editlow', change.write.raw);
          } catch {
            throw new Error('could not save');
          }
          row = change.write;
        }
        return change.result;
      });
      pending = result.catch(() => {});
      return result;
    },
  };
}
