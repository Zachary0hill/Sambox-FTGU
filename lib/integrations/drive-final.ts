import 'server-only';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { getIntegration } from './secrets';
import { googleAccessToken, googleApiError } from './providers/google-oauth';
import { driveFinalPath, driveRefsFromFields, finalPlace, hasFrameLink, isAppFinalFolder, isDriveImport, isDriveVideo, isFinalFolder, pickDriveFinal, type DriveFile, type DriveRef } from './drive-link';

// Finals that live in a project's Google Drive folder (the Files & media column). Buffer has to download the video
// itself, so the newest Final in the folder is copied into project storage as a Final file and chosen for Buffer
// drafts. https://developers.google.com/workspace/drive/api/reference/rest/v3/files

export class DriveFinalError extends Error {}

const API = 'https://www.googleapis.com/drive/v3/files';
const FIELDS = 'id,name,mimeType,size,modifiedTime,md5Checksum,appProperties';
const MAX_BYTES = 1024 * 1024 * 1024;
const gb = (n: number) => (n / 1024 ** 3).toFixed(1) + ' GB';

type Found = { file: DriveFile; token: string };
type Imported = { assetId: string; name: string; reused: boolean; selected: boolean };

async function driveJson(token: string, path: string, params: Record<string, string>) {
  const res = await fetch(API + path + '?' + new URLSearchParams({ supportsAllDrives: 'true', ...params }), {
    headers: { Authorization: 'Bearer ' + token }, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(20000),
  });
  if (res.status === 404) throw new DriveFinalError('Google Drive cannot open the project’s Drive link. Share the folder with the Google account connected in Settings, and authorize it with Drive read access.');
  if (!res.ok) throw new DriveFinalError(googleApiError(res.status, 'Google Drive'));
  return res.json();
}

async function listFolder(token: string, id: string): Promise<DriveFile[]> {
  const body = await driveJson(token, '', {
    q: `'${id}' in parents and trashed = false`, fields: 'files(' + FIELDS + ')', orderBy: 'modifiedTime desc',
    pageSize: '200', includeItemsFromAllDrives: 'true',
  });
  return Array.isArray(body?.files) ? body.files : [];
}

// The project's Drive links: the folder this app made for it, then its Files & media columns. A link to another
// project's own folder is left out. Also whether the project is linked to Frame.io.
export async function projectDriveRefs(projectId: string, workspaceId: string): Promise<{ refs: DriveRef[]; frame: boolean; ours: string | null }> {
  const admin = supabaseAdmin();
  const [project, fields] = await Promise.all([
    admin.from('projects').select('frame_project_id, frame_asset_id, drive_folder_id').eq('id', projectId).eq('workspace_id', workspaceId).single(),
    admin.from('custom_fields').select('id, sort').eq('workspace_id', workspaceId).eq('type', 'files').order('sort'),
  ]);
  if (project.error) throw new Error(project.error.message);
  if (fields.error) throw new Error(fields.error.message);
  const linked = !!(project.data.frame_project_id || project.data.frame_asset_id);
  const ours: string | null = project.data.drive_folder_id || null;
  const own: DriveRef[] = ours ? [{ kind: 'folder', id: ours }] : [];
  if (!fields.data.length) return { refs: own, frame: linked, ours };
  const values = await admin.from('project_field_values').select('field_id, value').eq('project_id', projectId).in('field_id', fields.data.map((f) => f.id));
  if (values.error) throw new Error(values.error.message);
  const order = fields.data.map((f) => f.id);
  const links = values.data.slice().sort((a, b) => order.indexOf(a.field_id) - order.indexOf(b.field_id)).map((v) => v.value);
  const refs = driveRefsFromFields(links).filter((ref) => ref.id !== ours);
  const others = refs.length ? await admin.from('projects').select('drive_folder_id').eq('workspace_id', workspaceId).in('drive_folder_id', refs.map((ref) => ref.id)) : { data: [], error: null };
  if (others.error) throw new Error(others.error.message);
  const taken = new Set((others.data || []).map((p) => p.drive_folder_id));
  return { refs: own.concat(refs.filter((ref) => !taken.has(ref.id))), frame: linked || hasFrameLink(links), ours };
}

