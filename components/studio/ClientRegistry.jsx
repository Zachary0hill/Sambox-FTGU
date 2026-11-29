'use client';
// Workspace Settings > Client codes: the Master Client Registry from the Santos Studios numbering doc.
// One 3-4 letter code per client starts every project number ([CLIENT]-[TYPE][YYMM]-[SEQ]). A channel and the
// account of the same client share a code. The database refuses duplicates
// (supabase/migrations/20261129000100_client_registry.sql); this screen lists, adds and corrects them.
import { useState } from 'react';
import { css } from '@/lib/studio/css';

const panel = 'display: flex; flex-direction: column; gap: 16px; padding: 20px; box-sizing: border-box; border: 1px solid var(--line); border-radius: 16px; background: var(--surface); min-width: 0;';
const h2 = 'margin: 0; font-family: var(--font-title); font-size: var(--text-h6); font-weight: var(--weight-black); letter-spacing: -0.01em; color: var(--ink);';
const sub = 'margin: 0; font-size: 13px; color: var(--muted);';
const row = 'display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; min-height: 56px; padding: 8px 20px; border-bottom: 1px solid var(--line);';
const code = 'display: inline-flex; align-items: center; justify-content: center; min-width: 58px; height: 28px; padding: 0 8px; box-sizing: border-box; border-radius: 8px; background: var(--chip); color: var(--ink); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 13px; font-weight: 700; letter-spacing: 0.04em;';
const name = 'flex: 1 1 180px; min-width: 0; display: flex; flex-direction: column; gap: 2px; font-size: 14px; font-weight: 600; color: var(--ink);';
const meta = 'font-size: 12px; font-weight: 500; color: var(--muted-2);';
const ghost = 'min-height: 44px; padding: 0 14px; border: 1px solid var(--border); border-radius: 10px; background: var(--surface); color: var(--ink); font-size: 13px; font-weight: 600; cursor: pointer; white-space: nowrap;';
const primary = 'min-height: 44px; padding: 0 16px; border: 0; border-radius: 10px; background: var(--inv); color: var(--inv-ink); font-size: 13px; font-weight: 600; cursor: pointer; white-space: nowrap;';
const input = 'min-height: 44px; box-sizing: border-box; padding: 0 12px; border: 1px solid var(--border); border-radius: 10px; background: var(--surface); color: var(--ink); font: inherit; font-size: 14px; min-width: 0;';
const codeInput = input + ' width: 92px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase;';
const alert = 'margin: 0; font-size: 13px; font-weight: 600; color: var(--danger, #B42318);';
const label = 'display: flex; flex-direction: column; gap: 6px; font-size: 12px; font-weight: 600; color: var(--muted-2);';

