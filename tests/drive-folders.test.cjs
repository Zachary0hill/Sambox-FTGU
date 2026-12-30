/* eslint-disable @typescript-eslint/no-require-imports -- Standalone regression harness. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loader } = require('./planning-workflow.test.cjs');

const PID = '00000000-0000-4000-8000-000000000041', OTHER = '00000000-0000-4000-8000-000000000042';
const SESSION = 'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=';
const FOLDER = 'application/vnd.google-apps.folder';
const DRIVE_SCOPES = 'https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/drive.file';

// A small Google Drive and database: enough of files.list, get, create, update and upload to follow the folders made.
function fixture({ connected = true, scope = DRIVE_SCOPES, role = 'super_admin', allowed = true, visible = true, project = {}, fields = true } = {}) {
  const f = { files: [], calls: [], uploads: [], links: [], fail: null, beforeClaim: null, closed: new Set() };
  const row = (id, over) => ({ id, workspace_id: 'ws', job_code: 'QA-S2612-01', title: 'Close-up: zip/test', film_date: '2026-12-16', channel_id: 'ch', drive_folder_id: null, drive_folder_url: null, frame_project_id: null, frame_asset_id: null, ...over });
  f.projects = { [PID]: row(PID, project), [OTHER]: row(OTHER, { job_code: 'QA-S2612-02', title: 'Second' }) };
  let n = 0;
  f.add = (name, parent, over = {}) => { const file = { id: 'file-id-' + String(++n).padStart(4, '0'), name, mimeType: FOLDER, trashed: false, parents: parent ? [parent] : [], modifiedTime: new Date(1767000000000 + n * 1000).toISOString(), appProperties: {}, ...over }; f.files.push(file); return file; };
  f.path = (file) => (file ? [f.path(f.files.find((x) => x.id === file.parents[0])), file.name].filter(Boolean).join('/') : '');
  f.named = (name) => f.files.filter((x) => x.name === name && !x.trashed);
  const admin = {
    from: (table) => {
      const where = {}; let within = null;
      const rows = () => {
        if (table === 'projects') return Object.values(f.projects).filter((p) => (!where.id || p.id === where.id) && (!within || within.includes(p.drive_folder_id)));
        if (table === 'channels') return [{ name: 'Acme / Co' }];
        if (table === 'role_permissions') return [{ allowed }];
        if (table === 'custom_fields') return fields ? [{ id: 'field', sort: 1 }] : [];
        if (table === 'project_field_values') return [{ field_id: 'field', value: f.links }];
        return [];
      };
      const q = { select: () => q, order: () => q, limit: () => q, eq: (k, v) => { where[k] = v; return q; }, in: (k, v) => { if (k === 'drive_folder_id') within = v; return q; },
        single: async () => ({ data: rows()[0], error: rows()[0] ? null : { message: 'none' } }), maybeSingle: async () => ({ data: rows()[0] || null, error: null }),
        then: (ok) => ok({ data: rows(), error: null }) };
      return q;
    },
    rpc: (name, a) => {
      const run = async () => {
        if (name === 'add_project_drive_link') { if (!f.links.some((l) => l.url === a.p_url)) f.links.push({ url: a.p_url, name: a.p_name }); return { data: null, error: null }; }
        f.beforeClaim?.(f);
        const p = f.projects[a.p_project];
        if (p.drive_folder_id === null || p.drive_folder_id === a.p_replaces) {
          f.links = f.links.filter((l) => l.url !== p.drive_folder_url).concat({ url: a.p_url, name: a.p_name });
          Object.assign(p, { drive_folder_id: a.p_folder, drive_folder_url: a.p_url });
        }
        return { data: { folder_id: p.drive_folder_id, folder_url: p.drive_folder_url }, error: null };
      };
      return { single: run, then: (ok, no) => run().then(ok, no) };
    },
  };
  const reply = (body, status = 200, headers = {}) => new Response(status === 308 ? null : JSON.stringify(body), { status, headers });
  f.fetch = async (url, init = {}) => {
    const u = new URL(url), method = init.method || 'GET';
    f.calls.push(method + ' ' + u.pathname);
    const failed = f.fail?.(u, method); if (failed) return reply(failed.body, failed.status);
    if (u.pathname.startsWith('/upload/')) {
      if (method === 'PUT') return f.chunk(init);
      const meta = JSON.parse(init.body);
      const parent = f.files.find((x) => x.id === meta.parents[0]);
      if (!parent) return reply({ error: { message: 'File not found' } }, 404);
      f.uploads.push({ ...meta, path: f.path(parent), headers: init.headers });
      f.add(meta.name, meta.parents[0], { mimeType: init.headers['X-Upload-Content-Type'], size: init.headers['X-Upload-Content-Length'], appProperties: meta.appProperties });
      return reply({}, 200, { location: SESSION + f.uploads.length });
    }
    const denied = () => reply({ error: { errors: [{ reason: 'appNotAuthorizedToFile' }] } }, 403);
    const id = u.pathname.split('/files/')[1];
    if (id) {
      const file = f.files.find((x) => x.id === id);
      if (!file) return reply({ error: {} }, 404);
      // drive.file only lets the app change what it made.
      if (method === 'PATCH' && !file.appProperties.ssRole) return denied();
      if (method === 'PATCH') Object.assign(file, JSON.parse(init.body));
      return reply(file);
    }
    if (method === 'POST') { const b = JSON.parse(init.body); if (f.closed.has(b.parents?.[0])) return denied(); await new Promise((ok) => setTimeout(ok, 2)); return reply(f.add(b.name, b.parents?.[0], { appProperties: b.appProperties })); }
    const q = u.searchParams.get('q');
    const props = [...q.matchAll(/key='([^']+)' and value='([^']+)'/g)], parent = /'([^']+)' in parents/.exec(q), name = /name = '((?:\\.|[^'])*)'/.exec(q), has = /name contains '([^']*)'/.exec(q);
    return reply({ files: f.files.filter((x) => !x.trashed && (!q.includes("mimeType = '" + FOLDER) || x.mimeType === FOLDER) && props.every(([, k, v]) => x.appProperties[k] === v) &&
      (!parent || x.parents[0] === parent[1]) && (!name || x.name === name[1].replace(/\\(.)/g, '$1')) &&
      // Drive matches the start of any word in a name.
      (!has || (' ' + x.name.toLowerCase().replace(/[(_]/g, ' ')).includes(' ' + has[1].toLowerCase()))) });
  };
  global.fetch = f.fetch;
  const member = role && { ctx: { role, user_id: 'u', workspace_id: 'ws' }, supabase: { from: () => { const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: visible ? { id: PID, workspace_id: 'ws' } : null }) }; return q; } } };
  const load = loader({
    '@/lib/supabase/admin': { supabaseAdmin: () => admin },
    './secrets': { getIntegration: async () => (connected ? { secret: {}, config: {} } : null) },
    './providers/google-oauth': { googleAccessToken: async () => ({ token: 't', scopes: scope.split(' ') }), googleApiError: (s) => 'HTTP ' + s },
    '@/lib/integrations/auth': { getMember: async () => member || null, deny: (error, status = 403) => Response.json({ error }, { status }) },
    'next/server': { NextResponse: { json: Response.json } },
  });
  f.lib = load('lib/integrations/drive-folders.ts');
  f.final = load('lib/integrations/drive-final.ts');
  f.open = (name, { size = 100, to = 'footage', project: id = PID } = {}) => f.lib.openDriveUpload('ws', id, to, { name, size, mimeType: 'video/quicktime' }, 'https://studio.example');
  f.post = (body) => load('app/api/integrations/drive/uploads/route.ts').POST(new Request('https://studio.example', { method: 'POST', headers: { origin: 'https://studio.example' }, body: JSON.stringify(body) }));
  f.put = (headers, body) => load('app/api/integrations/drive/chunk/route.ts').PUT(new Request('https://studio.example', { method: 'PUT', headers, body, ...(body ? { duplex: 'half' } : {}) }));
  return f;
}

test('ten clips dropped at once share one numbered folder, and a second drop reuses it', async () => {
  const f = fixture();
  await Promise.all(Array.from({ length: 10 }, (_, i) => f.open('IMG_' + i + '.MOV')));
  assert.deepEqual([...new Set(f.uploads.map((u) => u.path))], ['Santos Studios/Acme Co/QA-S2612-01 Close-up zip test/Footage']);
  assert.equal(f.uploads.length, 10); assert.equal(f.uploads[0].headers.Origin, 'https://studio.example');
  for (const name of ['Santos Studios', 'Acme Co', 'QA-S2612-01 Close-up zip test', 'Footage', 'Final']) assert.equal(f.named(name).length, 1, name);
  const folder = f.projects[PID].drive_folder_id;
  assert.deepEqual(f.links, [{ url: 'https://drive.google.com/drive/folders/' + folder, name: 'QA-S2612-01 Close-up zip test' }]);
  // Renamed and moved in Drive, then dropped on again by a fresh server.
  Object.assign(f.files.find((x) => x.id === folder), { name: 'Renamed', parents: [] });
  const again = fixture({ project: { ...f.projects[PID] } }); again.files.push(...f.files); again.links = f.links;
  await again.open('B.MOV');
  assert.equal(again.uploads[0].path, 'Renamed/Footage'); assert.equal(again.files.filter((x) => x.appProperties.ssRole === 'project').length, 1);
  // Another project of the same client goes beside it.
  global.fetch = f.fetch; await f.open('C.MOV', { project: OTHER });
  assert.equal(f.uploads.at(-1).path, 'Santos Studios/Acme Co/QA-S2612-02 Second/Footage'); assert.equal(f.named('Acme Co').length, 1);
});

test('a folder made by hand with the project number is used, wherever it is', async () => {
  const f = fixture(), shoots = f.add('Shoots', null), own = f.add('Zip close-ups (qa-s2612-01)', shoots.id);
  f.add('QA-S2612-01 thumbnails', own.id); f.add('QA-S2612-012 Another', shoots.id); f.add('QA-S2612-01-2 Part two', shoots.id); f.add('QA-S2612-01.mov', shoots.id, { mimeType: 'video/quicktime' });
  await Promise.all(['A.MOV', 'B.MOV'].map((n) => f.open(n))); await f.open('Cut.mp4', { to: 'final' });
  assert.deepEqual(f.uploads.map((u) => u.path), ['Footage', 'Footage', 'Final'].map((x) => 'Shoots/Zip close-ups (qa-s2612-01)/' + x));
  assert.equal(f.projects[PID].drive_folder_id, own.id); assert.deepEqual(f.links.map((l) => l.name), ['Zip close-ups (qa-s2612-01)']);
  assert.equal(f.named('Santos Studios').length, 0); assert.ok(!f.calls.some((c) => c.startsWith('PATCH')), 'the folder itself is not changed');
  assert.equal((await f.final.findDriveFinal(PID, 'ws')).file.name, 'Cut.mp4');
  // The number was taken out of the name later: the project keeps its folder.
  own.name = 'Renamed'; const again = fixture({ project: { ...f.projects[PID] } }); again.files.push(...f.files); again.links = f.links;
  await again.open('C.MOV'); assert.equal(again.uploads[0].path, 'Shoots/Renamed/Footage');
});

test('Footage and Final folders already inside it are used', async () => {
  const f = fixture(), own = f.add('QA-S2612-01', null); f.add('Raw footage', own.id); f.add('Finals', own.id);
  await f.open('A.MOV'); await f.open('Cut.mp4', { to: 'final' });
  assert.deepEqual(f.uploads.map((u) => u.path), ['QA-S2612-01/Raw footage', 'QA-S2612-01/Finals']);
  assert.equal(f.files.filter((x) => x.mimeType === FOLDER).length, 3); assert.equal((await f.final.findDriveFinal(PID, 'ws')).file.name, 'Cut.mp4');
});

test('with several folders for one number the linked one is used, else someone has to choose', async () => {
  const f = fixture(); f.add('QA-S2612-01', f.add('Raw', null).id); const right = f.add('QA-S2612-01', f.add('Projects', null).id);
  await assert.rejects(f.open('A.MOV'), (e) => e.code === 'choose_folder' && e.status === 409 && /^2 Google Drive folders have QA-S2612-01 in their name/.test(e.message));
  assert.equal(f.projects[PID].drive_folder_id, null); assert.equal(f.uploads.length, 0); assert.equal(f.files.length, 4, 'nothing was made');
  f.links = [{ url: 'https://drive.google.com/drive/folders/' + right.id }];
  await f.open('A.MOV'); assert.equal(f.uploads[0].path, 'Projects/QA-S2612-01/Footage');
});

test('folders that cannot be the project’s are passed over for one the app makes', async () => {
  const made = 'Santos Studios/Acme Co/QA-S2612-01 Close-up zip test/Footage';
  const cases = {
    'view only': (f) => f.add('QA-S2612-01', null, { capabilities: { canAddChildren: false } }),
    'in the trash': (f) => f.add('QA-S2612-01', null, { trashed: true }),
    'linked, but without the number': (f) => { f.links = [{ url: 'https://drive.google.com/drive/folders/' + f.add('Brand assets', null).id }]; },
    'another project’s already': (f) => { f.projects[OTHER].drive_folder_id = f.add('QA-S2612-01 and QA-S2612-02', null).id; },
    'refused by Google': (f) => f.closed.add(f.add('QA-S2612-01', null).id),
  };
  for (const [name, set] of Object.entries(cases)) {
    const f = fixture(); set(f); const warn = console.warn; console.warn = () => {};
    try { await f.open('A.MOV'); } finally { console.warn = warn; }
    assert.equal(f.uploads[0].path, made, name);
  }
});

test('losing the race with a folder made by hand never bins it', async () => {
  const f = fixture(), own = f.add('QA-S2612-01', null);
  f.beforeClaim = () => { f.beforeClaim = null; Object.assign(f.projects[PID], { drive_folder_id: f.add('Theirs', null, { appProperties: { ssRole: 'project', ssProject: PID } }).id, drive_folder_url: 'u' }); };
  await f.open('A.MOV'); assert.equal(own.trashed, false); assert.ok(!f.calls.some((c) => c.startsWith('PATCH')));
});

test('losing the race uses the other folder and bins the empty one', async () => {
  const f = fixture();
  f.beforeClaim = () => { f.beforeClaim = null; const theirs = f.add('Theirs', null, { appProperties: { ssRole: 'project', ssProject: PID } }); Object.assign(f.projects[PID], { drive_folder_id: theirs.id, drive_folder_url: 'u' }); };
  await f.open('A.MOV');
  assert.equal(f.uploads[0].path, 'Theirs/Footage'); assert.equal(f.files.find((x) => x.name.startsWith('QA-S2612-01')).trashed, true);
});

test('a folder deleted in Drive is replaced, and so is its link', async () => {
  const f = fixture({ project: { drive_folder_id: 'gone-folder-id', drive_folder_url: 'https://drive.google.com/drive/folders/gone-folder-id' } });
  f.links = [{ url: 'https://drive.google.com/drive/folders/gone-folder-id' }, { url: 'https://example.com' }];
  await f.open('A.MOV');
  assert.notEqual(f.projects[PID].drive_folder_id, 'gone-folder-id');
  assert.deepEqual(f.links.map((l) => l.url), ['https://example.com', f.projects[PID].drive_folder_url]);
});

test('a clip already in the folder is not sent twice, but a same-named different clip is', async () => {
  const f = fixture();
  assert.ok((await f.open("Sam's IMG.MOV")).sessionUrl); assert.equal((await f.open("Sam's IMG.MOV")).sessionUrl, null);
  assert.ok((await f.open("Sam's IMG.MOV", { size: 200 })).sessionUrl); assert.equal(f.uploads.length, 2);
});

test('shared B-roll goes in the client folder by shoot day and is linked, without a project folder', async () => {
  const f = fixture();
  await f.open('B1.MOV', { to: 'broll' }); await f.open('B2.MOV', { to: 'broll' });
  assert.deepEqual([...new Set(f.uploads.map((u) => u.path))], ['Santos Studios/Acme Co/Shared B-roll/2026-12-16']);
  assert.equal(f.projects[PID].drive_folder_id, null); assert.deepEqual(f.links.map((l) => l.name), ['Shared B-roll 2026-12-16']);
});

test('Drive problems say what to do about them', async () => {
  const code = async (f) => f.open('A.MOV').then(() => 'ok', (e) => e.code);
  assert.equal(await code(fixture({ connected: false })), 'not_connected');
  assert.equal(await code(fixture({ scope: 'https://www.googleapis.com/auth/drive.readonly' })), 'reconnect');
  const failing = (status, reason) => { const f = fixture(); f.fail = () => ({ status, body: { error: { errors: [{ reason }] } } }); return f; };
  assert.equal(await code(failing(403, 'storageQuotaExceeded')), 'quota'); assert.equal(await code(failing(403, 'accessNotConfigured')), 'api_disabled');
  assert.equal(await code(failing(403, 'userRateLimitExceeded')), 'busy'); assert.equal(await code(failing(403, 'insufficientPermissions')), 'reconnect');
});

test('only people who may edit the project can open or carry an upload', async () => {
  const body = { project: PID, name: 'A.MOV', size: 5, mimeType: 'video/mp4' };
  for (const [opts, status] of [[{ role: null }, 401], [{ role: 'client' }, 403], [{ role: 'editor', allowed: false }, 403], [{ visible: false }, 404]]) {
    const f = fixture(opts);
    assert.equal((await f.post(body)).status, status); assert.equal((await f.put({ 'x-project': PID, 'x-upload-session': SESSION + 1, 'x-upload-range': 'bytes */5' })).status, status);
    assert.equal(f.calls.length, 0, 'Google is not asked');
  }
  const f = fixture({ role: 'manager' });
  const ok = await f.post(body); assert.equal(ok.status, 200); assert.match((await ok.json()).sessionUrl, /upload_id=1$/);
  for (const size of [0, -1, 1.5, '5', null]) assert.equal((await f.post({ ...body, size })).status, 400);
  assert.equal((await fixture({ connected: false }).post(body).then((r) => r.json())).code, 'not_connected');
});

