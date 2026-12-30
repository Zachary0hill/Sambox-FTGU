'use client';
// Progress for footage on its way to Google Drive (lib/studio/drive-uploads.js): a strip on the project's card, a line in
// its window, and the list in the File uploads tray.
import { useEffect, useSyncExternalStore } from 'react';
import { css } from '@/lib/studio/css';
import { subscribeDrive, getDriveUploads, getServerDriveUploads, cancelDrive, retryDrive, clearDrive, saveToFilesInstead } from '@/lib/studio/drive-uploads';

export const useDriveUploads = () => useSyncExternalStore(subscribeDrive, getDriveUploads, getServerDriveUploads);
const percent = (loaded, bytes) => (bytes ? Math.min(100, Math.floor(loaded / bytes * 100)) : 0);
export const clips = (n, to) => n + (to === 'final' ? ' finished video' : ' clip') + (n === 1 ? '' : 's');
export const size = (n) => (n >= 1024 ** 3 ? (n / 1024 ** 3).toFixed(1) + ' GB' : Math.max(1, Math.round(n / 1024 ** 2)) + ' MB');

function headline(g) {
  if (!g.done) return g.waiting ? 'Connection lost. Waiting to carry on…' : g.saved + ' of ' + clips(g.total, g.to) + ' saved to Drive';
  if (g.blocked) return 'Google Drive cannot take ' + (g.to === 'final' ? 'this video' : 'these clips');
  if (g.failed) return clips(g.failed, g.to) + ' did not upload';
  return g.total ? clips(g.saved, g.to) + ' in Drive' : 'Upload canceled';
}

// The strip along the bottom of a project card, and the line in its window.
export function DriveProgress({ projectId, card }) {
  const mine = useDriveUploads().filter((g) => g.projectId === projectId && g.total);
  if (!mine.length) return null;
  return mine.map((g) => {
    const pct = g.done ? 100 : percent(g.loaded, g.bytes);
    return (
      <div key={g.key} role="status" style={css(card ? 'padding: 8px 12px 10px; border-top: 1px solid var(--line)' : 'padding: 10px 12px; border-radius: 10px; background: var(--chip)')}>
        <div style={css('display: flex; justify-content: space-between; gap: 8px; margin-bottom: 6px; font-size: 12px; font-weight: 600; color: var(--ink-2); font-variant-numeric: tabular-nums')}>
          <span style={css('min-width: 0; overflow: hidden; text-overflow: ellipsis' + (card ? '; white-space: nowrap' : ''))}>{headline(g)}</span>
          {g.done ? null : <span>{pct}%</span>}
        </div>
        <div role="progressbar" aria-label={g.to === 'final' ? 'Finished video upload' : 'Footage upload'} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} style={css('height: 4px; border-radius: 999px; overflow: hidden; background: color-mix(in srgb, var(--ink) 12%, transparent)')}>
          <div style={css('height: 100%; border-radius: 999px; transition: width .3s ease; width: ' + pct + '%; background: ' + (g.failed ? '#D92D20' : g.done ? '#12805C' : 'var(--ink)'))}></div>
        </div>
      </div>
    );
  });
}

// The tray has its own light colours, outside the studio theme.
export const TRAY_BUTTON = { minHeight: 44, padding: '0 12px', border: '1px solid #ccc', borderRadius: 8, background: '#fff', color: '#111', font: 'inherit', fontSize: 12, fontWeight: 600, cursor: 'pointer' };
// Blocked by something that stops every project, such as Drive not being connected. A problem with one project's own
// folder is said on that project instead.
export const driveDown = (g) => g.done && !!g.blocked && !['choose_folder', 'no_access'].includes(g.blocked.code);
// Drive refused several projects for the same reason, as after an import: say it once, with one set of buttons.
export function DriveBlocked({ groups, style }) {
  const n = groups.reduce((m, g) => m + g.failed, 0);
  const all = (run) => () => groups.forEach((g) => run(g.key));
  const button = { ...TRAY_BUTTON, marginTop: 6, marginRight: 8 };
  return <div role="alert" style={{ marginTop: 12, fontSize: 12, ...style }}>
    <strong style={{ display: 'block', fontSize: 13 }}>{clips(n, groups.every((g) => g.to === 'final') ? 'final' : '')} did not upload</strong>{groups[0].blocked.message}
    <div>
      <button type="button" onClick={all(retryDrive)} style={button}>Retry all</button>
      {groups.every((g) => g.canUseFiles) ? <button type="button" onClick={all(saveToFilesInstead)} style={button}>Save to Files instead</button> : null}
      <button type="button" onClick={all(clearDrive)} style={button}>Dismiss</button>
    </div>
  </div>;
}

