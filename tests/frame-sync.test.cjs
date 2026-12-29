/* eslint-disable @typescript-eslint/no-require-imports -- Standalone regression harness. */
// Frame.io review sync: signature verification, payload parsing and the webhook route with Frame.io and the database
// mocked. The mapping, replays and RLS are covered by tests/frame-sync-db.sql.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { loader } = require('./planning-workflow.test.cjs');

// ---------- Fixtures from the Frame.io V4 docs ----------
// Webhook payload, https://developer.frame.io/platform/v4/docs/guides/webhooks ("file.ready" example). The account and
// resource ids are the documented ones; the guide's other ids are stand-ins of the same shape.
const DOC_EVENT = {
  account: { id: '6f70f1bd-7e89-4a7e-b4d3-7e576585a181' },
  project: { id: '7e46e495-4444-4555-8649-bee4d391a997' },
  resource: { id: 'd3075547-4e64-45f0-ad12-d075660eddd2', type: 'file' },
  type: 'file.ready',
  user: { id: '56556a3f-859f-4b38-b6c6-e8625b5da8a5' },
  workspace: { id: '382fd2d7-9f4c-4b9d-a1a5-d0d8c4b4f9a1' },
};
// Signature headers as documented: X-Frameio-Request-Timestamp 1604004499 and "v0=" + 64 hex characters.
const DOC_TIMESTAMP = '1604004499';
const DOC_SIGNATURE = 'v0=a77ce6856e609c884575c2fd211d07a9ad1c3f72e19c06ff710e8f086ffca883';
// Show metadata, https://developer.frame.io/platform/v4/api-reference/metadata/show (the documented value shape, with
// the field named and labelled the way a Status select is).
const DOC_METADATA = {
  data: {
    file_id: 'd3075547-4e64-45f0-ad12-d075660eddd2',
    metadata: [
      { field_definition_id: '0b0d5b77-1b2c-4d0d-9a3e-2f1a7c1d0001', field_definition_name: 'Notes', field_type: 'text', mutable: true, value: 'Trim the intro' },
      { field_definition_id: '0b0d5b77-1b2c-4d0d-9a3e-2f1a7c1d0002', field_definition_name: 'Status', field_type: 'select', mutable: true,
        value: [{ display_name: 'Approved', id: 'd7e4d6c3-2f50-46c6-8ad4-6d8d761d3320' }] },
    ],
  },
};

const utils = () => loader()('lib/integrations/providers/frame-utils.ts');
const event = (type, extra = {}) => ({ ...DOC_EVENT, type, ...extra });

test('signature: v0=HMAC-SHA256 of v0:timestamp:body, as the Frame.io sample computes it', () => {
  const { verifySignature, signPayload } = utils();
  const secret = 'whsec_test', raw = JSON.stringify(DOC_EVENT), now = Number(DOC_TIMESTAMP) + 30;
  // The docs' Python sample: 'v0={}'.format(hmac.new(secret, 'v0:{}:{}'.format(req_time, body), sha256).hexdigest())
  const sample = 'v0=' + crypto.createHmac('sha256', secret).update('v0:' + DOC_TIMESTAMP + ':' + raw).digest('hex');
  assert.equal(signPayload(secret, DOC_TIMESTAMP, raw), sample);
  assert.match(sample, /^v0=[0-9a-f]{64}$/);
  assert.equal(sample.length, DOC_SIGNATURE.length);
  assert.equal(verifySignature(raw, DOC_TIMESTAMP, sample, secret, now), true);
  assert.equal(verifySignature(raw, DOC_TIMESTAMP, DOC_SIGNATURE, secret, now), false, 'a signature made with another secret');
  assert.equal(verifySignature(raw + ' ', DOC_TIMESTAMP, sample, secret, now), false, 'a changed body');
  assert.equal(verifySignature(raw, String(Number(DOC_TIMESTAMP) + 1), sample, secret, now), false, 'a changed timestamp');
  assert.equal(verifySignature(raw, DOC_TIMESTAMP, sample.slice(3), secret, now), false, 'the v0= prefix is required');
  assert.equal(verifySignature(raw, DOC_TIMESTAMP, sample, 'whsec_other', now), false);
});

test('signature: stale, future, missing or malformed requests are refused', () => {
  const { verifySignature, signPayload, SIGNATURE_WINDOW_SECONDS } = utils();
  const secret = 's', raw = '{}', ts = DOC_TIMESTAMP, sig = signPayload(secret, ts, raw), at = Number(ts);
  assert.equal(SIGNATURE_WINDOW_SECONDS, 300);
  assert.equal(verifySignature(raw, ts, sig, secret, at + 300), true);
  assert.equal(verifySignature(raw, ts, sig, secret, at + 301), false, 'older than five minutes');
  assert.equal(verifySignature(raw, ts, sig, secret, at - 301), false, 'from the future');
  assert.equal(verifySignature(raw, null, sig, secret, at), false);
  assert.equal(verifySignature(raw, ts, null, secret, at), false);
  assert.equal(verifySignature(raw, ts, sig, '', at), false, 'no secret saved must never verify');
  assert.equal(verifySignature(raw, '16040x4499', sig, secret, at), false);
  assert.equal(verifySignature(raw, ts, 'v0=' + 'é'.repeat(64), secret, at), false, 'odd bytes do not throw');
});

