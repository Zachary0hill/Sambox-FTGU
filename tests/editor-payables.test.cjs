/* eslint-disable @typescript-eslint/no-require-imports -- Standalone CommonJS regression tests. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { payablesByEditor, payoutAmount, payablesCsv, payState } = require('../lib/studio/editor-payables.js');

const names = new Map([['ed1', 'Himanshu'], ['ed2', 'Aria']]);
const line = (n, changes = {}, id = String(n)) => ({ id, editor_id: 'ed1', project_id: 'p-' + id, job_code: 'QA-' + id, project_title: 'Video ' + id,
  approved_at: '2026-12-0' + id + 'T15:00:00Z', content_type_key: 'short', billing_reason: 'Counted', amount_cents: 0, pay_state: 'unpaid', ...changes });
const monthRow = (changes = {}) => ({ editor_id: 'ed1', billing_month: '2026-12-01', included_units: 1, retainer_cents: 10000, overage_cents: 1250,
  units: 3, owed_cents: 12500, paid_cents: 0, on_payout_cents: 0, retainer_settled: false, ...changes });
const december = [line(1), line(2, { amount_cents: 1250 }), line(3, { amount_cents: 1250 })];

test('one group per editor carries the month owed, paid and balance', () => {
  const { groups, totals } = payablesByEditor(december.concat(line(4, { editor_id: 'ed2', pay_state: 'blocked', amount_cents: null, billing_reason: 'Awaiting contract terms' })),
    [monthRow({ paid_cents: 2500 })], '2026-12', names);
  assert.deepEqual(groups.map(g => g.name), ['Aria', 'Himanshu']);
  assert.equal(groups[0].terms, null);
  assert.equal(groups[0].blocked, 1);
  assert.deepEqual([groups[1].owed, groups[1].paid, groups[1].balance, groups[1].unpaid.length], [12500, 2500, 10000, 3]);
  assert.deepEqual([totals.videos, totals.unpaidVideos, totals.balance, totals.blocked], [4, 3, 10000, 1]);
});

test('unpaid earlier months carry forward and later months are ignored', () => {
  const { groups, totals } = payablesByEditor([], [monthRow({ billing_month: '2026-10-01', owed_cents: 10000, paid_cents: 10000 }),
    monthRow({ billing_month: '2026-11-01', owed_cents: 11250, paid_cents: 10000 }), monthRow({ billing_month: '2027-01-01' })], '2026-12', names);
  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0].earlierMonths, [{ month: '2026-11', balance: 1250 }]);
  assert.deepEqual([totals.earlier, totals.owed], [1250, 0]);
});

test('the first payout of a month carries the retainer and a later one does not', () => {
  const open = payablesByEditor(december, [monthRow()], '2026-12', names).groups[0];
  assert.deepEqual(payoutAmount(open, ['1', '2']), { ids: ['1', '2'], cents: 11250, retainer: 10000 });
  const settled = payablesByEditor([line(1, { pay_state: 'paid' }), line(2, { pay_state: 'on_payout', amount_cents: 1250 }), line(3, { amount_cents: 1250 })],
    [monthRow({ retainer_settled: true })], '2026-12', names).groups[0];
  assert.deepEqual(payoutAmount(settled, ['1', '2', '3']), { ids: ['3'], cents: 1250, retainer: 0 });
});

test('nothing can be paid without contract terms or a chosen video', () => {
  const noTerms = payablesByEditor(december, [], '2026-12', names).groups[0];
  assert.deepEqual(payoutAmount(noTerms, ['1']), { ids: [], cents: 0, retainer: 0 });
  const open = payablesByEditor(december, [monthRow()], '2026-12', names).groups[0];
  assert.deepEqual(payoutAmount(open, []), { ids: [], cents: 0, retainer: 0 });
});

test('approvals without a credited editor form their own last group and former editors keep their captured name', () => {
  const { groups } = payablesByEditor([line(1, { editor_id: null, pay_state: 'blocked', billing_reason: 'Missing editor' }),
    line(2, { editor_id: 'gone', editor_name: 'Former Person' })], [], '2026-12', names);
  assert.deepEqual(groups.map(g => g.name), ['Former Person', 'No editor credited']);
});

test('status text names why a video is not payable or where its payout stands', () => {
  assert.equal(payState(line(1)), 'Unpaid');
  assert.equal(payState(line(1, { pay_state: 'paid' })), 'Paid');
  assert.equal(payState(line(1, { pay_state: 'on_payout', payout_status: 'pending_approval' })), 'Payout awaiting approval');
  assert.equal(payState(line(1, { pay_state: 'on_payout', payout_status: 'scheduled' })), 'Payout scheduled');
  assert.equal(payState(line(1, { pay_state: 'blocked', billing_reason: 'Outside contract' })), 'Outside contract');
});

test('CSV lists each video in dollars with a month total and text-safe titles', () => {
  const rows = payablesCsv(payablesByEditor([line(1, { project_title: '=unsafe()' }), line(2, { amount_cents: 1250, pay_state: 'paid', pay_date: '2026-12-10' })],
    [monthRow({ units: 2, owed_cents: 11250, paid_cents: 11250 })], '2026-12', names), '2026-12');
  assert.equal(rows[1][3], "'=unsafe()");
  assert.deepEqual(rows[2].slice(6), [12.5, 'Paid', '2026-12-10']);
  assert.deepEqual(rows[3].slice(3, 8), ['Month total', '', '', 112.5, 'Paid 112.5 · Balance 0']);
});

test('designers group and price the same way: a rate per thumbnail plus any fixed monthly amount', () => {
  const thumbs = [line(1, { amount_cents: 2500 }), line(2, { amount_cents: 2500 })];
  const rate = changes => ({ editor_id: 'ed1', billing_month: '2026-12-01', retainer_cents: 0, rate_cents: 2500, units: 2, owed_cents: 5000,
    paid_cents: 0, on_payout_cents: 0, retainer_settled: false, ...changes });
  const perThumb = payablesByEditor(thumbs, [rate()], '2026-12', names).groups[0];
  assert.deepEqual(payoutAmount(perThumb, ['1', '2']), { ids: ['1', '2'], cents: 5000, retainer: 0 });
  const both = payablesByEditor(thumbs, [rate({ retainer_cents: 10000, owed_cents: 15000 })], '2026-12', names).groups[0];
  assert.deepEqual(payoutAmount(both, ['1']), { ids: ['1'], cents: 12500, retainer: 10000 });
  const waiting = payablesByEditor([line(1, { amount_cents: null, pay_state: 'blocked', billing_reason: 'Awaiting rate' })], [], '2026-12', names);
  assert.equal(waiting.totals.blocked, 1);
  assert.equal(payState(waiting.groups[0].lines[0]), 'Awaiting rate');
  assert.equal(payablesCsv(waiting, '2026-12', 'Designer')[0][1], 'Designer');
});
