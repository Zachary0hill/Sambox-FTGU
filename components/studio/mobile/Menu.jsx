'use client';
// Phone Menu screen, the More tab (handoff § Screen by screen > Menu, screenshots/More*.png). Rows are the sidebar's
// own nav items, so Administration only lists what this role may open.
import { MobileShell, Avatar, SectionLabel, Icon, ICON } from './ui';
import { NAV_PATH } from '@/lib/studio/nav-paths';

function Row({ href, icon, dots, label, count, tone, onPick }) {
  return (
    <a className="m-menu-row" href={href} onClick={(e) => { e.preventDefault(); onPick(); }}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d={icon}></path>{dots ? <path d={dots} strokeWidth="2.6"></path> : null}
      </svg>
      <span>{label}</span>
      {count ? <span className="m-count" data-tone={tone}>{count}</span> : null}
      <Icon d={ICON.chevRight} style={{ flex: 'none', color: 'var(--m-chev)' }} />
    </a>
  );
}

export default function Menu({ V }) {
  const { me } = V.m;
  const studio = V.navItems || [];
  const admin = V.adminNav || [];
  const fullName = me.fullName || me.name;
  const color = /background: ([^;]+);/.exec(V.pf.avatarStyle || '');
  return (
    <MobileShell V={V} title="Menu" sub={V.wsName + ' ' + String(V.wsSub || '').toLowerCase()}>
      <a className="m-profile" href={NAV_PATH.settings} onClick={(e) => { e.preventDefault(); V.openSettings(); }}>
        <Avatar name={fullName} color={color ? color[1] : undefined} size={48} />
        <span className="m-row-main">
          <span className="m-profile-name">{fullName}</span>
          <span className="m-row-sub">{V.pf.roleLabel + ' · ' + V.wsName}</span>
        </span>
        <Icon d={ICON.chevRight} style={{ flex: 'none', color: 'var(--m-chev)' }} />
      </a>

      <section className="m-section" aria-labelledby="m-menu-studio">
        <SectionLabel><span id="m-menu-studio">Studio</span></SectionLabel>
        <div className="m-listcard">
          {studio.map((n) => <Row key={n.id} href={NAV_PATH[n.id]} icon={n.icon} dots={n.dots} label={n.label} count={n.count} tone={n.id === 'alerts' ? 'danger' : 'ink'} onPick={n.pick} />)}
        </div>
      </section>

      {admin.length ? (
        <section className="m-section" aria-labelledby="m-menu-admin">
          <SectionLabel><span id="m-menu-admin">Administration</span></SectionLabel>
          <div className="m-listcard">
            {admin.map((n) => <Row key={n.id} href={NAV_PATH[n.id]} icon={n.icon} dots={n.dots} label={n.label} count={n.count} tone="ink" onPick={n.pick} />)}
          </div>
        </section>
      ) : null}

      <section className="m-section" aria-labelledby="m-menu-you">
        <SectionLabel><span id="m-menu-you">You</span></SectionLabel>
        <div className="m-listcard">
          {V.devNotesOpen ? (
            <button type="button" className="m-menu-row" onClick={V.devNotesOpen}>
              <Icon d={ICON.code} size={20} /><span>Dev notes</span><Icon d={ICON.chevRight} style={{ flex: 'none', color: 'var(--m-chev)' }} />
            </button>
          ) : null}
          <Row href={NAV_PATH.settings} icon={ICON.person} label="Account" onPick={V.openSettings} />
        </div>
      </section>

      <button type="button" className="m-signout" onClick={V.pf.signOut}>Sign out</button>
    </MobileShell>
  );
}