test('payload: the documented event parses to lower-case ids and is not acted on unless subscribed', () => {
  const { parseEvent, FRAME_EVENTS } = utils();
  const ev = parseEvent(DOC_EVENT);
  assert.deepEqual(ev, {
    type: 'file.ready', handled: false, resourceId: 'd3075547-4e64-45f0-ad12-d075660eddd2', resourceType: 'file',
    accountId: '6f70f1bd-7e89-4a7e-b4d3-7e576585a181', projectId: '7e46e495-4444-4555-8649-bee4d391a997',
    workspaceId: '382fd2d7-9f4c-4b9d-a1a5-d0d8c4b4f9a1', userId: '56556a3f-859f-4b38-b6c6-e8625b5da8a5',
  });
  assert.deepEqual([...FRAME_EVENTS], ['file.upload.completed', 'file.versioned', 'metadata.value.updated']);
  for (const type of FRAME_EVENTS) assert.equal(parseEvent(event(type)).handled, true, type);
  assert.equal(parseEvent(event('file.versioned', { resource: { id: 'D3075547-4E64-45F0-AD12-D075660EDDD2', type: 'version_stack' } })).resourceId, 'd3075547-4e64-45f0-ad12-d075660eddd2');
  assert.equal(parseEvent(event('comment.created', { project: undefined })).projectId, '');
  for (const bad of [null, 'x', [], {}, { type: 'file.versioned' }, { type: 'file.versioned', resource: { id: 'not-a-uuid' } }, { resource: { id: DOC_EVENT.resource.id } }]) {
    assert.equal(parseEvent(bad), null);
  }
});

test('payload: replays share a key; an upload and its file.versioned count as one new cut', () => {
  const { eventKey, parseEvent } = utils();
  const up = parseEvent(event('file.upload.completed')), ver = parseEvent(event('file.versioned'));
  assert.equal(eventKey(up, '1'), eventKey(ver, '2'));
  assert.equal(eventKey(up, '1'), 'version:d3075547-4e64-45f0-ad12-d075660eddd2');
  // file.versioned that names the version stack keys on the stack's newest file.
  assert.equal(eventKey(parseEvent(event('file.versioned', { resource: { id: '11111111-1111-4111-8111-111111111111', type: 'version_stack' } })), '3', DOC_EVENT.resource.id), eventKey(up, '1'));
  const meta = parseEvent(event('metadata.value.updated'));
  assert.notEqual(eventKey(meta, DOC_TIMESTAMP, undefined, 'Approved'), eventKey(meta, DOC_TIMESTAMP, undefined, 'Changes Requested'));
  assert.equal(eventKey(meta, DOC_TIMESTAMP), eventKey(meta, DOC_TIMESTAMP), 'a redelivery of one request');
  assert.notEqual(eventKey(meta, DOC_TIMESTAMP), eventKey(meta, '1604004500'), 'a later change to the same file');
});

test('metadata: the Status value is read from the documented response shape', () => {
  const { statusFromMetadata } = utils();
  assert.equal(statusFromMetadata(DOC_METADATA), 'Approved');
  assert.equal(statusFromMetadata(DOC_METADATA, ' status '), 'Approved');
  assert.equal(statusFromMetadata(DOC_METADATA, 'Notes'), 'Trim the intro');
  assert.equal(statusFromMetadata(DOC_METADATA, 'Review state'), '');
  const withValue = (value) => ({ data: { metadata: [{ field_definition_name: 'Status', field_type: 'select', value }] } });
  assert.equal(statusFromMetadata(withValue([])), '', 'a cleared status');
  assert.equal(statusFromMetadata(withValue(null)), '');
  assert.equal(statusFromMetadata(withValue([{ id: 'x', display_name: ' Needs Review ' }, { id: 'y', display_name: 'Approved' }])), 'Needs Review');
  for (const bad of [null, {}, { data: {} }, { data: { metadata: 'x' } }, { data: { metadata: [null, 3] } }]) assert.equal(statusFromMetadata(bad), '');
});

test('settings: status mapping lines the database would skip are reported; the webhook body lists the three review events', () => {
  const { statusMapProblems, webhookBody, webhookUrl } = utils();
  assert.deepEqual(statusMapProblems(''), []);
  assert.deepEqual(statusMapProblems('Needs Review=In Review, In Progress = editing,\nApproved=Approved, Delivered=approved, Changes Requested=needs_revision'), []);
  assert.deepEqual(statusMapProblems('Comment=Needs Revision, New version=Needs Revision, Changes Requested=Ignore'), ['Comment=Needs Revision','New version=Needs Revision','Changes Requested=Ignore']);
  assert.deepEqual(statusMapProblems('Approved=Done, nonsense, =Approved, Final=Approved'), ['Approved=Done', 'nonsense', '=Approved']);
  const url = webhookUrl('https://board.example/', '20000000-0000-0000-0000-000000000001');
  assert.equal(url, 'https://board.example/api/webhooks/frame?ws=20000000-0000-0000-0000-000000000001');
  assert.deepEqual(webhookBody(url), { data: { name: 'Production board status sync', url, events: ['file.upload.completed', 'file.versioned', 'metadata.value.updated'] } });
});

// ---------- The route ----------
const WS = '20000000-0000-0000-0000-000000000001';
const SECRET = 'whsec_route';
const FILE = DOC_EVENT.resource.id, FRAME_PROJECT = DOC_EVENT.project.id, ACCT = DOC_EVENT.account.id;
const FOLDER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', STACK = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', OLD = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
// public.frame_status_pairs with no workspace mapping (app.frame_status_map's defaults).
const DEFAULT_PAIRS = [
  { signal: 'approved', status: 'approved' }, { signal: 'changes requested', status: 'needs_revision' }, { signal: 'delivered', status: 'approved' },
  { signal: 'in progress', status: 'editing' }, { signal: 'needs review', status: 'in_review' }, { signal: 'new version', status: 'in_review' },
];
// A Status select without "Changes Requested", the shape of
// https://developer.frame.io/platform/v4/api-reference/metadata-fields/metadata-field-definitions-index
const STATUS_FIELD_ID = '0b0d5b77-1b2c-4d0d-9a3e-2f1a7c1d0002';
const OPT = { progress: 'e1000000-0000-4000-8000-000000000001', review: 'e1000000-0000-4000-8000-000000000002', approved: 'd7e4d6c3-2f50-46c6-8ad4-6d8d761d3320', delivered: 'e1000000-0000-4000-8000-000000000004' };
const STATUS_OPTIONS = [
  { id: OPT.progress, display_name: 'In Progress' }, { id: OPT.review, display_name: 'Needs Review' },
  { id: OPT.approved, display_name: 'Approved' }, { id: OPT.delivered, display_name: 'Delivered' },
];
const STATUS_DEF = { id: STATUS_FIELD_ID, name: 'Status', field_type: 'select', mutable: true, field_configuration: { options: STATUS_OPTIONS } };

