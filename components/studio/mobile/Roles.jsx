'use client';
// Phone Roles & Permissions screen (handoff § Screen by screen > Roles & Permissions and § StickySaveBar,
// screenshots/Roles*.png). It is the desktop permission grid (V.adm.permGrid, lib/studio/vals-admin.js) read one user
// type at a time: the same cells, the same staged draft, and the same Discard and Save changes actions.
import { MobileShell, Select, Switch, SectionLabel, EmptyState, ICON } from './ui';
import './admin-a.css';

// What a cell without a switch says, by the reason the grid gives for it.
const NONE = {
  'Only Super Admin can do this': 'Super Admin only',
  'Manager permission': 'Manager only',
  'Not part of the client portal': 'Not in the portal',
  'The client portal does not share this field': 'Not shared'
};

function Control({ pc }) {
  if (pc.isBox) return <Switch checked={!!pc.on} onChange={pc.pick} label={pc.aria} />;
  const text = pc.isFixed ? 'Always on' : pc.isAcct ? 'Per account' : NONE[pc.title] || 'Off';
  return <span className="m-ro-fixed">{text}<span className="m-vh">. {pc.title}</span></span>;
}

export default function Roles({ V }) {
  const { s, set } = V.m;
  if (!V.adm.isRoles) {
    return <MobileShell V={V} back title="Roles" sub="Roles & Permissions"><EmptyState page icon={ICON.person} title="Not available" text="Only a Super Admin can open Roles & Permissions." /></MobileShell>;
  }
  const g = V.adm.permGrid;
  const roles = g.roles || [];
  const ri = Math.max(0, roles.findIndex((r) => r.id === s.mRolesRole));
  const role = roles[ri] || { id: '', label: '' };
  // A group with nothing to read or set for this user type (every cell is a plain "no") is left out.
  const groups = (g.groups || []).map((pg) => ({ pg, rows: pg.rows.map((pr) => ({ pr, pc: pr.cells[ri] })).filter((x) => x.pc) }))
    .filter((x) => x.pg.canFold || x.rows.some((r) => !r.pc.isNone));
  const perAccount = groups.some((x) => x.rows.some((r) => r.pc.isAcct));
  const idle = !g.dirty || g.saving;

  return (
    <MobileShell V={V} back title="Roles" sub="Roles & Permissions"
      actions={<span className="m-hd-status" role="status" data-dirty={g.dirty ? '' : undefined}>{g.dirty ? <span className="m-hd-status-dot" aria-hidden="true"></span> : null}{g.dirty ? 'Unsaved changes' : 'All changes saved'}<span className="m-vh">{g.dirty ? '. ' + g.changes : ''}</span></span>}
      toolbar={<Select label="User type" value={role.id} onChange={(v) => set({ mRolesRole: v })}
        options={roles.map((r) => ({ value: r.id, label: r.label }))} />}
      scrollProps={{ 'data-save': '' }}
      floating={
        <div className="m-savebar m-ro-save">
          <button type="button" className="m-btn m-btn-line" disabled={idle} onClick={g.discard}>Discard</button>
          <button type="button" className="m-btn m-btn-fill" disabled={idle} onClick={g.save}>{g.saving ? 'Saving' : 'Save changes'}</button>
        </div>
      }>
      {groups.map(({ pg, rows }) => (
        <section key={pg.id} className="m-section" aria-label={pg.label}>
          <SectionLabel action={pg.canFold ? <button type="button" className="m-ro-fold" aria-expanded={pg.open ? 'true' : 'false'} onClick={pg.toggle}>{pg.open ? 'Hide' : 'Show'}<span className="m-vh"> {pg.label}</span></button> : null}>
            {pg.label}{pg.canFold && pg.counts[ri] ? ' · ' + pg.counts[ri] : ''}
          </SectionLabel>
          {pg.canFold && pg.open && pg.note ? <p className="m-note">{pg.note}</p> : null}
          {rows.length ? (
            <ul className="m-listcard m-plain">
              {rows.map(({ pr, pc }) => {
                const changed = pc.isBox && /amber-soft/.test(pc.style || '');
                return (
                  <li key={pr.label} className="m-ro-row" data-changed={changed ? '' : undefined}>
                    <span className="m-ro-main">
                      <span className="m-row-title">{pr.label}{changed ? <span className="m-vh"> (changed, not saved)</span> : null}</span>
                      {pr.hint ? <span className="m-row-sub">{pr.hint}</span> : null}
                    </span>
                    <Control pc={pc} />
                  </li>
                );
              })}
            </ul>
          ) : null}
        </section>
      ))}
      <p className="m-note">Finance, Users, Automations and Workspace Settings are Super Admin only, and so is deleting edits and thumbnails.</p>
      {perAccount ? (
        <>
          <p className="m-note">Per account means it is switched on for each sponsor or client in Clients &amp; Sponsors.</p>
          <button type="button" className="m-btn m-btn-line m-center" onClick={g.goAccounts}>Open Clients &amp; Sponsors</button>
        </>
      ) : null}
    </MobileShell>
  );
}
