'use client';
// Finance > Videos to pay. Every approved video of the month across all editors, what each editor is owed against the
// payouts recorded so far, and one action that records a payout for the chosen unpaid videos. Amounts and pay state
// come from the editor_payable_lines and editor_payable_months views; contract terms and billing exceptions stay in
// Editor payment reconciliation (Contractor payouts tab).
import { useEffect, useState } from 'react';
import { billingMonth } from '../../lib/studio/editor-reconciliation';
import { payablesByEditor, payoutAmount, payablesCsv, payState } from '../../lib/studio/editor-payables';

const dollars = cents => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);
const dateTime = (stamp, zone) => new Date(stamp).toLocaleString('en-US', { timeZone: zone, dateStyle: 'medium', timeStyle: 'short' });
const today = zone => new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const videos = count => count + (count === 1 ? ' video' : ' videos');

function Figures({ items }) {
  return <dl>{items.filter(Boolean).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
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

  return <section className="fb-pay-group" aria-label={'Videos to pay for ' + group.name}>
    <div className="fb-recon-group"><h3>{group.name}</h3>
      {terms && <span className="fb-recon-notice">{videos(group.units)} counted · {included} in retainer · {group.units - included} overage at {dollars(terms.overage_cents)}</span>}
    </div>
    {terms && <Figures items={[['Retainer', dollars(terms.retainer_cents)], ['Owed this month', dollars(group.owed)], ['Paid', dollars(group.paid)],
      group.onPayout ? ['On unpaid payouts', dollars(group.onPayout)] : null, ['Balance due', dollars(group.balance)]]} />}
    {!!group.earlier && <p className="fb-recon-notice">Earlier months still open · {dollars(group.earlier)} ·{' '}
      {group.earlierMonths.map(item => <button key={item.month} type="button" className="fb-pay-link" onClick={() => setMonth(item.month)}>{item.month} {dollars(item.balance)}</button>)}</p>}
    {group.editorId && !terms && <p className="fb-recon-notice">No contract terms confirmed for {month}, so these videos cannot be priced yet.{' '}
      <button type="button" className="fb-pay-link" onClick={() => report.openTerms(group.editorId)}>Confirm contract terms</button></p>}
    {terms && group.blocked > 0 && <p className="fb-recon-notice">{videos(group.blocked)} outside the contract or awaiting a billing decision.{' '}
      <button type="button" className="fb-pay-link" onClick={() => report.openTerms(group.editorId)}>Review in reconciliation</button></p>}
    {!group.editorId && <p className="fb-recon-notice">These approvals have no credited editor.{' '}
      <button type="button" className="fb-pay-link" onClick={() => report.openTerms('unassigned')}>Assign credit in reconciliation</button></p>}

    {group.lines.length ? <div className="fb-recon-scroll"><table><thead><tr>
      <th><span className="fb-pay-sr">Include in payout</span></th><th>Video</th><th>Approved</th><th>Content type</th><th className="fb-pay-num">Amount</th><th>Status</th>
    </tr></thead><tbody>
      {group.lines.map(line => {
        const job = report.currentJobs[line.project_id];
        return <tr key={line.id} className={line.project_id === report.focusProject ? 'fb-pay-focus' : undefined}>
          <td>{line.pay_state === 'unpaid' && <input type="checkbox" aria-label={'Include ' + line.project_title + ' in the payout'} disabled={saving}
            checked={!skipped[line.id]} onChange={event => setSkipped({ ...skipped, [line.id]: !event.target.checked })} />}</td>
          <td>{job ? <a href={'/projects?project=' + encodeURIComponent(job)}>{line.project_title}</a> : line.project_title} · {line.job_code}</td>
          <td>{dateTime(line.approved_at, line.timezone || report.timezone)}</td>
          <td>{typeName(line.content_type_key)}</td>
          <td className="fb-pay-num">{line.amount_cents == null ? '—' : line.amount_cents === 0 ? 'In retainer' : dollars(line.amount_cents)}</td>
          <td><span className="fb-pay-pill" data-state={line.pay_state}>{payState(line)}</span></td>
        </tr>;
      })}
    </tbody></table></div> : <p className="fb-recon-notice">No approved videos this month. {group.balance > 0 && <>The retainer is still owed.{' '}
      <button type="button" className="fb-pay-link" onClick={report.openPayouts}>Record it in Contractor payouts</button></>}</p>}

    {terms && unpaid.length > 0 && <form onSubmit={record}>
      <div className="fb-recon-group">
        <label>Record as<select aria-label="Record payout as" value={status} disabled={saving} onChange={event => setStatus(event.target.value)}>
          <option value="paid">Paid</option><option value="scheduled">Scheduled</option>
        </select></label>
        <label>Pay date<input type="date" name="date" aria-label="Pay date" defaultValue={today(report.timezone)} disabled={saving} /></label>
        <button className="fb-pay-primary" disabled={saving || !amount.ids.length}>
          {saving ? 'Recording…' : amount.ids.length ? 'Record ' + dollars(amount.cents) + ' payout for ' + videos(amount.ids.length) : 'Choose videos to pay'}
        </button>
      </div>
      <p className="fb-recon-notice">{amount.retainer > 0 && 'Includes the ' + dollars(amount.retainer) + ' monthly retainer. '}Adds a payout to Contractor payouts. No money moves from here.</p>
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
  if (loadError) return <p role="alert">Could not load videos to pay. {loadError} <button type="button" onClick={refresh}>Retry</button></p>;
  if (!data) return <p role="status">Loading approved videos…</p>;

  const names = new Map(report.directory.map(person => [person.id, person.name]));
  const all = payablesByEditor(data.lines, data.months, month, names);
  const shown = editor && all.groups.some(group => (group.editorId || 'unassigned') === editor) ? all.groups.filter(group => (group.editorId || 'unassigned') === editor) : all.groups;
  const { totals } = all;
  return <div className="fb-recon-body">
    <div className="fb-recon-group">
      <label>Editor<select aria-label="Editor" value={shown.length === all.groups.length ? '' : editor} onChange={event => setEditor(event.target.value)}>
        <option value="">All editors</option>
        {all.groups.map(group => <option key={group.editorId || 'unassigned'} value={group.editorId || 'unassigned'}>{group.name}</option>)}
      </select></label>
      <button type="button" onClick={refresh}>Refresh</button>
      <button type="button" disabled={!totals.videos} onClick={() => report.exportCsv(payablesCsv(all, month), 'videos-to-pay-' + month)}>Export CSV</button>
    </div>
    <Figures items={[['Approved videos', totals.videos], ['Unpaid videos', totals.unpaidVideos], ['Owed this month', dollars(totals.owed)], ['Paid', dollars(totals.paid)],
      totals.onPayout ? ['On unpaid payouts', dollars(totals.onPayout)] : null, ['Balance due', dollars(totals.balance)],
      totals.earlier ? ['Earlier months open', dollars(totals.earlier)] : null]} />
    {totals.blocked > 0 && <p className="fb-recon-notice">{videos(totals.blocked)} cannot be priced yet. They are not in the balance until contract terms or a billing decision cover them.</p>}
    {shown.length ? shown.map(group => <EditorGroup key={(group.editorId || 'unassigned') + ':' + revision} group={group} month={month} report={report} refresh={refresh} setMonth={setMonth} />)
      : <p>No approved videos or confirmed contracts for {month}. A video appears here when its Editor Status is set to Approved.</p>}
  </div>;
}

export default function EditorPayables({ report }) {
  const [month, setMonth] = useState(() => billingMonth(Date.now(), report.timezone));
  const [editor, setEditor] = useState(report.initialEditor || '');
  return <section className="fb-recon-panel" aria-label="Videos to pay">
    <div className="fb-recon-group"><h2>Videos to pay</h2>
      <label>Approval month<input type="month" value={month} onChange={event => setMonth(event.target.value)} /></label>
    </div>
    {/^\d{4}-\d{2}$/.test(month) && <Month key={report.ws + ':' + month} report={report} month={month} editor={editor} setEditor={setEditor} setMonth={setMonth} />}
  </section>;
}