// The Final in one Drive link: the linked video, or the newest Final in the places finalPlace allows.
async function finalIn(token: string, ref: DriveRef, ours: string | null): Promise<DriveFile | null> {
  if (ref.kind === 'file') {
    const file = await driveJson(token, '/' + ref.id, { fields: FIELDS }) as DriveFile;
    return isDriveVideo(file) && file.appProperties?.ssRole !== 'clip' ? file : null;
  }
  const place = finalPlace(await driveJson(token, '/' + ref.id, { fields: 'id,name,mimeType,appProperties' }) as DriveFile, ours);
  if (place === 'nowhere') return null;
  const files = await listFolder(token, ref.id);
  let file = place === 'itself' ? pickDriveFinal(files) : null;
  for (const sub of files.filter(place === 'itself' ? isFinalFolder : isAppFinalFolder)) {
    if (file) break;
    file = pickDriveFinal(await listFolder(token, sub.id));
  }
  return file;
}

// The project's Final in Drive: the first of its Drive links, in column order, that holds one.
export async function findDriveFinal(projectId: string, workspaceId: string): Promise<Found> {
  const { refs, frame, ours } = await projectDriveRefs(projectId, workspaceId);
  if (!refs.length && frame) throw new DriveFinalError('This project has a Frame.io link but no Google Drive folder, and Buffer cannot take its video from Frame.io. Put the Final in the project’s Drive folder and add the folder link to Files & media, or upload the Final under Files.');
  if (!refs.length) throw new DriveFinalError('Add the project’s Drive folder link to Files & media, or upload the Final under Files.');
  const conn = await getIntegration(workspaceId, 'drive');
  if (!conn) throw new DriveFinalError('Connect Google Drive under Workspace Settings → Integrations so the Final can be copied from the project’s Drive folder.');
  const { token } = await googleAccessToken(conn.secret);
  for (const ref of refs) {
    // The app's folder may have been deleted in Drive; the project's other links still count.
    const file = await finalIn(token, ref, ours).catch((e) => { if (e instanceof DriveFinalError && ref.id === ours && refs.length > 1) return null; throw e; });
    if (file) return { file, token };
  }
  throw new DriveFinalError('The project’s Drive ' + (refs.length === 1 ? 'folder has' : 'folders have') + ' no Final video yet. ' + (frame ? 'The Frame.io link cannot be used for Buffer, so export the Final into ' + (ours ? 'the Final folder in Drive' : 'Drive') + ' too' : ours ? 'Export it into the Final folder; clips in Footage are never used' : 'Export the Final into it') + ' (MP4, MOV, M4V or WebM).');
}

async function copyToStorage(token: string, file: DriveFile, path: string) {
  const res = await fetch(API + '/' + file.id + '?alt=media&supportsAllDrives=true', {
    headers: { Authorization: 'Bearer ' + token }, cache: 'no-store', redirect: 'follow', signal: AbortSignal.timeout(240000),
  });
  if (!res.ok || !res.body) throw new DriveFinalError('Google Drive did not send ' + file.name + ' (' + googleApiError(res.status, 'Google Drive') + ')');
  const key = process.env.SUPABASE_SECRET_KEY!;
  const target = process.env.NEXT_PUBLIC_SUPABASE_URL + '/storage/v1/object/project-assets/' + path.split('/').map(encodeURIComponent).join('/');
  const put = await fetch(target, {
    method: 'POST', body: res.body, duplex: 'half', signal: AbortSignal.timeout(240000),
    headers: { Authorization: 'Bearer ' + key, apikey: key, 'Content-Type': file.mimeType.startsWith('video/') ? file.mimeType : 'video/mp4', 'x-upsert': 'false' },
  } as RequestInit & { duplex: 'half' });
  // 409: this revision was stored by an earlier attempt that lost its database row.
  if (!put.ok && put.status !== 409) {
    const detail = await put.json().catch(() => null);
    throw new Error('Could not store the Final from Drive: ' + (detail?.message || detail?.error || 'HTTP ' + put.status));
  }
}

