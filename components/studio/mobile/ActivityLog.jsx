'use client';
// Phone Activity Log screen (handoff § Screen by screen > Activity Log, screenshots/ActivityLog*.png).
// The rows, category counts, search and paging are the desktop log's own (V.adm.logGroups, lib/studio/vals-admin.js;
// Studio.jsx feeds D.history for this section). Search and category write the desktop filters (s.logQ, s.logCat).
import { css } from '@/lib/studio/css';
import { MobileShell, Select, SearchField, Pill, SectionLabel, EmptyState, LoadMore, ICON } from './ui';
import './admin-b.css';

const TONE = { 'Project change': 'blue', Idea: 'coral', Approval: 'green', Deletion: 'red', Admin: 'violet', Access: 'amber' };

export default function ActivityLog({ V }) {
  const { set } = V.m;
  const a = V.adm;
  if (!a.isLogs) {
    return <MobileShell V={V} back title="Activity Log" sub="Who changed what"><EmptyState page icon={ICON.activity} title="Super Admins only" text="The Activity Log is open to Super Admins." /></MobileShell>;
  }
  const tabs = a.logTabs || [];
  const cat = String(Math.max(0, tabs.findIndex((t) => t.pressed === 'true')));
  const groups = a.logGroups || [];
  return (
    <MobileShell V={V} back title="Activity Log" sub="Who changed what"
      toolbar={(
        <div className="m-tb-row">
          <SearchField label="Search activity" value={a.logQuery} onChange={(v) => set({ logQ: v })} />
          <Select label="Category" style={{ flex: '0 0 130px' }} value={cat} onChange={(v) => tabs[Number(v)].pick()} options={tabs.map((t, i) => ({ value: String(i), label: t.label }))} />
        </div>
      )}>
      {a.logError ? (
        <div className="m-alert" role="alert"><span>{a.logError}</span><button type="button" className="m-btn" disabled={a.logBusy} onClick={a.loadOlder}>Retry</button></div>
      ) : null}
      {groups.map((g) => (
        <section key={g.title} className="m-section" aria-label={g.title}>
          <SectionLabel>{g.title}</SectionLabel>
          <ul className="m-listcard m-plain">
            {g.items.map((it, i) => (
              <li key={i} className="m-lg-row">
                <span className="m-avatar" aria-hidden="true" style={{ width: 32, height: 32, fontSize: 13, background: css(it.avatarStyle).background }}>{it.initials}</span>
                <span className="m-lg-main">
                  <span className="m-lg-text"><b>{it.who}</b> {it.text}{it.target ? <> <b>{it.target}</b></> : null}</span>
                  <span className="m-lg-meta"><Pill tone={TONE[it.cat]}>{it.cat}</Pill><span>{it.time} · {it.source}</span></span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {a.logEmpty ? <EmptyState page icon={ICON.activity} title="Nothing here" text="No activity matches these filters." /> : null}
      {!groups.length && a.logBusy ? <p className="m-note" role="status">Loading activity…</p> : null}
      {a.canLoadOlder && !a.logError ? <LoadMore onClick={a.logBusy ? undefined : a.loadOlder}>{a.logBusy ? 'Loading…' : 'Load older'}</LoadMore> : null}
      {groups.length ? (
        <div className="m-lg-foot">
          <p className="m-note">{a.logError ? '' : a.logCount}</p>
          {V.ap.hasGhost ? <button type="button" className="m-btn m-btn-line" onClick={V.ap.ghostPick}>{V.ap.ghost}</button> : null}
        </div>
      ) : null}
    </MobileShell>
  );
}
