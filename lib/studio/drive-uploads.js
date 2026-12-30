// Footage dropped on a project, sent to its Google Drive folder. One queue for the whole page: 3 clips at a time across
// every project, so progress survives closing the project or changing views, and a second drop joins the queue.
// Each clip gets an upload address from /api/integrations/drive/uploads, then goes straight from the browser to Google.
// After a lost connection Google is asked how much it has and only the rest is sent. The address is remembered in this
// browser, so dropping the same clip again after closing the tab carries on too.

export const MAX_PARALLEL = 3;
export const PIECE_BYTES = 8 * 1024 * 1024; // Google wants multiples of 256 KB.
const CLEAR_AFTER_MS = 8000;
const REMEMBER_MS = 6 * 24 * 60 * 60 * 1000; // Google keeps an upload open for a week.
const MAX_STALLS = 6;
const BLOCKING = new Set(['not_connected', 'reconnect', 'api_disabled', 'quota', 'no_access', 'choose_folder']);

const groups = new Map(); // key -> { key, projectId, to, label, items, folder, blocked, ... }
const listeners = new Set();
const EMPTY = [];
let snapshot = EMPTY;
let active = 0;
let seq = 0;
// Whether this browser can reach Google itself. Unknown until one direct send is answered. A clip whose direct sends
// fail twice without moving goes through our server; if none was ever answered, so does everything after it.
let directWorks = false;
let viaServer = false;

export const subscribeDrive = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
export const getDriveUploads = () => snapshot;
export const getServerDriveUploads = () => EMPTY;
export const driveKey = (projectId, to = 'footage') => projectId + ':' + to;
export const driveBusy = () => snapshot.some((g) => !g.done);

function view(g) {
  const items = g.items.map((i) => ({ id: i.id, name: i.file.name, size: i.file.size, status: i.status, loaded: i.status === 'done' ? i.file.size : Math.min(i.loaded, i.file.size), waiting: i.waiting, already: i.already, error: i.error }));
  const counted = items.filter((i) => i.status !== 'canceled');
  const n = (status) => counted.filter((i) => i.status === status).length;
  return {
    key: g.key, projectId: g.projectId, to: g.to, label: g.label, folder: g.folder, blocked: g.blocked, canUseFiles: !!g.useFiles,
    items, total: counted.length, saved: n('done'), failed: n('failed'), done: !n('uploading') && !n('queued'),
    waiting: counted.some((i) => i.waiting),
    loaded: counted.reduce((m, i) => m + i.loaded, 0), bytes: counted.reduce((m, i) => m + i.size, 0),
  };
}
function publish() {
  snapshot = groups.size ? [...groups.values()].map((g) => g.view) : EMPTY;
  listeners.forEach((fn) => fn());
}
function touch(g) {
  if (!groups.has(g.key)) return;
  if (!g.items.length) { groups.delete(g.key); clearTimeout(g.timer); return publish(); }
  g.view = view(g);
  clearTimeout(g.timer);
  if (g.view.done && !g.view.failed) {
    g.timer = setTimeout(() => clearDrive(g.key), CLEAR_AFTER_MS);
    g.timer?.unref?.();
  }
  publish();
}

// ---------- Reading a drop ----------
const VIDEO = /\.(mov|mp4|m4v|avi|mkv|webm|mts|m2ts|mxf|braw|r3d|crm|insv|360|hevc|3gp)$/i;
export const isFootage = (file) => (file.type || '').startsWith('video/') || VIDEO.test(file.name);

const filesIn = (entry, depth = 0) => new Promise((resolve) => {
  if (entry.name.startsWith('.') || depth > 12) return resolve([]);
  if (entry.isFile) return entry.file((f) => resolve([f]), () => resolve([]));
  const reader = entry.createReader(), found = [];
  // readEntries answers about 100 at a time; ask until it is empty.
  const next = () => reader.readEntries(async (batch) => {
    if (!batch.length) return resolve(found);
    for (const child of batch) found.push(...await filesIn(child, depth + 1));
    next();
  }, () => resolve(found));
  next();
});

