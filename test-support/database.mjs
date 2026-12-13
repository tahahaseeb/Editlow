import assert from 'node:assert/strict';

// Model transaction ordering and failures in Node. Native scheduling, rollback
// and persistence are checked separately in Chromium.
export function memoryStorage() {
  let pending = Promise.resolve();
  let row = 'pending';
  let state;
  const archives = new Map();
  return {
    beforeCommit() {},
    getItem: () => row?.raw ?? null,
    setItem(key, raw) {
      assert.equal(key, 'editlow');
      row = raw === null ? undefined : { raw, revision: 0, legacy: null };
    },
    run(mode, operation, history = false) {
      const result = pending.then(() => {
        let raw;
        try {
          raw = this.getItem('editlow');
        } catch {
          throw new Error('could not read');
        }
        const change = operation(row?.raw ? { ...row, raw } : row, state,
          history ? [...archives.values()] : undefined);
        if (change.state) {
          assert.equal(mode, 'readwrite');
          if (change.archive) assert.ok(!archives.has(change.archive.id));
          change.verify?.(change.state);
          this.beforeCommit(change);
          if (change.archive) archives.set(change.archive.id, change.archive);
          state = change.state;
        }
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