test('the server only forwards pieces to Google upload addresses', async () => {
  const f = fixture(); f.chunk = () => new Response(null, { status: 308, headers: { range: 'bytes=0-9' } });
  const send = (over, body) => f.put({ 'x-project': PID, 'x-upload-session': SESSION + 1, 'x-upload-range': 'bytes */20', ...over }, body);
  for (const bad of ['https://evil.test/upload/drive/v3/files?upload_id=1', 'https://www.googleapis.com.evil.test/upload/drive/v3/files?upload_id=1', 'https://www.googleapis.com/drive/v3/files?upload_id=1', 'https://a@www.googleapis.com/upload/drive/v3/files?upload_id=1', 'http://www.googleapis.com/upload/drive/v3/files?upload_id=1', '']) {
    assert.equal((await send({ 'x-upload-session': bad })).status, 400, bad);
  }
  assert.equal(f.calls.length, 0);
  assert.deepEqual(await (await send({})).json(), { done: false, received: 10 });
  assert.equal((await send({ 'x-upload-range': 'bytes 0-9/20' }, 'short')).status, 400); assert.equal((await send({ 'x-upload-range': 'bytes 0-99999999/100000000' })).status, 413);
  f.chunk = () => new Response('{}', { status: 200 }); assert.deepEqual(await (await send({ 'x-upload-range': 'bytes 10-19/20' }, '0123456789')).json(), { done: true });
  f.chunk = () => new Response('{}', { status: 404 }); assert.equal((await (await send({})).json()).code, 'expired');
});