function routeFixture({ links = [{ frame_asset_id: null }], connected = true, secret = { webhookSecret: SECRET, accessToken: 'tok' }, config = {}, outcome = 'updated', rpcError = null, frame = {}, echo = false } = {}) {
  const calls = { rpc: [], fetch: [], checked: [], after: [], emails: 0, automations: 0 };
  const admin = {
    from: () => { const q = { select: () => q, eq: () => q, then: (ok) => ok({ data: links, error: null }) }; return q; },
    rpc: async (name, args) => {
      calls.rpc.push([name, args]);
      if (rpcError) return { error: { message: rpcError } };
      if (name === 'frame_push_echo') return { data: echo };
      if (name === 'claim_frame_pushes') return { data: [] };
      return { data: { outcome } };
    },
  };
  const fetchMock = async (url, init = {}) => {
    const path = String(url).replace('https://api.frame.io/v4', '');
    calls.fetch.push([init.method || 'GET', path, init.headers && init.headers.Authorization]);
    const hit = Object.keys(frame).find((k) => path.startsWith(k));
    const res = hit ? frame[hit] : { status: 404, body: {} };
    return new Response(JSON.stringify(res.body || {}), { status: res.status || 200 });
  };
  const load = loader({
    '@/lib/supabase/admin': { supabaseAdmin: () => admin },
    '@/lib/integrations/secrets': {
      getIntegration: async () => (connected ? { secret, config } : null),
      markChecked: async (ws, provider, error) => { calls.checked.push([ws, provider, error]); },
    },
    '@/lib/email/notifications': { sendQueuedEmails: async () => { calls.emails++; } },
    '@/lib/automations/run': { runAutomations: async () => { calls.automations++; } },
    '@/lib/email/invite': { baseUrlFor: () => 'https://board.example' },
    'next/server': { NextResponse: { json: Response.json.bind(Response) }, after: (fn) => { calls.after.push(fn); } },
  });
  const { POST } = load('app/api/webhooks/frame/route.ts');
  const { signPayload } = load('lib/integrations/providers/frame-utils.ts');
  const send = async (body, opts = {}) => {
    const raw = typeof body === 'string' ? body : JSON.stringify(body);
    const ts = opts.timestamp || String(Math.floor(Date.now() / 1000));
    const realFetch = global.fetch;
    global.fetch = fetchMock;
    try {
      return await POST(new Request('https://board.example/api/webhooks/frame?ws=' + (opts.ws === undefined ? WS : opts.ws), {
        method: 'POST', body: raw,
        headers: { 'x-frameio-request-timestamp': ts, 'x-frameio-signature': opts.signature || signPayload(opts.secret || SECRET, ts, raw), 'user-agent': 'Frame.io V4 API' },
      }));
    } finally { global.fetch = realFetch; }
  };
  return { send, calls };
}

test('route: nothing is read or written without a valid signature', async () => {
  const cases = [
    [routeFixture(), { secret: 'whsec_wrong' }],
    [routeFixture(), { signature: DOC_SIGNATURE }],
    [routeFixture(), { timestamp: String(Math.floor(Date.now() / 1000) - 3600) }],
    [routeFixture(), { ws: 'not-a-workspace' }],
    [routeFixture({ connected: false }), {}],
    [routeFixture({ secret: { accessToken: 'tok' } }), { secret: '' }],
  ];
  for (const [f, opts] of cases) {
    const res = await f.send(event('file.versioned'), opts);
    assert.equal(res.status, 401);
    assert.equal(f.calls.rpc.length + f.calls.fetch.length, 0);
  }
});

test('route: an upload on a project-level link applies without calling Frame.io, then sends what the change queued', async () => {
  const f = routeFixture();
  const res = await f.send(event('file.upload.completed'));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, outcome: 'updated' });
  assert.equal(f.calls.fetch.length, 0);
  assert.deepEqual(f.calls.rpc, [['apply_frame_event', {
    p_workspace: WS, p_event_id: 'version:' + FILE, p_event_type: 'file.upload.completed', p_frame_project: FRAME_PROJECT,
    p_resource: FILE, p_ids: [], p_siblings: [], p_stack: null, p_label: null,
  }]]);
  assert.equal(f.calls.after.length, 1);
  await f.calls.after[0]();
  assert.deepEqual([f.calls.emails, f.calls.automations], [1, 1]);
  assert.deepEqual(f.calls.rpc.slice(1), [['claim_frame_pushes', { p_workspace: WS, p_limit: 25 }]], 'and sends the Frame.io status the upload queued');
});

test('route: a Status change reads the label from Frame.io with the saved token', async () => {
  const f = routeFixture({ outcome: 'unchanged', frame: { ['/accounts/' + ACCT + '/files/' + FILE + '/metadata']: { body: DOC_METADATA } } });
  const res = await f.send(event('metadata.value.updated'), { timestamp: String(Math.floor(Date.now() / 1000)) });
  assert.equal(res.status, 200);
  assert.deepEqual(f.calls.fetch, [['GET', '/accounts/' + ACCT + '/files/' + FILE + '/metadata', 'Bearer tok']]);
  assert.deepEqual(f.calls.rpc.map((c) => c[0]), ['frame_push_echo', 'apply_frame_event'], 'checked against the board\'s own pushes first');
  const args = f.calls.rpc[1][1];
  assert.equal(args.p_label, 'Approved');
  assert.match(args.p_event_id, new RegExp('^metadata\\.value\\.updated:' + FILE + ':\\d+:[a-f0-9]{64}$'));
  assert.deepEqual(f.calls.rpc[0][1], { p_workspace: WS, p_event_id: args.p_event_id, p_frame_project: FRAME_PROJECT, p_resource: FILE, p_file: FILE, p_label: 'Approved' });
  assert.equal(f.calls.after.length, 0, 'nothing changed, nothing to send');
});

