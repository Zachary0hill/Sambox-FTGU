/* eslint-disable @typescript-eslint/no-require-imports -- Standalone regression harness. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loader, fixture } = require('./planning-workflow.test.cjs');
const load = loader();
const compute = load('lib/studio/vals.js').computeVals;
const { planBulkEdit, bulkEditPatch } = load('lib/studio/bulk-edit.js');

const row = (id, more) => ({ id, job: 'QA-' + id, title: 'Project ' + id, status: 'Scripting', statusId: 'status', g: 'prod', iso: {}, cf: {}, sponsorships: [], editStatus: '', ...more });
const board = () => {
  const f = fixture('manager');
  f.me.perms.add('edits:edit');
  f.D.statuses.push({ id: 'scheduled', label: 'Scheduled', stage: 'publishing', color_token: 'blue', sort: 2 });
  f.D.directory = [{ id: 'ed', name: 'Ana', full_name: 'Ana Ruiz', role: 'editor', status: 'active' }, { id: 'gone', name: 'Old', role: 'editor', status: 'suspended' }];
  f.D.rows = [row('1'), row('2', { editor: 'Bo', editorId: 'bo', editStatus: 'Approved' }), row('3', { status: 'Scheduled', statusId: 'scheduled', g: 'pub' })];
  f.s.picked = { 1: true, 2: true, 3: true };
  f.set = patch => Object.assign(f.s, typeof patch === 'function' ? patch(f.s) : patch);
  f.toasts = [];
  f.calls = [];
  f.A = new Proxy({ toast: t => f.toasts.push(t), bulkEditProjects: async (...a) => { f.calls.push(a); return f.ok !== false; } }, { get: (t, k) => t[k] || (() => {}) });
  return f;
};
const choose = (f, key, label) => compute(f).dd[key].items.find(i => i.label === label).pick();

test('a plan counts what changes, what matches and what is replaced', () => {
  const rows = board().D.rows;
  const p = planBulkEdit(rows, { field: 'editor', value: 'ed', label: 'Ana Ruiz' });
  assert.equal(p.question, 'Assign Ana Ruiz to 3 projects?');
  assert.match(p.note, /Replaces the current editor on 1\./);
  assert.match(p.note, /1 is already approved/);
  const s = planBulkEdit(rows, { field: 'status', value: 'scheduled', label: 'Scheduled' });
  assert.deepEqual(s.go.map(r => r.id), ['1', '2']);
  assert.match(s.note, /1 already matches\./);
  assert.equal(planBulkEdit([rows[2]], { field: 'status', value: 'scheduled', label: 'Scheduled' }).refuse, 'Nothing to change. The project already matches.');
  const day = planBulkEdit([row('a', { iso: { editDue: '2027-01-01' } }), row('b')], { field: 'edit_due', value: '2027-01-05' });
  assert.equal(day.question, 'Set the edit deadline to Jan 5, 2027 on 2 projects?');
  assert.match(day.note, /Replaces a different deadline on 1\./);
  assert.match(planBulkEdit(Array.from({ length: 101 }, (_, i) => row('x' + i)), { field: 'editor', value: 'ed', label: 'Ana' }).refuse, /up to 100/);
});

test('projects waiting on a sponsor are left out only when approval is required', () => {
  const rows = [row('1', { sponsorships: [{ approval: 'Pending' }] }), row('2', { sponsorships: [{ approval: 'Approved' }] })];
  const edit = { field: 'status', value: 'scheduled', label: 'Scheduled' };
  assert.equal(planBulkEdit(rows, edit).go.length, 2);
  const p = planBulkEdit(rows, edit, { needsApproval: true });
  assert.deepEqual(p.go.map(r => r.id), ['2']);
  assert.match(p.note, /Skips 1 waiting on sponsor approval \(Project 1\)\./);
  assert.match(planBulkEdit([rows[0]], edit, { needsApproval: true }).refuse, /^Nothing moved/);
});

test('the board shows the same result a single edit would', () => {
  assert.equal(bulkEditPatch(row('1'), { field: 'editor', value: 'ed', short: 'Ana' }).editStatus, 'Assigned');
  assert.equal(bulkEditPatch(row('1', { editStatus: 'Editing' }), { field: 'editor', value: 'ed', short: 'Ana' }).editStatus, 'Editing');
  assert.equal(bulkEditPatch(row('1', { editStatus: 'Assigned' }), { field: 'editor', value: '' }).editStatus, '');
  assert.deepEqual(bulkEditPatch(row('1', { iso: { film: 'f' } }), { field: 'edit_due', value: '2027-01-05' }), { editDue: 'Jan 5', iso: { film: 'f', editDue: '2027-01-05' } });
});

test('nothing is saved until the question is confirmed, and the selection stays', async () => {
  const f = board();
  assert.deepEqual(compute(f).dd.bulkEditor.items.map(i => i.label), ['Ana Ruiz', 'No editor']);
  choose(f, 'bulkStatus', 'Scheduled');
  assert.equal(f.calls.length, 0);
  const edit = compute(f).bulk.edit;
  assert.equal(edit.question, 'Move 2 projects to Scheduled?');
  const saving = edit.go();
  assert.deepEqual([compute(f).bulk.edit.action, compute(f).bulk.edit.busy], ['Saving…', true]);
  await saving;
  assert.deepEqual(f.calls[0][0].map(r => r.id), ['1', '2']);
  assert.equal(compute(f).bulk.edit, null);
  assert.equal(compute(f).bulk.countText, '3 selected');
  f.ok = false;
  compute(f).bulk.due('2027-01-05');
  await compute(f).bulk.edit.go();
  assert.match(compute(f).bulk.edit.question, /Set the edit deadline/, 'a failure keeps the question');
  compute(f).bulk.edit.cancel();
  assert.equal(compute(f).bulk.edit, null);
});

test('each control follows its own permission and archived projects are left alone', () => {
  const f = board();
  f.me.perms.delete('projects:edit'); f.me.perms.delete('projects:create');
  let v = compute(f);
  assert.ok(!v.dd.bulkStatus && v.dd.bulkEditor && v.bulk.due && !v.bulk.canDuplicate);
  f.me.perms.delete('edits:edit'); f.me.perms.add('projects:edit');
  v = compute(f);
  assert.ok(v.dd.bulkStatus && !v.dd.bulkEditor && !v.bulk.due);
  f.D.rows[0].archived = true; f.s.showArchived = true;
  v = compute(f);
  if (v.bulk.countText === '3 selected') assert.ok(!v.dd.bulkStatus);
});

test('saving makes one request and copies status only to linked monday items', async () => {
  const rows = [row('1', { mondayItemId: 'm1' }), row('2'), row('3', { mondayItemId: 'm3' })];
  let D = { ws: { id: 'ws' }, rows, statuses: [{ id: 'scheduled', label: 'Scheduled', stage: 'publishing' }] };
  const calls = [], fetched = [];
  const before = globalThis.fetch;
  globalThis.fetch = async (url, o) => { fetched.push([url, o && o.body]); return { ok: true, json: async () => ({}) }; };
  try {
    const A = loader()('lib/studio/actions.js').makeActions({ sb: { rpc: async (n, a) => { calls.push([n, a]); return { data: ['1', '2'], error: null }; } },
      getD: () => D, setD: fn => { D = fn(D); }, getMe: () => ({ id: 'user' }), toast: () => {}, reload: () => {}, reloadPortal: () => {} });
    assert.equal(await A.bulkEditProjects(rows, { field: 'status', value: 'scheduled', label: 'Scheduled' }, 'done'), true);
    await new Promise(r => setTimeout(r, 10));
  } finally { globalThis.fetch = before; }
  assert.deepEqual(calls, [['bulk_edit_projects', { p_workspace: 'ws', p_projects: ['1', '2', '3'], p_field: 'status', p_value: 'scheduled' }]]);
  assert.deepEqual(D.rows.map(r => [r.status, r.g]), [['Scheduled', 'pub'], ['Scheduled', 'pub'], ['Scheduled', 'pub']]);
  assert.deepEqual(fetched.filter(x => x[0] === '/api/monday/push').map(x => JSON.parse(x[1]).projectId), ['1']);
});
