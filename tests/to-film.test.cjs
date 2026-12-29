/* eslint-disable @typescript-eslint/no-require-imports -- Standalone regression harness. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loader, fixture } = require('./planning-workflow.test.cjs');

// ---------- The To film list and footage on an idea (lib/studio/vals-ideas.js) ----------
const idea = (id, status, over) => ({
  id, title: id, brand: 'Brand', brandId: 'b', type: 'Idea', stage: status === 'Archived' ? 'Approved' : status, status, by: 'Tester', byId: 'user', hook: '', body: [], tags: [], refs: [],
  findings: [], at: '2026-11-01T00:00:00Z', updatedAt: '2026-11-01T00:00:00Z', format: '', platforms: [], ice: [null, null, null], priority: 3, ownerId: 'user', owner: 'Tester', source: 'manual',
  projectId: '', converted: [], script: null, coverMode: 'hook', focal: [50, 50], highlight: '#FFE14D', hookPos: 'bottom', comments: [], hist: [], ...over,
});
const row = (id, over) => ({ id, job: 'QA-' + id, title: 'Project ' + id, g: 'prod', status: 'Scripting', channel: 'Brand', cf: {}, ideaPackage: { brand: 'Brand', hook: 'Hook ' + id, script: { beats: [{ time: '0:00', label: 'Open', text: 'Say ' + id }] } }, driveFolderId: null, ...over });
const flush = () => new Promise((ok) => setTimeout(ok, 5));
function page({ role = 'admin', perms = [], state = {}, ideas = [], rows = [] } = {}) {
  const f = fixture(role), calls = [];
  f.me.perms = new Set(perms);
  const said = (name) => (...a) => { calls.push([name, ...a]); };
  f.A = new Proxy({ ideaHistory: () => [], pickFiles: (accept, many, then) => then(['clip.mov']), toast: said('toast'), uploadFootage: said('upload'), setField: said('field'), savePrefs: said('prefs'),
    filmIdea: async (i, files, choice) => { calls.push(['film', i.id, files, choice]); return { r: { id: 'new', job: 'QA-9', title: i.title }, covers: 0 }; } }, { get: (t, k) => t[k] || (() => {}) });
  f.D.brands = [{ id: 'b', name: 'Brand', kind: 'channel' }, { id: 'o', name: 'Other', kind: 'channel' }, { id: 's', name: 'Sponsor', kind: 'sponsor', account_id: null }];
  f.D.statuses = [{ id: 'script', label: 'Scripting', stage: 'in_production', sort: 1 }, { id: 'edit', label: 'Editing', stage: 'post_production', sort: 3 }];
  f.D.types = [{ id: 'short', label: 'Shortform' }];
  Object.assign(f.D, { ideas, rows });
  Object.assign(f.s, { nav: 'ideas', iLayout: 'film' }, state);
  f.set = (patch) => Object.assign(f.s, typeof patch === 'function' ? patch(f.s) : patch);
  const { computeVals } = loader()('lib/studio/vals.js');
  return { calls, s: f.s, get ids() { return computeVals(f).ids; } };
}
const beats = { script: { beats: [{ time: '0:00', label: 'Hook', text: 'one '.repeat(150) }] } };

test('To film holds approved ideas and new projects from ideas until they have footage', () => {
  const p = page({
    ideas: [idea('ready', 'Ready', beats), idea('approved', 'Approved', beats), idea('posted', 'Approved', { converted: [{ kind: 'task' }] }), idea('linked', 'Approved', { projectId: 'x' }), idea('old', 'Archived', beats), idea('parked', 'Approved', { parkedAt: '2026-11-02T00:00:00Z' })],
    rows: [row('later', { film: 'Dec 20' }), row('soon', { film: 'Nov 20' }), row('undated'), row('shot', { driveFolderId: 'f' }), row('editing', { g: 'post' }), row('plain', { ideaPackage: null }), row('gone', { archived: true })],
  });
  const { film, quick, tb, isEmpty } = p.ids;
  assert.deepEqual(film.items.map((x) => x.key), ['soon', 'later', 'approved', 'undated']);
  assert.equal(film.on, true); assert.equal(film.count, '4'); assert.equal(quick, null); assert.equal(tb.plain, true); assert.equal(isEmpty, false);
  assert.equal(film.items[2].meta, 'Brand · About 1:00 spoken'); assert.match(film.items[0].meta, /QA-soon · Films Nov 20/);
  assert.equal(film.items[0].beats[0].text, 'Say soon'); assert.equal(film.items[0].hook, 'Hook soon');
  film.items[0].open(); assert.equal(p.s.nav, 'projects'); assert.equal(p.s.openJob, 'QA-soon');
});

test('search and brand narrow it, and an idea without a script says so', () => {
  const rows = [row('a'), row('b', { ideaPackage: { brand: 'Other', body: [] } })];
  assert.deepEqual(page({ rows, state: { iq: 'project qa-b' } }).ids.film.items.map((x) => [x.key, x.first]), [['b', 'No script yet.']]);
  assert.deepEqual(page({ rows, state: { iBrand: 'Brand' } }).ids.film.items.map((x) => x.key), ['a']);
  assert.match(page({ rows, state: { iq: 'nothing' } }).ids.film.emptyTitle, /matches/);
});

test('footage for a project on the list uploads there and moves it to Editing', () => {
  const p = page({ rows: [row('a')] });
  p.ids.film.items[0].add();
  assert.deepEqual(p.calls.map((c) => [c[0], c[1].id, c[2], c[3]]), [['upload', 'a', ['clip.mov'], 'footage'], ['field', 'a', 'status', 'Editing']]);
});

test('footage for an idea asks for the content type, then makes the project and uploads', async () => {
  const p = page({ ideas: [idea('a', 'Approved', { format: 'Short' }), idea('b', 'Inbox', { sponsorId: 's' })], state: { iLayout: 'board' } });
  const card = (id) => p.ids.board.lanes.flatMap((l) => l.cards).find((c) => c.id === id);
  const drop = (id, name) => card(id).footage.onDrop({ preventDefault() {}, stopPropagation() {}, dataTransfer: { types: ['Files'], items: [], files: [{ name, type: '' }] } });
  drop('a', 'notes.pdf'); await flush(); assert.match(p.calls.pop()[1], /Drop video files/); assert.equal(p.ids.footageSend, null);
  drop('b', 'A.MOV'); await flush(); assert.match(p.calls.pop()[1], /no sponsor account/); assert.equal(p.ids.footageSend, null);
  drop('a', 'A.MOV'); await flush();
  const send = p.ids.footageSend;
  assert.deepEqual([send.footage, send.byFormat, send.stages.map((x) => x.id), send.ideas], [1, true, ['edit'], [{ id: 'a', title: 'a' }]]);
  await send.confirm({ status: 'edit', type: '' });
  assert.equal(p.calls[0][0], 'film'); assert.equal(p.calls[0][2][0].name, 'A.MOV'); assert.match(p.calls[1][1], /Created QA-9/); assert.equal(p.s.ideaFootage, null);
});

test('footage needs project edit rights, and approval and creation rights to make the project', () => {
  const view = ['ideas:view', 'ideas:edit'], seen = (perms) => { const p = page({ role: 'manager', perms, ideas: [idea('a', 'Approved')], rows: [row('r')] }); return p.ids.film.items.map((x) => !!x.add); };
  assert.deepEqual(seen(view), [false, false]);
  assert.deepEqual(seen([...view, 'projects:edit']), [false, true]);
  assert.deepEqual(seen([...view, 'projects:edit', 'ideas:approve', 'projects:create']), [true, true]);
});

// ---------- A finished video dropped on a project (lib/studio/actions.js) ----------
function board() {
  const b = { toasts: [], imports: 0, uploads: [], release: [] };
  global.fetch = async (url) => { if (url.endsWith('/drive/final')) { b.imports += 1; await new Promise((ok) => b.release.push(ok)); } return { ok: true, json: async () => ({ name: 'Cut.mp4', selected: true }) }; };
  const mocks = { './drive-uploads': { addFootage: (o) => { b.uploads.push(o); return 0; }, isFootage: () => true } };
  const { makeActions } = loader(mocks)('lib/studio/actions.js');
  const sb = { rpc: async () => ({ data: null }) };
  b.A = makeActions({ sb, getD: () => ({ ws: { id: 'ws' }, assets: {}, rows: [] }), setD: () => {}, me: () => ({ id: 'u' }), reload: async () => {}, toast: (t) => b.toasts.push(t), fail: (e) => b.toasts.push(e.message) });
  return b;
}
const settled = { uploaded: 1, already: 0, failed: 0, folder: null, blocked: null };

test('a finished video goes to Final, then into Files, and one that lands meanwhile is imported next', async () => {
  const b = board(), r = { id: 'p', job: 'QA-1', title: 'Short' };
  await b.A.dropOnProject(r, Promise.resolve({ footage: [{ name: 'a' }, { name: 'b' }], other: [] }), true, true);
  assert.match(b.toasts.pop(), /one finished video/); assert.equal(b.uploads.length, 0);
  await b.A.dropOnProject(r, Promise.resolve({ footage: [{ name: 'a' }], other: [] }), true, true);
  assert.equal(b.uploads[0].to, 'final'); assert.match(b.uploads[0].useFiles([{ size: 2 ** 31 }]), /this video needs Google Drive/);
  const first = b.uploads[0].onSettled(settled); await flush(); assert.equal(b.imports, 1);
  await b.uploads[0].onSettled(settled); assert.equal(b.imports, 1, 'waits for the running import');
  b.release.shift()(); await first; await flush(); assert.equal(b.imports, 2);
  b.release.shift()(); await flush(); assert.equal(b.imports, 2); assert.match(b.toasts.at(-1), /chosen for Buffer/);
});

test('a finished video that did not upload is not imported', async () => {
  const b = board();
  b.A.uploadFootage({ id: 'p', job: '', title: 'Short' }, [{ name: 'a' }], 'final', true);
  await b.uploads[0].onSettled({ ...settled, uploaded: 0, failed: 1 });
  assert.equal(b.imports, 0); assert.match(b.toasts[0], /1 finished video did not upload/);
});