// Copies the project's Drive Final into project storage once per revision and chooses it for Buffer drafts. An
// uploaded Final someone already chose stays chosen unless `replaceChoice` is set (the Import button).
export async function importDriveFinal(projectId: string, workspaceId: string, opts: { replaceChoice: boolean; actor?: string | null }): Promise<Imported> {
  const admin = supabaseAdmin();
  const { file, token } = await findDriveFinal(projectId, workspaceId);
  const size = Number(file.size || 0);
  if (size > MAX_BYTES) throw new DriveFinalError(file.name + ' is ' + gb(size) + '. Finals for Buffer can be up to 1 GB; export a smaller file into the Drive folder.');
  const path = driveFinalPath(workspaceId, projectId, file);
  const finals = await admin.from('project_assets').select('id, storage_path, version').eq('project_id', projectId).eq('kind', 'final');
  if (finals.error) throw new Error(finals.error.message);
  let asset = finals.data.find((a) => a.storage_path === path);
  const reused = !!asset;
  if (!asset) {
    await copyToStorage(token, file, path);
    const version = finals.data.reduce((m, a) => Math.max(m, a.version || 1), 0) + 1;
    const ins = await admin.from('project_assets').insert({
      project_id: projectId, kind: 'final', name: file.name, storage_path: path, version, uploaded_by: opts.actor || null,
      mime_type: file.mimeType.startsWith('video/') ? file.mimeType : 'video/mp4', size_bytes: size || null,
      external_url: 'https://drive.google.com/file/d/' + file.id + '/view',
    }).select('id, storage_path, version').single();
    if (ins.error) throw new Error(ins.error.message);
    asset = ins.data;
  }
  const pub = await admin.from('project_publish').select('draft_asset_id').eq('project_id', projectId).maybeSingle();
  if (pub.error) throw new Error(pub.error.message);
  const current = finals.data.find((a) => a.id === pub.data?.draft_asset_id);
  // A newer Drive revision replaces an earlier Drive import; a file someone uploaded and chose is left alone.
  const select = pub.data?.draft_asset_id !== asset.id && (opts.replaceChoice || !current || isDriveImport(current.storage_path));
  if (select) {
    const saved = await admin.from('project_publish').upsert({ project_id: projectId, draft_asset_id: asset.id }, { onConflict: 'project_id' });
    if (saved.error) throw new Error(saved.error.message);
  }
  return { assetId: asset.id, name: file.name, reused, selected: select || pub.data?.draft_asset_id === asset.id };
}

// The one brand a project's Buffer drafts can use: its channel's brand, or its only sponsor's brand. Null when there
// are none or several, so a person chooses.
export async function onlyDraftBrand(projectId: string, workspaceId: string): Promise<{ id: string; name: string } | null> {
  const admin = supabaseAdmin();
  const p = await admin.from('projects').select('channel_id').eq('id', projectId).eq('workspace_id', workspaceId).single();
  if (p.error) throw new Error(p.error.message);
  const [ch, sp] = await Promise.all([
    p.data.channel_id ? admin.from('channels').select('id, owner_account_id').eq('id', p.data.channel_id).eq('workspace_id', workspaceId).maybeSingle() : Promise.resolve({ data: null, error: null }),
    admin.from('sponsorships').select('account_id, accounts!inner(type, workspace_id)').eq('project_id', projectId).eq('accounts.type', 'sponsor').eq('accounts.workspace_id', workspaceId),
  ]);
  if (ch.error) throw new Error(ch.error.message);
  if (sp.error) throw new Error(sp.error.message);
  const brands = await admin.from('brand_kits').select('id, name, kind, channel_id, account_id').eq('workspace_id', workspaceId);
  if (brands.error) throw new Error(brands.error.message);
  const sponsors = new Set((sp.data || []).map((s) => s.account_id));
  const fits = brands.data.filter((b) => b.kind === 'sponsor'
    ? !!b.account_id && sponsors.has(b.account_id)
    : !!ch.data && b.channel_id === ch.data.id && (b.account_id || null) === (ch.data.owner_account_id || null));
  return fits.length === 1 ? { id: fits[0].id, name: fits[0].name } : null;
}