// One project's clips in the File uploads tray: what is moving and what needs a hand. Waiting clips are only counted.
export function DriveTray({ g }) {
  const shown = g.items.filter((i) => i.status === 'uploading' || (i.status === 'failed' && !g.blocked));
  const queued = g.items.filter((i) => i.status === 'queued').length;
  const button = { ...TRAY_BUTTON, marginTop: 4, marginRight: 8 };
  const rowButton = { ...TRAY_BUTTON, border: 0, padding: '0 8px', background: 'transparent', textDecoration: 'underline' };
  return <section aria-label={(g.to === 'final' ? 'Finished video for ' : 'Footage for ') + g.label} style={{ marginTop: 12 }}>
    <div style={{ overflowWrap: 'anywhere', fontSize: 13, fontWeight: 600 }}>{g.label}{g.to === 'broll' ? ' · Shared B-roll' : g.to === 'final' ? ' · Finished video' : ''}</div>
    <progress aria-label={'Upload progress for ' + g.label} max={g.bytes || 1} value={g.loaded} style={{ width: '100%' }} />
    <div role={g.failed ? 'alert' : 'status'} style={{ fontSize: 12 }}>{g.blocked ? g.blocked.message : headline(g) + (g.done ? '' : ' · ' + size(g.loaded) + ' of ' + size(g.bytes))}</div>
    {shown.map((i) => <div key={i.id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
      <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{i.name}{i.status === 'failed' ? ': ' + i.error : i.waiting ? ' · waiting' : ' · ' + percent(i.loaded, i.size) + '%'}</span>
      {i.status === 'failed'
        ? <button type="button" aria-label={'Retry ' + i.name} onClick={() => retryDrive(g.key, i.id)} style={rowButton}>Retry</button>
        : <button type="button" aria-label={'Cancel ' + i.name} onClick={() => cancelDrive(g.key, i.id)} style={rowButton}>Cancel</button>}
    </div>)}
    {queued ? <div style={{ fontSize: 12 }}>{clips(queued, g.to)} waiting</div> : null}
    {g.folder && !g.blocked ? <a href={g.folder.url} target="_blank" rel="noopener noreferrer" style={{ display: 'inline-flex', alignItems: 'center', minHeight: 44, marginRight: 12, fontSize: 12, textDecoration: 'underline' }}>Open Drive folder</a> : null}
    {!g.done && g.total > 1 ? <button type="button" onClick={() => cancelDrive(g.key)} style={button}>Cancel all</button> : null}
    {g.done && g.failed ? <button type="button" onClick={() => retryDrive(g.key)} style={button}>{g.failed > 1 || g.blocked ? 'Retry all' : 'Retry'}</button> : null}
    {g.done && g.blocked && g.canUseFiles ? <button type="button" onClick={() => saveToFilesInstead(g.key)} style={button}>Save to Files instead</button> : null}
    {g.done ? <button type="button" onClick={() => clearDrive(g.key)} style={button}>Dismiss</button> : null}
  </section>;
}

// A file let go beside a drop target makes the browser leave the app to open it. Refuse those drops.
export function useNoStrayDrops() {
  useEffect(() => {
    const stray = (e) => !e.defaultPrevented && Array.from(e.dataTransfer?.types || []).includes('Files') && !(e.target instanceof HTMLInputElement && e.target.type === 'file');
    const over = (e) => { if (stray(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'none'; } };
    const drop = (e) => { if (stray(e)) e.preventDefault(); };
    window.addEventListener('dragover', over); window.addEventListener('drop', drop);
    return () => { window.removeEventListener('dragover', over); window.removeEventListener('drop', drop); };
  }, []);
}
