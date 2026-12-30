import 'server-only';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { getIntegration } from './secrets';
import { googleAccessToken } from './providers/google-oauth';
import { hasDriveScopes } from './drive-connect';
import { projectDriveRefs } from './drive-final';
import { driveFolderName, driveFolderUrl, hasJobCode, type DriveRole } from './drive-link';

// The Google Drive folders this app makes for dropped footage:
//   Santos Studios/<Client>/<job code> <title>/{Footage,Final}
//   Santos Studios/<Client>/Shared B-roll/<shoot date>
// Folders are found again by hidden properties (appProperties, readable only by this app's Google client), never by
// name, so renaming or moving one in Drive does not make a second. The project's own folder id is kept on the project.
// A project without a folder first takes one a person made with its number in the name (ownFolder). The app can add
// files to that folder but not rename, move or delete it.
// https://developers.google.com/workspace/drive/api/guides/properties

const API = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
const FOLDER = 'application/vnd.google-apps.folder';

// `code` tells the browser what to offer: connect, reconnect, or save to Files instead.
export class DriveFolderError extends Error {
  constructor(message: string, readonly status: number, readonly code: string) { super(message); }
}

type Props = { ssRole: DriveRole } & Record<string, string>;
type Folder = { id: string; name?: string; trashed?: boolean; mimeType?: string; parents?: string[]; appProperties?: Record<string, string>; capabilities?: { canAddChildren?: boolean } };
const FOLDER_FIELDS = 'id,name,trashed,mimeType,parents,appProperties,capabilities(canAddChildren)';
export type DriveTarget = 'footage' | 'broll' | 'final';
export type DriveDestination = { uploadTo: string; folder: { id: string; url: string; name: string } };

const RECONNECT = 'Google Drive needs permission to add files. Reconnect it in Workspace Settings → Integrations.';

// Google answers 403 for a missing permission, a disabled API, a full Drive and a rate limit alike; only the first is
// fixed by reconnecting. https://developers.google.com/workspace/drive/api/guides/handle-errors
export function driveFailure(status: number, body: unknown): DriveFolderError {
  const error = (body as { error?: { message?: string; errors?: { reason?: string }[]; details?: { reason?: string }[] } } | null)?.error;
  const reasons = [...(error?.errors || []), ...(error?.details || [])].map((x) => x.reason || '').join(' ');
  if (/accessNotConfigured|SERVICE_DISABLED/.test(reasons)) return new DriveFolderError('The Google Drive API is turned off in the connected Google Cloud project. Turn it on, wait a few minutes, then try again.', 503, 'api_disabled');
  if (/storageQuotaExceeded|teamDriveFileLimitExceeded/.test(reasons)) return new DriveFolderError('The connected Google Drive is full. Free up space there, then retry.', 507, 'quota');
  if (status === 429 || /rateLimitExceeded/i.test(reasons)) return new DriveFolderError('Google Drive is busy. Retry in a minute.', 429, 'busy');
  if (status === 401 || /insufficientPermissions|ACCESS_TOKEN_SCOPE_INSUFFICIENT|authError/.test(reasons)) return new DriveFolderError(RECONNECT, 403, 'reconnect');
  if (/appNotAuthorizedToFile|insufficientFilePermissions|insufficientParentPermissions/.test(reasons)) return new DriveFolderError('The connected Google account cannot add files to this project’s Drive folder. Make it an Editor of the folder, then retry.', 403, 'no_access');
  if (status === 404) return new DriveFolderError('That folder is no longer in Google Drive.', 404, 'not_found');
  return new DriveFolderError('Google Drive could not finish that (HTTP ' + status + '). Retry in a moment.', 502, 'drive_error');
}

async function driveToken(workspaceId: string): Promise<string> {
  const conn = await getIntegration(workspaceId, 'drive');
  if (!conn) throw new DriveFolderError('Google Drive is not connected yet. A Super Admin can connect it in Workspace Settings → Integrations.', 409, 'not_connected');
  const { token, scopes } = await googleAccessToken(conn.secret).catch((e: Error) => { throw new DriveFolderError(e.message, 409, 'reconnect'); });
  if (scopes.length && !hasDriveScopes(scopes)) throw new DriveFolderError(RECONNECT, 403, 'reconnect');
  return token;
}