const CODE = /^[A-Z]{3,4}$/;
const clean = (v) => String(v || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
const plural = (n, one) => n + ' ' + one + (n === 1 ? '' : 's');
const message = (err) => (err && (err.message || err.error_description)) || 'Something went wrong.';

// One row per code: the clients that carry it and how many project numbers start with it.
export function registryRows(channels, accounts, jobs) {
  const by = new Map();
  const add = (list, kind) => (list || []).forEach((x) => {
    const key = x.job_prefix || 'GEN';
    const r = by.get(key) || { code: key, names: [], channels: 0, accounts: 0, projects: 0 };
    if (!r.names.some((n) => n.toLowerCase() === String(x.name).toLowerCase())) r.names.push(x.name);
    r[kind] += 1;
    by.set(key, r);
  });
  add(channels, 'channels');
  add(accounts, 'accounts');
  (jobs || []).forEach((j) => {
    const r = by.get(String(j || '').toUpperCase().split('-')[0]);
    if (r) r.projects += 1;
  });
  return Array.from(by.values()).sort((a, b) => a.code.localeCompare(b.code));
}

export default function ClientRegistry({ channels, accounts, jobs, canEdit, onSetCode, onAdd }) {
  const rows = registryRows(channels, accounts, jobs);
  const [edit, setEdit] = useState(null); // { code, value }
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [addName, setAddName] = useState('');
  const [addCode, setAddCode] = useState('');
  const [addErr, setAddErr] = useState('');

  const taken = (value, except) => rows.find((r) => r.code === value && r.code !== except);
  const save = async (r) => {
    const value = clean(edit.value);
    if (value === r.code) { setEdit(null); setErr(''); return; }
    if (!CODE.test(value)) { setErr('A client code is 3 or 4 letters.'); return; }
    const other = taken(value, r.code);
    if (other) { setErr(value + ' is already used by ' + other.names.join(', ') + '.'); return; }
    setBusy(true); setErr('');
    try { await onSetCode(r.code, value); setEdit(null); }
    catch (e) { setErr(message(e)); }
    setBusy(false);
  };
  const add = async (e) => {
    e.preventDefault();
    const nm = addName.trim(), value = clean(addCode);
    if (!nm) { setAddErr('Enter the client or channel name.'); return; }
    if ((channels || []).some((c) => c.name.toLowerCase() === nm.toLowerCase())) { setAddErr(nm + ' is already a channel.'); return; }
    if (value && !CODE.test(value)) { setAddErr('A client code is 3 or 4 letters.'); return; }
    const other = value && taken(value);
    if (other) { setAddErr(value + ' is already used by ' + other.names.join(', ') + '.'); return; }
    setBusy(true); setAddErr('');
    try { await onAdd(nm, value); setAddName(''); setAddCode(''); }
    catch (e2) { setAddErr(message(e2)); }
    setBusy(false);
  };

  return (
    <section aria-labelledby="ws-cc" style={css(panel)}>
      <h2 id="ws-cc" style={css(h2)}>Client codes</h2>
      <p style={css(sub)}>Every project number starts with its client code, for example PCUT-S2611-01. A code is 3 or 4 letters and belongs to one client. Changing a code applies to new project numbers; existing ones keep the code they were made with.</p>
      <ul style={css('list-style: none; margin: 0 -20px; padding: 0; border-top: 1px solid var(--line);')}>
        {rows.length ? rows.map((r) => {
          const on = edit && edit.code === r.code;
          const uses = [r.channels ? plural(r.channels, 'channel') : '', r.accounts ? plural(r.accounts, 'account') : ''].filter(Boolean).join(', ');
          return (
            <li key={r.code} style={css(row)}>
              {on ? (
                <input aria-label={'Client code for ' + r.names.join(', ')} autoFocus value={edit.value} maxLength={4} disabled={busy} style={css(codeInput)}
                  onChange={(e) => { setEdit({ code: r.code, value: clean(e.target.value) }); setErr(''); }}
                  onKeyDown={(e) => { if (e.key === 'Enter') save(r); if (e.key === 'Escape') { setEdit(null); setErr(''); } }} />
              ) : <span style={css(code)}>{r.code}</span>}
              <span style={css(name)}>
                <span style={css('overflow-wrap: anywhere;')}>{r.names.join(', ')}</span>
                <span style={css(meta)}>{uses} · {plural(r.projects, 'project')}</span>
                {on && r.projects ? <span style={css(meta)}>{plural(r.projects, 'project')} will keep {r.code}.</span> : null}
                {on && err ? <span role="alert" style={css(alert)}>{err}</span> : null}
              </span>
              {canEdit && r.code !== 'GEN' ? (on ? (
                <span style={css('display: flex; gap: 8px;')}>
                  <button type="button" disabled={busy} onClick={() => { setEdit(null); setErr(''); }} style={css(ghost)}>Cancel</button>
                  <button type="button" disabled={busy} onClick={() => save(r)} style={css(primary)}>{busy ? 'Saving' : 'Save'}</button>
                </span>
              ) : (
                <button type="button" aria-label={'Change the code ' + r.code} disabled={busy} onClick={() => { setEdit({ code: r.code, value: r.code }); setErr(''); }} style={css(ghost)}>Change</button>
              )) : null}
            </li>
          );
        }) : <li style={css(row + ' color: var(--muted); font-size: 13px;')}>No clients yet. Add the first one below.</li>}
      </ul>
      {canEdit ? (
        <form onSubmit={add} style={css('display: flex; flex-wrap: wrap; align-items: flex-end; gap: 12px;')}>
          <label style={css(label + ' flex: 1 1 200px; min-width: 0;')}>New client or channel
            <input value={addName} disabled={busy} placeholder="Promocut" onChange={(e) => { setAddName(e.target.value); setAddErr(''); }} style={css(input + ' width: 100%;')} />
          </label>
          <label style={css(label)}>Code
            <input value={addCode} maxLength={4} disabled={busy} placeholder="Auto" onChange={(e) => { setAddCode(clean(e.target.value)); setAddErr(''); }} style={css(codeInput)} />
          </label>
          <button type="submit" disabled={busy} style={css(primary)}>Add client</button>
          {addErr ? <p role="alert" style={css(alert + ' flex-basis: 100%;')}>{addErr}</p> : null}
        </form>
      ) : null}
    </section>
  );
}
