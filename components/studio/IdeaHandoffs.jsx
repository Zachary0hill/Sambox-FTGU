'use client';

import { useEffect, useRef, useState } from 'react';
import { scriptBeats } from '../../lib/studio/script';
import DateField from './DateField';

export function Dialog({ title, close, busy, wide, children }) {
  const ref = useRef(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} className={'idea-handoff-dialog' + (wide ? ' idea-handoff-wide' : '')} aria-label={title}
    onCancel={event => { event.preventDefault(); if (!busy) close(); }}>
    <header><h2>{title}</h2><button type="button" disabled={busy} onClick={close}>Close</button></header>
    {children}
  </dialog>;
}

export function ArchiveProjectLink({ project }) {
  if (!project) return null;
  return <button type="button" className="idea-archive-project" onClick={project.open}>
    {project.job} · {project.title}{project.client ? ' · ' + project.client : ''}
  </button>;
}

export function HandoffPreview({ data, busy, close, confirm }) {
  const {destination, package: pack} = data;
  const beats = scriptBeats(pack);
  const summary = typeof pack.research?.summary === 'string' ? pack.research.summary : '';
  const sources = [ ...(pack.references || []), ...(Array.isArray(pack.research?.sources) ? pack.research.sources.map(x => x?.url) : []),
    ...(Array.isArray(pack.findings) ? pack.findings.map(x => x?.url) : []) ];
  const urls = [...new Set(sources.filter(x => typeof x === 'string' && /^https?:\/\/\S+$/i.test(x)))];
  return <Dialog title="Preview editor package" close={close} busy={busy}>
    <h3>{destination.title}</h3>
    <dl>{Object.entries({Client: destination.client || 'Unassigned', Channel: destination.channel || 'Unassigned',
      Sponsor: destination.sponsor, Stage: 'In Production', Status: destination.status, 'Content type': destination.contentType})
      .filter(([,value]) => value).map(([key,value]) => <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>
    <h3>Production brief and shoot notes</h3><p className="idea-handoff-text">{data.brief}</p>
    <h3>Script</h3>{beats.length ? <ol>{beats.map((beat,index) =>
      <li key={index}><strong>{[beat.time,beat.label].filter(Boolean).join(' · ')}</strong> {beat.text}</li>)}</ol> : <p>No script beats.</p>}
    <h3>Research and references</h3>
    {summary && <p className="idea-handoff-text">{summary}</p>}
    {urls.length ? <ul>{urls.map(url => <li key={url}><a href={url} target="_blank" rel="noreferrer">{url}</a></li>)}</ul>
      : !summary && <p>No research or reference links.</p>}
    <footer><button type="button" onClick={confirm} disabled={busy}>{busy ? 'Approving…' : 'Approve and create project'}</button></footer>
  </Dialog>;
}

const plural = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');

// Ideas > bulk bar > Send to production. One set of choices covers every selected idea.
// `footage` is how many clips were dropped on one idea: it was filmed, so there is no stage to choose.
export function SendToProduction({ ideas, skipped, unchecked, limit, stages, types, byFormat, canAssign, editors, weekStart, footage, close, confirm }) {
  const [choice, setChoice] = useState({ status: stages[0]?.id || '', type: footage && byFormat ? 'format' : '', due: '', editor: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pick = patch => { setChoice(old => ({ ...old, ...patch })); setError(''); };
  const over = ideas.length > limit;
  const ready = ideas.length > 0 && !over && choice.status && choice.type;
  async function submit(event) {
    event.preventDefault();
    if (!ready || busy) return;
    setBusy(true); setError('');
    try { await confirm({ ...choice, type: choice.type === 'format' ? '' : choice.type }); }
    catch (e) { setError(e.message || 'The projects could not be confirmed. Try again; nothing will be created twice.'); setBusy(false); }
  }
  return <Dialog title={footage ? 'Add footage' : 'Send to production'} close={close} busy={busy}>
    <form className="idea-send" onSubmit={submit}>
      <p>{footage ? 'Creates a project from “' + ideas[0].title + '” in ' + stages[0].status + ' and uploads ' + plural(footage, 'clip') + ' to its Google Drive folder.' : ideas.length ? 'Creates ' + plural(ideas.length, 'project') + ' now, without the approval steps.' : 'None of the selected ideas can be sent.'}</p>
      {!footage && <fieldset disabled={busy}>
        <legend>Stage</legend>
        <div className="idea-send-stages">{stages.map(x => <label key={x.id}>
          <input type="radio" name="idea-send-stage" checked={choice.status === x.id} onChange={() => pick({ status: x.id })} />
          <span><strong>{x.label}</strong><small>Starts in {x.status}</small></span></label>)}</div>
      </fieldset>}
      <label htmlFor="idea-send-type">Content type</label>
      <select id="idea-send-type" required disabled={busy} value={choice.type} onChange={e => pick({ type: e.target.value })}>
        <option value="" disabled>Choose a content type</option>
        {byFormat && <option value="format">Match each idea’s format</option>}
        {types.map(t => <option key={t.id} value={t.id}>{t.label}</option>)}
      </select>
      {canAssign && <>
        <label htmlFor="idea-send-due">Edit deadline (optional)</label>
        <DateField id="idea-send-due" value={choice.due} onChange={due => pick({ due })} placeholder="No deadline" weekStart={weekStart} />
        <label htmlFor="idea-send-editor">Editor (optional)</label>
        <select id="idea-send-editor" disabled={busy} value={choice.editor} onChange={e => pick({ editor: e.target.value })}>
          <option value="">Unassigned</option>
          {editors.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </>}
      {unchecked.length > 0 && <details><summary>{plural(unchecked.length, 'idea')} {unchecked.length === 1 ? 'has' : 'have'} unfinished checklist items, such as notes</summary>
        <ul>{unchecked.map((title, n) => <li key={n}>{title}</li>)}</ul></details>}
      {skipped.length > 0 && <div role="note"><strong>{plural(skipped.length, 'idea')} will not be sent</strong><ul>{skipped.map((text, n) => <li key={n}>{text}</li>)}</ul></div>}
      {over && <p role="alert">Send up to {limit} ideas at a time. {ideas.length} are selected.</p>}
      {error && <p role="alert">{error}</p>}
      <footer><button type="submit" className="idea-send-go" disabled={!ready || busy}>{busy ? 'Creating…' : footage ? 'Create project and upload' : 'Create ' + plural(ideas.length, 'project')}</button></footer>
    </form>
  </Dialog>;
}

const groups = [
  ['eligible','Eligible linked approvals'],
  ['missing','Missing projects'],
  ['review','Handoffs needing review'],
];

export function HistoricalHandoffs({ load, archive }) {
  const [open,setOpen] = useState(false);
  const [rows,setRows] = useState([]);
  const [selected,setSelected] = useState({});
  const [confirm,setConfirm] = useState(false);
  const [busy,setBusy] = useState(false);
  const [notice,setNotice] = useState('');
  const [error,setError] = useState('');
  async function refresh() {
    setBusy(true); setError(''); setConfirm(false); setSelected({}); setRows([]);
    try { setRows(await load()); } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  async function submit() {
    setBusy(true); setError('');
    try {
      const count = await archive(selected);
      setNotice('Archived ' + count + (count === 1 ? ' handoff.' : ' handoffs.'));
      await refresh();
    } catch (e) { setError(e.message); setConfirm(false); setBusy(false); }
  }
  const chosen = Object.keys(selected).length;
  return <>
    <button type="button" id="idea-handoffs-open" className="idea-archive-project" onClick={() => {setOpen(true); setNotice(''); refresh();}}>Review historical handoffs</button>
    {open && <Dialog title="Historical handoff review" busy={busy} close={() => setOpen(false)}>
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error} <button type="button" onClick={refresh} disabled={busy}>Refresh review</button></p>}
      {busy && !rows.length ? <p role="status">Loading handoffs…</p> : groups.map(([group,label]) => {
        const matches = rows.filter(r => r.group === group);
        return <section key={group}><h3>{label} ({matches.length})</h3>{matches.map(r => <article key={r.id}>
          {group === 'eligible' && <label><input type="checkbox" aria-label={'Select '+r.title}
            checked={!!selected[r.id]} disabled={busy || confirm}
            onChange={event => setSelected(prev => {const next = {...prev}; if (event.target.checked) next[r.id] = r.projectId; else delete next[r.id]; return next;})} />Select</label>}
          <details><summary>{r.title}</summary>
            <p>Source idea · {r.id}</p><p>Brand · {r.brand || 'Unassigned'}</p>
            {r.approvedAt && <p>Approved · {new Date(r.approvedAt).toLocaleString()}</p>}
            {r.job && <p>Project · {r.job} · {r.projectTitle}</p>}
            {group === 'missing' && <p>A linked project could not be found in this workspace.</p>}
            {group === 'review' && <p>The project snapshot {r.snapshotSource ? 'names another source idea.' : 'has no source idea ID.'}</p>}
          </details></article>)}</section>;
      })}
      {confirm ? <footer><p>Archive {chosen} selected {chosen === 1 ? 'idea' : 'ideas'}? The linked projects keep their production packages.</p>
        <button type="button" disabled={busy} onClick={submit}>Confirm archive</button>{' '}
        <button type="button" disabled={busy} onClick={() => setConfirm(false)}>Back</button></footer>
        : <footer><button type="button" disabled={!chosen || busy} onClick={() => setConfirm(true)}>Archive selected ({chosen})</button></footer>}
    </Dialog>}
  </>;
}
