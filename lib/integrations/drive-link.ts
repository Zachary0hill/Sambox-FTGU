// Pure helpers for Finals kept in Google Drive: which link a project points at, and which file in it is the Final.
// lib/integrations/drive-final.ts does the Drive and storage calls.

export type DriveFile = { id: string; name: string; mimeType: string; size?: string; modifiedTime?: string; md5Checksum?: string; appProperties?: Record<string, string> };
export type DriveRef = { kind: 'folder' | 'file'; id: string };
// What a folder or file made by this app is for, kept in its hidden Drive properties (lib/integrations/drive-folders.ts).
// 'clip' is raw footage and 'cut' a finished video, both uploaded from the board.
export type DriveRole = 'root' | 'client' | 'project' | 'footage' | 'final' | 'broll' | 'clip' | 'cut';

const DRIVE_HOSTS = new Set(['drive.google.com', 'docs.google.com']);
const ID = /^[\w-]{10,}$/;

// A folder or file in a Drive link: /drive/folders/ID, /drive/u/0/folders/ID, /file/d/ID, open?id=ID, uc?id=ID.
export function driveRef(link: unknown): DriveRef | null {
  if (typeof link !== 'string') return null;
  let url: URL;
  try { url = new URL(link.trim()); } catch { return null; }
  if (url.protocol !== 'https:' || !DRIVE_HOSTS.has(url.hostname)) return null;
  const folder = url.pathname.match(/\/folders\/([\w-]+)/);
  if (folder && ID.test(folder[1])) return { kind: 'folder', id: folder[1] };
  const file = url.pathname.match(/\/file\/d\/([\w-]+)/);
  if (file && ID.test(file[1])) return { kind: 'file', id: file[1] };
  const id = url.searchParams.get('id');
  if (id && ID.test(id)) return { kind: url.pathname.includes('folder') ? 'folder' : 'file', id };
  return null;
}

// The Drive links in a project's Files & media values ([{ url, name }] for links, { asset_id, ... } for uploads),
// in column order, without repeats.
export function driveRefsFromFields(values: unknown[]): DriveRef[] {
  const out: DriveRef[] = [];
  for (const v of values) {
    for (const item of Array.isArray(v) ? v : [v]) {
      const ref = driveRef(item && typeof item === 'object' ? (item as { url?: unknown }).url : item);
      if (ref && !out.some((r) => r.id === ref.id)) out.push(ref);
    }
  }
  return out;
}
export const driveRefFromFields = (values: unknown[]): DriveRef | null => driveRefsFromFields(values)[0] || null;

// Whether a project's Files & media values hold a Frame.io link (next.frame.io, app.frame.io, or a short f.io link).
export const hasFrameLink = (values: unknown[]): boolean => values.flatMap((v) => (Array.isArray(v) ? v : [v])).some((item) => {
  const link = item && typeof item === 'object' ? (item as { url?: unknown }).url : item;
  try { return typeof link === 'string' && /^(?:[\w-]+\.)*(?:frame|f)\.io$/.test(new URL(link.trim()).hostname); } catch { return false; }
});

const VIDEO_EXT = /\.(mp4|mov|m4v|webm)$/i;
export const isDriveVideo = (f: DriveFile) => f.mimeType.startsWith('video/') || VIDEO_EXT.test(f.name);
const NOT_FINAL = /\b(raw|draft|wip|proxy|preview|rough)\b/i;

// The Final in a folder: the newest video named "final" or added on the board as a finished video if there is one,
// else the newest video that is not marked raw, draft, WIP or proxy.
export function pickDriveFinal(files: DriveFile[]): DriveFile | null {
  const newest = (list: DriveFile[]) => list.slice().sort((a, b) => Date.parse(b.modifiedTime || '0') - Date.parse(a.modifiedTime || '0'))[0] || null;
  const videos = files.filter(isDriveVideo);
  return newest(videos.filter((f) => f.appProperties?.ssRole === 'cut' || /final/i.test(f.name))) || newest(videos.filter((f) => !NOT_FINAL.test(f.name)));
}

// Subfolders worth looking in when the linked folder holds no video directly.
export const isFinalFolder = (f: DriveFile) => f.mimeType === 'application/vnd.google-apps.folder' && /final|export|deliver|master/i.test(f.name);

// Where to look for the Final in a linked folder. 'itself' is a folder people made: its own videos, then its Final or
// Export subfolders. In a project folder this app made, only Final counts, because Footage holds raw clips such as
// IMG_0412.MOV. Footage, shared B-roll and client folders never hold a project's Final. `ours` is the folder id saved on
// the project, which still counts if Drive is reconnected through another Google client and the properties are hidden.
export function finalPlace(folder: DriveFile, ours: string | null): 'itself' | 'final only' | 'nowhere' {
  const role = folder.appProperties?.ssRole;
  if (folder.id === ours || role === 'project') return 'final only';
  if (role === 'final') return 'itself';
  return role || /^(footage|shared b-roll)$/i.test(folder.name.trim()) ? 'nowhere' : 'itself';
}
export const isAppFinalFolder = (f: DriveFile) => f.mimeType === 'application/vnd.google-apps.folder' && (f.appProperties?.ssRole === 'final' || (!f.appProperties?.ssRole && /^finals?$/i.test(f.name.trim())));

// One stored copy per Drive file revision, so a re-import of an unchanged file reuses the asset.
export function driveFinalPath(workspaceId: string, projectId: string, f: DriveFile): string {
  const rev = (f.md5Checksum || String(Date.parse(f.modifiedTime || '') || 0)).slice(0, 16);
  const safe = f.name.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 120) || 'final.mp4';
  return workspaceId + '/' + projectId + '/final/drive-' + f.id + '-' + rev + '-' + (VIDEO_EXT.test(safe) ? safe : safe + '.mp4');
}
export const isDriveImport = (storagePath: string | null | undefined) => !!storagePath && /\/final\/drive-/.test(storagePath);

// "JXS-S2612-01 Close-up zip": the board's number and title, without characters that break synced folders.
export const driveFolderName = (...parts: string[]) => parts.join(' ').replace(/[\u0000-\u001f\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120).trim();
// Whether a folder someone named by hand is a project's: it carries the project's number, in any case and anywhere in
// the name. "CMP-RLS12" and "CMP-RLS1-2" are other numbers, so neither counts for CMP-RLS1.
export function hasJobCode(name: string, code: string): boolean {
  const c = code.trim();
  if (!/\p{L}/u.test(c) || !/\d/.test(c)) return false;
  return new RegExp('(?<![\\p{L}\\p{N}])' + c.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&') + '(?![\\p{L}\\p{N}]|-\\d)', 'iu').test(name);
}
export const driveFolderUrl = (id: string) => 'https://drive.google.com/drive/folders/' + id;
