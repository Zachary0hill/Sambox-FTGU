/* eslint-disable @typescript-eslint/no-require-imports -- Standalone regression harness. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loader } = require('./planning-workflow.test.cjs');

// A browser with a stand-in for our routes and for Google. `direct(call)` decides what each send to Google does.
function browser({ direct = () => 200, routes = {}, store = {} } = {}) {
  const b = { opened: [], sends: [], asked: [], pieces: [], now: 0, most: 0, store, received: 0 };
  global.localStorage = new Proxy(store, { get: (t, k) => (k === 'getItem' ? (x) => t[x] ?? null : k === 'setItem' ? (x, v) => { t[x] = v; } : k === 'removeItem' ? (x) => { delete t[x]; } : t[k]) });
  global.fetch = async (url, init) => {
    const reply = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
    if (url.endsWith('/uploads')) {
      const body = JSON.parse(init.body); b.opened.push(body);
      const custom = routes.open?.(body, b.opened.length); if (custom instanceof Error) throw custom; if (custom) return reply(custom.body, custom.status);
      return reply({ sessionUrl: 'session-' + b.opened.length, folder: { id: 'folder', url: 'https://drive.google.com/drive/folders/folder' } });
    }
    const range = init.headers['x-upload-range'];
    if (range.startsWith('bytes */')) { b.asked.push(init.headers['x-upload-session']); const custom = routes.status?.(b.asked.length); if (custom) return reply(custom.body, custom.status); return reply({ done: false, received: b.received }); }
    const refused = routes.piece?.(); if (refused) return reply(refused.body, refused.status);
    const [, from, to, size] = /bytes (\d+)-(\d+)\/(\d+)/.exec(range).map(Number); b.pieces.push([from, to, init.body.size]);
    return reply(to + 1 === size ? { done: true } : { done: false, received: to + 1 });
  };
  global.XMLHttpRequest = class {
    constructor() { this.upload = {}; this.headers = {}; }
    open(method, url) { this.url = url; }
    setRequestHeader(k, v) { this.headers[k] = v; }
    abort() { this.dead = true; this.onabort(); }
    send(body) {
      b.now += 1; b.most = Math.max(b.most, b.now);
      const call = { url: this.url, range: this.headers['Content-Range'] || null, bytes: body.size, n: b.sends.length + 1 }; b.sends.push(call);
      setTimeout(() => {
        b.now -= 1; if (this.dead) return;
        const got = direct(call);
        if (got === 'hang') return;
        this.upload.onprogress({ loaded: Math.floor(body.size / 2) });
        if (!got) { this.status = 0; return this.onerror(); }
        this.status = got; this.responseText = ''; this.onload();
      }, 2);
    }
  };
  b.lib = loader()('lib/studio/drive-uploads.js'); b.lib.timing.pause = () => 1;
  b.drop = (files, over = {}) => new Promise((resolve) => { b.repeats = b.lib.addFootage({ projectId: 'p', label: 'QA-1', files, onSettled: resolve, ...over }); });
  b.group = () => b.lib.getDriveUploads()[0];
  return b;
}
const clip = (name, size = 1000) => Object.assign(new Blob(['x'.repeat(size)], { type: 'video/quicktime' }), { name, lastModified: 1 });
const until = async (ok) => { for (let i = 0; i < 500 && !ok(); i += 1) await new Promise((r) => setTimeout(r, 2)); assert.ok(ok(), 'timed out'); };

test('ten clips go straight to Google three at a time and report once', async () => {
  const b = browser(); let folders = 0;
  const done = await b.drop(Array.from({ length: 10 }, (_, i) => clip('IMG_' + i + '.MOV')), { onFolder: () => { folders += 1; } });
  assert.deepEqual([done.uploaded, done.already, done.failed], [10, 0, 0]); assert.equal(b.most, 3); assert.equal(b.pieces.length, 0);
  assert.equal(folders, 1); assert.equal(b.group().loaded, 10000); assert.deepEqual(Object.keys(b.store), [], 'finished uploads are forgotten');
});

test('a second drop joins the queue, and the same clip is not queued twice', async () => {
  const b = browser(); const first = b.drop([clip('A.MOV')]);
  b.lib.addFootage({ projectId: 'p', label: 'QA-1', files: [clip('A.MOV'), clip('B.MOV')], onSettled: () => {} });
  await until(() => b.group()?.done); assert.deepEqual(b.opened.map((o) => o.name), ['A.MOV', 'B.MOV']); void first;
});

test('a lost connection carries on from what Google already has', async () => {
  const b = browser({ direct: (c) => (c.n === 1 ? 0 : 200) }); b.received = 600;
  const done = await b.drop([clip('A.MOV')]);
  assert.equal(done.uploaded, 1); assert.equal(b.opened.length, 1, 'the same upload is used');
  assert.deepEqual(b.sends.map((s) => [s.url, s.range, s.bytes]), [['session-1', null, 1000], ['session-1', 'bytes 600-999/1000', 400]]);
});

test('a finished upload whose answer was lost is not sent again', async () => {
  const b = browser({ direct: () => 0, routes: { status: () => ({ body: { done: true } }) } });
  assert.equal((await b.drop([clip('A.MOV')])).uploaded, 1); assert.equal(b.sends.length, 1);
});