test('route: Frame.io answering the board\'s own Status write leaves the board alone', async () => {
  const f = routeFixture({ echo: true, frame: { ['/accounts/' + ACCT + '/files/' + FILE + '/metadata']: { body: DOC_METADATA } } });
  const res = await f.send(event('metadata.value.updated'));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, outcome: 'echo' });
  assert.deepEqual(f.calls.rpc.map((c) => c[0]), ['frame_push_echo']);
  assert.equal(f.calls.after.length, 0);

  const failing = routeFixture({ rpcError: 'db down', frame: { ['/accounts/' + ACCT + '/files/' + FILE + '/metadata']: { body: DOC_METADATA } } });
  assert.equal((await failing.send(event('metadata.value.updated'))).status, 503, 'an echo check that fails is retried by Frame.io');
  assert.deepEqual(failing.calls.rpc.map((c) => c[0]), ['frame_push_echo']);
});

test('route: a file in a linked folder is placed by walking up its parents, and a stack by its siblings', async () => {
  const inFolder = routeFixture({ links: [{ frame_asset_id: FOLDER }], frame: {
    ['/accounts/' + ACCT + '/files/' + FILE]: { body: { data: { id: FILE, parent_id: STACK, parent: { id: STACK, type: 'version_stack' } } } },
    ['/accounts/' + ACCT + '/version_stacks/' + STACK]: { body: { data: { id: STACK, parent_id: FOLDER } } },
  } });
  await inFolder.send(event('file.versioned'));
  assert.deepEqual(inFolder.calls.rpc[0][1].p_ids, [STACK, FOLDER]);
  assert.equal(inFolder.calls.rpc[0][1].p_stack, STACK);
  assert.deepEqual(inFolder.calls.fetch.map((c) => c[1]), ['/accounts/' + ACCT + '/files/' + FILE + '?include=parent', '/accounts/' + ACCT + '/version_stacks/' + STACK]);

  const byVersion = routeFixture({ links: [{ frame_asset_id: OLD }, { frame_asset_id: FOLDER }], frame: {
    ['/accounts/' + ACCT + '/files/' + FILE]: { body: { data: { id: FILE, parent_id: STACK, parent: { id: STACK, type: 'version_stack' } } } },
    ['/accounts/' + ACCT + '/version_stacks/' + STACK + '/children?page_size=100&after=page2']: { body: { data: [{ id: OLD, type: 'file' }] } },
    ['/accounts/' + ACCT + '/version_stacks/' + STACK + '/children']: { body: { data: [{ id: FILE, type: 'file' }], links: { next: '?after=page2' } } },
    ['/accounts/' + ACCT + '/version_stacks/' + STACK]: { body: { data: { id: STACK, parent_id: FOLDER } } },
  } });
  await byVersion.send(event('file.versioned'));
  assert.deepEqual(byVersion.calls.rpc[0][1].p_siblings, [OLD]);
  assert.deepEqual(byVersion.calls.rpc[0][1].p_ids, [FILE, STACK, OLD, FOLDER]);
  assert.equal(byVersion.calls.rpc[0][1].p_stack, STACK);
});

test('route: file.versioned that names the stack keys on the newest file, so it matches that file\'s upload', async () => {
  const f = routeFixture({ frame: { ['/accounts/' + ACCT + '/version_stacks/' + STACK]: { body: { data: { id: STACK, parent_id: null, head_version: { id: FILE } } } } } });
  await f.send(event('file.versioned', { resource: { id: STACK, type: 'version_stack' } }));
  const args = f.calls.rpc[0][1];
  assert.equal(args.p_event_id, 'version:' + FILE);
  assert.deepEqual([args.p_resource, args.p_ids, args.p_stack], [STACK, [FILE, STACK], STACK]);
});

test('route: events nobody linked, other accounts and other event types stop early', async () => {
  const unlinked = routeFixture({ links: [], outcome: 'unlinked' });
  assert.deepEqual(await (await unlinked.send(event('metadata.value.updated'))).json(), { ok: true, outcome: 'unlinked' });
  assert.equal(unlinked.calls.fetch.length, 0, 'no Frame.io call for a project nobody linked');
  assert.equal(unlinked.calls.rpc.length, 1, 'but the ledger records it');

  const otherAccount = routeFixture({ config: { accountId: '99999999-9999-4999-8999-999999999999' } });
  assert.deepEqual(await (await otherAccount.send(event('file.versioned'))).json(), { ok: true, outcome: 'ignored' });
  assert.equal(otherAccount.calls.rpc.length, 0);

  const other = routeFixture();
  assert.deepEqual(await (await other.send(event('comment.created'))).json(), { ok: true, outcome: 'ignored' });
  assert.deepEqual(await (await other.send(DOC_EVENT)).json(), { ok: true, outcome: 'ignored' });
  assert.equal(other.calls.rpc.length, 0);
  assert.equal((await other.send('{not json')).status, 400);
});

test('route: an expired token is surfaced in Settings; passing faults ask Frame.io to retry', async () => {
  const expired = routeFixture({ frame: { ['/accounts/' + ACCT + '/files/' + FILE + '/metadata']: { status: 401 } } });
  const res = await expired.send(event('metadata.value.updated'));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, outcome: 'no_credentials' });
  assert.equal(expired.calls.rpc.length, 0, 'not recorded, so the change is not marked as handled');
  assert.equal(expired.calls.checked.length, 1);
  assert.deepEqual(expired.calls.checked[0].slice(0, 2), [WS, 'frame']);
  assert.match(expired.calls.checked[0][2], /expired/);

  const down = routeFixture({ frame: { ['/accounts/' + ACCT + '/files/' + FILE + '/metadata']: { status: 502 } } });
  assert.equal((await down.send(event('metadata.value.updated'))).status, 503, 'Frame.io retries 503, never 500');
  assert.equal(down.calls.rpc.length, 0);

  const dbDown = routeFixture({ rpcError: 'connection reset' });
  assert.equal((await dbDown.send(event('file.versioned'))).status, 503);

  const gone = routeFixture({ outcome: 'no_status' });
  assert.equal((await gone.send(event('metadata.value.updated'))).status, 200, 'a deleted file is not an error');
  assert.equal(gone.calls.rpc.length, 0);
  const ambiguous = routeFixture({ links: [{ frame_asset_id: null }, { frame_asset_id: FOLDER }] });
  assert.equal((await (await ambiguous.send(event('file.versioned'))).json()).outcome, 'resource_unavailable');
  assert.equal(ambiguous.calls.rpc.length, 0, 'failed ancestry lookup must never update the whole-project fallback');
});

