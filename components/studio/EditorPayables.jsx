'use client';
// Finance > Videos to pay. Every approved video of the month across all editors, what each editor is owed against the
// payouts recorded so far, and one action that records a payout for the chosen unpaid videos. Amounts and pay state
// come from the editor_payable_lines and editor_payable_months views; contract terms and billing exceptions stay in
// Editor payment reconciliation (Contractor payouts tab).
// The Designers side lists the same approvals once per thumbnail designer, from the designer_payable_* views. Actions
// return designer rows with editor_id set to the designer, so both sides share this screen. A designer's rate is set here.
import { useEffect, useState } from 'react';
import { billingMonth } from '../../lib/studio/editor-reconciliation';
import { payablesByEditor, payoutAmount, payablesCsv, payState } from '../../lib/studio/editor-payables';

const dollars = cents => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);
const dayOf = (stamp, zone) => new Date(stamp).toLocaleDateString('en-US', { timeZone: zone, dateStyle: 'medium' });
const timeOf = (stamp, zone) => new Date(stamp).toLocaleTimeString('en-US', { timeZone: zone, timeStyle: 'short' });
const today = zone => new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const plural = (count, noun) => count + ' ' + noun + (count === 1 ? '' : 's');
// "25" or "25.50" to cents. Blank is zero; anything else that is not a plain amount is NaN.
const cents = text => { const value = String(text).trim(); return !value ? 0 : /^\d+(\.\d{1,2})?$/.test(value) ? Math.round(Number(value) * 100) : NaN; };
const SIDES = {
  editors: { tab: 'Editors', person: 'Editor', all: 'All editors', noun: 'video', file: 'videos-to-pay-', fixed: 'retainer',
    intro: 'Approved videos by editor, what each is owed, and the payouts to record.',
    blockedNote: 'They stay out of the balance until contract terms or a billing decision cover them.',
    empty: 'A video shows up here once its Editor Status is set to Approved.' },
  designers: { tab: 'Designers', person: 'Designer', all: 'All designers', noun: 'thumbnail', file: 'thumbnails-to-pay-', fixed: 'monthly amount',
    intro: 'Thumbnails on approved videos by designer, what each is owed, and the payouts to record.',
    blockedNote: 'They stay out of the balance until the designer’s rate for the month is set.',
    empty: 'A thumbnail shows up here once its video is Approved and has a thumbnail designer. Tracked from December 2026.' },
};
const monthName = month => new Date(month + '-01T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', year: 'numeric' });
const shortMonth = month => new Date(month + '-01T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', year: 'numeric' });
const shiftMonth = (month, step) => {
  const [year, index] = month.split('-').map(Number);
  const next = new Date(Date.UTC(year, index - 1 + step, 1));
  return next.getUTCFullYear() + '-' + String(next.getUTCMonth() + 1).padStart(2, '0');
};
const initials = name => name.split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]).join('').toUpperCase() || '?';

function Stat({ label, value, note, tone }) {
  return <div className="fb-pay-stat" data-tone={tone}><dt>{label}</dt><dd>{value}</dd>{note && <dd className="fb-pay-stat-note">{note}</dd>}</div>;
}

function Callout({ tone = 'warn', title, children, action }) {
  return <div className="fb-pay-callout" data-tone={tone}>
    <span className="fb-pay-callout-mark" aria-hidden="true">{tone === 'warn' ? '!' : 'i'}</span>
    <div>{title && <strong>{title}</strong>}<p>{children}</p></div>
    {action}
  </div>;
}

