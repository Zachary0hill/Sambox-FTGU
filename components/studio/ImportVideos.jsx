'use client';
// app: Projects > Import videos. Paste or upload a list, or drop the video files; set the batch once, check the rows,
// create the projects. Dropped files then upload to each project's Google Drive folder.
import { useDeferredValue, useMemo, useRef, useState } from 'react';
import { IMPORT_ACCEPT, IMPORT_LIMIT, readImportFile } from '../../lib/ideas/import-document';
import { BATCH_PROBLEMS, VIDEO_LIMIT, VIDEO_TEMPLATE, addDays, blankVideo, countVideos, parseVideos, repeatsOf, rowFromClip, titleKey, videoProblem } from '../../lib/ideas/import-videos';
import DateField from './DateField';
import { Dialog } from './IdeaHandoffs';
import { DriveBlocked, DriveProgress, clips, size, useDriveUploads } from './DriveUploads';
import { isFootage, readDrop } from '../../lib/studio/drive-uploads';

const plural = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');
const QUICK = [[3, 'In 3 days'], [5, 'In 5 days'], [7, 'In 1 week'], [14, 'In 2 weeks']];
const COLUMNS = [['Title', 'Required'], ['Description', 'Becomes the brief'], ['Script', 'Used to write the caption'], ['Type', 'Short, YouTube, Live…'], ['Deadline', '2026-12-15 or 12/15/2026'], ['Client', 'A channel name']];
const nameIn = (list, id) => { const x = list.find(v => v.id === id); return x ? x.label || x.name : ''; };
const options = list => list.map(x => <option key={x.id} value={x.id}>{x.label || x.name}</option>);
const submitKey = e => e.key === 'Enter' && (e.metaKey || e.ctrlKey);
const mod = () => (typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl');

function Steps({ at }) {
  return <ol className="vid-steps">
    {['Add videos', 'Review and create'].map((label, i) => <li key={label} aria-current={at === i ? 'step' : undefined} data-done={i < at}><span>{i < at ? '✓' : i + 1}</span>{label}</li>)}
  </ol>;
}

// After the projects exist: their footage, and an editor for all of them.
function Imported({ made, assign, canAssign, canAddFootage, editors, close, status }) {
  const [editor, setEditor] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [over, setOver] = useState('');
  const uploads = useDriveUploads().filter(g => made.some(m => m.id === g.projectId));
  const stuck = uploads.filter(g => g.done && g.blocked);
  const open = made.filter(m => !m.editor).length;
  const moving = uploads.some(g => !g.done);
  const give = async () => {
    setBusy(true); setError('');
    try { await assign(editor); setEditor(''); } catch (err) { setError(err.message || 'The editor could not be assigned. Try again.'); }
    setBusy(false);
  };
  return <Dialog title="Import videos" close={close} wide>
    <div className="vid-import">
      <Steps at={2} />
      <h3 className="vid-made-h" role="status">{plural(made.length, 'project')} created{status ? ' in ' + status : ''}.</h3>
      {canAddFootage || (canAssign && open) ? <p>{[canAddFootage && 'Drop footage on each', canAssign && open && 'assign an editor to all'].filter(Boolean).join(', or ').replace(/^a/, 'A')}.</p> : null}
      {canAssign && open > 0 && <div className="vid-assign">
        <label>Editor<select aria-label="Editor for all" value={editor} disabled={busy} onChange={e => setEditor(e.target.value)}><option value="">Choose an editor</option>{options(editors)}</select></label>
        <button type="button" disabled={!editor || busy} onClick={give}>{busy ? 'Assigning…' : 'Assign to ' + (open === made.length ? 'all ' + open : plural(open, 'project') + ' without one')}</button>
      </div>}
      {error && <p role="alert">{error}</p>}
      {stuck.length > 0 && <DriveBlocked groups={stuck} style={{ margin: 0, padding: 14, border: '1px solid var(--border)', borderRadius: 12, color: 'var(--ink)' }} />}
      <ul className="vid-made">{made.map(m => <li key={m.id} data-over={over === m.id}
        onDragOver={canAddFootage ? e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(m.id); } } : undefined}
        onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget)) setOver(''); }}
        onDrop={canAddFootage ? e => { e.preventDefault(); setOver(''); m.drop(e.dataTransfer); } : undefined}>
        <div className="vid-made-row">
          <span><strong>{m.title}</strong><span className="vid-hint">{[m.job, m.editor || 'No editor yet'].filter(Boolean).join(' · ')}</span></span>
          {m.url && <a href={m.url} target="_blank" rel="noopener noreferrer">Open Drive folder</a>}
          {canAddFootage && <button type="button" aria-label={'Add footage to ' + m.title} onClick={m.pick}>Add footage</button>}
        </div>
        {!stuck.some(g => g.projectId === m.id) && <DriveProgress projectId={m.id} />}
      </li>)}</ul>
      <footer>
        <p role="status">{moving ? 'Clips keep uploading after you close this. Keep the tab open until they finish.' : ''}</p>
        <button type="button" className="vid-go" onClick={close}>Done</button>
      </footer>
    </div>
  </Dialog>;
}