// ---------- Webhook registration ----------
test('sync: registers the webhook once and stores the signing secret Frame.io returns', async () => {
  const FRAME_WS = DOC_EVENT.workspace.id;
  const saved = [], requests = [];
  let hooks = [];
  const admin = {
    rpc: async (name, args) => {
      if (name === 'frame_status_pairs') return { data: DEFAULT_PAIRS, error: null };
      if (name === 'claim_frame_pushes') return { data: [], error: null };
      saved.push([name, args]);
      return { error: null };
    },
    from: () => { const q = { select: () => q, eq: () => q, not: () => q, then: (ok) => ok({ count: 2 }) }; return q; },
  };
  const realFetch = global.fetch, realBase = process.env.APP_BASE_URL;
  global.fetch = async (url, init = {}) => {
    const path = String(url).replace('https://api.frame.io/v4', ''), method = init.method || 'GET';
    requests.push([method, path, init.body ? JSON.parse(init.body) : null]);
    if (path === '/accounts') return Response.json({ data: [{ id: ACCT, display_name: 'Studio' }] });
    if (path === '/accounts/' + ACCT + '/workspaces') return Response.json({ data: [{ id: FRAME_WS, name: 'Main' }] });
    if (path === '/accounts/' + ACCT + '/metadata/field_definitions?page_size=100') return Response.json({ data: [STATUS_DEF], links: { next: null } });
    if (path === '/accounts/' + ACCT + '/workspaces/' + FRAME_WS + '/webhooks' && method === 'GET') return Response.json({ data: hooks });
    if (path === '/accounts/' + ACCT + '/workspaces/' + FRAME_WS + '/webhooks' && method === 'POST') {
      hooks = [{ id: 'hook-1', url: JSON.parse(init.body).data.url, active: true }];
      return Response.json({ data: { id: 'hook-1', secret: 'whsec_once' } }, { status: 201 });
    }
    return new Response('{}', { status: 404 });
  };
  try {
    const provider = loader({ '@/lib/supabase/admin': { supabaseAdmin: () => admin } })('lib/integrations/providers/frame.ts').default;
    process.env.APP_BASE_URL = 'http://localhost:3100';
    assert.match((await provider.sync(WS, { accessToken: 'tok' }, {})).summary, /public https URL/);
    assert.equal(requests.filter((r) => r[0] !== 'GET').length, 0, 'no webhook is registered for a local URL');

    process.env.APP_BASE_URL = 'https://board.example';
    const first = await provider.sync(WS, { accessToken: 'tok' }, {});
    assert.equal(first.summary, 'Real-time review sync on. 2 projects linked to Frame.io. Board changes write Editing as In Progress, '
      + 'In Review as Needs Review, Approved as Approved. In Frame.io, add a "Changes Requested" option for Needs Revision.');
    const created = requests.find((r) => r[0] === 'POST');
    assert.deepEqual(created[2], { data: { name: 'Production board status sync', url: 'https://board.example/api/webhooks/frame?ws=' + WS,
      events: ['file.upload.completed', 'file.versioned', 'metadata.value.updated'] } });
    assert.equal(saved.length, 1);
    assert.equal(saved[0][0], 'merge_integration_secret');
    assert.deepEqual(saved[0][1].p_secret, { webhookSecret: 'whsec_once' });
    assert.deepEqual([saved[0][1].p_config.webhook.id, saved[0][1].p_config.webhook.accountId, saved[0][1].p_config.webhook.workspaceId], ['hook-1', ACCT, FRAME_WS]);

    // A second sync with the stored secret and webhook leaves Frame.io alone.
    requests.length = 0;
    await provider.sync(WS, { accessToken: 'tok', webhookSecret: 'whsec_once' }, { webhook: saved[0][1].p_config.webhook });
    assert.equal(requests.filter((r) => r[0] !== 'GET').length, 0);
    assert.equal(saved.length, 1);
  } finally { global.fetch = realFetch; if (realBase === undefined) delete process.env.APP_BASE_URL; else process.env.APP_BASE_URL = realBase; }
});

test('connect: a mapping line the database cannot use is refused before anything is saved', async () => {
  const provider = loader({ '@/lib/supabase/admin': { supabaseAdmin: () => ({}) } })('lib/integrations/providers/frame.ts').default;
  assert.match(await provider.verify({ accessToken: 'tok' }, { statusMap: 'Approved=Done' }), /Check these entries: Approved=Done/);
  assert.match(await provider.verify({}, {}), /client ID and client secret, or an access token/);
});

