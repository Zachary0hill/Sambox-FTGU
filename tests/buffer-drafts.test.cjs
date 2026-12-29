/* eslint-disable @typescript-eslint/no-require-imports -- Standalone regression harness. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loader } = require('./planning-workflow.test.cjs');

class CaptionError extends Error {}
function fixture({ caption = 'Caption', write } = {}) {
  const rows = new Map(), calls = [], copies = [], removed = [], written = [];
  const from = (table) => ({
    // project_publish gives the caption; buffer_publications gives the drafts already made.
    select: () => { const q = { eq: () => q, maybeSingle: async () => ({ data: { caption } }),
      in: async (_key, statuses) => ({ data: table === 'buffer_publications' ? [...rows].filter(([, v]) => statuses.includes(v.status)).map(([channel_id]) => ({ channel_id })) : [] }) }; return q; },
    update(patch) {
      let id;
      const q = {
        eq(key, value) { if (key === 'id') id = value; return q; },
        select: () => q,
        single: () => {
          const row = rows.get(id);
          if (!row || row.status !== 'draft_pending') return { error: { message: 'lost claim' } };
          Object.assign(row, patch); return { data: { id } };
        },
      };
      return q;
    },
  });
  const admin = {
    from,
    rpc: async (_name, args) => {
      assert.equal(args.p_workspace, 'studio');
      const id = args.p_channel;
      if (!id) return { data: { brand: 'Client A', file: 'final.mp4', channels: ['A1','A2'].map(id => ({ id, label: id })) } };
      if (rows.has(id) && rows.get(id).status !== 'draft_failed') return { data: { status: rows.get(id).status, postId: rows.get(id).buffer_post_id } };
      rows.set(id, { status: 'draft_pending' });
      return { data: { claim: id, sourcePath: 'studio/project/approved.mp4', name: 'final.mp4', service: 'youtube', text: 'Caption', title: 'Title' } };
    },
    storage: { from: () => ({
      copy: async path => { copies.push(path); return {}; },
      remove: async paths => { removed.push(...paths); return {}; },
      getPublicUrl: path => ({ data: { publicUrl: 'https://media.example/' + path } }),
    }) },
  };
  const load = loader({ '@/lib/supabase/admin': { supabaseAdmin: () => admin }, './secrets': { getIntegration: () => ({ secret: { apiKey: 'fixture' } }) },
    '@/lib/projects/caption': { CaptionError, writeCaption: async (...args) => { written.push([...args, rows.size]); if (!write) throw new Error('Unexpected caption'); const got = await write(); caption = got.caption; return got; } } });
  const { draftProjectToBuffer } = load('lib/integrations/buffer-drafts.ts');
  return { rows, calls, copies, removed, written, run: test => draftProjectToBuffer({ id: 'project', workspace_id: 'studio' }, { test, runId: 'run' }) };
}

test('preview has no effects and retry sends only the definitively rejected channel', async t => {
  const f = fixture();
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const { query, variables: { input } } = JSON.parse(options.body);
    assert.match(query, /post \{ id status/);
    assert.equal(input.saveToDraft, true); assert.equal(input.mode, 'addToQueue');
    assert.equal(input.dueAt, undefined); assert.equal(input.assets.length, 1);
    assert.deepEqual(Object.keys(input.assets[0]), ['video']);
    assert.match(input.assets[0].video.url, /^https:\/\/media[.]example\/studio\/project\//);
    f.calls.push(input.channelId);
    const post = input.channelId === 'A2' && f.calls.length === 2
      ? { __typename: 'InvalidInputError', message: 'Temporarily rejected' }
      : { __typename: 'PostActionSuccess', post: { id: 'post-' + input.channelId, status: 'draft' } };
    return Response.json({ data: { createPost: post } });
  });
  assert.match((await f.run(true)).detail, /Client A.*final.mp4.*A1, A2/);
  assert.equal(f.rows.size + f.calls.length + f.copies.length, 0);
  assert.equal((await f.run(false)).retry, true);
  assert.equal((await f.run(false)).failed, false);
  assert.equal((await f.run(false)).failed, false);
  assert.deepEqual(f.calls, ['A1','A2','A2']);
  assert.equal(f.copies.length, 3); assert.equal(f.removed.length, 1);
  assert.equal(f.rows.get('A2').buffer_post_id, 'post-A2');
});

test('unexpected returned status and a lost provider response hold their reservations', async t => {
  const f = fixture();
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const { variables: { input } } = JSON.parse(options.body);
    f.calls.push(input.channelId);
    if (input.channelId === 'A2') throw new Error('Connection lost');
    return Response.json({ data: { createPost: { __typename: 'PostActionSuccess', post: { id: 'inspect-me', status: 'scheduled' } } } });
  });
  assert.equal((await f.run(false)).failed, true);
  assert.equal(f.rows.get('A1').buffer_post_id, 'inspect-me');
  assert.equal(f.rows.get('A2').status, 'draft_review');
  assert.equal((await f.run(false)).retry, false);
  assert.deepEqual(f.calls, ['A1','A2']);
  assert.equal(f.removed.length, 0);
});

test('a blank caption is written before the first draft, once, and a typed one is left alone', async t => {
  let n = 0;
  t.mock.method(globalThis, 'fetch', async () => Response.json({ data: { createPost: { __typename: 'PostActionSuccess', post: { id: 'post-' + ++n, status: 'draft' } } } }));
  const f = fixture({ caption: ' ', write: async () => ({ caption: 'From the script', from: 'script', saved: true }) });
  assert.match((await f.run(true)).detail, /caption is blank, so one would be written/);
  assert.equal(f.written.length, 0, 'a preview spends no AI');
  assert.match((await f.run(false)).detail, /Wrote the caption from the project’s script/);
  assert.deepEqual(f.written, [['project', 'studio', 0]], 'written before any draft is claimed');
  await f.run(false); assert.equal(f.written.length, 1);
  const typed = fixture(); assert.equal((await typed.run(false)).failed, false); assert.equal(typed.written.length, 0);
  // Every draft already exists, so clearing the caption later does not spend AI on a run that makes nothing.
  const made = fixture({ caption: '' }); for (const id of ['A1','A2']) made.rows.set(id, { status: 'draft_created', buffer_post_id: 'x' });
  await made.run(false); assert.equal(made.written.length, 0); assert.equal(n, 4);
});

test('a caption that cannot be written is noted and the draft is still made', async t => {
  t.mock.method(console, 'warn', () => {});
  t.mock.method(globalThis, 'fetch', async () => Response.json({ data: { createPost: { __typename: 'PostActionSuccess', post: { id: 'p', status: 'draft' } } } }));
  for (const [error, note] of [[new CaptionError('No AI model is connected.'), /no caption: No AI model is connected/], [new Error('internal detail'), /no caption: it could not be written/]]) {
    const f = fixture({ caption: '', write: async () => { throw error; } }), res = await f.run(false);
    assert.equal(res.failed, false); assert.match(res.detail, note); assert.doesNotMatch(res.detail, /internal detail/);
    assert.equal(f.rows.size, 2);
  }
});