// Splits a drop into footage for Drive and everything else. A dropped folder that holds video goes to Drive whole, so a
// shoot's sound and stills stay with its clips. Call it inside the drop event: the browser takes the folders back after.
export function readDrop(transfer) {
  const loose = Array.from(transfer?.files || []);
  const entries = Array.from(transfer?.items || []).filter((i) => i.kind === 'file').map((i) => i.webkitGetAsEntry?.() || null);
  const folders = entries.filter((e) => e?.isDirectory);
  const singles = folders.length ? loose.filter((_, i) => !entries[i]?.isDirectory) : loose;
  return (async () => {
    const out = { footage: singles.filter(isFootage), other: singles.filter((f) => !isFootage(f)) };
    for (const folder of folders) {
      const files = await filesIn(folder);
      (files.some(isFootage) ? out.footage : out.other).push(...files);
    }
    return out;
  })();
}

// ---------- Remembered upload addresses ----------
const PREFIX = 'drive-upload:';
const memoryKey = (item) => PREFIX + [item.group.key, item.file.name, item.file.size, item.file.lastModified || 0].join('|');
function recall(item) {
  if (item.session) return item.session;
  try {
    const kept = JSON.parse(localStorage.getItem(memoryKey(item)) || 'null');
    return kept && Date.now() - kept.at < REMEMBER_MS ? kept.url : null;
  } catch { return null; }
}
function remember(item, url) {
  item.session = url;
  try {
    for (const k of Object.keys(localStorage)) {
      if (k.startsWith(PREFIX) && !(Date.now() - JSON.parse(localStorage.getItem(k)).at < REMEMBER_MS)) localStorage.removeItem(k);
    }
    localStorage.setItem(memoryKey(item), JSON.stringify({ url, at: Date.now() }));
  } catch { /* private window or full storage: resuming still works while the tab is open */ }
}
function forget(item) {
  item.session = null;
  try { localStorage.removeItem(memoryKey(item)); } catch { /* as above */ }
}

// ---------- Sending ----------
class SendError extends Error {
  constructor(message, { code = '', again = false, blocks = false } = {}) { super(message); Object.assign(this, { code, again, blocks }); }
}
const LOST = 'The connection was lost.';
const stopped = (item) => item.status !== 'uploading';

async function api(item, path, init) {
  const abort = new AbortController();
  item.abort = () => abort.abort();
  let res;
  try { res = await fetch('/api/integrations/drive/' + path, { ...init, signal: abort.signal }); } catch { throw new SendError(LOST, { again: true }); }
  const body = await res.json().catch(() => null);
  if (res.ok && body) return body;
  const code = body?.code || '';
  throw new SendError(body?.error || 'The upload could not finish (HTTP ' + res.status + ').', {
    code, again: !BLOCKING.has(code) && (res.status >= 500 || res.status === 429), blocks: BLOCKING.has(code) || (!code && [401, 403, 404].includes(res.status)),
  });
}
const openUpload = (item) => api(item, 'uploads', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ project: item.group.projectId, to: item.group.to, name: item.file.name, size: item.file.size, mimeType: item.file.type || undefined }),
});
const sendPiece = (item, url, range, body) => api(item, 'chunk', {
  method: 'PUT', headers: { 'x-project': item.group.projectId, 'x-upload-session': url, 'x-upload-range': range }, body,
});

function progress(item, loaded) {
  if (stopped(item)) return;
  item.loaded = loaded; item.waiting = false;
  touch(item.group);
}