// ---------- Board -> Frame.io ----------
test('push helpers: the Status field, what a label means and which option to write', () => {
  const { readStatusField, statusOfLabel, pushCandidates, pushOption, statusWriteBody } = utils();
  const meta = (label, extra = {}) => ({ data: { metadata: [
    { field_definition_id: '0b0d5b77-1b2c-4d0d-9a3e-2f1a7c1d0001', field_definition_name: 'Notes', field_type: 'text', mutable: true, value: 'x' },
    { field_definition_id: STATUS_FIELD_ID, field_definition_name: 'Status', field_type: 'select', mutable: true,
      value: label ? [{ id: OPT.review, display_name: label }] : [], field_options: [...STATUS_OPTIONS, { id: 'not-a-uuid', display_name: 'Bad' }], ...extra },
  ] } });
  assert.deepEqual(readStatusField(meta('Needs Review')), { fieldId: STATUS_FIELD_ID, mutable: true, label: 'Needs Review',
    options: STATUS_OPTIONS.map((o) => ({ id: o.id, label: o.display_name })) });
  assert.equal(readStatusField(meta('')).label, '');
  assert.equal(readStatusField(meta('Approved', { mutable: false })).mutable, false);
  assert.equal(readStatusField(meta('Approved'), 'Review state'), null);
  assert.equal(readStatusField(DOC_METADATA).options.length, 0, 'no options listed is not an error');
  for (const bad of [null, {}, { data: { metadata: 'x' } }]) assert.equal(readStatusField(bad), null);

  assert.equal(statusOfLabel(DEFAULT_PAIRS, ' Delivered '), 'approved');
  assert.equal(statusOfLabel(DEFAULT_PAIRS, 'On Hold'), undefined);
  assert.equal(statusOfLabel(DEFAULT_PAIRS, ''), undefined);
  assert.equal(statusOfLabel([{ signal: 'on hold', status: null }], 'On hold'), null, 'a label mapped to Ignore');

  assert.deepEqual(pushCandidates(DEFAULT_PAIRS, 'approved'), ['approved', 'delivered']);
  assert.deepEqual(pushCandidates(DEFAULT_PAIRS, 'in_review'), ['needs review'], 'an upload is not a label');
  assert.deepEqual(pushCandidates(DEFAULT_PAIRS, 'assigned'), []);
  const custom = [{ signal: 'final', status: 'approved' }, { signal: 'client approved', status: 'approved' }];
  assert.deepEqual(pushCandidates(custom, 'approved'), ['final', 'client approved'], 'a custom mapping writes its first label');

  const opts = STATUS_OPTIONS.map((o) => ({ id: o.id, label: o.display_name }));
  assert.deepEqual(pushOption(DEFAULT_PAIRS, 'approved', opts), { id: OPT.approved, label: 'Approved' });
  assert.deepEqual(pushOption(DEFAULT_PAIRS, 'approved', opts.filter((o) => o.label !== 'Approved')), { id: OPT.delivered, label: 'Delivered' });
  assert.equal(pushOption(DEFAULT_PAIRS, 'needs_revision', opts), null);
  assert.deepEqual(statusWriteBody(['f1', 'f2'], STATUS_FIELD_ID, OPT.approved),
    { data: { file_ids: ['f1', 'f2'], values: [{ field_definition_id: STATUS_FIELD_ID, value: [OPT.approved] }] } });
});

const F1 = 'f1000000-0000-4000-8000-000000000001', F2 = 'f1000000-0000-4000-8000-000000000002', F3 = 'f1000000-0000-4000-8000-000000000003';
const F4 = 'f1000000-0000-4000-8000-000000000004', F5 = 'f1000000-0000-4000-8000-000000000005';
const pid = (n) => '30000000-0000-0000-0000-00000000000' + n;
const claim = (n, edit_status, frame_asset_id, extra = {}) => ({ project_id: pid(n), workspace_id: WS, revision: 1, attempts: 0, edit_status,
  frame_project_id: FRAME_PROJECT, frame_asset_id, last_file: null, ...extra });
const fileMeta = (file, label, extra = {}) => ({ data: { file_id: file, metadata: [{ field_definition_id: STATUS_FIELD_ID, field_definition_name: 'Status',
  field_type: 'select', mutable: true, value: label ? [{ id: OPT.review, display_name: label }] : [], field_options: STATUS_OPTIONS, ...extra }] } });

function pushFixture(rows, frame, { connected = true } = {}) {
  const calls = { finished: [], checked: [], fetch: [] };
  const admin = { rpc: async (name, args) => {
    if (name === 'claim_frame_pushes') { calls.claimed = args; return { data: rows, error: null }; }
    if (name === 'frame_status_pairs') return { data: DEFAULT_PAIRS, error: null };
    if (name === 'finish_frame_push') { calls.finished.push(args); return { data: args.p_outcome, error: null }; }
    throw new Error('unexpected rpc ' + name);
  } };
  const { drainFramePushes } = loader({
    '@/lib/supabase/admin': { supabaseAdmin: () => admin },
    '@/lib/integrations/secrets': {
      getIntegration: async () => (connected ? { secret: { accessToken: 'tok' }, config: { webhook: { accountId: ACCT } } } : null),
      markChecked: async (ws, provider, error) => { calls.checked.push(error); },
    },
  })('lib/integrations/providers/frame-push.ts');
  const run = async (ws = WS) => {
    const realFetch = global.fetch;
    global.fetch = async (url, init = {}) => {
      const path = String(url).replace('https://api.frame.io/v4', ''), method = init.method || 'GET';
      calls.fetch.push([method, path, init.body ? JSON.parse(init.body) : null]);
      const res = frame[method + ' ' + path];
      if (!res) return new Response('{}', { status: 404 });
      return new Response(res.status === 204 ? null : JSON.stringify(res.body || {}), { status: res.status || 200 });
    };
    try { return await drainFramePushes(ws); } finally { global.fetch = realFetch; }
  };
  return { run, calls };
}
const outcomes = (calls) => Object.fromEntries(calls.finished.map((f) => [f.p_project, [f.p_outcome, f.p_label || f.p_error || null, f.p_file]]));

