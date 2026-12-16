'use client';
// Phone Clients & Sponsors screen (handoff § Screen by screen > Clients & Sponsors, screenshots/Clients*.png).
// Super Admin: the desktop page's own accounts, tabs, tiles and selected account (V.adm, lib/studio/vals-admin.js).
// The desktop shows the selected account in a side panel, not a dialog, so here the same model fills a sheet.
// Add opens the desktop Add account dialog.
// Managers: the desktop gives them components/studio/ManagerClients.jsx instead (V.managerClients), an inline page
// with its own form state, so the same lists, permission flags and actions are laid out again here.
import { css } from '@/lib/studio/css';
import { MobileShell, Select, SearchField, Switch, Pill, SectionLabel, StatTile, EmptyState, LoadMore, Sheet, Icon, ICON } from './ui';
import './admin-a.css';

const PAGE = 30;
const PORTAL = { Active: ['Portal active', 'green'], Invited: ['Portal invited', 'amber'], Off: ['Portal off', ''], 'Not invited': ['Not invited', ''] };
const TITLE = 'Clients';
const SUB = 'Clients & Sponsors';
const initialsOf = (name) => String(name || '?').trim().split(/\s+/).slice(0, 2).map((w) => w.slice(0, 1).toUpperCase()).join('');
const linked = (n) => n + (n === 1 ? ' linked project' : ' linked projects');
// The desktop status blocks carry their own two colors: the phone pill keeps the colors and its own shape.
const tint = (style) => { const st = css(style) || {}; return [st.background, st.color]; };

function AccountRow({ initials, name, sub, portal, onOpen }) {
  const p = portal ? PORTAL[portal] || [portal, ''] : null;
  return (
    <li>
      <button type="button" className="m-cl-row" aria-haspopup="dialog" onClick={onOpen}>
        <span className="m-cl-tile" aria-hidden="true">{initials}</span>
        <span className="m-cl-main">
          <span className="m-row-title">{name}</span>
          <span className="m-row-sub">{sub}</span>
        </span>
        {p ? <Pill tone={p[1] || undefined}>{p[0]}</Pill> : null}
      </button>
    </li>
  );
}

function Field({ label, children }) {
  return <label className="m-field"><span className="m-field-label">{label}</span>{children}</label>;
}

