/* eslint-disable @typescript-eslint/no-require-imports -- Standalone regression harness. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loader, fixture } = require('./planning-workflow.test.cjs');
const { parseVideos, parseDeadline, matchType, addDays, videoProblem, videoPayload, titleFromFile, rowFromClip, VIDEO_TEMPLATE } = loader()('lib/ideas/import-videos.js');

const channels = [{ id: 'pod', name: 'POD HUT' }, { id: 'jxs', name: 'JohnXSantos' }];
const types = [{ id: 'short', key: 'shortform', label: 'Shortform' }, { id: 'yt', key: 'youtube_video', label: 'YouTube Video' }, { id: 'live', key: 'youtube_live', label: 'YouTube Live' }, { id: 'pod', key: 'podcast', label: 'Podcast' }];
const parse = (text, name) => parseVideos(text, { channels, types }, name);

test('pasted titles become one row each, and lines above them set the batch', () => {
  const { rows, batch } = parse('Client: POD HUT\nType: shorts\nDeadline: 12/15/2026\n\n1. Man to man\n2. Studio tour\n- Zip ups');
  assert.deepEqual(rows.map(r => r.title), ['Man to man', 'Studio tour', 'Zip ups']);
  assert.deepEqual(batch, { channel: 'pod', type: 'short', due: '2026-12-15' });
  assert.ok(rows.every(r => r.selected && !r.channel && !r.type && !r.due && !r.brief && !r.notes.length));
  assert.equal(videoProblem(rows[0], batch), '');
  assert.equal(videoProblem(rows[0], {}), 'Choose a channel.');
  assert.equal(parse('Only one video').rows[0].title, 'Only one video');
});

test('spreadsheet rows keep their own type and deadline over the batch', () => {
  const { rows, batch } = parse('Title\tDescription\tType\tDeadline\tClient\nOne\tNotes, with a comma\tShort form\t2026-12-15\tPOD HUT\nTwo\t\tlong form\t12/20/26\tPOD HUT\nThree\t\t\t\tPOD HUT');
  assert.deepEqual(batch, { channel: 'pod' });
  assert.deepEqual(rows.map(r => [r.type, r.due, r.brief]), [['short', '2026-12-15', 'Notes, with a comma'], ['yt', '2026-12-20', ''], ['', '', '']]);
  assert.deepEqual(videoPayload(rows, { ...batch, type: 'short', due: '2026-12-18' }).map(r => [r.channel, r.type, r.due]),
    [['pod', 'short', '2026-12-15'], ['pod', 'yt', '2026-12-20'], ['pod', 'short', '2026-12-18']]);
  assert.equal(videoPayload(rows, { ...batch, type: 'short' })[2].due, null);
  assert.throws(() => parse('One\tNotes\nTwo\tNotes'), /header row/);
  assert.equal(parse(VIDEO_TEMPLATE, 'video-import-template.csv').rows.length, 2);
});

test('unknown clients need a pick; unknown types and dates are flagged on their row', () => {
  const { rows } = parse('Title,Client,Type,Deadline\nOne,Acme,Vlog,next Friday\nTwo,POD HUT,Short,2026-12-15');
  assert.equal(videoProblem(rows[0], { channel: 'jxs', type: 'short' }), 'Choose a channel: “Acme” was not found.');
  assert.equal(rows[0].notes.length, 2);
  assert.match(rows[0].notes[0], /Vlog/);
  assert.match(rows[0].notes[1], /next Friday/);
  assert.equal(videoProblem(rows[1], {}), '');
});

test('a shoot document keeps its script, hook and links in the brief, without the lines that became fields', () => {
  const { rows } = parse('# Shoot\nClient: POD HUT\nFilmed on Friday.\n## Video 1: First\nType: Reel\nDeadline: 2026-12-15\nDescription: Two people talk.\nHook: BETTER\n### Script\nOpen wide.\nhttps://example.com/a\n## Video 2: Second\nMore');
  assert.equal(rows[0].title, 'First');
  assert.equal(rows[0].type, 'short');
  assert.match(rows[0].brief, /^Two people talk\.\nHook: BETTER\n### Script\nOpen wide\.\nhttps:\/\/example\.com\/a/);
  assert.match(rows[0].brief, /Filmed on Friday/);
  assert.doesNotMatch(rows[0].brief, /Client:|Type:|Deadline:/);
  const csv = parse('Title,Hook,Link\nOne,BETTER,https://example.com/b').rows[0].brief;
  assert.equal(csv, 'Hook: BETTER\n\nReferences: https://example.com/b');
  assert.throws(() => parse('A long line. '.repeat(30) + '\n' + 'Another long line. '.repeat(30)), /No video headings found/);
});

test('deadlines and types', () => {
  assert.deepEqual(['2026-12-15', '12/15/2026', '1/5/27', '2026-02-30', '15/12/2026', 'Friday', ''].map(parseDeadline), ['2026-12-15', '2026-12-15', '2027-01-05', '', '', '', '']);
  assert.equal(addDays('2026-12-29', 5), '2027-01-03');
  assert.deepEqual(['Shorts', 'short-form', 'TikTok', 'Long form', 'youtube video', 'Livestream', 'podcasts', 'Vlog'].map(x => matchType(x, types)), ['short', 'short', 'short', 'yt', 'yt', 'live', 'pod', '']);
});

function open(role, perms) {
  const f = fixture(role);
  const calls = { saved: [], toasts: [] };
  f.me.perms = new Set(perms);
  f.A = new Proxy({ toast: text => calls.toasts.push(text), importVideos: async (rows, batch) => { calls.saved.push({ rows, batch }); return rows.map((_, n) => 'p' + n); }, footageAfterImport: (ids, rows, files) => { calls.footage = { ids, clips: rows.map(r => r.clip), files }; }, assignImported: async (ids, person) => { calls.assigned = { ids, person }; } }, { get: (t, k) => t[k] || (() => {}) });
  f.D.statuses = [{ id: 'script', label: 'Scripting', stage: 'in_production', sort: 1 }, { id: 'edit', label: 'Editing', stage: 'post_production', sort: 3 }, { id: 'ok', label: 'Approved', stage: 'publishing', sort: 4 }];
  f.D.channels = channels; f.D.types = types;
  f.D.directory = [{ id: 'ed', full_name: 'Ed Itor', role: 'editor', status: 'active' }, { id: 'old', full_name: 'Gone', role: 'editor', status: 'suspended' }];
  Object.assign(f.s, { nav: 'projects', videoImport: { text: '', filename: '' } });
  f.set = patch => Object.assign(f.s, typeof patch === 'function' ? patch(f.s) : patch);
  return { V: loader()('lib/studio/vals.js').computeVals(f), calls, s: f.s };
}
test('the dialog starts in Editing, never offers an approved status, and follows permissions', async () => {
  const { V, calls, s } = open('admin', []);
  assert.deepEqual(V.videoImport.statuses.map(x => x.id), ['edit', 'script']);
  assert.deepEqual(V.videoImport.editors, [{ id: 'ed', name: 'Ed Itor' }]);
  assert.equal(V.videoImport.canAssign, true);
  await V.videoImport.save([{ title: 'A' }, { title: 'B' }], { status: 'edit' });
  // The dialog stays on its finish screen, and footage goes to the projects in the order they were made.
  assert.deepEqual(s.videoImport, { made: [{ id: 'p0', title: 'A' }, { id: 'p1', title: 'B' }], status: 'Editing' });
  assert.deepEqual(calls.footage.ids, ['p0', 'p1']);
  assert.equal(open('manager', ['projects:view']).V.videoImport, null);
  assert.equal(open('manager', ['projects:view', 'projects:create']).V.videoImport.canAssign, false);
});

test('mixed deadlines are listed per project in the assignment email', () => {
  const { buildNotificationEmail } = loader()('lib/email/notification-template.ts');
  const mail = buildNotificationEmail({ kind: 'edit_assigned', name: 'Ed', workspace: 'Studio', actor: 'John', project: { title: 'One', job: 'P-01' }, link: 'https://x.test', settingsLink: 'https://x.test',
    batch: [{ job: 'P-01', title: 'One', due: 'Tue, Dec 15' }, { job: 'P-02', title: 'Two' }] });
  for (const part of ['P-01: One (due Tue, Dec 15)', 'P-02: Two']) assert.ok(mail.text.includes(part), part);
});

test('the live count never throws, and repeated titles point at the first one', () => {
  const { countVideos, repeatsOf, blankVideo } = loader()('lib/ideas/import-videos.js');
  assert.deepEqual(countVideos('  ', { channels, types }), { count: 0, error: '' });
  assert.deepEqual(countVideos('One\nTwo\nThree', { channels, types }), { count: 3, error: '' });
  assert.match(countVideos('One\tNotes\nTwo\tNotes', { channels, types }).error, /header row/);
  assert.equal(countVideos(Array.from({ length: 101 }, (_, i) => 'Video ' + i).join('\n'), { channels, types }).count, 0);
  assert.deepEqual(repeatsOf([{ title: 'Studio tour' }, { title: 'Zip ups' }, { title: 'studio  TOUR!' }, { title: '' }, { title: '' }]), [-1, -1, 0, -1, -1]);
  assert.equal(blankVideo().selected, true);
});

test('the finish screen reads the board, and assigns one person to every new project', async () => {
  const f = fixture('admin'); const calls = [];
  f.me.perms = new Set();
  f.A = new Proxy({ assignImported: async (...a) => { calls.push(a); } }, { get: (t, k) => t[k] || (() => {}) });
  f.D.directory = [{ id: 'ed', full_name: 'Ed Itor', role: 'editor', status: 'active' }];
  const row = { id: 'r1', job: 'POD-S2612-10', title: 'Man to man', editor: 'Ed Itor', driveUrl: '' };
  const D = f.D; D.rows = [...(D.rows || []), row];
  Object.assign(f.s, { nav: 'projects', videoImport: { made: [{ id: row.id, title: 'old title' }, { id: 'loading', title: 'Not loaded yet' }] } });
  const made = loader()('lib/studio/vals.js').computeVals(f).videoImport;
  assert.deepEqual(made.made.map(m => [m.title, m.job, m.editor]), [[row.title, row.job, 'Ed Itor'], ['Not loaded yet', '', '']]);
  await made.assign('ed');
  assert.deepEqual(calls, [[[row.id, 'loading'], { id: 'ed', name: 'Ed Itor' }]]);
});

test('a script gets its own box and is saved in the brief, where captions read it', () => {
  const both = parse('Title,Description,Script,Type\nOne,Two people talk,"Open wide.\n\nClose up.",Short\nTwo,,Only a script,Short').rows;
  assert.deepEqual([both[0].brief, both[0].script], ['Two people talk', 'Open wide.\n\nClose up.']);
  assert.match(both[1].brief + both[1].script, /^Only a script$/);
  const batch = { channel: 'c', type: 't' };
  assert.equal(videoPayload([both[0]], batch)[0].brief, 'Two people talk\n\nScript:\nOpen wide.\n\nClose up.');
  assert.equal(videoPayload([{ ...both[0], brief: '' }], batch)[0].brief, 'Script:\nOpen wide.\n\nClose up.');
  assert.deepEqual(Object.keys(videoPayload([rowFromClip({ name: 'A b.mov' })], batch)[0]), ['title', 'brief', 'channel', 'type', 'due'], 'the file itself is never sent to the database');
  assert.match(videoProblem({ ...both[0], brief: 'x'.repeat(60000), script: 'y'.repeat(60000) }, batch), /Shorten/);
  assert.equal(parse(VIDEO_TEMPLATE).rows[0].script, 'Which one would you wear? This one is heavier.');
});

test('video files become titled rows, and camera names are flagged', () => {
  assert.deepEqual(['man_to_man-part_1.mov', 'Zip-ups, part 2.MP4', 'Studio tour.final.mov', 'IMG_0412.MOV', 'C0012.MP4', 'GX010123.mp4'].map(titleFromFile),
    ['Man to man part 1', 'Zip-ups, part 2', 'Studio tour.final', 'IMG_0412', 'C0012', 'GX010123']);
  assert.equal(rowFromClip({ name: 'IMG_0412.MOV' }).notes.length, 1); assert.equal(rowFromClip({ name: 'Studio tour.mov' }).notes.length, 0);
});
