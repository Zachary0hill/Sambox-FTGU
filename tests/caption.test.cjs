/* eslint-disable @typescript-eslint/no-require-imports -- Standalone regression harness. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loader } = require('./planning-workflow.test.cjs');

const script = { beats: [{ label: 'Hook', text: 'Stop buying cheap leashes' }, { label: 'Value', text: 'Steel clips last longer' }] };
// In-memory rows with the few query shapes the caption writer uses; `during` runs while the model is writing.
function fixture({ project = {}, publish = null, idea = null, reply = 'Stop buying cheap leashes. #dogs', models = 1, during = () => {}, role = 'manager', allowed = true, visible = true } = {}) {
  const f = { publish, prompts: [], usage: [] };
  const rows = {
    projects: () => ({ id: 'p', title: 'Leash test', brief: 'Show the clip', idea_package: null, ...project }),
    project_publish: () => f.publish, ideas: () => idea, role_permissions: () => ({ allowed }),
    brand_kits: () => ({ name: 'Acme', voice_prompt: 'Dry and direct', tone: ['Plain'], dos: [], donts: ['Hype'] }),
  };
  const admin = { from: (table) => {
    const where = {}; let patch;
    const q = {
      select: () => q, order: () => q, limit: () => q, eq: (k, v) => { where[k] = v; return q; },
      update: (v) => { patch = v; return q; },
      insert: async (v) => { if (f.publish) return { error: { code: '23505', message: 'duplicate' } }; f.publish = { ...v }; return { error: null }; },
      single: async () => ({ data: rows[table]() }), maybeSingle: async () => ({ data: rows[table]() }),
      then: (ok) => { const hit = f.publish && f.publish.caption === where.caption; if (hit) Object.assign(f.publish, patch); return ok({ data: hit ? [{ project_id: 'p' }] : [] }); },
    };
    return q;
  } };
  const mocks = {
    ai: { Output: { object: (x) => x }, generateText: async (o) => { f.prompts.push(o); await during(f); if (reply instanceof Error) throw reply; return { output: { caption: reply }, totalUsage: {} }; } },
    '@/lib/ai/model': { workspaceModels: async () => Array.from({ length: models }, () => ({ provider: 'anthropic', modelId: 'm', model: {} })), withFallback: async (m, fn) => ({ result: await fn(m[0]), used: m[0], skipped: [] }) },
    '@/lib/ai/usage': { recordUsage: async (u) => { f.usage.push(u); } },
    '@/lib/integrations/drive-final': { onlyDraftBrand: async () => ({ id: 'brand' }) },
    '@/lib/supabase/admin': { supabaseAdmin: () => admin },
    '@/lib/integrations/auth': {
      getMember: async () => role && { ctx: { role, user_id: 'u', workspace_id: 'ws' }, supabase: { from: () => { const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: visible ? { id: 'p', workspace_id: 'ws' } : null }) }; return q; } } },
      deny: (error, status = 403) => Response.json({ error }, { status }),
    },
  };
  const load = loader(mocks);
  f.write = () => load('lib/projects/caption.ts').writeCaption('p', 'ws', 'u');
  f.post = () => load('app/api/integrations/buffer/caption/route.ts').POST(new Request('https://studio.example', { method: 'POST', body: JSON.stringify({ project: '00000000-0000-4000-8000-000000000041' }) }));
  return f;
}

test('the caption comes from the script in the brand voice and fills the blank', async () => {
  const f = fixture({ idea: { script, body: null }, publish: { caption: '', draft_brand_id: null } });
  assert.deepEqual(await f.write(), { caption: 'Stop buying cheap leashes. #dogs', from: 'script', saved: true });
  assert.equal(f.publish.caption, 'Stop buying cheap leashes. #dogs');
  assert.match(f.prompts[0].prompt, /Steel clips last longer/); assert.match(f.prompts[0].prompt, /Dry and direct/); assert.match(f.prompts[0].prompt, /Avoid: Hype/);
  assert.equal(f.usage.length, 1);
});

test('without a script it uses the kept script, then the brief, then says what is missing', async () => {
  assert.equal((await fixture({ project: { idea_package: { script } } }).write()).from, 'script');
  const f = fixture(); assert.equal((await f.write()).from, 'brief'); assert.match(f.prompts[0].prompt, /Show the clip/); assert.ok(f.publish.caption);
  const none = fixture({ project: { brief: '' } });
  await assert.rejects(none.write(), /Add a script or brief/); assert.equal(none.prompts.length, 0);
});

test('a typed caption is never replaced, before or during the writing', async () => {
  const typed = fixture({ publish: { caption: 'Mine' } });
  await assert.rejects(typed.write(), /already has a caption/); assert.equal(typed.prompts.length, 0);
  for (const publish of [{ caption: '' }, null]) {
    const f = fixture({ publish, during: (x) => { x.publish = { caption: 'Typed meanwhile' }; } });
    assert.deepEqual(await f.write(), { caption: 'Typed meanwhile', from: 'brief', saved: false });
    assert.equal(f.publish.caption, 'Typed meanwhile');
  }
  // A row made meanwhile only to choose a file still gets the caption.
  const row = fixture({ during: (x) => { x.publish = { caption: '' }; } });
  assert.equal((await row.write()).saved, true); assert.ok(row.publish.caption);
});

test('model problems save nothing and long captions fit Instagram', async (t) => {
  t.mock.method(console, 'warn', () => {});
  for (const [options, message] of [[{ reply: new Error('key sk-secret rejected') }, /could not write/], [{ reply: '  ' }, /empty caption/], [{ models: 0 }, /No AI model/]]) {
    const f = fixture(options);
    await assert.rejects(f.write(), (e) => message.test(e.message) && !/sk-secret/.test(e.message)); assert.equal(f.publish, null);
  }
  assert.equal((await fixture({ reply: 'x'.repeat(3000) }).write()).caption.length, 2200);
});

test('only people who can edit the project can spend AI on it', async () => {
  for (const [options, status] of [[{ role: null }, 401], [{ role: 'client' }, 403], [{ role: 'sponsor' }, 403], [{ allowed: false }, 403], [{ visible: false }, 404]]) {
    const f = fixture(options); assert.equal((await f.post()).status, status); assert.equal(f.prompts.length, 0); assert.equal(f.publish, null);
  }
  assert.equal((await fixture({ role: 'super_admin', allowed: false }).post()).status, 200);
  assert.equal((await fixture({ publish: { caption: 'Mine' } }).post()).status, 409);
});
