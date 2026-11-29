/* eslint-disable @typescript-eslint/no-require-imports -- Standalone regression harness. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loader } = require('./planning-workflow.test.cjs');

const jobCode = () => loader()('lib/studio/job-code.js');
// tests/job-codes-db.sql checks the same types against app.job_type_letter.
const TYPES = [[{ key: 'shortform', label: 'Shortform' }, 'S'], [{ key: 'youtube_video', label: 'YouTube Video' }, 'Y'],
  [{ key: 'youtube_live', label: 'YouTube Live' }, 'Y'], [{ key: 'ad_promo', label: 'Ad / Promo' }, 'A'],
  [{ key: 'youtube_shorts', label: 'YouTube Shorts' }, 'S'], [{ key: 'blog', label: 'Blog Post' }, 'B'],
  [{ key: 'upload', label: 'Upload' }, 'U'], [null, 'X']];
const NOV = new Date('2026-11-27T18:00:00Z');

test('content types map to S, Y and A', () => {
  const { typeLetter } = jobCode();
  TYPES.forEach(([type, letter]) => assert.equal(typeLetter(type), letter, JSON.stringify(type)));
});

test('the month is taken in the workspace timezone', () => {
  const { yymm } = jobCode();
  assert.equal(yymm(NOV, 'America/Chicago'), '2611');
  // 11:40 PM on Nov 30 in Chicago is already December in UTC.
  assert.equal(yymm(new Date('2026-12-01T05:40:00Z'), 'America/Chicago'), '2611');
  assert.equal(yymm(new Date('2026-12-01T05:40:00Z'), 'UTC'), '2612');
  assert.equal(yymm(new Date('2027-01-15T12:00:00Z'), 'Not/AZone').length, 4);
});

test('the client code comes from the channel, else the sponsor account', () => {
  const { clientCode } = jobCode();
  const channels = [{ name: 'JohnXSantos', job_prefix: 'JXS' }, { name: 'POD HUT', job_prefix: 'PODH' }];
  const accounts = [{ name: 'Promocut', job_prefix: 'PCUT' }];
  assert.equal(clientCode('POD HUT', channels, accounts), 'PODH');
  assert.equal(clientCode('Promocut', channels, accounts), 'PCUT');
  assert.equal(clientCode('Nobody', channels, accounts), 'GEN');
});

test('numbers count up per client, type and month, two digits padded', () => {
  const { nextJob } = jobCode();
  const reel = { key: 'shortform', label: 'Shortform' }, long = { key: 'youtube_video', label: 'YouTube Video' };
  const o = { date: NOV, timeZone: 'America/Chicago' };
  assert.equal(nextJob('PCUT', reel, [], o), 'PCUT-S2611-01');
  assert.equal(nextJob('PCUT', reel, ['PCUT-S2611-01', 'pcut-s2611-4', 'PCUT-S2610-09', 'PCUT-Y2611-07', 'PCUT-S2611-02B'], o), 'PCUT-S2611-05');
  assert.equal(nextJob('JXS', long, ['JXS-LF1', 'JXS-RLS7', 'JXS-Y2611-02'], o), 'JXS-Y2611-03');
  assert.equal(nextJob('CMPL', reel, ['CMPL-S2611-99'], o), 'CMPL-S2611-100');
  assert.equal(nextJob('', reel, [], o), 'GEN-S2611-01');
  assert.equal(nextJob('JXS', { key: 'ad', label: 'Ad' }, [], { date: new Date('2027-01-10T18:00:00Z'), timeZone: 'America/Chicago' }), 'JXS-A2701-01');
});

test('a deleted project\'s number is not handed out again', () => {
  const { nextJob } = jobCode();
  const o = { date: NOV, timeZone: 'America/Chicago', series: [{ prefix: 'PODH-S2611-', last_seq: 6 }, { prefix: 'PODH-Y2611-', last_seq: 40 }] };
  assert.equal(nextJob('PODH', { key: 'shortform', label: 'Shortform' }, ['PODH-S2611-04'], o), 'PODH-S2611-07');
});

test('the client registry lists one row per code with its clients and project count', () => {
  const { registryRows } = loader()('components/studio/ClientRegistry.jsx');
  const rows = registryRows(
    [{ name: 'POD HUT', job_prefix: 'PODH' }, { name: 'Completeful', job_prefix: 'CMPL' }, { name: 'Completeful Brand', job_prefix: 'CMPL' }],
    [{ name: 'completeful', job_prefix: 'CMPL' }],
    ['CMPL-S2611-01', 'cmpl-y2611-02', 'PODH-S2611-01', 'POD-LF3', null]);
  assert.deepEqual(rows.map((r) => [r.code, r.names.join('|'), r.channels, r.accounts, r.projects]),
    [['CMPL', 'Completeful|Completeful Brand', 2, 1, 2], ['PODH', 'POD HUT', 1, 0, 1]]);
});