/* ---------- Super Admin: the selected account ---------- */
function AccountSheet({ V, onClose }) {
  const { set } = V.m;
  const a = V.adm.acct;
  const e = a.edit, link = a.link, inv = a.invite;
  const type = tint(a.typeStyle);
  // The second press removes the account; the selection then falls to the next account, so the sheet closes with it.
  const remove = () => { const confirmed = a.removeLabel !== 'Remove account'; a.remove(); if (confirmed) set({ mSheet: '' }); };

  return (
    <Sheet title={a.name} full dark={V.dark} onClose={onClose}>
      <div className="m-sheet-scroll">
        <div className="m-cl-head">
          <span className="m-cl-tile" aria-hidden="true">{a.initials}</span>
          <span>{a.contactText}</span>
          <Pill colors={type}>{a.typeLabel}</Pill>
          {!e.on ? <button type="button" className="m-btn m-btn-line" onClick={e.start}>Edit</button> : null}
        </div>

        {e.on ? (
          <div role="group" aria-label="Edit account" className="m-cl-form">
            <Field label="Account name"><input className="m-input" type="text" autoComplete="off" value={e.name} onChange={e.onName} /></Field>
            <Field label="Contact name"><input className="m-input" type="text" autoComplete="off" value={e.contactName} onChange={e.onContact} /></Field>
            <Field label="Contact email"><input className="m-input" type="email" autoComplete="off" placeholder="name@company.com" value={e.email} onChange={e.onEmail} /></Field>
            <div className="m-sheet-group" role="group" aria-label="Account type">
              <span className="m-field-label">Account type</span>
              <div className="m-toggles">
                {e.types.map((t) => <button key={t.label} type="button" className="m-toggle" aria-pressed={t.pressed} onClick={t.pick}>{t.label}</button>)}
              </div>
              {e.typeNote ? <p className="m-field-help">{e.typeNote}</p> : null}
            </div>
            {e.hasErr ? <p role="alert" className="m-cl-err">{e.err}</p> : null}
            <div className="m-cl-acts" data-end="">
              <button type="button" className="m-btn m-btn-line" onClick={e.cancel}>Cancel</button>
              <button type="button" className="m-btn m-btn-fill" onClick={e.save}>{e.saveLabel}</button>
            </div>
          </div>
        ) : null}

        <section className="m-section" aria-label={a.projectsLabel}>
          <SectionLabel action={link.show ? <button type="button" aria-expanded={link.exp} onClick={link.toggle}>{link.open ? 'Done' : 'Link project'}</button> : null}>{a.projectsLabel}</SectionLabel>
          {link.open ? (
            <div className="m-cl-form">
              <SearchField label="Search projects to link" placeholder="Search unsponsored projects" value={link.q} onChange={(q) => link.onQ({ target: { value: q } })} />
              {link.items.length ? (
                <ul className="m-plain m-cl-list" aria-label="Projects to link">
                  {link.items.map((li) => (
                    <li key={li.title + li.sub}>
                      <button type="button" className="m-cl-pick" aria-label={'Link ' + li.title} onClick={li.pick}>
                        <span className="m-row-title m-wrap">{li.title}</span>
                        <span className="m-row-sub m-wrap">{li.sub}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
              {link.empty ? <p className="m-note">{link.emptyText}</p> : null}
              {link.more ? <p className="m-note">{link.more}</p> : null}
            </div>
          ) : null}
          {a.projects.length ? (
            <ul className="m-plain m-cl-list">
              {a.projects.map((p, i) => (
                <li key={p.aria + i}>
                  <h3 className="m-row-title m-wrap m-cl-h">{p.title}</h3>
                  <div className="m-cl-acts">
                    <Pill colors={tint(p.statusStyle)}>{p.status}</Pill>
                    {p.hasApproval ? <Pill colors={tint(p.approvalStyle)}><span className="m-vh">Sponsor approval: </span>{p.approval}</Pill> : null}
                  </div>
                  {p.hasDeliverables ? <p className="m-note m-cl-clamp">{p.deliverables}</p> : null}
                  {p.unlinkNote ? <p role="status" className="m-cl-err">{p.unlinkNote}</p> : null}
                  <div className="m-cl-acts">
                    <button type="button" className="m-btn m-btn-line" aria-label={p.aria} onClick={() => { onClose(); p.open(); }}>Open</button>
                    {p.canUnlink ? <button type="button" className="m-btn m-btn-danger" aria-label={p.unlinkAria + (p.unlinkNote ? ', confirm' : '')} onClick={p.unlink}>{p.unlinkLabel}</button> : null}
                  </div>
                </li>
              ))}
            </ul>
          ) : null}
          {a.noProjects ? <p className="m-note">{a.emptyText}</p> : null}
        </section>

        <section className="m-section" aria-label="Access">
          <SectionLabel>Access</SectionLabel>
          <ul className="m-plain">
            {a.access.map((ax) => (
              <li key={ax.label} className="m-cl-access">
                <span className="m-cl-main">
                  <span className="m-row-title m-wrap">{ax.label}</span>
                  <span className="m-row-sub m-wrap">{ax.desc}</span>
                </span>
                <Switch checked={ax.on === 'true'} onChange={ax.toggle} label={ax.label} />
              </li>
            ))}
          </ul>
        </section>

        <section className="m-section" aria-label="People">
          <SectionLabel action={a.canInvite && !inv.open ? <button type="button" onClick={inv.start}>Invite someone</button> : null}>People</SectionLabel>
          {a.portalOffNote ? <p className="m-note">{a.portalOffNote}</p> : null}
          {a.noPeople && a.canInvite ? <p className="m-note">Nobody has been invited yet.</p> : null}
          {a.people.length ? (
            <ul className="m-plain m-cl-list">
              {a.people.map((pp) => (
                <li key={pp.key}>
                  <span className="m-cl-main">
                    <span className="m-row-title m-wrap">{pp.name}</span>
                    <span className="m-row-sub m-wrap">{[pp.sub, pp.tag].filter(Boolean).join(' · ')}</span>
                  </span>
                  <div className="m-cl-acts">
                    {pp.acts.map((pa) => <button key={pa.aria} type="button" className={'m-btn ' + (/emove|ancel/.test(pa.label) ? 'm-btn-danger' : 'm-btn-line')} aria-label={pa.aria + (/^Confirm/.test(pa.label) ? ', confirm' : '')} onClick={pa.pick}>{pa.label}</button>)}
                  </div>
                </li>
              ))}
            </ul>
          ) : null}
          {inv.open ? (
            <div role="group" aria-label="Invite someone" className="m-cl-form">
              <Field label="Their name"><input className="m-input" type="text" autoComplete="off" value={inv.name} onChange={inv.onName} /></Field>
              <Field label="Email"><input className="m-input" type="email" autoComplete="off" placeholder="name@company.com" value={inv.email} onChange={inv.onEmail} /></Field>
              {inv.err ? <p role="alert" className="m-cl-err">{inv.err}</p> : null}
              <div className="m-cl-acts" data-end="">
                <button type="button" className="m-btn m-btn-line" onClick={inv.cancel}>Cancel</button>
                <button type="button" className="m-btn m-btn-fill" onClick={inv.send}>{inv.sendLabel}</button>
              </div>
            </div>
          ) : null}
        </section>

        <button type="button" className="m-btn m-btn-danger m-center" onClick={remove}>{a.removeLabel}</button>
      </div>
    </Sheet>
  );
}

function AdminClients({ V }) {
  const { s, set } = V.m;
  const adm = V.adm;
  const tabs = adm.acctTabs || [];
  const tabOn = String(Math.max(0, tabs.findIndex((t) => t.pressed === 'true')));
  const accounts = adm.accounts || [];
  const limit = s.mClientsN || PAGE;
  // Closing puts back what the desktop Cancel buttons put back: edit form, link search, invite form, pending confirms.
  const close = () => set({ mSheet: '', acctEdit: '', aeErr: '', aeConfirm: false, acctConfirm: '', linkOpen: '', linkQ: '', piOpen: '', piErr: '', apConfirm: '', unlinkConfirm: '' });

  return (
    <>
      <MobileShell V={V} back title={TITLE} sub={SUB}
        actions={V.ap.hasPrimary ? <button type="button" className="m-btn m-btn-fill" aria-label={V.ap.primary} aria-haspopup="dialog" onClick={V.ap.primaryPick}><Icon d={ICON.plus} size={16} sw={2.2} />Add</button> : null}
        toolbar={
          <div className="m-tb-row">
            <SearchField label="Search accounts" value={s.acctQ || ''} onChange={(q) => { adm.onAcctSearch({ target: { value: q } }); set({ mClientsN: PAGE }); }} />
            <Select label="Account type" style={{ flex: '0 0 152px', width: 152 }} value={tabOn} onChange={(i) => { tabs[Number(i)].pick(); set({ mClientsN: PAGE }); }}
              options={tabs.map((t, i) => ({ value: String(i), label: i ? t.label : 'All accounts' }))} />
          </div>
        }>
        {adm.mailWarn ? <p role="status" className="m-cl-warn">{adm.mailWarn}</p> : null}

        <section aria-label="Summary" className="m-statgrid">
          {(adm.stats || []).map((st) => <StatTile key={st.label} label={st.label} figure={st.value} caption={st.sub} />)}
        </section>

        <section className="m-section" aria-labelledby="m-cl-accounts">
          <SectionLabel><span id="m-cl-accounts">Accounts</span></SectionLabel>
          {accounts.length ? (
            <ul className="m-listcard m-plain">
              {accounts.slice(0, limit).map((ac) => (
                <AccountRow key={ac.name} initials={ac.initials} name={ac.name} portal={ac.portal}
                  sub={ac.typeLabel + ' · ' + linked(parseInt(ac.projectsText, 10) || 0)}
                  onOpen={() => { ac.pick(); set({ acctConfirm: '', mSheet: 'cl:acct' }); }} />
              ))}
            </ul>
          ) : <EmptyState title="No accounts match." text={s.acctQ || tabOn !== '0' ? 'Try another search or account type.' : 'Add the first client or sponsor.'} />}
        </section>
        {accounts.length > limit ? <LoadMore onClick={() => set({ mClientsN: limit + PAGE })}>Load more</LoadMore> : null}
      </MobileShell>

      {s.mSheet === 'cl:acct' && adm.hasAcct ? <AccountSheet V={V} onClose={close} /> : null}
    </>
  );
}

/* ---------- Manager ---------- */
function ManagerClients({ V, mc }) {
  const { s, set } = V.m;
  const { D, A, canCreate, canEdit, canLink } = mc;
  const type = s.mClientsType === 'client' || s.mClientsType === 'sponsor' ? s.mClientsType : '';
  const q = String(s.mClientsQ || '').toLowerCase();
  const busy = !!s.mClientsBusy;
  const draft = s.mClientsDraft || null;
  const limit = s.mClientsN || PAGE;
  const projectsOf = (a) => {
    const channels = D.channels.filter((c) => c.owner_account_id === a.id);
    return { channel: channels[0], projects: D.rows.filter((r) => (a.type === 'client' ? channels.some((c) => r.channelId === c.id) : r.sponsor === a.name)) };
  };
  const accounts = (D.accounts || []).filter((a) => (!type || a.type === type) && a.name.toLowerCase().includes(q));
  const sheet = String(s.mSheet || '');
  const open = sheet.startsWith('cl:m:') ? (D.accounts || []).find((a) => 'cl:m:' + a.id === sheet) : null;
  const of = open ? projectsOf(open) : null;
  const close = () => set({ mSheet: '', mClientsDraft: null, mClientsErr: '' });
  // Same guard as the desktop page: one write at a time, the error shown in place, the form cleared when it lands.
  const run = async (fn, after) => {
    if (busy) return;
    set({ mClientsBusy: true, mClientsErr: '' });
    try { await fn(); set(Object.assign({ mClientsName: '', mClientsDraft: null }, after || {})); }
    catch (err) { set({ mClientsErr: err.message }); }
    finally { set({ mClientsBusy: false }); }
  };
  const addName = String(s.mClientsName || '');
  const addType = s.mClientsNewType === 'sponsor' ? 'sponsor' : 'client';
  const assignable = open ? D.rows.filter((r) => !r.archived && !of.projects.some((p) => p.id === r.id)) : [];

  return (
    <>
      <MobileShell V={V} back title={TITLE} sub={SUB}
        actions={canCreate ? <button type="button" className="m-btn m-btn-fill" aria-label="Add account" aria-haspopup="dialog" onClick={() => set({ mSheet: 'cl:add', mClientsErr: '' })}><Icon d={ICON.plus} size={16} sw={2.2} />Add</button> : null}
        toolbar={
          <div className="m-tb-row">
            <SearchField label="Search accounts" value={s.mClientsQ || ''} onChange={(v) => set({ mClientsQ: v, mClientsN: PAGE })} />
            <Select label="Account type" style={{ flex: '0 0 152px', width: 152 }} value={type} onChange={(v) => set({ mClientsType: v, mClientsN: PAGE })}
              options={[{ value: '', label: 'All accounts' }, { value: 'client', label: 'Clients' }, { value: 'sponsor', label: 'Sponsors' }]} />
          </div>
        }>
        <section className="m-section" aria-labelledby="m-cl-accounts">
          <SectionLabel><span id="m-cl-accounts">Accounts</span></SectionLabel>
          {accounts.length ? (
            <ul className="m-listcard m-plain">
              {accounts.slice(0, limit).map((a) => (
                <AccountRow key={a.id} initials={initialsOf(a.name)} name={a.name}
                  sub={(a.type === 'client' ? 'Client' : 'Sponsor') + ' · ' + linked(projectsOf(a).projects.length)}
                  onOpen={() => set({ mSheet: 'cl:m:' + a.id, mClientsDraft: null, mClientsErr: '' })} />
              ))}
            </ul>
          ) : <EmptyState title="No accounts match." text={q || type ? 'Try another search or account type.' : ''} />}
        </section>
        {accounts.length > limit ? <LoadMore onClick={() => set({ mClientsN: limit + PAGE })}>Load more</LoadMore> : null}
      </MobileShell>

      {open ? (
        <Sheet title={open.name} full dark={V.dark} onClose={close}>
          <div className="m-sheet-scroll">
            <p className="m-note">{(open.type === 'client' ? 'Client' : 'Sponsor') + ' · ' + linked(of.projects.length)}</p>
            {s.mClientsErr ? <p role="alert" className="m-cl-err">{s.mClientsErr}</p> : null}

            <section className="m-section" aria-label="Projects">
              <SectionLabel>Projects</SectionLabel>
              {of.projects.length ? (
                <ul className="m-listcard m-plain">
                  {of.projects.map((r) => (
                    <li key={r.id}>
                      <button type="button" className="m-cl-row" onClick={() => { close(); mc.openProject(r.job); }}>
                        <span className="m-cl-main"><span className="m-row-title m-wrap">{r.title}</span></span>
                        <Icon d={ICON.chevRight} style={{ flex: 'none', color: 'var(--m-chev)' }} />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : <p className="m-note">{open.type === 'client' ? 'No projects on this channel yet.' : 'No projects linked yet.'}</p>}
              {canLink && (open.type === 'sponsor' || of.channel) ? (
                <Select label={'Assign project to ' + open.name} value="" disabled={busy}
                  onChange={(id) => { const r = D.rows.find((p) => p.id === id); if (r) run(() => (open.type === 'client' ? A.setField(r, 'channel', of.channel.name) : A.linkSponsor(open, r))); }}>
                  <option value="">Assign a project…</option>
                  {assignable.map((r) => <option key={r.id} value={r.id}>{r.title}</option>)}
                </Select>
              ) : null}
            </section>

            {canEdit && !draft ? (
              <button type="button" className="m-btn m-btn-line" onClick={() => set({ mClientsDraft: { id: open.id, name: open.name, contact_name: open.contact_name || '', contact_email: open.contact_email || '' } })}>Edit account details</button>
            ) : null}
            {canEdit && draft && draft.id === open.id ? (
              <form className="m-cl-form" aria-label="Edit account details"
                onSubmit={(e) => { e.preventDefault(); run(() => A.saveAccountDetails(open, { ...draft, type: open.type })); }}>
                <Field label="Account name"><input className="m-input" type="text" autoComplete="off" required value={draft.name} onChange={(e) => set({ mClientsDraft: { ...draft, name: e.target.value } })} /></Field>
                <Field label="Contact name"><input className="m-input" type="text" autoComplete="off" value={draft.contact_name} onChange={(e) => set({ mClientsDraft: { ...draft, contact_name: e.target.value } })} /></Field>
                <Field label="Contact email"><input className="m-input" type="email" autoComplete="off" value={draft.contact_email} onChange={(e) => set({ mClientsDraft: { ...draft, contact_email: e.target.value } })} /></Field>
                <div className="m-cl-acts" data-end="">
                  <button type="button" className="m-btn m-btn-line" onClick={() => set({ mClientsDraft: null })}>Cancel</button>
                  <button type="submit" className="m-btn m-btn-fill" disabled={busy}>Save details</button>
                </div>
              </form>
            ) : null}
          </div>
        </Sheet>
      ) : null}

      {sheet === 'cl:add' && canCreate ? (
        <Sheet title="Add account" dark={V.dark} onClose={close}>
          <form className="m-sheet-scroll" onSubmit={(e) => { e.preventDefault(); run(() => A.quickAddAccount(addName.trim(), addType), { mSheet: '' }); }}>
            {s.mClientsErr ? <p role="alert" className="m-cl-err">{s.mClientsErr}</p> : null}
            <Field label="Account name"><input className="m-input" type="text" autoComplete="off" required value={addName} onChange={(e) => set({ mClientsName: e.target.value })} /></Field>
            <div className="m-field">
              <span className="m-field-label" aria-hidden="true">Account type</span>
              <Select label="Account type" fill value={addType} onChange={(v) => set({ mClientsNewType: v })}
                options={[{ value: 'client', label: 'Client' }, { value: 'sponsor', label: 'Sponsor' }]} />
            </div>
            <button type="submit" className="m-btn m-btn-fill m-btn-lg" disabled={busy}>Add account</button>
          </form>
        </Sheet>
      ) : null}
    </>
  );
}

export default function Clients({ V }) {
  if (V.adm.isClients) return <AdminClients V={V} />;
  if (V.managerClients) return <ManagerClients V={V} mc={V.managerClients} />;
  return <MobileShell V={V} back title={TITLE} sub={SUB}><EmptyState page icon={ICON.person} title="Not available" text="You do not have access to Clients & Sponsors." /></MobileShell>;
}