export default function ImportVideos({ doc, today, weekStart, channels, types, statuses, editors, canAssign, canAddFootage, onBoard, made, assign, close, save }) {
  const [text, setText] = useState(doc.text || '');
  const [filename, setFilename] = useState(doc.filename || '');
  const [rows, setRows] = useState(null);
  const [batch, setBatch] = useState({ channel: '', type: '', due: '', editor: '', status: statuses[0]?.id || '' });
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  // Row edits are lost by going back, so going back asks first once there are any.
  const [edited, setEdited] = useState(false);
  // The server's answer was lost, so the projects may exist. Only an unchanged retry is safe until it is confirmed.
  const [unsure, setUnsure] = useState(false);
  const running = useRef(false);
  const readVersion = useRef(0);
  const nextId = useRef(0);

  // The count under the text box follows typing a beat behind, so a long paste stays responsive.
  const typed = useDeferredValue(text);
  const preview = useMemo(() => countVideos(typed, { channels, types }, filename), [typed, channels, types, filename]);

  const pick = patch => { setBatch(old => ({ ...old, ...patch })); setError(''); };
  const update = (index, patch) => { setRows(old => old.map((row, i) => (i === index ? { ...row, ...patch } : row))); setError(''); setEdited(true); };
  const chosen = (rows || []).filter(r => r.selected);
  const found = chosen.map(r => videoProblem(r, batch)).filter(Boolean);
  const problems = found.length;
  // A missing batch choice is said once, in the footer. Row messages are for that row alone.
  const missing = BATCH_PROBLEMS.find(p => found.includes(p));
  const locked = busy || unsure;
  const repeats = rows ? repeatsOf(rows) : [];
  const doubles = (rows || []).map((r, i) => r.selected && (repeats[i] >= 0 || !!onBoard[titleKey(r.title)]));
  const doubled = doubles.filter(Boolean).length;
  const footage = chosen.filter(r => r.clip);
  const allOn = !!rows?.length && chosen.length === rows.length;

  const leave = () => {
    if (running.current) return;
    if ((rows || text.trim()) && !window.confirm(unsure ? 'The last import could not be confirmed. Check the board before importing this list again. Close?' : 'Close and discard this import?')) return;
    close();
  };
  // A title already on the board, or earlier in this list, starts unchecked, so nothing is added twice by accident.
  const show = parsed => {
    const repeat = repeatsOf(parsed);
    setRows(parsed.map((r, i) => ({ ...r, id: r.id ?? nextId.current++, due: canAssign ? r.due : '', selected: i < (rows?.length || 0) ? r.selected : !onBoard[titleKey(r.title)] && repeat[i] < 0 })));
  };
  // Video files: one row each, after any videos already listed.
  const addClips = files => {
    const videos = files.filter(isFootage), left = files.length - videos.length;
    try {
      const listed = rows ? { rows, batch: {} } : text.trim() ? parseVideos(text, { channels, types }, filename) : { rows: [], batch: {} };
      if (listed.rows.length + videos.length > VIDEO_LIMIT) throw new Error(`Import up to ${VIDEO_LIMIT} videos at a time.`);
      show([...listed.rows, ...videos.map(rowFromClip).map(r => (canAddFootage ? r : { ...r, clip: null }))]);
      if (!rows) setBatch(old => ({ ...old, ...listed.batch, due: canAssign ? listed.batch.due || old.due : '' }));
      setError(''); setEdited(true);
      setNotice([!canAddFootage && 'Your access does not include adding footage, so only the file names were used.', left && plural(left, 'other file') + (left === 1 ? ' was' : ' were') + ' left out.'].filter(Boolean).join(' '));
    } catch (err) { setError(err.message); }
  };
  const load = async file => {
    if (!file) return;
    const version = ++readVersion.current;
    setError('');
    try {
      const content = await readImportFile(file);
      if (version === readVersion.current) { setText(content); setFilename(file.name); }
    } catch (err) { if (version === readVersion.current) setError(err.message); }
  };
  const take = files => {
    if (files.some(isFootage)) addClips(files);
    else if (!rows) load(files[0]);
    else if (files.length) setError('Drop video files here. To use a list instead, go back.');
  };
  const read = event => { const files = Array.from(event.target.files || []); event.target.value = ''; take(files); };
  const drop = async event => {
    event.preventDefault(); setDragging(false);
    if (locked) return;
    const version = ++readVersion.current;
    const { footage: videos, other } = await readDrop(event.dataTransfer);
    if (version === readVersion.current) take([...videos, ...other]);
  };
  const dropZone = {
    'data-dragging': dragging, onDrop: drop,
    onDragOver: e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); if (!locked) setDragging(true); } },
    onDragLeave: e => { if (!e.currentTarget.contains(e.relatedTarget)) setDragging(false); },
  };
  const clearFile = () => { readVersion.current++; setText(''); setFilename(''); setError(''); };
  const review = () => {
    if (!text.trim()) return;
    try {
      const parsed = parseVideos(text, { channels, types }, filename);
      show(parsed.rows); setNotice('');
      setBatch(old => ({ ...old, ...parsed.batch, due: canAssign ? parsed.batch.due || old.due : '' }));
      setError(''); setEdited(false);
    } catch (err) { setError(err.message); }
  };
  const back = () => {
    if (edited && !window.confirm('Go back to the list? Changes made to these videos will be lost.')) return;
    setRows(null); setError('');
  };
  const template = () => {
    const url = URL.createObjectURL(new Blob([VIDEO_TEMPLATE], { type: 'text/csv' }));
    const link = document.createElement('a'); link.href = url; link.download = 'video-import-template.csv'; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const add = () => {
    if (rows.length >= VIDEO_LIMIT) return;
    // `fresh` focuses the new title when it is drawn.
    setRows(old => [...old, { ...blankVideo(), id: nextId.current++, fresh: true }]); setEdited(true);
  };
  const remove = index => { setRows(old => old.filter((_, i) => i !== index)); setEdited(true); setError(''); };
  const selectAll = on => { setRows(old => old.map(r => ({ ...r, selected: on }))); setEdited(true); setError(''); };
  const skipDoubles = () => { setRows(old => old.map((r, i) => (doubles[i] ? { ...r, selected: false } : r))); setEdited(true); };
  const submit = async event => {
    event.preventDefault();
    if (running.current || !chosen.length || problems || !batch.status) return;
    running.current = true; setBusy(true); setError('');
    try { await save(chosen, batch); running.current = false; setBusy(false); }
    catch (err) {
      // A database answer (it has a code) means nothing was created. Anything else may have gone through.
      setUnsure(!err.code);
      setError(err.code ? err.message : 'The import could not be confirmed. Check your connection, then retry. Videos that were already added will not be added twice.');
      running.current = false; setBusy(false);
    }
  };

  const counted = !text.trim() ? <p className="vid-count">Paste a list, or drop a file below.</p>
    : preview.error ? <p className="vid-count" data-warn="true">{preview.error}</p>
      : <p className="vid-count" data-ok="true">{plural(preview.count, 'video')} found{preview.count > 1 ? ', one project each' : ''}.</p>;

  if (made) return <Imported {...{ made, assign, canAssign, canAddFootage, editors, close, status: doc.status }} />;
  return <Dialog title="Import videos" close={leave} busy={busy} wide>
    {!rows ? <div className="vid-import" {...dropZone}>
      <Steps at={0} />
      <p>For videos that are already filmed. They go straight to the project board, without the Ideas approval steps.</p>
      {error && <p role="alert">{error}</p>}
      <div className="vid-field">
        <label htmlFor="vid-text">Video titles, one per line</label>
        <textarea id="vid-text" rows={8} maxLength={IMPORT_LIMIT} value={text} autoFocus placeholder={'Man to man, part 1\nMan to man, part 2\nStudio tour'}
          onChange={e => { setText(e.target.value); setFilename(''); setError(''); }} onKeyDown={e => { if (submitKey(e)) { e.preventDefault(); review(); } }} />
        <div aria-live="polite">{counted}</div>
      </div>
      <label className="vid-drop">
        <input type="file" className="vid-file" aria-label="Or add a list or video files" multiple accept={IMPORT_ACCEPT + ',video/*'} onChange={read} />
        <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 15V4m0 0-4 4m4-4 4 4" /><path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" /></svg>
        <span><strong>{dragging ? 'Drop to add' : 'Or drop your video files, or a list'}</strong><span className="vid-hint">Each video file becomes one project and uploads to its Google Drive folder. A list can be CSV, Markdown, text or JSON.</span></span>
      </label>
      {filename && <div className="vid-chip"><span>{filename}</span><button type="button" aria-label={'Remove ' + filename} onClick={clearFile}>Remove</button></div>}
      <section className="vid-guide" aria-labelledby="vid-guide-h">
        <header><h3 id="vid-guide-h">Pasting from a spreadsheet?</h3><button type="button" onClick={template}>Download CSV template</button></header>
        <p className="vid-hint">Include the header row. Only Title is required. Up to {VIDEO_LIMIT} videos at a time.</p>
        <ul>{COLUMNS.map(([name, about]) => <li key={name}><strong>{name}</strong><span>{about}</span></li>)}</ul>
      </section>
      <footer>
        <p className="vid-hint vid-keys"><kbd>{mod()}</kbd> <kbd>Enter</kbd> to review</p>
        <button type="button" className="vid-go" disabled={!text.trim() || !!preview.error} onClick={review}>Review videos</button>
      </footer>
    </div> : <form className="vid-import" {...dropZone} onSubmit={submit}
      onKeyDown={e => {
        if (submitKey(e)) { e.preventDefault(); if (!locked || unsure) e.currentTarget.requestSubmit(); }
        else if (e.key === 'Enter' && e.target.tagName === 'INPUT') e.preventDefault(); /* Enter in a title must not create the batch. */
      }}>
      <Steps at={1} />
      {notice && <p role="status">{notice}</p>}
      <fieldset className="vid-batch" disabled={locked}>
        <legend>For every video</legend>
        <label>Channel<select aria-label="Channel" value={batch.channel} onChange={e => pick({ channel: e.target.value })}><option value="">Choose a channel</option>{options(channels)}</select></label>
        <label>Content type<select aria-label="Content type" value={batch.type} onChange={e => pick({ type: e.target.value })}><option value="">Choose a type</option>{options(types)}</select></label>
        <label>Status<select aria-label="Status" value={batch.status} onChange={e => pick({ status: e.target.value })}>{options(statuses)}</select></label>
        {canAssign && <label>Editor (optional)<select aria-label="Editor" value={batch.editor} onChange={e => pick({ editor: e.target.value })}><option value="">Unassigned</option>{options(editors)}</select>
          {!batch.editor && <span className="vid-hint">A video needs an editor before approval to be priced in Videos to pay.</span>}</label>}
        {canAssign && <div className="vid-field" style={{ gridColumn: '1 / -1' }}><label htmlFor="vid-due">Edit deadline (optional)</label>
          <div className="vid-picks" style={{ alignItems: 'center' }}><div inert={locked} style={{ flex: '1 1 200px', maxWidth: 280 }}><DateField id="vid-due" value={batch.due} onChange={due => pick({ due })} placeholder="No deadline" weekStart={weekStart} /></div>
            {QUICK.map(([days, label]) => <button key={days} type="button" aria-pressed={batch.due === addDays(today, days)} onClick={() => pick({ due: addDays(today, days) })}>{label}</button>)}</div></div>}
      </fieldset>
      <div className="vid-toolbar">
        <label className="vid-all"><input type="checkbox" disabled={locked || !rows.length} checked={allOn}
          ref={el => { if (el) el.indeterminate = !!chosen.length && !allOn; }} onChange={e => selectAll(e.target.checked)} />Select all</label>
        <span className="vid-hint">{plural(rows.length, 'video')}{doubled ? ` · ${doubled} selected ${doubled === 1 ? 'is a duplicate' : 'are duplicates'}` : ''}</span>
        {doubled > 0 && <button type="button" disabled={locked} onClick={skipDoubles}>Leave out duplicates</button>}
      </div>
      <fieldset className="vid-rows" disabled={locked}>
        {!rows.length && <p className="vid-empty">No videos left. Add one, or go back to the list.</p>}
        {rows.map((row, i) => {
          const problem = row.selected ? videoProblem(row, batch) : '';
          const job = onBoard[titleKey(row.title)];
          const again = repeats[i];
          return <div key={row.id} role="group" aria-label={`Video ${i + 1}`} className="vid-row" data-off={!row.selected} data-problem={!!problem && !BATCH_PROBLEMS.includes(problem)}>
            <input type="checkbox" aria-label={`Import video ${i + 1}`} checked={row.selected} onChange={e => update(i, { selected: e.target.checked })} />
            <input className="vid-title" aria-label={`Title ${i + 1}`} value={row.title} maxLength={300} placeholder="Video title" autoFocus={!!row.fresh} onChange={e => update(i, { title: e.target.value })} />
            <select className="vid-type" aria-label={`Content type ${i + 1}`} value={row.type} onChange={e => update(i, { type: e.target.value, notes: [] })}><option value="">{nameIn(types, batch.type) || 'Type from above'}</option>{options(types.filter(t => t.id !== batch.type || t.id === row.type))}</select>
            {canAssign ? <div inert={locked}><DateField id={'vid-due-' + i} value={row.due || batch.due} onChange={due => update(i, { due, notes: [] })} placeholder="No deadline" weekStart={weekStart} /></div> : <span />}
            <button type="button" className="vid-remove" aria-label={`Remove video ${i + 1}`} title="Remove from this import" onClick={() => remove(i)}>
              <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg>
            </button>
            <div className="vid-more">
              {problem && !BATCH_PROBLEMS.includes(problem) && <span className="vid-problem">{problem}</span>}
              {job && <span className="vid-dupe">Already on the board as {job}.{row.selected ? ' This adds a second project.' : ' Check it to add it again.'}</span>}
              {again >= 0 && <span className="vid-dupe">Same title as video {again + 1} in this list.{row.selected ? ' Both will be added.' : ' Check it to add both.'}</span>}
              {row.clip && <span className="vid-clip">{row.clip.name} · {size(row.clip.size)}</span>}
              {row.notes.map(note => <span key={note}>{note}</span>)}
              <details open={!!row.channelHint && !row.channel}><summary>{row.channel ? nameIn(channels, row.channel) + ' · ' : ''}{row.brief ? 'Description: ' + row.brief.replace(/\s+/g, ' ').slice(0, 90) + (row.brief.length > 90 ? '…' : '') + (row.script ? ' · Script added' : '') : row.script ? 'Script added' : 'Add a description or script'}</summary><div>
                <label>Description<textarea aria-label={`Description ${i + 1}`} rows={4} value={row.brief} maxLength={100000} onChange={e => update(i, { brief: e.target.value })} /></label>
                <label>Script (optional)<textarea aria-label={`Script ${i + 1}`} rows={4} value={row.script} maxLength={100000} placeholder="What is said in the video. Captions are written from it." onChange={e => update(i, { script: e.target.value })} /></label>
                <label>Channel<select aria-label={`Channel ${i + 1}`} value={row.channel} onChange={e => update(i, { channel: e.target.value, channelHint: '' })}><option value="">{nameIn(channels, batch.channel) || 'Channel from above'}</option>{options(channels.filter(c => c.id !== batch.channel || c.id === row.channel))}</select></label>
              </div></details>
            </div>
          </div>;
        })}
        <div className="vid-adds">
          <button type="button" className="vid-add" disabled={rows.length >= VIDEO_LIMIT} onClick={add}>+ Add a video</button>
          <label className="vid-add vid-add-files"><input type="file" className="vid-file" aria-label="Add video files" multiple accept="video/*" disabled={rows.length >= VIDEO_LIMIT} onChange={read} />+ Add video files</label>
        </div>
      </fieldset>
      {error && <p role="alert">{error}</p>}
      {footage.length > 0 && <p className="vid-hint">{clips(footage.length)} ({size(footage.reduce((n, r) => n + r.clip.size, 0))}) will upload to Google Drive after the projects are created. Keep the tab open until they finish.</p>}
      <footer>
        {!unsure && <button type="button" disabled={busy} onClick={back}>Back</button>}
        <p role="status">{missing || (problems ? `${plural(problems, 'video')} ${problems === 1 ? 'needs' : 'need'} a change first.` : `${chosen.length} of ${plural(rows.length, 'video')} selected${chosen.length && batch.status ? ', going to ' + nameIn(statuses, batch.status) : ''}.`)}</p>
        <button type="submit" className="vid-go" disabled={busy || !chosen.length || problems > 0 || !batch.status}>{busy ? 'Creating…' : unsure ? 'Retry import' : 'Create ' + plural(chosen.length, 'project')}</button>
      </footer>
    </form>}
  </Dialog>;
}