test('push: board statuses are written to the newest cut, one call per option, and agreeing cuts are left alone', async () => {
  const A = '/accounts/' + ACCT;
  const f = pushFixture([
    claim(1, 'approved', F1), claim(2, 'approved', F2), claim(3, 'approved', F3), claim(4, 'needs_revision', F4),
    claim(5, 'assigned', F5), claim(6, 'in_review', FOLDER, { last_file: F5 }), claim(7, 'editing', STACK),
  ], {
    ['GET ' + A + '/files/' + F1 + '?include=parent']: { body: { data: { id: F1, parent: { id: FOLDER, type: 'folder' } } } },
    ['GET ' + A + '/files/' + F2 + '?include=parent']: { body: { data: { id: F2, parent: { id: STACK, type: 'version_stack' } } } },
    ['GET ' + A + '/version_stacks/' + STACK]: { body: { data: { id: STACK, head_version: { id: OLD } } } },
    ['GET ' + A + '/files/' + F3 + '?include=parent']: { body: { data: { id: F3 } } },
    ['GET ' + A + '/files/' + F4 + '?include=parent']: { body: { data: { id: F4 } } },
    ['GET ' + A + '/files/' + F5 + '?include=parent']: { body: { data: { id: F5 } } },
    ['GET ' + A + '/files/' + F1 + '/metadata']: { body: fileMeta(F1, 'Needs Review') },
    ['GET ' + A + '/files/' + OLD + '/metadata']: { body: fileMeta(OLD, '') },
    ['GET ' + A + '/files/' + F3 + '/metadata']: { body: fileMeta(F3, 'Delivered') },
    ['GET ' + A + '/files/' + F4 + '/metadata']: { body: fileMeta(F4, 'Needs Review') },
    ['GET ' + A + '/files/' + F5 + '/metadata']: { body: fileMeta(F5, '') },
    ['PATCH ' + A + '/projects/' + FRAME_PROJECT + '/metadata/values']: { status: 204 },
  });
  const out = await f.run();
  assert.deepEqual(f.calls.claimed, { p_workspace: WS, p_limit: 25 });
  assert.deepEqual(outcomes(f.calls), {
    [pid(1)]: ['pushed', 'Approved', F1],
    [pid(2)]: ['pushed', 'Approved', OLD],
    [pid(3)]: ['in_sync', null, F3],
    [pid(4)]: ['no_option', 'Add a "Changes Requested" option to the Frame.io Status field so Needs Revision on the board can be written to Frame.io.', F4],
    [pid(5)]: ['skipped', null, null],
    [pid(6)]: ['pushed', 'Needs Review', F5],
    [pid(7)]: ['pushed', 'In Progress', OLD],
  });
  const writes = f.calls.fetch.filter((c) => c[0] === 'PATCH');
  assert.deepEqual(writes.map((w) => w[2]), [
    { data: { file_ids: [F1, OLD], values: [{ field_definition_id: STATUS_FIELD_ID, value: [OPT.approved] }] } },
    { data: { file_ids: [F5], values: [{ field_definition_id: STATUS_FIELD_ID, value: [OPT.review] }] } },
    { data: { file_ids: [OLD], values: [{ field_definition_id: STATUS_FIELD_ID, value: [OPT.progress] }] } },
  ], 'cuts that take the same option share one call');
  assert.ok(f.calls.fetch.some((c) => c[1] === A + '/files/' + FOLDER + '?include=parent'), 'a folder link is checked once, then the newest upload is used');
  assert.deepEqual(f.calls.checked, ['Add a "Changes Requested" option to the Frame.io Status field so Needs Revision on the board can be written to Frame.io.']);
  assert.deepEqual(out, { pushed: 4, inSync: 1, waiting: 0, problems: f.calls.checked });
});

test('push: a rate limit waits a minute, a refused write is kept with its reason, a lost credential stops the run', async () => {
  const A = '/accounts/' + ACCT;
  const base = {
    ['GET ' + A + '/files/' + F1 + '?include=parent']: { body: { data: { id: F1 } } },
    ['GET ' + A + '/files/' + F1 + '/metadata']: { body: fileMeta(F1, 'Needs Review') },
  };
  const limited = pushFixture([claim(1, 'approved', F1)], { ...base, ['PATCH ' + A + '/projects/' + FRAME_PROJECT + '/metadata/values']: { status: 429 } });
  assert.deepEqual(await limited.run(), { pushed: 0, inSync: 0, waiting: 1, problems: [] });
  assert.deepEqual([limited.calls.finished[0].p_outcome, limited.calls.finished[0].p_retry_seconds], ['retry', 60]);

  const refused = pushFixture([claim(1, 'approved', F1)], { ...base,
    ['PATCH ' + A + '/projects/' + FRAME_PROJECT + '/metadata/values']: { status: 422, body: { errors: [{ detail: 'Option is archived' }] } } });
  await refused.run();
  assert.deepEqual([refused.calls.finished[0].p_outcome, refused.calls.finished[0].p_error], ['failed', 'Frame.io returned HTTP 422: Option is archived.']);
  assert.deepEqual(refused.calls.checked, ['Frame.io refused a status write: Frame.io returned HTTP 422: Option is archived.']);

  const locked = pushFixture([claim(1, 'approved', F1)], { ...base, ['GET ' + A + '/files/' + F1 + '/metadata']: { body: fileMeta(F1, 'Needs Review', { mutable: false }) } });
  await locked.run();
  assert.equal(locked.calls.finished[0].p_outcome, 'no_field');
  assert.equal(locked.calls.fetch.filter((c) => c[0] === 'PATCH').length, 0);

  const expired = pushFixture([claim(1, 'approved', F1), claim(2, 'approved', F2)], { ...base, ['GET ' + A + '/files/' + F1 + '/metadata']: { status: 401 } });
  await expired.run();
  assert.deepEqual(expired.calls.finished.map((x) => [x.p_outcome, x.p_retry_seconds]), [['retry', 900], ['retry', 900]], 'nothing else is tried with a dead credential');
  assert.equal(expired.calls.checked.length, 1);

  const gone = pushFixture([claim(1, 'approved', F1)], {}, { connected: false });
  await gone.run();
  assert.deepEqual(gone.calls.finished.map((x) => x.p_outcome), ['skipped']);
  assert.equal(gone.calls.fetch.length, 0);
});

