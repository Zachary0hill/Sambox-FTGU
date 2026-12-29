'use client';
import { useEffect, useSyncExternalStore } from 'react';
import { subscribeUploads, getUploads, getServerUploads, dismissUpload } from '@/lib/studio/uploads';
import { DriveBlocked, DriveTray, TRAY_BUTTON, useDriveUploads, useNoStrayDrops } from './DriveUploads';
export default function UploadStatus() {
  const tasks = useSyncExternalStore(subscribeUploads, getUploads, getServerUploads);
  const drive = useDriveUploads();
  useNoStrayDrops();
  const toDrive = drive.some((g) => !g.done);
  const stuck = drive.filter((g) => g.done && g.blocked);
  const busy = toDrive || tasks.some((t) => ['uploading','saving','retrying'].includes(t.status));
  useEffect(() => {
    if (!busy) return;
    const warn = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [busy]);
  if (!tasks.length && !drive.length) return null;
  // data-modal-portal keeps the tray usable while a project window is open (FocusDialog makes everything else inert).
  return <aside aria-label="File uploads" data-modal-portal="" style={{position:'fixed',right:16,bottom:16,zIndex:10000,width:'min(360px, calc(100vw - 32px))',maxHeight:'45vh',overflowY:'auto',padding:16,boxSizing:'border-box',border:'1px solid #ddd',borderRadius:16,background:'#fff',color:'#111',boxShadow:'0 8px 28px #0002'}}>
    <strong>File uploads</strong>
    {stuck.length > 1 && <DriveBlocked groups={stuck} />}
    {(stuck.length > 1 ? drive.filter((g) => !stuck.includes(g)) : drive).map((g) => <DriveTray key={g.key} g={g} />)}
    {tasks.map(t => <div key={t.id} style={{marginTop:12}}>
      <div style={{overflowWrap:'anywhere',fontSize:13}}>{t.name}</div>
      <progress aria-label={'Upload progress for '+t.name} max={t.total} value={t.loaded} style={{width:'100%'}} />
      <div role={t.status==='error'?'alert':'status'} style={{fontSize:12}}>{t.status==='error'?t.message:t.status==='complete'?'Uploaded':t.status==='saving'?'Saving to project…':t.status==='retrying'?'Connection interrupted. Retrying…':Math.floor(t.loaded/t.total*100)+'% uploaded'}</div>
      {t.status==='error'&&<button type="button" onClick={t.retry} style={{...TRAY_BUTTON,marginTop:4}}>Retry upload</button>}
      {t.status==='error'&&<button type="button" onClick={t.cancel} style={{...TRAY_BUTTON,marginLeft:8}}>Cancel upload</button>}
      {t.status==='complete'&&<button type="button" onClick={()=>dismissUpload(t.id)} style={{...TRAY_BUTTON,marginTop:4}}>Dismiss upload</button>}
    </div>)}
    {busy&&<p style={{fontSize:12,marginBottom:0}}>Keep this tab open. Interrupted transfers retry automatically.{toDrive?' Footage uses the connected Google Drive’s storage.':''}</p>}
  </aside>;
}
