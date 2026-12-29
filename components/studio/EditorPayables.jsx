'use client';
// Finance > Videos to pay. Every approved video of the month across all editors, what each editor is owed against the
// payouts recorded so far, and one action that records a payout for the chosen unpaid videos. Amounts and pay state
// come from the editor_payable_lines and editor_payable_months views; contract terms and billing exceptions stay in
// Editor payment reconciliation (Contractor payouts tab).
import { useEffect, useState } from 'react';
import { billingMonth } from '../../lib/studio/editor-reconciliation';
import { payablesByEditor, payoutAmount, payablesCsv, payState } from '../../lib/studio/editor-payables';

const dollars = cents => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);
const dayOf = (stamp, zone) => new Date(stamp).toLocaleDateString('en-US', { timeZone: zone, dateStyle: 'medium' });
const timeOf = (stamp, zone) => new Date(stamp).toLocaleTimeString('en-US', { timeZone: zone, timeStyle: 'short' });
const today = zone => new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const videos = count => count + (count === 1 ? ' video' : ' videos');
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

function EditorGroup({ group, month, report, refresh, setMonth }) {
  const [skipped, setSkipped] = useState({});
  const [status, setStatus] = useState('paid');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const { terms, unpaid } = group;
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

  const summary = [videos(group.lines.length) + ' approved', unpaid.length ? unpaid.length + ' unpaid' : null,
    group.blocked ? group.blocked + ' not priced' : null].filter(Boolean).join(' · ');

  return <section className="fb-pay-group" aria-label={'Videos to pay for ' + group.name}>
    <header className="fb-pay-group-head">
      <span className="fb-pay-avatar" aria-hidden="true">{group.editorId ? initials(group.name) : '?'}</span>
      <div className="fb-pay-group-title">
        <h3>{group.name}</h3>
        <p>{summary}</p>
      </div>
      <div className="fb-pay-group-total">
        <span>Balance due</span>
        {terms ? <strong>{dollars(group.balance)}</strong> : <em>Not priced</em>}
      </div>
    </header>

    {terms && <dl className="fb-pay-terms">
      <div><dt>Retainer</dt><dd>{dollars(terms.retainer_cents)}</dd></div>
      <div><dt>Counted</dt><dd>{videos(group.units)} · {included} in retainer · {group.units - included} overage at {dollars(terms.overage_cents)}</dd></div>
      <div><dt>Owed</dt><dd>{dollars(group.owed)}</dd></div>
      <div><dt>Paid</dt><dd>{dollars(group.paid)}</dd></div>
      {!!group.onPayout && <div><dt>On unpaid payouts</dt><dd>{dollars(group.onPayout)}</dd></div>}
    </dl>}

    {group.editorId && !terms && <Callout title={'No contract terms for ' + monthName(month)}
      action={<button type="button" className="fb-pay-secondary" onClick={() => report.openTerms(group.editorId)}>Confirm contract terms</button>}>
      These videos can’t be priced until {group.name}’s terms for the month are confirmed.
    </Callout>}
    {terms && group.blocked > 0 && <Callout title={videos(group.blocked) + ' not priced'}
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
      {selectable && <th className="fb-pay-check"><input type="checkbox" aria-label={'Include all unpaid videos for ' + group.name} disabled={saving}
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
          </td>
          <td className="fb-pay-when"><span>{dayOf(line.approved_at, zone)}</span><small>{timeOf(line.approved_at, zone)}</small></td>
          <td>{typeName(line.content_type_key)}</td>
          <td className="fb-pay-num">{line.amount_cents == null ? <span className="fb-pay-dim">—</span> : line.amount_cents === 0 ? 'In retainer' : dollars(line.amount_cents)}</td>
          <td><span className="fb-pay-pill" data-state={line.pay_state}>{payState(line)}</span></td>
        </tr>;
      })}
    </tbody></table></div> : <p className="fb-pay-empty">No approved videos this month. {group.balance > 0 && <>The retainer is still owed.{' '}
      <button type="button" className="fb-pay-link" onClick={report.openPayouts}>Record it in Contractor payouts</button></>}</p>}

    {terms && unpaid.length > 0 && <form className="fb-pay-bar" onSubmit={record}>
      <div className="fb-pay-bar-sum">
        <strong>{amount.ids.length ? dollars(amount.cents) : 'No videos chosen'}</strong>
        <span>{amount.ids.length ? videos(amount.ids.length) + (amount.retainer > 0 ? ' · includes ' + dollars(amount.retainer) + ' retainer' : '') : 'Tick the videos to include'}</span>
      </div>
      <label>Record as<select aria-label="Record payout as" value={status} disabled={saving} onChange={event => setStatus(event.target.value)}>
        <option value="paid">Paid</option><option value="scheduled">Scheduled</option>
      </select></label>
      <label>Pay date<input type="date" name="date" aria-label="Pay date" defaultValue={today(report.timezone)} disabled={saving} /></label>
      <button className="fb-pay-primary" disabled={saving || !amount.ids.length}>
        {saving ? 'Recording…' : amount.ids.length ? 'Record payout' : 'Choose videos to pay'}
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
  const { ws, read } = report;
  useEffect(() => {
    let active = true;
    read(ws, month).then(value => {
      if (active) { setData(value); setLoadError(''); }
    }).catch(error => { if (active) setLoadError(error.message); });
    return () => { active = false; };
  }, [ws, month, revision, read]);
  const refresh = () => { setData(null); setLoadError(''); setRevision(current => current + 1); };
  if (loadError) return <Callout title="Could not load videos to pay"
    action={<button type="button" className="fb-pay-secondary" onClick={refresh}>Retry</button>}><span role="alert">{loadError}</span></Callout>;
  if (!data) return <div className="fb-pay-loading" role="status" aria-label="Loading approved videos">
    <div className="fb-pay-skel" /><div className="fb-pay-skel" /><div className="fb-pay-skel" /><div className="fb-pay-skel" />
  </div>;

  const names = new Map(report.directory.map(person => [person.id, person.name]));
  const all = payablesByEditor(data.lines, data.months, month, names);
  const shown = editor && all.groups.some(group => (group.editorId || 'unassigned') === editor) ? all.groups.filter(group => (group.editorId || 'unassigned') === editor) : all.groups;
  const { totals } = all;
  const priced = totals.videos - totals.blocked;
  return <div className="fb-recon-body">
    <div className="fb-pay-tools">
      <label className="fb-pay-inline">Editor<select aria-label="Editor" value={shown.length === all.groups.length ? '' : editor} onChange={event => setEditor(event.target.value)}>
        <option value="">All editors</option>
        {all.groups.map(group => <option key={group.editorId || 'unassigned'} value={group.editorId || 'unassigned'}>{group.name}</option>)}
      </select></label>
      <span className="fb-pay-spacer" />
      <span className="fb-pay-actions">
        <button type="button" className="fb-pay-secondary" onClick={refresh}>Refresh</button>
        <button type="button" className="fb-pay-secondary" disabled={!totals.videos} onClick={() => report.exportCsv(payablesCsv(all, month), 'videos-to-pay-' + month)}>Export CSV</button>
      </span>
    </div>

    <dl className="fb-pay-stats">
      <Stat label="Approved videos" value={totals.videos} note={[totals.unpaidVideos ? totals.unpaidVideos + ' unpaid' : null, totals.blocked ? totals.blocked + ' not priced' : null,
        !totals.unpaidVideos && !totals.blocked && priced ? 'All paid or on a payout' : null].filter(Boolean).join(' · ') || null} />
      <Stat label="Owed this month" value={dollars(totals.owed)} note={totals.onPayout ? dollars(totals.onPayout) + ' on unpaid payouts' : null} />
      <Stat label="Paid" value={dollars(totals.paid)} />
      <Stat label="Balance due" value={dollars(totals.balance)} tone="accent"
        note={totals.earlier ? dollars(totals.earlier) + ' open from earlier months' : totals.blocked ? 'Excludes unpriced videos' : null} />
    </dl>

    {totals.blocked > 0 && shown.length > 1 && <Callout title={videos(totals.blocked) + ' can’t be priced yet'}>
      They stay out of the balance until contract terms or a billing decision cover them.
    </Callout>}

    {shown.length ? shown.map(group => <EditorGroup key={(group.editorId || 'unassigned') + ':' + revision} group={group} month={month} report={report} refresh={refresh} setMonth={setMonth} />)
      : <div className="fb-pay-empty-state">
        <strong>Nothing to pay for {monthName(month)}</strong>
        <p>A video shows up here once its Editor Status is set to Approved.</p>
      </div>}
  </div>;
}

export default function EditorPayables({ report }) {
  const [month, setMonth] = useState(() => billingMonth(Date.now(), report.timezone));
  const [editor, setEditor] = useState(report.initialEditor || '');
  const valid = /^\d{4}-\d{2}$/.test(month);
  return <section className="fb-recon-panel fb-pay" aria-label="Videos to pay">
    <header className="fb-pay-head">
      <div>
        <h2>Videos to pay</h2>
        <p>Approved videos by editor, what each is owed, and the payouts to record.</p>
      </div>
      <div className="fb-pay-month" role="group" aria-label="Approval month">
        <button type="button" aria-label="Previous month" disabled={!valid} onClick={() => setMonth(shiftMonth(month, -1))}>‹</button>
        <input type="month" aria-label="Approval month" value={month} onChange={event => setMonth(event.target.value)} />
        <button type="button" aria-label="Next month" disabled={!valid} onClick={() => setMonth(shiftMonth(month, 1))}>›</button>
      </div>
    </header>
    {valid && <Month key={report.ws + ':' + month} report={report} month={month} editor={editor} setEditor={setEditor} setMonth={setMonth} />}
  </section>;
}