test('a raw clip is never chosen as the Final; only the Final folder counts', async () => {
  const f = fixture();
  await f.open('IMG_0412.MOV');
  await assert.rejects(f.final.findDriveFinal(PID, 'ws'), /no Final video yet.*Final folder; clips in Footage are never used/);
  // Dragged into the project folder itself, or into a folder named like an export: still not the Final.
  const root = f.projects[PID].drive_folder_id;
  f.add('IMG_0500 final.MOV', root, { mimeType: 'video/quicktime' }); f.add('take.mov', f.add('Exports raw', root).id, { mimeType: 'video/quicktime' });
  await assert.rejects(f.final.findDriveFinal(PID, 'ws'), /no Final video yet/);
  const finals = f.named('Final')[0]; finals.name = 'Finished';
  const cut = f.add('Zip v3.mp4', finals.id, { mimeType: 'video/mp4' });
  assert.equal((await f.final.findDriveFinal(PID, 'ws')).file.id, cut.id);
});

test('a finished video goes in Final and is the one Buffer gets, whatever it is called', async () => {
  const f = fixture();
  assert.equal((await f.post({ project: PID, to: 'final', name: 'Rough draft FINAL.mp4', size: 100, mimeType: 'video/mp4' })).status, 200);
  assert.equal((await f.post({ project: PID, to: 'final', name: 'zip draft v2.mp4', size: 200, mimeType: 'video/mp4' })).status, 200);
  await f.open('IMG_1.MOV'); await f.post({ project: PID, to: 'elsewhere', name: 'IMG_2.MOV', size: 100 });
  assert.deepEqual(f.uploads.map((u) => [u.path.split('/').at(-1), u.appProperties.ssRole]), [['Final', 'cut'], ['Final', 'cut'], ['Footage', 'clip'], ['Footage', 'clip']]);
  assert.equal(f.named('Final').length, 1);
  assert.equal((await f.final.findDriveFinal(PID, 'ws')).file.name, 'zip draft v2.mp4', 'the newest one, though another is named final');
});