// The rest of the file in one request, straight to Google.
function sendDirect(item, url, from) {
  const { file } = item;
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    if (from) xhr.setRequestHeader('Content-Range', 'bytes ' + from + '-' + (file.size - 1) + '/' + file.size);
    xhr.upload.onprogress = (e) => progress(item, from + e.loaded);
    xhr.onload = () => {
      if (xhr.status) directWorks = true;
      if (xhr.status === 200 || xhr.status === 201) return resolve();
      if (/storageQuotaExceeded/.test(xhr.responseText || '')) return reject(new SendError('The connected Google Drive is full. Free up space there, then retry.', { code: 'quota', blocks: true }));
      if (!xhr.status || xhr.status === 308 || xhr.status === 429 || xhr.status >= 500) return reject(new SendError('Google Drive is busy.', { again: true }));
      return reject(new SendError('This upload expired.', { code: 'expired' }));
    };
    xhr.onerror = () => reject(new SendError(LOST, { again: true, code: 'direct' }));
    xhr.onabort = () => reject(new SendError('Canceled.'));
    item.abort = () => xhr.abort();
    xhr.send(from ? file.slice(from) : file);
  });
}
async function sendThroughServer(item, url, from) {
  const { file } = item;
  let at = from;
  for (;;) {
    const end = Math.min(at + PIECE_BYTES, file.size);
    const got = await sendPiece(item, url, 'bytes ' + at + '-' + (end - 1) + '/' + file.size, file.slice(at, end));
    if (got.done) return;
    if (stopped(item)) throw new SendError('Canceled.');
    if (got.received <= at) throw new SendError('Google Drive is busy.', { again: true });
    at = got.received;
    progress(item, at);
  }
}

const offline = () => typeof navigator !== 'undefined' && navigator.onLine === false;
export const timing = { pause: (stalls) => Math.min(30000, 1000 * 2 ** Math.max(0, stalls - 1)) };
// Waits before trying again: until the browser is back online, or a little longer each time.
const pause = (item, stalls) => new Promise((resolve) => {
  const back = () => { clearTimeout(timer); if (typeof window !== 'undefined') window.removeEventListener?.('online', back); resolve(); };
  const timer = setTimeout(back, timing.pause(stalls));
  if (typeof window !== 'undefined') window.addEventListener?.('online', back);
  item.abort = back;
});

async function send(item) {
  const { file, group } = item;
  let url = recall(item);
  let resuming = !!url, stalls = 0, restarts = 0, known = -1;
  for (;;) {
    if (stopped(item)) return;
    try {
      let from = 0;
      if (!url) {
        const opened = await openUpload(item);
        if (stopped(item)) return;
        const first = !group.folder;
        group.folder = opened.folder;
        if (first) group.onFolder?.(opened.folder);
        if (!opened.sessionUrl) { item.already = true; return; }
        url = opened.sessionUrl; resuming = false;
        remember(item, url);
      } else if (resuming) {
        const got = await sendPiece(item, url, 'bytes */' + file.size, null);
        if (stopped(item)) return;
        if (got.done) return forget(item);
        from = got.received;
        if (from > known) { if (known >= 0) { stalls = 0; item.misses = 0; } known = from; }
        progress(item, from);
      }
      await (viaServer || item.viaServer ? sendThroughServer : sendDirect)(item, url, from);
      return forget(item);
    } catch (e) {
      if (stopped(item)) return;
      if (e.code === 'expired' && restarts++ < 2) { forget(item); url = null; item.loaded = 0; continue; }
      if (!e.again) throw e;
      if (!offline()) {
        if (e.code === 'direct' && (item.misses += 1) >= 2) { item.viaServer = true; if (!directWorks) viaServer = true; }
        if (++stalls > MAX_STALLS) throw new SendError(LOST + ' Retry carries on where it stopped.');
      }
      item.waiting = true; touch(group);
      await pause(item, stalls);
      resuming = !!url;
    }
  }
}

