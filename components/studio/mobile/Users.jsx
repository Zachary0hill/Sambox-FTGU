'use client';
// Phone Users screen (handoff § Screen by screen > Users, screenshots/Users*.png).
// People, user type tabs, tiles and row actions are the desktop Users page's own (V.teamRows, V.teamTabs and
// V.adm.stats: lib/studio/vals.js and vals-admin.js). Add user and Edit access open the desktop dialogs.
import { css } from '@/lib/studio/css';
import { MobileShell, Select, SearchField, Pill, SectionLabel, StatTile, EmptyState, LoadMore, Sheet, SheetRow, Icon, Dots, ICON } from './ui';
import './admin-a.css';

const PAGE = 30;
const TONE = { Active: 'green', Invited: 'amber' };
const STATUSES = ['Active', 'Invited', 'Expired', 'Deactivated'];
// The editor payment terms panel is a desktop-only form (components/studio/EditorReconciliation.jsx).
const DESKTOP_ONLY = { 'Payment terms': true };
const keyOf = (m) => 'us:' + m.displayName + '\n' + m.email;
const lowerFirst = (t) => String(t || '').replace(/^./, (c) => c.toLowerCase());

function Person({ m, onMore }) {
  const invite = m.status === 'Invited' || m.status === 'Expired';
  return (
    <li className="m-us-row" data-off={m.status === 'Deactivated' ? '' : undefined}>
      <span className="m-avatar" aria-hidden="true" style={{ ...css(m.avatarStyle), width: 36, height: 36, fontSize: 13 }}>{m.initials}</span>
      <span className="m-us-main">
        <span className="m-row-title">{m.displayName}</span>
        <span className="m-row-sub">{m.typeLabel + (invite ? ' · ' + lowerFirst(m.lastActive) : '')}</span>
      </span>
      <Pill tone={TONE[m.status]}>{m.status}</Pill>
      <button type="button" className="m-iconbtn" aria-label={'Actions for ' + m.displayName} aria-haspopup="dialog" onClick={onMore}><Dots /></button>
    </li>
  );
}

export default function Users({ V }) {
  const { s, set } = V.m;
  if (!V.adm.isUsers) {
    return <MobileShell V={V} back title="Users" sub="Administration"><EmptyState page icon={ICON.person} title="Not available" text="Only a Super Admin can open Users." /></MobileShell>;
  }
  const tabs = V.teamTabs || [];
  const tabOn = String(Math.max(0, tabs.findIndex((t) => t.pressed === 'true')));
  const all = V.teamRows || [];
  const present = STATUSES.filter((st) => st !== 'Expired' || all.some((m) => m.status === 'Expired'));
  const status = present.includes(s.mUsersStatus) ? s.mUsersStatus : '';
  const rows = status ? all.filter((m) => m.status === status) : all;
  const limit = s.mUsersN || PAGE;
  const open = String(s.mSheet || '').startsWith('us:') ? all.find((m) => keyOf(m) === s.mSheet) : null;
  const close = () => set({ mSheet: '', memberConfirm: '' });
  const acts = open ? open.actions.filter((a) => !DESKTOP_ONLY[a.label]) : [];
  // Remove asks once more in place (the row turns into Confirm remove); every other action closes the sheet.
  const run = (a) => () => { const asks = a.label === 'Remove'; a.pick(); if (!asks) close(); };

  return (
    <>
      <MobileShell V={V} back title="Users" sub="Administration"
        actions={V.ap.hasPrimary ? <button type="button" className="m-btn m-btn-fill" aria-haspopup="dialog" onClick={V.openAddUser}><Icon d={ICON.plus} size={16} sw={2.2} />{V.ap.primary}</button> : null}
        toolbar={<>
          <div className="m-tb-row">
            <SearchField label="Search people" value={s.teamQ || ''} onChange={(q) => set({ teamQ: q, mUsersN: PAGE })} />
          </div>
          <div className="m-tb-row">
            <Select label="User type" value={tabOn} onChange={(i) => { tabs[Number(i)].pick(); set({ mUsersN: PAGE }); }}
              options={tabs.map((t, i) => ({ value: String(i), label: i ? t.label : 'All types' }))} />
            <Select label="Status" value={status} onChange={(v) => set({ mUsersStatus: v, mUsersN: PAGE })}
              options={[{ value: '', label: 'Any status' }].concat(present.map((st) => ({ value: st, label: st })))} />
          </div>
        </>}>
        {V.adm.mailWarn ? <p role="status" className="m-us-warn">{V.adm.mailWarn}</p> : null}

        <section aria-label="Summary" className="m-statgrid">
          {(V.adm.stats || []).map((st) => <StatTile key={st.label} label={st.label} figure={st.value} caption={st.sub} />)}
        </section>

        <section className="m-section" aria-labelledby="m-us-people">
          <SectionLabel><span id="m-us-people">People</span></SectionLabel>
          {rows.length ? (
            <ul className="m-listcard m-plain">
              {rows.slice(0, limit).map((m) => <Person key={keyOf(m)} m={m} onMore={() => set({ mSheet: keyOf(m), memberConfirm: '' })} />)}
            </ul>
          ) : <EmptyState title="No one matches this search." text={status || tabOn !== '0' ? 'Try another user type or status.' : ''} />}
        </section>
        {rows.length > limit ? <LoadMore onClick={() => set({ mUsersN: limit + PAGE })}>Load more</LoadMore> : null}
      </MobileShell>

      {open ? (
        <Sheet title={open.displayName} dark={V.dark} onClose={close}>
          <dl className="m-us-info">
            <div><dt>Email</dt><dd>{open.email || 'No email on file'}</dd></div>
            <div><dt>User type</dt><dd>{open.typeLabel}</dd></div>
            <div><dt>Status</dt><dd>{open.status}{open.onboarding ? ' · ' + open.onboarding : ''}</dd></div>
            {open.delivery ? <div><dt>Invite email</dt><dd>{open.delivery}</dd></div> : null}
            <div><dt>Last active</dt><dd>{open.lastActive}</dd></div>
            <div><dt>Views</dt><dd>{open.views.map((v) => v.label).join(', ') || 'None'}</dd></div>
          </dl>
          {open.isOwner ? <p className="m-note">Workspace owner</p> : null}
          {acts.length ? (
            <div className="m-sheet-rows">
              {acts.map((a) => <SheetRow key={a.aria} label={a.label} danger={/emove/.test(a.label)} onClick={run(a)} />)}
            </div>
          ) : null}
        </Sheet>
      ) : null}
    </>
  );
}