// A designer's pay for one month: per thumbnail, a fixed monthly amount, or both. Starts from their last rate.
function RateForm({ group, month, report, last, refresh, cancel }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const start = value => value ? String(value / 100) : '';
  async function save(event) {
    event.preventDefault();
    if (saving) return;
    const form = new FormData(event.currentTarget);
    const rate = cents(form.get('rate')), retainer = cents(form.get('retainer'));
    if (Number.isNaN(rate) || Number.isNaN(retainer)) return setError('Enter amounts in dollars, like 25 or 25.50.');
    if (!rate && !retainer) return setError('Enter an amount per thumbnail, a monthly amount, or both.');
    setSaving(true);
    setError('');
    try {
      const result = await report.saveRate({ p_workspace: report.ws, p_designer: group.editorId, p_month: month + '-01', p_rate_cents: rate, p_retainer_cents: retainer }, group.name);
      if (result.error) throw new Error(result.error.message);
      refresh();
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  }
  return <form className="fb-pay-bar" onSubmit={save} aria-label={'Rate for ' + group.name}>
    <div className="fb-pay-bar-sum">
      <strong>{group.terms ? 'Change rate' : 'Awaiting rate'}</strong>
      <span>What {group.name} earns for {monthName(month)}{!group.terms && last ? ' · filled in from ' + shortMonth(last.billing_month.slice(0, 7)) : ''}</span>
    </div>
    <label>Per thumbnail ($)<input name="rate" inputMode="decimal" autoComplete="off" placeholder="0" defaultValue={start((group.terms || last)?.rate_cents)} disabled={saving} /></label>
    <label>Fixed per month ($)<input name="retainer" inputMode="decimal" autoComplete="off" placeholder="0" defaultValue={start((group.terms || last)?.retainer_cents)} disabled={saving} /></label>
    <button className="fb-pay-primary" disabled={saving}>{saving ? 'Saving…' : 'Save rate'}</button>
    {cancel && <button type="button" className="fb-pay-secondary" disabled={saving} onClick={cancel}>Cancel</button>}
    {error && <p role="alert" className="fb-recon-error fb-pay-bar-note">{error}</p>}
  </form>;
}

function EditorGroup({ group, month, report, refresh, setMonth, lastTerms }) {
  const [skipped, setSkipped] = useState({});
  const [status, setStatus] = useState('paid');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [editRate, setEditRate] = useState(false);
  const { terms, unpaid } = group;
  const { copy } = report;
  const designers = report.side === 'designers';
  const items = count => plural(count, copy.noun);
  const chosen = unpaid.filter(line => !skipped[line.id]).map(line => line.id);
  const amount = payoutAmount(group, chosen);
  const typeName = key => report.types.find(type => type.key === key)?.label || key || 'Unspecified';
  const included = terms ? Math.min(group.units, terms.included_units) : 0;
  const selectable = unpaid.length > 0;
  const allChosen = selectable && chosen.length === unpaid.length;

  async function record(event) {
    event.preventDefault();
    if (saving || !amount.ids.length) return;
    const payDate = new FormData(event.currentTarget).get('date');
    setSaving(true);
    setError('');
    try {
      const result = await report.settle({ p_workspace: report.ws, p_editor: group.editorId, p_month: month + '-01', p_entries: amount.ids,
        p_expected_cents: amount.cents, p_status: status, p_pay_date: payDate || null }, group.name);
      if (result.error) throw new Error(result.error.message);
      refresh();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  const summary = [items(group.lines.length) + ' approved', unpaid.length ? unpaid.length + ' unpaid' : null,
    group.blocked ? group.blocked + ' not priced' : null].filter(Boolean).join(' · ');

  return <section className="fb-pay-group" aria-label={(designers ? 'Thumbnails' : 'Videos') + ' to pay for ' + group.name}>
    <header className="fb-pay-group-head">
      <span className="fb-pay-avatar" aria-hidden="true">{group.editorId ? initials(group.name) : '?'}</span>
      <div className="fb-pay-group-title">
        <h3>{group.name}</h3>
        <p>{summary}</p>
      </div>
      <div className="fb-pay-group-total">
        <span>Balance due</span>
        {terms ? <strong>{dollars(group.balance)}</strong> : <em>{designers ? 'Awaiting rate' : 'Not priced'}</em>}
      </div>
    </header>

    {terms && <dl className="fb-pay-terms">
      {designers ? <>
        {!!terms.retainer_cents && <div><dt>Fixed per month</dt><dd>{dollars(terms.retainer_cents)}</dd></div>}
        <div><dt>Counted</dt><dd>{items(group.units)}{!!terms.rate_cents && ' at ' + dollars(terms.rate_cents)}</dd></div>
      </> : <>
        <div><dt>Retainer</dt><dd>{dollars(terms.retainer_cents)}</dd></div>
        <div><dt>Counted</dt><dd>{items(group.units)} · {included} in retainer · {group.units - included} overage at {dollars(terms.overage_cents)}</dd></div>
      </>}
      <div><dt>Owed</dt><dd>{dollars(group.owed)}</dd></div>
      <div><dt>Paid</dt><dd>{dollars(group.paid)}</dd></div>
      {!!group.onPayout && <div><dt>On unpaid payouts</dt><dd>{dollars(group.onPayout)}</dd></div>}
      {designers && group.retainerOpen && !editRate && <div className="fb-pay-terms-edit"><button type="button" className="fb-pay-link" onClick={() => setEditRate(true)}>Change rate</button></div>}
    </dl>}

    {designers && (!terms || editRate) && <RateForm group={group} month={month} report={report} last={lastTerms} refresh={refresh} cancel={terms ? () => setEditRate(false) : null} />}
    {!designers && group.editorId && !terms && <Callout title={'No contract terms for ' + monthName(month)}
      action={<button type="button" className="fb-pay-secondary" onClick={() => report.openTerms(group.editorId)}>Confirm contract terms</button>}>
      These videos can’t be priced until {group.name}’s terms for the month are confirmed.
    </Callout>}
    {terms && group.blocked > 0 && <Callout title={items(group.blocked) + ' not priced'}
      action={<button type="button" className="fb-pay-secondary" onClick={() => report.openTerms(group.editorId)}>Review in reconciliation</button>}>
      Outside the contract or awaiting a billing decision.
    </Callout>}
    {!group.editorId && <Callout title="No editor credited"
      action={<button type="button" className="fb-pay-secondary" onClick={() => report.openTerms('unassigned')}>Assign credit</button>}>
      These approvals need a credited editor before they can be paid.
    </Callout>}
    {!!group.earlier && <Callout tone="info" title={'Earlier months still open · ' + dollars(group.earlier)}>
      {group.earlierMonths.map(item => <button key={item.month} type="button" className="fb-pay-link" onClick={() => setMonth(item.month)}>
        {shortMonth(item.month)} · {dollars(item.balance)}</button>)}
    </Callout>}

    {group.lines.length ? <div className="fb-recon-scroll"><table className="fb-pay-table"><thead><tr>
      {selectable && <th className="fb-pay-check"><input type="checkbox" aria-label={'Include all unpaid ' + copy.noun + 's for ' + group.name} disabled={saving}
        checked={allChosen} ref={node => { if (node) node.indeterminate = chosen.length > 0 && !allChosen; }}
        onChange={event => setSkipped(event.target.checked ? {} : Object.fromEntries(unpaid.map(line => [line.id, true])))} /></th>}
      <th>Video</th><th>Approved</th><th>Type</th><th className="fb-pay-num">Amount</th><th>Status</th>
    </tr></thead><tbody>
      {group.lines.map(line => {
        const job = report.currentJobs[line.project_id];
        const zone = line.timezone || report.timezone;
        return <tr key={line.id} className={line.project_id === report.focusProject ? 'fb-pay-focus' : undefined}>
          {selectable && <td className="fb-pay-check">{line.pay_state === 'unpaid' && <input type="checkbox" aria-label={'Include ' + line.project_title + ' in the payout'} disabled={saving}
            checked={!skipped[line.id]} onChange={event => setSkipped({ ...skipped, [line.id]: !event.target.checked })} />}</td>}
          <td className="fb-pay-video">
            {job ? <a href={'/projects?project=' + encodeURIComponent(job)}>{line.project_title}</a> : <span>{line.project_title}</span>}
            {line.job_code && <code>{line.job_code}</code>}
            {line.thumb_done === false && <small className="fb-pay-flag">Thumbnail not marked Done</small>}
          </td>
          <td className="fb-pay-when" data-label="Approved"><span>{dayOf(line.approved_at, zone)}</span><small>{timeOf(line.approved_at, zone)}</small></td>
          <td data-label="Type">{typeName(line.content_type_key)}</td>
          <td className="fb-pay-num" data-label="Amount">{line.amount_cents == null ? <span className="fb-pay-dim">—</span> : line.amount_cents === 0 ? 'In ' + copy.fixed : dollars(line.amount_cents)}</td>
          <td data-label="Status"><span className="fb-pay-pill" data-state={line.pay_state}>{payState(line)}</span></td>
        </tr>;
      })}
    </tbody></table></div> : <p className="fb-pay-empty">No approved {copy.noun}s this month. {group.balance > 0 && <>The {copy.fixed} is still owed.{' '}
      <button type="button" className="fb-pay-link" onClick={report.openPayouts}>Record it in Contractor payouts</button></>}</p>}

    {terms && unpaid.length > 0 && <form className="fb-pay-bar" onSubmit={record}>
      <div className="fb-pay-bar-sum">
        <strong>{amount.ids.length ? dollars(amount.cents) : 'No ' + copy.noun + 's chosen'}</strong>
        <span>{amount.ids.length ? items(amount.ids.length) + (amount.retainer > 0 ? ' · includes ' + dollars(amount.retainer) + ' ' + copy.fixed : '') : 'Tick the ' + copy.noun + 's to include'}</span>
      </div>
      <label>Record as<select aria-label="Record payout as" value={status} disabled={saving} onChange={event => setStatus(event.target.value)}>
        <option value="paid">Paid</option><option value="scheduled">Scheduled</option>
      </select></label>
      <label>Pay date<input type="date" name="date" aria-label="Pay date" defaultValue={today(report.timezone)} disabled={saving} /></label>
      <button className="fb-pay-primary" disabled={saving || !amount.ids.length}>
        {saving ? 'Recording…' : amount.ids.length ? 'Record payout' : 'Choose ' + copy.noun + 's to pay'}
      </button>
      <p className="fb-pay-bar-note">Adds a payout to Contractor payouts. No money moves from here.</p>
    </form>}
    {error && <p role="alert" className="fb-recon-error">{error}</p>}
  </section>;
}

function Month({ report, month, editor, setEditor, setMonth }) {
  const [data, setData] = useState(null);
  const [revision, setRevision] = useState(0);
  const [loadError, setLoadError] = useState('');
  const { ws, read, copy } = report;
  const items = count => plural(count, copy.noun);
  useEffect(() => {
    let active = true;
    read(ws, month).then(value => {
      if (active) { setData(value); setLoadError(''); }
    }).catch(error => { if (active) setLoadError(error.message); });
    return () => { active = false; };
  }, [ws, month, revision, read]);
  const refresh = () => { setData(null); setLoadError(''); setRevision(current => current + 1); };
  if (loadError) return <Callout title={'Could not load ' + copy.noun + 's to pay'}
    action={<button type="button" className="fb-pay-secondary" onClick={refresh}>Retry</button>}><span role="alert">{loadError}</span></Callout>;
  if (!data) return <div className="fb-pay-loading" role="status" aria-label={'Loading approved ' + copy.noun + 's'}>
    <div className="fb-pay-skel" /><div className="fb-pay-skel" /><div className="fb-pay-skel" /><div className="fb-pay-skel" />
  </div>;

  const names = new Map(report.directory.map(person => [person.id, person.name]));
  const all = payablesByEditor(data.lines, data.months, month, names);
  const shown = editor && all.groups.some(group => (group.editorId || 'unassigned') === editor) ? all.groups.filter(group => (group.editorId || 'unassigned') === editor) : all.groups;
  const { totals } = all;
  const lastTerms = id => data.months.filter(row => row.editor_id === id && row.billing_month < month + '-01').at(-1);
  const priced = totals.videos - totals.blocked;
  return <div className="fb-recon-body">
    <div className="fb-pay-tools">
      <label className="fb-pay-inline">{copy.person}<select aria-label={copy.person} value={shown.length === all.groups.length ? '' : editor} onChange={event => setEditor(event.target.value)}>
        <option value="">{copy.all}</option>
        {all.groups.map(group => <option key={group.editorId || 'unassigned'} value={group.editorId || 'unassigned'}>{group.name}</option>)}
      </select></label>
      <span className="fb-pay-spacer" />
      <span className="fb-pay-actions">
        <button type="button" className="fb-pay-secondary" onClick={refresh}>Refresh</button>
        <button type="button" className="fb-pay-secondary" disabled={!totals.videos} onClick={() => report.exportCsv(payablesCsv(all, month, copy.person), copy.file + month)}>Export CSV</button>
      </span>
    </div>

    <dl className="fb-pay-stats">
      <Stat label={'Approved ' + copy.noun + 's'} value={totals.videos} note={[totals.unpaidVideos ? totals.unpaidVideos + ' unpaid' : null, totals.blocked ? totals.blocked + ' not priced' : null,
        !totals.unpaidVideos && !totals.blocked && priced ? 'All paid or on a payout' : null].filter(Boolean).join(' · ') || null} />
      <Stat label="Owed this month" value={dollars(totals.owed)} note={totals.onPayout ? dollars(totals.onPayout) + ' on unpaid payouts' : null} />
      <Stat label="Paid" value={dollars(totals.paid)} />
      <Stat label="Balance due" value={dollars(totals.balance)} tone="accent"
        note={totals.earlier ? dollars(totals.earlier) + ' open from earlier months' : totals.blocked ? 'Excludes unpriced ' + copy.noun + 's' : null} />
    </dl>

    {totals.blocked > 0 && shown.length > 1 && <Callout title={items(totals.blocked) + ' can’t be priced yet'}>
      {copy.blockedNote}
    </Callout>}

    {shown.length ? shown.map(group => <EditorGroup key={(group.editorId || 'unassigned') + ':' + revision} group={group} month={month} report={report} refresh={refresh} setMonth={setMonth} lastTerms={lastTerms(group.editorId)} />)
      : <div className="fb-pay-empty-state">
        <strong>Nothing to pay for {monthName(month)}</strong>
        <p>{copy.empty}</p>
      </div>}
  </div>;
}

export default function EditorPayables({ report }) {
  const [month, setMonth] = useState(() => billingMonth(Date.now(), report.timezone));
  const [editor, setEditor] = useState(report.initialEditor || '');
  const [side, setSide] = useState('editors');
  const copy = SIDES[side];
  const valid = /^\d{4}-\d{2}$/.test(month);
  return <section className="fb-recon-panel fb-pay" aria-label="Videos to pay">
    <header className="fb-pay-head">
      <div>
        <h2>Videos to pay</h2>
        <p>{copy.intro}</p>
      </div>
      <div className="fb-pay-sides" role="group" aria-label="Who to pay">
        {Object.entries(SIDES).map(([key, item]) => <button key={key} type="button" aria-pressed={key === side}
          onClick={() => { if (key !== side) { setSide(key); setEditor(''); } }}>{item.tab}</button>)}
      </div>
      <div className="fb-pay-month" role="group" aria-label="Approval month">
        <button type="button" aria-label="Previous month" disabled={!valid} onClick={() => setMonth(shiftMonth(month, -1))}>‹</button>
        <input type="month" aria-label="Approval month" value={month} onChange={event => setMonth(event.target.value)} />
        <button type="button" aria-label="Next month" disabled={!valid} onClick={() => setMonth(shiftMonth(month, 1))}>›</button>
      </div>
    </header>
    {valid && <Month key={report.ws + ':' + side + ':' + month} report={{ ...report, ...report[side], side, copy }} month={month} editor={editor} setEditor={setEditor} setMonth={setMonth} />}
  </section>;
}