test('giving up keeps the upload, so Retry and a drop after closing the tab both resume it', async () => {
  const store = {}, copy = {}; let up = false;
  const b = browser({ direct: (c) => (c.n === 1 || up ? 200 : 0), store, routes: { piece: () => (up ? null : { status: 502, body: { error: 'busy', code: 'busy' } }) } }); b.received = 300;
  await b.drop([clip('Warm.MOV')]);
  const lost = await b.drop([clip('A.MOV')]); assert.equal(lost.failed, 1); assert.match(b.group().items.find((i) => i.status === 'failed').error, /Retry carries on/);
  assert.equal(Object.keys(store).length, 1); Object.assign(copy, store);
  up = true; b.lib.retryDrive('p:footage'); await until(() => b.group()?.done && !b.group().failed);
  assert.equal(b.opened.length, 2); assert.deepEqual(b.pieces, [[300, 999, 700]]); assert.equal(Object.keys(store).length, 0);
  const later = browser({ store: copy }); later.received = 700;
  assert.equal((await later.drop([clip('A.MOV')])).uploaded, 1); assert.equal(later.opened.length, 0); assert.deepEqual(later.sends.map((s) => s.range), ['bytes 700-999/1000']);
});

test('an expired upload starts again once', async () => {
  const b = browser({ direct: (c) => (c.n === 1 ? 404 : 200) });
  assert.equal((await b.drop([clip('A.MOV')])).uploaded, 1); assert.equal(b.opened.length, 2); assert.equal(b.sends[1].range, null);
});

test('a browser that cannot reach Google sends 8 MB pieces through the server', async () => {
  const b = browser({ direct: () => 0 }); const size = 20 * 1024 * 1024;
  assert.equal((await b.drop([clip('A.MOV', size)])).uploaded, 1);
  assert.equal(b.sends.length, 2); assert.deepEqual(b.pieces.map((p) => p[2]), [8388608, 8388608, 4194304]);
});

test('a clip whose resumed sends are blocked goes through the server, others stay direct', async () => {
  const b = browser({ direct: (c) => (c.url === 'session-2' ? 0 : 200) }); b.received = 400;
  await b.drop([clip('A.MOV')]); await b.drop([clip('B.MOV')]); assert.deepEqual(b.pieces, [[400, 999, 600]]);
  await b.drop([clip('C.MOV')]); assert.equal(b.pieces.length, 1); assert.equal(b.group().saved, 3);
});

test('when Drive is not connected the whole drop stops and can go to Files instead', async () => {
  const b = browser({ routes: { open: () => ({ status: 409, body: { error: 'Google Drive is not connected yet.', code: 'not_connected' } }) } }); const saved = []; let over = 'Too big for Files.';
  const files = Array.from({ length: 6 }, (_, i) => clip(i + '.MOV'));
  const done = await b.drop(files, { useFiles: (list) => { saved.push(...list); return over; } });
  assert.equal(done.blocked.code, 'not_connected'); assert.equal(done.failed, 6); assert.ok(b.opened.length <= 3); assert.ok(b.group().canUseFiles);
  b.lib.saveToFilesInstead('p:footage'); assert.equal(b.group().blocked.message, over, 'says why Files cannot take them'); assert.equal(b.group().canUseFiles, false); assert.equal(b.group().failed, 6);
  over = ''; await b.drop(files, { useFiles: () => over }); b.lib.saveToFilesInstead('p:footage'); assert.equal(b.lib.getDriveUploads().length, 0); assert.equal(saved.length, 6);
});

test('a problem with the project’s own folder is said once, not on every clip', async () => {
  const b = browser({ routes: { open: () => ({ status: 409, body: { error: '2 Google Drive folders have JXS-1 in their name.', code: 'choose_folder' } }) } });
  const done = await b.drop(Array.from({ length: 6 }, (_, i) => clip(i + '.MOV')));
  assert.equal(done.blocked.code, 'choose_folder'); assert.equal(done.failed, 6); assert.ok(b.opened.length <= 3);
});

test('clips already in Drive are counted apart, and canceling stops the rest', async () => {
  const b = browser({ direct: () => 'hang', routes: { open: (o) => (o.name === 'Old.MOV' ? { body: { sessionUrl: null, folder: { id: 'f', url: 'u' } } } : null) } });
  const old = await b.drop([clip('Old.MOV')]); assert.deepEqual([old.uploaded, old.already], [0, 1]);
  b.lib.addFootage({ projectId: 'p', label: '', files: [1, 2, 3, 4, 5].map((n) => clip(n + '.MOV')), onSettled: () => assert.fail('nothing finished') });
  await until(() => b.sends.length === 3); assert.ok(b.lib.driveBusy());
  b.lib.cancelDrive('p:footage'); await until(() => !b.lib.driveBusy()); assert.equal(b.sends.length, 3); assert.deepEqual(Object.keys(b.store), []);
});

test('a drop splits footage from other files and opens folders', async () => {
  const { lib } = browser(); const file = (name, type = '') => ({ name, type });
  const leaf = (f) => ({ name: f.name, isFile: true, isDirectory: false, file: (ok) => ok(f) });
  const dir = (name, children) => ({ name, isFile: false, isDirectory: true, createReader: () => { let left = [children.slice(0, 1), children.slice(1), []]; return { readEntries: (ok) => ok(left.shift()) }; } });
  const item = (entry) => ({ kind: 'file', webkitGetAsEntry: () => entry });
  const shoot = dir('Shoot', [leaf(file('A.braw')), leaf(file('.DS_Store')), dir('Audio', [leaf(file('mic.wav', 'audio/wav'))])]);
  const docs = dir('Docs', [leaf(file('brief.pdf', 'application/pdf'))]);
  const mov = file('B.mov', 'video/quicktime'), png = file('C.png', 'image/png');
  const got = await lib.readDrop({ files: [mov, file('Shoot'), png, file('Docs')], items: [item(leaf(mov)), item(shoot), item(leaf(png)), item(docs)] });
  assert.deepEqual([got.footage.map((f) => f.name), got.other.map((f) => f.name)], [['B.mov', 'A.braw', 'mic.wav'], ['C.png', 'brief.pdf']]);
  assert.deepEqual((await lib.readDrop({ files: [png] })).other, [png]);
});
