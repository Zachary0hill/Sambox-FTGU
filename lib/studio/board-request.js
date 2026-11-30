// An unresolved write keeps its identity when the same tab reloads. A confirmed
// write releases it so the operator can intentionally repeat the same action.
const pending = new Map();

export function runBoardRequest(workspace, actor, operation, input, write) {
  const key = 'ftgu.board-request.' + JSON.stringify([workspace, actor, operation, input]);
  let entry = pending.get(key);
  if (entry?.promise) return entry.promise;
  if (!entry) {
    let id;
    try { id = sessionStorage.getItem(key); } catch { /* Storage may be disabled. */ }
    entry = { id: id || crypto.randomUUID() };
    pending.set(key, entry);
    try { sessionStorage.setItem(key, entry.id); } catch { /* The in-memory key still works. */ }
  }
  entry.promise = Promise.resolve().then(() => write(entry.id)).then(result => {
    pending.delete(key);
    try { sessionStorage.removeItem(key); } catch { /* No persistent storage. */ }
    return result;
  }).finally(() => { delete entry.promise; });
  return entry.promise;
}
