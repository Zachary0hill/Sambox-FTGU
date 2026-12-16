/* eslint-disable @typescript-eslint/no-require-imports -- Standalone regression harness. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loader, fixture } = require('./planning-workflow.test.cjs');

const idea = (id, status, extra) => ({
  id, title: id, brand: 'Brand', brandId: 'b', type: 'Idea', stage: status === 'Archived' ? 'Research' : status, status,
  by: 'Tester', byId: 'user', date: '', hook: '', body: [], tags: [], refs: [], findings: [], at: '2026-11-01T00:00:00Z', updatedAt: '2026-11-01T00:00:00Z',
  format: '', pillar: '', audience: '', promise: '', platforms: [], ice: [null, null, null], priority: 3, effort: '', ownerId: 'user', owner: 'Tester',
  window: '', sponsorId: '', source: 'manual', researchRunId: '', projectId: '', script: null, coverMode: 'hook', coverPath: '', coverUrl: '', focal: [50, 50],
  highlight: '#FFE14D', hookPos: 'bottom', comments: [], hist: [], ...extra,
});
function open(role, perms, sel, ideas) {
  const f = fixture(role);
  const calls = { sent: [], toasts: [] };
  f.me.perms = new Set(perms);
  f.A = new Proxy({ ideaHistory: () => [], loadPreviews: () => {}, toast: (text, action) => calls.toasts.push({ text, action }),
    sendIdeas: async (list, choice) => { calls.sent.push({ ids: list.map((i) => i.id), choice }); return { ids: list.map((i) => 'p-' + i.id), covers: 1 }; } }, { get: (t, k) => t[k] || (() => {}) });
  f.D.brands = [{ id: 'b', name: 'Brand', kind: 'channel' }, { id: 's', name: 'Sponsor', kind: 'sponsor', account_id: null }];
  f.D.statuses = [{ id: 'live', label: 'Live', stage: 'publishing', sort: 9 }, { id: 'edit', label: 'Editing', stage: 'post_production', sort: 3 }, { id: 'film', label: 'Filming', stage: 'in_production', sort: 2 }, { id: 'script', label: 'Scripting', stage: 'in_production', sort: 1 }];
  f.D.types = [{ id: 'short', label: 'Shortform' }];
  f.D.directory = [{ id: 'ed', full_name: 'Ed Itor', role: 'editor', status: 'active' }, { id: 'old', full_name: 'Gone', role: 'editor', status: 'suspended' }];
  f.D.ideas = ideas;
  Object.assign(f.s, { nav: 'ideas', iLayout: 'list', iSel: sel, iSend: true });
  f.set = (patch) => Object.assign(f.s, typeof patch === 'function' ? patch(f.s) : patch);
  const { computeVals } = loader()('lib/studio/vals.js');
  return { calls, s: f.s, ids: computeVals(f).ids };
}
const ALL = ['ideas:view', 'ideas:edit', 'ideas:approve', 'projects:create'];

test('the dialog offers the first filming and editing statuses and names ideas that cannot go', () => {
  const { ids } = open('admin', [], ['a', 'b', 'c', 'd'], [idea('a', 'Inbox'), idea('b', 'Ready', { body: ['Notes'] }), idea('c', 'Approved', { projectId: 'p' }), idea('d', 'Inbox', { sponsorId: 's' })]);
  assert.deepEqual(ids.send.stages.map((x) => [x.id, x.label, x.status]), [['script', 'Needs filming', 'Scripting'], ['edit', 'Already filmed', 'Editing']]);
  assert.deepEqual(ids.send.ideas.map((x) => x.id).sort(), ['a', 'b']);
  assert.deepEqual(ids.send.skipped.slice().sort(), ['"c" already has a project', '"d" has a sponsor brand with no sponsor account']);
  assert.deepEqual(ids.send.unchecked, ['a']);
  assert.deepEqual(ids.send.editors, [{ id: 'ed', name: 'Ed Itor' }]);
  assert.equal(ids.send.byFormat, false);
});

test('matching each idea\'s format is offered only when every idea has one', () => {
  assert.equal(open('admin', [], ['a', 'b'], [idea('a', 'Inbox', { format: 'Short' }), idea('b', 'Inbox', { format: 'Reel' })]).ids.send.byFormat, true);
  assert.equal(open('admin', [], ['a', 'b'], [idea('a', 'Inbox', { format: 'Short' }), idea('b', 'Inbox')]).ids.send.byFormat, false);
});

test('a manager needs approval and project creation, and edit permission for the deadline', () => {
  const list = [idea('a', 'Inbox')];
  for (const missing of ['ideas:approve', 'projects:create']) {
    const { ids } = open('manager', ALL.filter((p) => p !== missing), ['a'], list);
    assert.equal(ids.bulk.canSend, false);
    assert.equal(ids.send, null);
  }
  const { ids } = open('manager', ALL, ['a'], list);
  assert.equal(ids.bulk.canSend, true);
  assert.equal(ids.send.canAssign, false);
  assert.equal(open('manager', ALL.concat('edits:edit'), ['a'], list).ids.send.canAssign, true);
});

test('confirming sends the ideas, clears the selection and reports covers that failed', async () => {
  const { ids, calls, s } = open('admin', [], ['a'], [idea('a', 'Inbox')]);
  const choice = { status: 'edit', type: 'short', due: '2026-12-15', editor: 'ed' };
  await ids.send.confirm(choice);
  assert.deepEqual(calls.sent, [{ ids: ['a'], choice }]);
  assert.deepEqual([s.iSel, s.iSend], [[], false]);
  assert.match(calls.toasts[0].text, /^Created 1 project\. The source ideas are in Archived\. 1 cover could not be copied\.$/);
  calls.toasts[0].action.run();
  assert.equal(s.nav, 'projects');
});

test('a bulk assignment is one email that lists every project', () => {
  const { buildNotificationEmail } = loader()('lib/email/notification-template.ts');
  const base = { kind: 'edit_assigned', name: 'Ed', workspace: 'Studio', actor: 'John', project: { title: 'One', job: 'P-S2612-01', due: 'Tue, Dec 15', publish: 'Fri, Dec 18' }, link: 'https://x.test/projects', settingsLink: 'https://x.test/settings' };
  const mail = buildNotificationEmail({ ...base, batch: [{ job: 'P-S2612-01', title: 'One' }, { job: 'P-S2612-02', title: 'Two <b>' }] });
  assert.equal(mail.subject, 'New edits: 2 projects');
  for (const part of ['P-S2612-01: One', 'P-S2612-02: Two <b>', 'Edits due: Tue, Dec 15', 'Open the board: https://x.test/projects']) assert.ok(mail.text.includes(part), part);
  assert.ok(mail.html.includes('Two &lt;b&gt;') && !mail.html.includes('Two <b>'));
  assert.ok(!mail.text.includes('Publishing'));
  assert.equal(buildNotificationEmail(base).subject, 'New edit: One');
});
