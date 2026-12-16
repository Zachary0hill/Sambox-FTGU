'use client';
// app: Projects > Import videos. Paste or upload a list, set the batch once, check the rows, create the projects.
import { useRef, useState } from 'react';
import { IMPORT_ACCEPT, IMPORT_LIMIT, readImportFile } from '../../lib/ideas/import-document';
import { BATCH_PROBLEMS, VIDEO_LIMIT, VIDEO_TEMPLATE, addDays, parseVideos, titleKey, videoProblem } from '../../lib/ideas/import-videos';
import DateField from './DateField';
import { Dialog } from './IdeaHandoffs';

const plural = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');
const QUICK = [[3, 'In 3 days'], [5, 'In 5 days'], [7, 'In 1 week'], [14, 'In 2 weeks']];
const nameIn = (list, id) => { const x = list.find(v => v.id === id); return x ? x.label || x.name : ''; };
const options = list => list.map(x => <option key={x.id} value={x.id}>{x.label || x.name}</option>);

export default function ImportVideos({ doc, today, weekStart, channels, types, statuses, editors, canAssign, onBoard, close, save }) {
  const [text, setText] = useState(doc.text || '');
  const [filename, setFilename] = useState(doc.filename || '');
  const [rows, setRows] = useState(null);
  const [batch, setBatch] = useState({ channel: '', type: '', due: '', editor: '', status: statuses[0]?.id || '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // The server's answer was lost, so the projects may exist. Only an unchanged retry is safe until it is confirmed.
  const [unsure, setUnsure] = useState(false);
  const running = useRef(false);
  const readVersion = useRef(0);

  const pick = patch => { setBatch(old => ({ ...old, ...patch })); setError(''); };
  const update = (index, patch) => { setRows(old => old.map((row, i) => (i === index ? { ...row, ...patch } : row))); setError(''); };
  const chosen = (rows || []).filter(r => r.selected);
  const found = chosen.map(r => videoProblem(r, batch)).filter(Boolean);
  const problems = found.length;
  // A missing batch choice is said once, in the footer. Row messages are for that row alone.
  const missing = BATCH_PROBLEMS.find(p => found.includes(p));
  const locked = busy || unsure;

  const leave = () => {
    if (running.current) return;
    if ((rows || text.trim()) && !window.confirm(unsure ? 'The last import could not be confirmed. Check the board before importing this list again. Close?' : 'Close and discard this import?')) return;
    close();
  };
  const read = async event => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const version = ++readVersion.current;
    setError('');
    try {
      const content = await readImportFile(file);
      if (version === readVersion.current) { setText(content); setFilename(file.name); }
    } catch (err) { if (version === readVersion.current) setError(err.message); }
  };
  const review = () => {
    try {
      const parsed = parseVideos(text, { channels, types }, filename);
      // A title that is already on the board starts unchecked, so the same list is not added twice by accident.
      setRows(parsed.rows.map(r => ({ ...r, due: canAssign ? r.due : '', selected: !onBoard[titleKey(r.title)] })));
      setBatch(old => ({ ...old, ...parsed.batch, due: canAssign ? parsed.batch.due || old.due : '' }));
      setError('');
    } catch (err) { setError(err.message); }
  };
  const template = () => {
    const url = URL.createObjectURL(new Blob([VIDEO_TEMPLATE], { type: 'text/csv' }));
    const link = document.createElement('a'); link.href = url; link.download = 'video-import-template.csv'; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const submit = async event => {
    event.preventDefault();
    if (running.current || !chosen.length || problems || !batch.status) return;
    running.current = true; setBusy(true); setError('');
    try { await save(chosen, batch); }
    catch (err) {
      // A database answer (it has a code) means nothing was created. Anything else may have gone through.
      setUnsure(!err.code);
      setError(err.code ? err.message : 'The import could not be confirmed. Check your connection, then retry. Videos that were already added will not be added twice.');
      running.current = false; setBusy(false);
    }
  };

  return <Dialog title="Import videos" close={leave} busy={busy} wide>
    {!rows ? <div className="vid-import">
      <p>For videos that are already filmed. They go straight to the project board, without the Ideas approval steps.</p>
      {error && <p role="alert">{error}</p>}
      <label>Video titles, one per line<textarea rows={9} maxLength={IMPORT_LIMIT} value={text} autoFocus placeholder={'Man to man, part 1\nMan to man, part 2\nStudio tour'}
        onChange={e => { setText(e.target.value); setFilename(''); setError(''); }} /></label>
      <label>Or upload a list<input type="file" accept={IMPORT_ACCEPT} onChange={read} /></label>
      {filename && <p>{filename}</p>}
      <p className="vid-hint">You can also paste cells from a spreadsheet with a header row: Title, Description, Type, Deadline and Client. Only Title is required. Up to {VIDEO_LIMIT} videos at a time.</p>
      <footer><p><button type="button" onClick={template}>Download CSV template</button></p>
        <button type="button" className="vid-go" disabled={!text.trim()} onClick={review}>Review videos</button></footer>
    </div> : <form className="vid-import" onSubmit={submit}
      onKeyDown={e => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') e.preventDefault(); /* Enter in a title must not create the batch. */ }}>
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
      <fieldset className="vid-rows" disabled={locked}>
        {rows.map((row, i) => {
          const problem = row.selected ? videoProblem(row, batch) : '';
          const job = onBoard[titleKey(row.title)];
          return <div key={i} role="group" aria-label={`Video ${i + 1}`} className="vid-row" data-off={!row.selected}>
            <input type="checkbox" aria-label={`Import video ${i + 1}`} checked={row.selected} onChange={e => update(i, { selected: e.target.checked })} />
            <input className="vid-title" aria-label={`Title ${i + 1}`} value={row.title} maxLength={300} onChange={e => update(i, { title: e.target.value })} />
            <select className="vid-type" aria-label={`Content type ${i + 1}`} value={row.type} onChange={e => update(i, { type: e.target.value, notes: [] })}><option value="">{nameIn(types, batch.type) || 'Type from above'}</option>{options(types.filter(t => t.id !== batch.type || t.id === row.type))}</select>
            {canAssign && <div inert={locked}><DateField id={'vid-due-' + i} value={row.due || batch.due} onChange={due => update(i, { due, notes: [] })} placeholder="No deadline" weekStart={weekStart} /></div>}
            <div className="vid-more">
              {problem && !BATCH_PROBLEMS.includes(problem) && <span className="vid-problem">{problem}</span>}
              {job && <span>Already on the board as {job}.{row.selected ? ' This adds a second project.' : ' Check it to add it again.'}</span>}
              {row.notes.map(note => <span key={note}>{note}</span>)}
              <details open={!!row.channelHint && !row.channel}><summary>{row.channel ? nameIn(channels, row.channel) + ' · ' : ''}{row.brief ? 'Description: ' + row.brief.replace(/\s+/g, ' ').slice(0, 90) + (row.brief.length > 90 ? '…' : '') : 'Add a description'}</summary><div>
                <label>Description<textarea aria-label={`Description ${i + 1}`} rows={4} value={row.brief} maxLength={100000} onChange={e => update(i, { brief: e.target.value })} /></label>
                <label>Channel<select aria-label={`Channel ${i + 1}`} value={row.channel} onChange={e => update(i, { channel: e.target.value, channelHint: '' })}><option value="">{nameIn(channels, batch.channel) || 'Channel from above'}</option>{options(channels.filter(c => c.id !== batch.channel || c.id === row.channel))}</select></label>
              </div></details>
            </div>
          </div>;
        })}
      </fieldset>
      {error && <p role="alert">{error}</p>}
      <footer>
        {!unsure && <button type="button" disabled={busy} onClick={() => { setRows(null); setError(''); }}>Back</button>}
        <p role="status">{missing || (problems ? `${plural(problems, 'video')} ${problems === 1 ? 'needs' : 'need'} a change first.` : `${chosen.length} of ${plural(rows.length, 'video')} selected.`)}</p>
        <button type="submit" className="vid-go" disabled={busy || !chosen.length || problems > 0 || !batch.status}>{busy ? 'Creating…' : unsure ? 'Retry import' : 'Create ' + plural(chosen.length, 'project')}</button>
      </footer>
    </form>}
  </Dialog>;
}