async function drive<T>(token: string, path: string, params: Record<string, string>, send?: { method: 'POST' | 'PATCH'; body: unknown }): Promise<T> {
  const res = await fetch(API + path + '?' + new URLSearchParams({ supportsAllDrives: 'true', ...params }), {
    method: send?.method || 'GET', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(20000),
    headers: { Authorization: 'Bearer ' + token, ...(send ? { 'Content-Type': 'application/json; charset=UTF-8' } : {}) },
    ...(send ? { body: JSON.stringify(send.body) } : {}),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw driveFailure(res.status, body);
  return body as T;
}

const quote = (v: string) => "'" + v.replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'";

async function findFolder(token: string, props: Props): Promise<Folder | null> {
  const q = [`mimeType = '${FOLDER}'`, 'trashed = false', ...Object.entries(props).map(([k, v]) => `appProperties has { key=${quote(k)} and value=${quote(v)} }`)].join(' and ');
  // Two servers racing can each make one; the oldest wins every later lookup.
  const body = await drive<{ files?: Folder[] }>(token, '', { q, orderBy: 'createdTime', pageSize: '1', fields: 'files(id,name)', includeItemsFromAllDrives: 'true' });
  return body.files?.[0] || null;
}
const createFolder = (token: string, name: string, parent: string | null, props: Props) => drive<Folder>(token, '', { fields: 'id,name' }, {
  method: 'POST', body: { name, mimeType: FOLDER, ...(parent ? { parents: [parent] } : {}), appProperties: props },
});
async function liveFolder(token: string, id: string): Promise<Folder | null> {
  try {
    const f = await drive<Folder>(token, '/' + encodeURIComponent(id), { fields: FOLDER_FIELDS });
    return f.trashed ? null : f;
  } catch (e) { if (e instanceof DriveFolderError && e.code === 'not_found') return null; throw e; }
}
const ensureFolder = async (token: string, name: string, parent: () => Promise<string> | string | null, props: Props) =>
  (await findFolder(token, props)) || createFolder(token, name, await parent(), props);

type ProjectRow = { id: string; job_code: string; title: string; film_date: string | null; channel_id: string | null; drive_folder_id: string | null; drive_folder_url: string | null };
async function readProject(id: string, ws: string): Promise<ProjectRow> {
  const res = await supabaseAdmin().from('projects').select('id, job_code, title, film_date, channel_id, drive_folder_id, drive_folder_url').eq('id', id).eq('workspace_id', ws).single();
  if (res.error) throw new Error(res.error.message);
  return res.data;
}

// The client a project's folder goes under: its channel, like its number, else its first sponsor.
async function projectClient(p: ProjectRow): Promise<{ key: string; name: string }> {
  const admin = supabaseAdmin();
  if (p.channel_id) {
    const ch = await admin.from('channels').select('name').eq('id', p.channel_id).maybeSingle();
    if (ch.error) throw new Error(ch.error.message);
    if (ch.data) return { key: 'channel:' + p.channel_id, name: ch.data.name };
  }
  const sp = await admin.from('sponsorships').select('account_id, accounts(name)').eq('project_id', p.id).order('created_at').order('id').limit(1).maybeSingle();
  if (sp.error) throw new Error(sp.error.message);
  const account = sp.data?.accounts as { name?: string } | { name?: string }[] | null | undefined;
  const name = Array.isArray(account) ? account[0]?.name : account?.name;
  return sp.data && name ? { key: 'account:' + sp.data.account_id, name } : { key: 'none', name: 'No client' };
}

async function clientFolder(token: string, ws: string, client: { key: string; name: string }): Promise<string> {
  const root = async () => (await ensureFolder(token, 'Santos Studios', () => null, { ssRole: 'root', ssWorkspace: ws })).id;
  return (await ensureFolder(token, driveFolderName(client.name) || 'Client', root, { ssRole: 'client', ssWorkspace: ws, ssClient: client.key })).id;
}

// A folder a person made that this app may add to, with none of its hidden properties.
const handMade = (f: Folder) => f.mimeType === FOLDER && !f.trashed && !f.appProperties?.ssRole && f.capabilities?.canAddChildren !== false;

// The folder a person made for this project: the one with the project's number in its name. If several have it, the one
// linked in Files & media; without a link a person has to choose, because the choice is kept on the project.
async function ownFolder(token: string, ws: string, p: ProjectRow): Promise<Folder | null> {
  const [{ refs }, search] = await Promise.all([
    projectDriveRefs(p.id, ws),
    drive<{ files?: Folder[] }>(token, '', {
      q: `mimeType = '${FOLDER}' and trashed = false and name contains ${quote(p.job_code)}`,
      corpora: 'allDrives', includeItemsFromAllDrives: 'true', pageSize: '100', fields: `files(${FOLDER_FIELDS})`,
    }),
  ]);
  const links = await Promise.all(refs.filter((r) => r.kind === 'folder' && r.id !== p.drive_folder_id).map((r) => liveFolder(token, r.id)));
  const linked = new Set(links.map((f) => f?.id));
  const fits = new Map([...links, ...(search.files || [])].flatMap((f) => (f && handMade(f) && hasJobCode(f.name || '', p.job_code) ? [[f.id, f] as const] : [])));
  if (!fits.size) return null;
  // A folder named for two projects belongs to the one that took it first, so their Finals never mix.
  const taken = await supabaseAdmin().from('projects').select('drive_folder_id').eq('workspace_id', ws).in('drive_folder_id', [...fits.keys()]);
  if (taken.error) throw new Error(taken.error.message);
  for (const t of taken.data) fits.delete(t.drive_folder_id);
  const all = [...fits.values()];
  // "ABC-RLS1 thumbnails" inside "ABC-RLS1 Example" is part of it, not another choice.
  const top = all.filter((f) => !f.parents?.some((id) => fits.has(id)));
  const pick = all.find((f) => linked.has(f.id)) || top[0];
  if (pick && !linked.has(pick.id) && top.length > 1) {
    throw new DriveFolderError(top.length + ' Google Drive folders have ' + p.job_code + ' in their name. Add the right one’s link to Files & media, or take the number out of the others, then retry.', 409, 'choose_folder');
  }
  return pick || null;
}

// Footage and Final inside the project's folder. Ones a person made there are used by name.
async function subfolders(token: string, parent: string, projectId: string): Promise<{ footage: string; final: string }> {
  let inside: Promise<{ files?: Folder[] }> | null = null;
  const sub = async (role: 'footage' | 'final', name: string, named: RegExp) => {
    const props: Props = { ssRole: role, ssProject: projectId };
    const made = await findFolder(token, props);
    if (made) return made.id;
    inside ||= drive<{ files?: Folder[] }>(token, '', {
      q: `mimeType = '${FOLDER}' and trashed = false and ${quote(parent)} in parents`, includeItemsFromAllDrives: 'true', pageSize: '100', fields: `files(${FOLDER_FIELDS})`,
    });
    const own = (await inside).files?.find((f) => handMade(f) && named.test((f.name || '').trim()));
    return (own || await createFolder(token, name, parent, props)).id;
  };
  return { footage: await sub('footage', 'Footage', /^(raw )?footage$/i), final: await sub('final', 'Final', /^finals?$/i) };
}

async function projectDestination(token: string, ws: string, projectId: string, to: DriveTarget): Promise<DriveDestination> {
  const p = await readProject(projectId, ws);
  const live = p.drive_folder_id ? await liveFolder(token, p.drive_folder_id) : null;
  let id = live?.id || '';
  let name = live?.name || driveFolderName(p.job_code, p.title);
  if (!id) {
    // A folder whose claim failed on an earlier try is found by its property and used.
    const props: Props = { ssRole: 'project', ssProject: p.id };
    let found = await findFolder(token, props);
    if (!found) {
      found = await ownFolder(token, ws, p);
      // Google decides whether the app may add to it. If not, the project gets a folder of the app's own.
      if (found) await subfolders(token, found.id, p.id).catch((e) => {
        if (!(e instanceof DriveFolderError) || (e.code !== 'no_access' && e.code !== 'not_found')) throw e;
        console.warn('drive folder made by hand cannot be used', e.code);
        found = null;
      });
      if (found?.name) name = found.name;
    }
    const mine = found || await createFolder(token, name, await clientFolder(token, ws, await projectClient(p)), props);
    const claim = await supabaseAdmin().rpc('claim_project_drive_folder', {
      p_workspace: ws, p_project: p.id, p_folder: mine.id, p_url: driveFolderUrl(mine.id), p_name: name, p_replaces: p.drive_folder_id,
    }).single();
    if (claim.error) throw new Error(claim.error.message);
    id = (claim.data as { folder_id: string }).folder_id;
    // Someone else's drop got there first: use theirs and bin this empty one.
    if (id !== mine.id && !found) await drive(token, '/' + mine.id, {}, { method: 'PATCH', body: { trashed: true } }).catch(() => undefined);
  }
  const inside = await subfolders(token, id, p.id);
  return { uploadTo: to === 'final' ? inside.final : inside.footage, folder: { id, url: driveFolderUrl(id), name } };
}

// The client's B-roll for one shoot day, linked on the project rather than copied into it.
async function brollDestination(token: string, ws: string, projectId: string): Promise<DriveDestination> {
  const p = await readProject(projectId, ws);
  let day = p.film_date;
  if (!day) {
    const zone = await supabaseAdmin().from('workspace_settings').select('timezone').eq('workspace_id', ws).maybeSingle();
    day = new Intl.DateTimeFormat('en-CA', { timeZone: zone.data?.timezone || 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  }
  const client = await projectClient(p);
  const shared = async () => (await ensureFolder(token, 'Shared B-roll', () => clientFolder(token, ws, client), { ssRole: 'broll', ssWorkspace: ws, ssClient: client.key })).id;
  const folder = await ensureFolder(token, day, shared, { ssRole: 'broll', ssWorkspace: ws, ssClient: client.key, ssDay: day });
  const name = 'Shared B-roll ' + day, url = driveFolderUrl(folder.id);
  const linked = await supabaseAdmin().rpc('add_project_drive_link', { p_project: p.id, p_url: url, p_name: name });
  if (linked.error) throw new Error(linked.error.message);
  return { uploadTo: folder.id, folder: { id: folder.id, url, name } };
}

// Folder lookups run one at a time per workspace, so files dropped together never race to make the same folder, and a
// result is reused for a minute so a big drop does not look its folder up once per clip.
const REUSE_MS = 60 * 1000;
const queue = new Map<string, Promise<unknown>>();
const recent = new Map<string, { at: number; value: DriveDestination }>();
const destinationKey = (ws: string, projectId: string, to: DriveTarget) => ws + ':' + projectId + ':' + to;
async function destination(token: string, ws: string, projectId: string, to: DriveTarget): Promise<DriveDestination> {
  const key = destinationKey(ws, projectId, to);
  const run = (queue.get(ws) || Promise.resolve()).catch(() => undefined).then(async () => {
    const hit = recent.get(key);
    if (hit && Date.now() - hit.at < REUSE_MS) return hit.value;
    const value = await (to === 'broll' ? brollDestination(token, ws, projectId) : projectDestination(token, ws, projectId, to));
    for (const [k, v] of recent) if (Date.now() - v.at >= REUSE_MS) recent.delete(k);
    recent.set(key, { at: Date.now(), value });
    return value;
  });
  queue.set(ws, run);
  return run.finally(() => { if (queue.get(ws) === run) queue.delete(ws); });
}

export type UploadFile = { name: string; size: number; mimeType: string };

// Opens a resumable upload for one file and returns the address the browser sends it to. `origin` must be the page's
// own, or Google will not answer the browser. A file already in the folder (same name and size) is not sent again.
// https://developers.google.com/workspace/drive/api/guides/manage-uploads#resumable
export async function openDriveUpload(ws: string, projectId: string, to: DriveTarget, file: UploadFile, origin: string | null): Promise<{ sessionUrl: string | null; folder: DriveDestination['folder'] }> {
  const token = await driveToken(ws);
  const open = async () => {
    const dest = await destination(token, ws, projectId, to);
    const same = await drive<{ files?: { size?: string }[] }>(token, '', {
      q: `${quote(dest.uploadTo)} in parents and trashed = false and name = ${quote(file.name)}`, fields: 'files(size)', pageSize: '100', includeItemsFromAllDrives: 'true',
    });
    if (same.files?.some((f) => Number(f.size) === file.size)) return { sessionUrl: null, folder: dest.folder };
    const res = await fetch(UPLOAD + '?uploadType=resumable&supportsAllDrives=true&fields=id', {
      method: 'POST', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(20000),
      headers: {
        Authorization: 'Bearer ' + token, 'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': file.mimeType, 'X-Upload-Content-Length': String(file.size), ...(origin ? { Origin: origin } : {}),
      },
      body: JSON.stringify({ name: file.name, parents: [dest.uploadTo], appProperties: { ssRole: to === 'final' ? 'cut' : 'clip', ssProject: projectId } }),
    });
    if (!res.ok) throw driveFailure(res.status, await res.json().catch(() => null));
    const sessionUrl = res.headers.get('location');
    if (!sessionUrl || !isDriveSession(sessionUrl)) throw new DriveFolderError('Google Drive sent no upload address. Retry in a moment.', 502, 'drive_error');
    return { sessionUrl, folder: dest.folder };
  };
  try { return await open(); } catch (e) {
    // The folder was deleted in Drive since it was last looked up: make it again, once.
    if (!(e instanceof DriveFolderError) || e.code !== 'not_found') throw e;
    recent.delete(destinationKey(ws, projectId, to));
    return open();
  }
}

// Only Google's own upload addresses may be forwarded to.
export function isDriveSession(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.host === 'www.googleapis.com' && !url.username && !url.password && url.pathname === '/upload/drive/v3/files' && url.searchParams.has('upload_id');
  } catch { return false; }
}

export type ChunkResult = { done: true } | { done: false; received: number };
export const MAX_CHUNK = 8 * 1024 * 1024;

// Sends one piece of an upload to Google, or with no bytes asks how much Google already has.
export async function sendDriveChunk(sessionUrl: string, range: string, bytes: Uint8Array<ArrayBuffer> | null): Promise<ChunkResult> {
  if (!isDriveSession(sessionUrl)) throw new DriveFolderError('Not a Google Drive upload.', 400, 'bad_request');
  const res = await fetch(sessionUrl, {
    // 308 is Google's progress report here, not a redirect.
    method: 'PUT', cache: 'no-store', redirect: 'manual', signal: AbortSignal.timeout(120000),
    headers: { 'Content-Range': range, 'Content-Length': String(bytes?.byteLength || 0) }, body: bytes,
  }).catch(() => { throw new DriveFolderError('Google Drive could not be reached.', 502, 'drive_error'); });
  if (res.status === 308) {
    const got = /bytes=0-(\d+)/.exec(res.headers.get('range') || '');
    return { done: false, received: got ? Number(got[1]) + 1 : 0 };
  }
  if (res.ok) return { done: true };
  if (res.status >= 500 || res.status === 429) throw new DriveFolderError('Google Drive is busy. Retry in a minute.', 503, 'busy');
  const failure = driveFailure(res.status, await res.json().catch(() => null));
  if (failure.code === 'quota') throw failure;
  // Any other 4xx ends the session: the file has to start again.
  throw new DriveFolderError('This upload expired.', 410, 'expired');
}