test('footage stays out even when it is linked directly, shared, or Drive was reconnected', async () => {
  const f = fixture();
  await f.open('IMG_1.MOV'); await f.open('IMG_2.MOV', { to: 'broll' });
  const link = (id) => ({ url: 'https://drive.google.com/drive/folders/' + id });
  f.links.push(link(f.named('Footage')[0].id), link(f.named('Acme Co')[0].id), { url: 'https://drive.google.com/file/d/' + f.named('IMG_1.MOV')[0].id + '/view' });
  await assert.rejects(f.final.findDriveFinal(PID, 'ws'), /no Final video yet/);
  // Another Google client cannot see the hidden properties; the saved folder id and names still hold.
  const g = fixture(); await g.open('IMG_1.MOV'); g.links.push(link(g.named('Footage')[0].id));
  for (const x of g.files) x.appProperties = {};
  await assert.rejects(g.final.findDriveFinal(PID, 'ws'), /no Final video yet/);
  g.add('Cut.mp4', g.named('Final')[0].id, { mimeType: 'video/mp4' }); assert.equal((await g.final.findDriveFinal(PID, 'ws')).file.name, 'Cut.mp4');
});

test('folders people made keep working, and another project’s folder is not used', async () => {
  const f = fixture(); const link = (x) => ({ url: 'https://drive.google.com/drive/folders/' + x.id });
  const old = f.add('Their folder'); f.add('Cut.mp4', old.id, { mimeType: 'video/mp4' }); f.links = [link(old)];
  assert.equal((await f.final.findDriveFinal(PID, 'ws')).file.name, 'Cut.mp4');
  await f.open('IMG_1.MOV'); assert.equal((await f.final.findDriveFinal(PID, 'ws')).file.name, 'Cut.mp4', 'an empty Final folder falls back to the older link');
  f.files.find((x) => x.id === f.projects[PID].drive_folder_id).id = 'moved-away'; assert.equal((await f.final.findDriveFinal(PID, 'ws')).file.name, 'Cut.mp4', 'so does a deleted one');
  const g = fixture(); await g.open('X.MOV', { project: OTHER }); g.add('Other cut.mp4', g.named('Final')[0].id, { mimeType: 'video/mp4' });
  g.links = [link({ id: g.projects[OTHER].drive_folder_id })];
  await assert.rejects(g.final.findDriveFinal(PID, 'ws'), /Add the project’s Drive folder link/);
});
