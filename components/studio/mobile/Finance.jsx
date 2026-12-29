'use client';
// Phone Finance screen (handoff § Screen by screen > Finance, screenshots/Finance*.png).
// Tiles, ledgers, rows, totals and row actions are the desktop Financial Management page's own (V.adm.fin, V.adm.finTabs,
// V.adm.stats: lib/studio/vals-admin.js). Add, a row tap and Export CSV call what the desktop buttons call: the record
// dialogs open over the phone screen. The Ledger select is the desktop tab row (s.finTab).
import { MobileShell, Select, Pill, SectionLabel, StatTile, EmptyState, LoadMore, Icon, ICON } from './ui';
import EditorPayables from '../EditorPayables';
import './admin-a.css';

const PAGE = 30;
const P = { download: 'M12 3v12M7 10l5 5 5-5M5 21h14' };
// Same status tones as the desktop ledgers.
const TONE = { Paid: 'green', Invoiced: 'blue', Overdue: 'red', Scheduled: 'violet', 'Pending approval': 'amber', 'Reminder sent': 'amber' };
const AMOUNT = { 'Deal value': true, Amount: true };
const PREFIX = { Due: 'Due ', 'Pay date': 'Pay date ' };

// The desktop model formats money with cents ("$4,800.00"). A phone row has room for "$4,800"; tiles get "$38.4K".
const MONEY = /-?\$[\d,]+(?:\.\d+)?/g;
const num = (t) => Number(String(t).replace(/[^0-9.-]/g, '')) || 0;
const usd = (n) => (n < 0 ? '-$' : '$') + Math.abs(n).toLocaleString('en-US', Number.isInteger(n) ? { maximumFractionDigits: 0 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const short = (n) => {
  const a = Math.abs(n);
  if (a < 10000) return usd(n);
  const [d, unit] = a >= 1e6 ? [1e6, 'M'] : [1e3, 'K'];
  return (n < 0 ? '-$' : '$') + (Math.round((a / d) * 10) / 10) + unit;
};
const tidy = (t, fmt) => String(t).replace(MONEY, (m) => fmt(num(m)));

function BudgetRow({ row, nums }) {
  const title = row.cells[0];
  // fin.csv keeps each budget's raw numbers in row order: [title, job, type, budget, spent, remaining].
  const budget = nums ? Number(nums[3]) || 0 : num(row.cells[2].text);
  const spent = nums ? Number(nums[4]) || 0 : num(row.cells[3].text);
  const over = spent > budget;
  const pct = budget > 0 ? Math.min(100, Math.round((spent / budget) * 100)) : spent > 0 ? 100 : 0;
  return (
    <li>
      <button type="button" className="m-fi-row" aria-haspopup="dialog" onClick={row.edit.pick}>
        <span className="m-fi-top">
          <span className="m-fi-title">{title.text}</span>
          <span className="m-fi-amt">{usd(budget)}<span className="m-vh"> budget.</span></span>
        </span>
        <span className="m-bar m-fi-bar" data-over={over ? '' : undefined} aria-hidden="true"><span style={{ width: (over ? 100 : pct) + '%' }}></span></span>
        <span className="m-fi-cap" data-over={over ? '' : undefined}>
          <span>{usd(spent) + ' spent'}</span>
          <span>{over ? 'Over by ' + usd(spent - budget) : usd(budget - spent) + ' left'}</span>
        </span>
        <span className="m-vh">{row.edit.aria}</span>
      </button>
    </li>
  );
}

function RecordRow({ row, head }) {
  // The last cell is the Edit button; the row itself opens that dialog here.
  const cells = row.cells.slice(0, -1);
  const first = cells[0];
  const amountAt = head.findIndex((h) => AMOUNT[h.label]);
  const status = cells.find((c) => c.isBlock && c.text);
  const meta = cells.map((c, i) => (i && i !== amountAt && c.isText && c.text ? (PREFIX[head[i].label] || '') + c.text : '')).filter(Boolean);
  const acts = cells.filter((c) => c.isAction);
  return (
    <li>
      <button type="button" className="m-fi-row" aria-haspopup="dialog" onClick={row.edit.pick}>
        <span className="m-fi-top">
          <span className="m-fi-main">
            <span className="m-fi-title">{first.text}</span>
            {first.sub ? <span className="m-row-sub m-wrap">{first.sub}</span> : null}
          </span>
          {amountAt > 0 ? <span className="m-fi-amt">{tidy(cells[amountAt].text, usd)}</span> : null}
        </span>
        {status || meta.length ? (
          <span className="m-fi-meta">
            {status ? <Pill tone={TONE[status.text]}>{status.text}</Pill> : null}
            {meta.length ? <span>{meta.join(' · ')}</span> : null}
          </span>
        ) : null}
        <span className="m-vh">{row.edit.aria}</span>
      </button>
      {acts.length ? (
        <div className="m-fi-acts">
          {acts.map((c) => <button key={c.text} type="button" className="m-btn m-btn-line" aria-label={c.aria} onClick={c.pick}>{c.text}</button>)}
        </div>
      ) : null}
    </li>
  );
}

export default function Finance({ V }) {
  const { s, set } = V.m;
  if (!V.adm.isFinance) {
    return <MobileShell V={V} back title="Finance" sub="Financial management"><EmptyState page icon={ICON.folder} title="Not available" text="Only a Super Admin can open Finance." /></MobileShell>;
  }
  const fin = V.adm.fin;
  const tabs = V.adm.finTabs || [];
  const tabOn = String(Math.max(0, tabs.findIndex((t) => t.pressed === 'true')));
  const budgets = fin.label === 'Project budgets';
  const limit = s.mFinanceN || PAGE;
  const add = 'Add ' + String(V.ap.primary || 'record').replace(/^(Add|New) /, '');
  const total = (fin.total || []).map((t) => t.text).filter(Boolean);
  // "No invoices yet. Create one, then send it by email." reads as a title and a line under it.
  const cut = String(fin.emptyText || '').indexOf('. ');
  const emptyTitle = cut > 0 ? fin.emptyText.slice(0, cut) : fin.emptyText;
  const emptyText = cut > 0 ? fin.emptyText.slice(cut + 2) : '';

  return (
    <MobileShell V={V} back title="Finance" sub="Financial management"
      actions={<>
        {V.ap.hasGhost ? <button type="button" className="m-iconbtn" aria-label={V.ap.ghost} onClick={V.ap.ghostPick}><Icon d={P.download} /></button> : null}
        {V.ap.hasPrimary ? <button type="button" className="m-btn m-btn-fill" aria-label={add} aria-haspopup="dialog" onClick={V.ap.primaryPick}><Icon d={ICON.plus} size={16} sw={2.2} />Add</button> : null}
      </>}
      toolbar={<Select label="Ledger" value={tabOn} onChange={(i) => { tabs[Number(i)].pick(); set({ mFinanceN: PAGE }); }}
        options={tabs.map((t, i) => ({ value: String(i), label: t.label }))} />}>
      <section aria-label="Summary" className="m-statgrid">
        {(V.adm.stats || []).map((st) => (
          <StatTile key={st.label} label={st.label} figure={tidy(st.value, short)} caption={tidy(st.sub, short)}
            color={/red-ink/.test(st.subStyle || '') ? 'var(--m-danger)' : undefined} />
        ))}
      </section>

      {/* Videos to pay loads its own month, so the phone shows the desktop panel itself; app/globals.css stacks its table into cards. */}
      {V.adm.payablesReport ? <EditorPayables key={V.adm.payablesReport.initialEditor + ':' + V.adm.payablesReport.focusProject} report={V.adm.payablesReport} /> : <section className="m-section" aria-labelledby="m-fi-ledger">
        <SectionLabel><span id="m-fi-ledger">{fin.label}</span></SectionLabel>
        {fin.empty ? <EmptyState title={emptyTitle} text={emptyText} /> : (
          <ul className="m-listcard m-plain">
            {fin.rows.slice(0, limit).map((row, i) => (budgets
              ? <BudgetRow key={i} row={row} nums={fin.csv ? fin.csv[i + 1] : null} />
              : <RecordRow key={i} row={row} head={fin.head} />))}
            {!budgets && fin.rows.length <= limit && total.length > 1 ? (
              <li className="m-fi-total"><span>{total[0]}</span><span>{total.slice(1).map((t) => tidy(t, usd)).join(' · ')}</span></li>
            ) : null}
          </ul>
        )}
      </section>}
      {fin.rows.length > limit ? <LoadMore onClick={() => set({ mFinanceN: limit + PAGE })}>Load more</LoadMore> : null}
      {V.adm.editorReport ? <p className="m-note">Editor payment terms and reconciliation are on the desktop Finance page.</p> : null}
    </MobileShell>
  );
}