test('push route: members send their own workspace, the scheduler sends every workspace', async () => {
  const runs = [];
  let member = { ctx: { workspace_id: WS, role: 'editor' } };
  const load = loader({
    '@/lib/integrations/auth': {
      getMember: async () => member, isCron: (req) => req.headers.get('authorization') === 'Bearer cron',
      deny: (error, status) => Response.json({ error }, { status }),
    },
    '@/lib/integrations/providers/frame-push': { drainFramePushes: async (ws) => { runs.push(ws); return { pushed: 1, inSync: 0, waiting: 0, problems: ['x'] }; } },
    '@/lib/operations/worker': { observedWorker: async (job, ws, work) => { runs.push(job); return work(); } },
    'next/server': { NextResponse: { json: Response.json.bind(Response) } },
  });
  const { POST, GET } = load('app/api/integrations/frame/push/route.ts');
  const req = (method, auth) => new Request('https://board.example/api/integrations/frame/push', { method, headers: auth ? { authorization: auth } : {} });
  assert.deepEqual(await (await POST(req('POST'))).json(), { pushed: 1, inSync: 0, waiting: 0 }, 'problems stay in Settings');
  assert.deepEqual(runs, [WS]);
  runs.length = 0;
  assert.equal((await GET(req('GET', 'Bearer cron'))).status, 200);
  assert.deepEqual(runs, ['frame-push', null]);
  runs.length = 0;
  assert.equal((await GET(req('GET'))).status, 401);
  member = { ctx: { workspace_id: WS, role: 'client' } };
  assert.equal((await POST(req('POST'))).status, 403);
  member = null;
  assert.equal((await POST(req('POST'))).status, 401);
  assert.deepEqual(runs, []);
});

// ---------- The project drawer ----------
function drawerFixture(role, frameUrl, editing, { key = 'frame', editStatus = 'In Review', permissions = [] } = {}) {
  const D = {}, sent = [];
  for (const k of ['statuses','types','channels','accounts','directory','rows','tasks','ideas','brands','notifications','activity','threads','members','invitations','accountMembers','metrics','budgets','deals','invoices','payouts','automations','integrations','customFields','templates','rolePerms','roleConfigs','researchRuns','automationRuns','youtube','contentEntries','statusEvents','workloadSnaps','inbox','viewStates']) D[k] = [];
  Object.assign(D, { ws: { id: 'ws', name: 'Studio' }, settings: {}, people: {}, comments: {}, assets: {}, previews: {}, banners: {}, profileEmail: {}, portalDetail: {}, checklist: {}, seen: {}, buffer: { channels: [], posts: [] }, publish: {}, bufferPubs: {}, nameOf: () => '', authorLabel: () => '', assistant: { enabled: false } });
  D.statuses = [{ id: 'status', label: 'Editing', stage: 'post_production', color_token: 'gray', sort: 1 }];
  D.rows = [{ id: 'p1', job: 'QA-1', title: 'Cut one', status: 'Editing', statusId: 'status', g: 'post', editor: '', editStatus, frameUrl, cf: {} }];
  const me = { id: 'user', name: 'Tester', email: 'test@example.test', dbRole: role === 'admin' ? 'super_admin' : role, uiRole: role, accounts: [], perms: new Set(['projects:view', 'edits:view', ...permissions]), prefs: {} };
  const s = { role, nav: 'projects', panel: true, theme: 'light', view: 'table', person: 'All', ftype: {}, fchannel: {}, fstatus: {}, sort: 'default', hidden: {}, groupBy: 'stage', closed: {}, q: '', menu: '', added: {}, openJob: 'QA-1', dTab: 'overview',
    cellEdit: editing ? { job: 'QA-1', key, src: 'dr' } : null, ceText: editing || null };
  const A = new Proxy({ setField: (r, k, val, extra) => sent.push([r.id, k, val, extra.text]) }, { get: (t, k) => t[k] || (() => {}) });
  const { computeVals } = loader()('lib/studio/vals.js');
  const view = computeVals({ D, me, s, A, set: () => {}, now: new Date('2026-11-29T12:00:00Z') });
  return { view, sent, field: (view.dr.rail.find((g) => g.title === 'Review') || { fields: [] }).fields[0] };
}

test('drawer: a Super Admin links Frame.io once from the Review row; editors only open it', () => {
  const LINK = 'https://next.frame.io/project/7e46e495-4444-4555-8649-bee4d391a997/view/d3075547-4e64-45f0-ad12-d075660eddd2';
  const empty = drawerFixture('admin', '');
  assert.deepEqual([empty.field.key, empty.field.text, empty.field.emptyText, empty.field.can], ['frame', '', 'Link Frame.io', true]);
  assert.equal(typeof empty.field.open, 'function');

  const editing = drawerFixture('admin', '', LINK);
  assert.equal(editing.view.ce.label, 'Frame.io review');
  assert.match(editing.view.ce.placeholder, /Frame\.io project, folder or file link/);
  editing.view.ce.save();
  assert.deepEqual(editing.sent, [['p1', 'frameUrl', LINK, 'linked the Frame.io review on']]);

  const linked = drawerFixture('admin', LINK, LINK);
  assert.deepEqual([linked.field.text, linked.field.href, linked.view.ce.clearLabel], ['Open in Frame.io', LINK, 'Unlink Frame.io']);
  linked.view.ce.clear();
  assert.deepEqual(linked.sent, [['p1', 'frameUrl', '', 'unlinked the Frame.io review on']]);

  const editor = drawerFixture('editor', LINK);
  assert.deepEqual([editor.field.text, editor.field.href, editor.field.can, editor.field.open], ['Open in Frame.io', LINK, false, undefined]);
  assert.equal(drawerFixture('editor', '').field, undefined, 'nothing to show an editor on an unlinked project');
});

test('manual Needs Edits from the drawer and project status picker changes the edit, including an edit still in progress', () => {
  const permissions = ['edits:edit', 'projects:edit'];
  for (const editStatus of ['In Review', 'Editing']) {
    const f = drawerFixture('manager', '', 'Editing', { key: 'status', editStatus, permissions });
    f.view.dr.nextStep.others.find(action => action.label === 'Mark as Needs Edits').pick();
    f.view.ce.status.requestEdits();
    const update = ['p1', 'editStatus', 'Needs Revision', 'requested edit revisions on'];
    assert.deepEqual(f.sent, [update, update]);
  }
  for (const [editStatus, grants] of [['Approved', permissions], ['Editing', ['projects:edit']]]) {
    const f = drawerFixture('manager', '', 'Editing', { key: 'status', editStatus, permissions: grants });
    assert.equal(f.view.ce.status.requestEdits, null);
    assert.equal(f.view.dr.nextStep.others.some(action => action.label === 'Mark as Needs Edits'), false);
  }
});