// ---------- Queue ----------
function pump() {
  while (active < MAX_PARALLEL) {
    let next = null;
    for (const g of groups.values()) for (const i of g.items) if (i.status === 'queued' && (!next || i.seq < next.seq)) next = i;
    if (!next) return;
    run(next);
  }
}
async function run(item) {
  const g = item.group;
  active += 1;
  Object.assign(item, { status: 'uploading', error: '', waiting: false });
  touch(g);
  try {
    await send(item);
    if (!stopped(item)) Object.assign(item, { status: 'done', loaded: item.file.size });
  } catch (e) {
    if (!stopped(item)) {
      Object.assign(item, { status: 'failed', error: e.message });
      if (e.blocks) {
        // Drive itself is unusable for this project: stop the rest with the same reason instead of failing one by one.
        g.blocked = { message: e.message, code: e.code };
        for (const other of g.items) if (other.status === 'queued') Object.assign(other, { status: 'failed', error: e.message });
      }
    }
  } finally {
    Object.assign(item, { abort: null, waiting: false });
    active -= 1;
    touch(g); settle(g); pump();
  }
}
// Reports once everything a project had queued is finished, counting only what is new since the last report.
function settle(g) {
  if (g.items.some((i) => i.status === 'queued' || i.status === 'uploading')) return;
  const fresh = g.items.filter((i) => !i.reported && (i.status === 'done' || i.status === 'failed'));
  if (!fresh.length) return;
  fresh.forEach((i) => { i.reported = true; });
  g.onSettled?.({
    uploaded: fresh.filter((i) => i.status === 'done' && !i.already).length, already: fresh.filter((i) => i.already).length,
    failed: fresh.filter((i) => i.status === 'failed').length, folder: g.folder, blocked: g.blocked,
  });
}

// Queues clips for a project. `useFiles(files)` saves them to app storage instead when Drive cannot be used, or
// returns why it cannot. Returns how many were already in this queue.
export function addFootage({ projectId, to = 'footage', label = '', files, onFolder, onSettled, useFiles }) {
  const key = driveKey(projectId, to);
  const g = groups.get(key) || { key, projectId, to, items: [], folder: null, blocked: null, timer: null };
  Object.assign(g, { label, onFolder, onSettled, useFiles, blocked: null });
  groups.set(key, g);
  const id = (f) => [f.name, f.size, f.lastModified || 0].join('|');
  // Clips that failed or were canceled make way for the new drop.
  const again = new Set(files.map(id));
  g.items = g.items.filter((i) => !((i.status === 'failed' || i.status === 'canceled') && again.has(id(i.file))));
  const have = new Set(g.items.map((i) => id(i.file)));
  let repeats = 0;
  for (const file of files) {
    if (have.has(id(file))) { repeats += 1; continue; }
    have.add(id(file));
    seq += 1;
    g.items.push({ id: String(seq), seq, group: g, file, status: 'queued', loaded: 0, waiting: false, already: false, reported: false, error: '', session: null, abort: null, misses: 0, viaServer: false });
  }
  touch(g); pump();
  return repeats;
}
const pick = (key, itemId) => (groups.get(key)?.items || []).filter((i) => !itemId || i.id === itemId);

export function cancelDrive(key, itemId) {
  const g = groups.get(key);
  if (!g) return;
  for (const i of pick(key, itemId)) {
    if (i.status !== 'queued' && i.status !== 'uploading') continue;
    const abort = i.abort;
    i.status = 'canceled'; i.abort = null;
    forget(i); abort?.();
  }
  touch(g); settle(g); pump();
}
export function retryDrive(key, itemId) {
  const g = groups.get(key);
  if (!g) return;
  g.blocked = null;
  for (const i of pick(key, itemId)) {
    if (i.status === 'failed') Object.assign(i, { status: 'queued', seq: (seq += 1), error: '', reported: false });
  }
  touch(g); pump();
}
// Takes finished clips off the list; anything still going stays.
export function clearDrive(key) {
  const g = groups.get(key);
  if (!g) return;
  g.items = g.items.filter((i) => i.status === 'queued' || i.status === 'uploading');
  g.blocked = null;
  touch(g);
}
// Saves the clips Drive could not take to the project's Files.
export function saveToFilesInstead(key) {
  const g = groups.get(key);
  if (!g?.useFiles) return;
  const refused = g.useFiles(g.items.filter((i) => i.status === 'failed').map((i) => i.file));
  if (!refused) return clearDrive(key);
  g.useFiles = null; g.blocked = { ...g.blocked, message: refused };
  touch(g);
}
