/* eslint-disable @typescript-eslint/no-require-imports -- Standalone regression harness. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { NextRequest } = require('next/server');
const { loader } = require('./planning-workflow.test.cjs');

process.env.SUPABASE_SECRET_KEY = 'offline-test-only';
const BASE = 'https://studio.example.test';
const CLIENT = '123-abc.apps.googleusercontent.com';
const READ = 'https://www.googleapis.com/auth/drive.readonly', FILE = 'https://www.googleapis.com/auth/drive.file';

function fixture(t, { token = {}, tokenStatus = 200, files = 200, saveError = null } = {}) {
  const f = { member: { role: 'super_admin', user_id: 'user-a', workspace_id: 'ws-a' }, rpc: [], checked: [], requests: [], saved: null };
  const supabase = {
    from: () => { const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: { status: 'disconnected', config: { keep: 'me', keyHint: 'old' } } }) }; return q; },
    rpc: async (name, args) => { f.rpc.push({ name, args }); return { error: name === 'set_integration_secret' ? saveError : null }; },
  };
  const load = loader({
    '@/lib/integrations/auth': {
      getMember: async () => f.member && { ctx: f.member, supabase }, isSuperAdmin: (m) => m?.ctx.role === 'super_admin',
      deny: (error, status = 403) => Response.json({ error }, { status }),
    },
    '@/lib/integrations/secrets': { getIntegration: async () => f.saved, markChecked: async (...a) => { f.checked.push(a); } },
    '@/lib/email/invite': { baseUrlFor: () => BASE },
  });
  t.mock.method(console, 'warn', () => {});
  t.mock.method(globalThis, 'fetch', async (url, options = {}) => {
    const u = new URL(url), body = options.body; f.requests.push({ url: u, body });
    if (u.pathname === '/token' && body.get('grant_type') === 'authorization_code') return Response.json({ access_token: 'access-1', refresh_token: 'refresh-1', scope: READ + ' ' + FILE, ...token }, { status: tokenStatus });
    if (u.pathname === '/token') return Response.json({ access_token: 'access-2', scope: token.scope || READ + ' ' + FILE });
    if (u.pathname === '/drive/v3/files') return Response.json(files === 200 ? { files: [] } : { error: { message: 'Drive API disabled' } }, { status: files });
    if (u.pathname === '/drive/v3/about') return Response.json({ user: { emailAddress: 'owner@example.test' } });
    throw new Error('Unexpected outbound URL ' + u);
  });
  const connect = load('app/api/integrations/drive/connect/route.ts'), callback = load('app/api/integrations/drive/callback/route.ts');
  f.start = (fields = { clientId: CLIENT, clientSecret: 'client-secret-1234' }, origin = BASE) => connect.POST(new Request(BASE + '/api/integrations/drive/connect', { method: 'POST', headers: { origin }, body: JSON.stringify({ fields }) }));
  f.finish = async (query, cookie) => {
    const res = await callback.GET(new NextRequest(BASE + '/api/integrations/drive/callback?' + new URLSearchParams(query), { headers: cookie ? { cookie } : {} }));
    const to = new URL(res.headers.get('location'));
    assert.equal(to.origin + to.pathname, BASE + '/admin/workspace');
    assert.match(res.headers.get('set-cookie'), /drive_oauth=;.*Max-Age=0/i, 'the pending sign-in is always cleared');
    return to.searchParams.get('result');
  };
  f.begin = async (fields) => { const res = await f.start(fields); assert.equal(res.status, 200); const url = new URL((await res.json()).url); return { url, state: url.searchParams.get('state'), raw: res.headers.get('set-cookie'), cookie: res.headers.get('set-cookie').split(';')[0] }; };
  return f;
}

test('connecting asks Google for both Drive permissions and keeps the client out of the page and cookie text', async t => {
  const f = fixture(t), s = await f.begin(), q = s.url.searchParams;
  assert.equal(s.url.origin, 'https://accounts.google.com');
  assert.equal(q.get('scope'), READ + ' ' + FILE);
  assert.equal(q.get('redirect_uri'), BASE + '/api/integrations/drive/callback');
  assert.equal(q.get('access_type'), 'offline'); assert.match(q.get('prompt'), /consent/);
  assert.match(s.raw, /HttpOnly/i); assert.match(s.raw, /Secure/i); assert.match(s.raw, /SameSite=lax/i); assert.match(s.raw, /Path=\/api\/integrations\/drive/);
  assert.ok(!(s.raw + s.url).includes('client-secret-1234'));
  assert.equal(f.rpc.length, 0, 'nothing is stored before Google approves');
});

test('an approved sign-in is checked, stored in Vault and reported without secrets', async t => {
  const f = fixture(t), s = await f.begin();
  assert.equal(await f.finish({ code: 'code-1', state: s.state }, s.cookie), 'connected');
  const write = f.rpc.find((r) => r.name === 'set_integration_secret').args;
  assert.deepEqual(write.p_secret, { clientId: CLIENT, clientSecret: 'client-secret-1234', refreshToken: 'refresh-1' });
  assert.equal(write.p_workspace, 'ws-a'); assert.equal(write.p_config.keep, 'me'); assert.equal(write.p_config.account, 'owner@example.test');
  assert.equal(write.p_config.signInEnds, null);
  assert.ok(!/refresh-1|access-1|client-secret/.test(JSON.stringify(write.p_config)));
  assert.equal(f.requests[0].body.get('redirect_uri'), BASE + '/api/integrations/drive/callback');
  assert.deepEqual(f.checked, [['ws-a', 'drive', null]]);
});

test('reconnecting reuses the saved client, and a time-limited sign-in keeps its end date', async t => {
  const f = fixture(t, { token: { refresh_token_expires_in: 604800 } });
  f.saved = { secret: { clientId: CLIENT, clientSecret: 'saved-secret' }, config: {} };
  const s = await f.begin({});
  assert.equal(await f.finish({ code: 'c', state: s.state }, s.cookie), 'connected');
  const write = f.rpc.find((r) => r.name === 'set_integration_secret').args;
  assert.equal(write.p_secret.clientSecret, 'saved-secret');
  const days = (Date.parse(write.p_config.signInEnds) - Date.now()) / 864e5;
  assert.ok(days > 6.9 && days < 7.1);
});

test('a missing, altered, mismatched, expired or borrowed sign-in is refused before Google is called', async t => {
  const f = fixture(t), s = await f.begin(), q = { code: 'c', state: s.state };
  assert.equal(await f.finish(q), 'state');
  assert.equal(await f.finish({ ...q, state: 'x'.repeat(s.state.length) }, s.cookie), 'state');
  assert.equal(await f.finish({ code: 'c' }, s.cookie), 'state');
  const at = s.cookie.length - 8;
  assert.equal(await f.finish(q, s.cookie.slice(0, at) + (s.cookie[at] === 'A' ? 'B' : 'A') + s.cookie.slice(at + 1)), 'state');
  f.member.user_id = 'user-b'; assert.equal(await f.finish(q, s.cookie), 'state'); f.member.user_id = 'user-a';
  f.member.workspace_id = 'ws-b'; assert.equal(await f.finish(q, s.cookie), 'state'); f.member.workspace_id = 'ws-a';
  const real = Date.now(); t.mock.method(Date, 'now', () => real + 601000);
  assert.equal(await f.finish(q, s.cookie), 'state');
  assert.equal(f.requests.length + f.rpc.length, 0);
});

test('only a Super Admin on the dashboard address can start or finish it', async t => {
  const f = fixture(t), s = await f.begin();
  const elsewhere = await f.start(undefined, 'https://other.example.test');
  assert.equal(elsewhere.status, 400); assert.match((await elsewhere.json()).error, /studio\.example\.test/);
  for (const member of [null, ...['manager', 'editor', 'designer', 'client', 'sponsor'].map((role) => ({ role, user_id: 'user-a', workspace_id: 'ws-a' }))]) {
    f.member = member;
    assert.equal((await f.start()).status, 403);
    assert.equal(await f.finish({ code: 'c', state: s.state }, s.cookie), 'signin');
  }
  assert.equal(f.requests.length + f.rpc.length, 0);
});

test('incomplete or malformed client details never reach Google', async t => {
  const f = fixture(t);
  for (const fields of [{}, { clientId: CLIENT }, { clientSecret: 'x' }, { clientId: 'not-a-client', clientSecret: 'x' }]) assert.equal((await f.start(fields)).status, 400);
  assert.equal(f.requests.length, 0);
});

test('each Google outcome gives its own result and stores nothing', async t => {
  const { DRIVE_RESULTS } = loader()('lib/integrations/drive-connect.ts');
  for (const [want, options, query] of [
    ['denied', {}, { error: 'access_denied' }], ['exchange', {}, { error: 'server_error' }],
    ['scopes', { token: { scope: READ } }], ['scopes', { token: { scope: FILE } }],
    ['client', { token: { error: 'invalid_client' }, tokenStatus: 401 }], ['exchange', { token: { error: 'invalid_grant' }, tokenStatus: 400 }],
    ['exchange', { token: { refresh_token: undefined } }], ['api', { files: 403 }],
  ]) {
    t.mock.restoreAll();
    const f = fixture(t, options), s = await f.begin();
    assert.equal(await f.finish({ ...(query || { code: 'c' }), state: s.state }, s.cookie), want, JSON.stringify(options));
    assert.equal(f.rpc.length, 0); assert.ok(DRIVE_RESULTS[want]);
  }
  t.mock.restoreAll();
  const f = fixture(t, { saveError: { message: 'Vault unavailable' } }), s = await f.begin();
  assert.equal(await f.finish({ code: 'c', state: s.state }, s.cookie), 'save');
  assert.equal(f.checked.length, 0);
});

test('Settings only reads known results for Drive', () => {
  const { driveResultFrom, driveResultPath } = loader()('lib/integrations/drive-connect.ts');
  assert.equal(driveResultFrom(new URL(BASE + driveResultPath('scopes')).search), 'scopes');
  for (const q of ['', '?result=scopes', '?integration=drive&result=toString', '?integration=drive&result=<b>', '?integration=gmail&result=scopes']) assert.equal(driveResultFrom(q), null);
});
