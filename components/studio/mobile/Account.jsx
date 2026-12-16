'use client';
// Phone Account screen (handoff § Screen by screen > Account, screenshots/Account*.png).
// Everything here is the desktop Settings model (V.pf, lib/studio/vals-pages.js): name and email save the same way,
// Change sends the same reset link, and two-step sign in starts the desktop enrollment dialog. No secret is shown.
import { useRef } from 'react';
import { MobileShell, Select, Switch, Pill, Avatar, SectionLabel, Icon } from './ui';
import './admin-b.css';

const PENCIL = 'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z';
const LOCK = 'M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4';
const SHIELD = 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z';
const BOOK = 'M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20';
const EXIT = 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9';

export default function Account({ V }) {
  const { D, A, me } = V.m;
  const pf = V.pf;
  const nameRef = useRef(null);
  const color = (/background: ([^;]+);/.exec(pf.avatarStyle) || [])[1];
  const theme = (pf.segs || []).find((g) => g.label === 'Theme');
  const themeOn = theme ? (theme.options.find((o) => o.on === 'true') || theme.options[0]).label : '';
  const accounts = V.hasAcctSwitch ? (me.accounts || []) : [];
  const mfaOn = pf.mfa.on === 'true';

  return (
    <MobileShell V={V} back title="Account" sub="Your profile and sign-in">
      <section className="m-ac-card" aria-label="Your profile">
        <Avatar name={pf.name} color={color} size={64} />
        <div className="m-ac-who">
          <p className="m-ac-name">{pf.name}</p>
          <p className="m-ac-sub">{pf.roleLabel} · {V.wsName}</p>
        </div>
        <button type="button" className="m-btn m-btn-line" onClick={() => { if (nameRef.current) { nameRef.current.focus(); nameRef.current.scrollIntoView({ block: 'center' }); } }}><Icon d={PENCIL} size={16} />Edit</button>
      </section>

      {V.guide ? (
        <section className="m-listcard" aria-label="Getting started">
          <div className="m-row">
            <span className="m-icon-chip m-ac-chip" aria-hidden="true"><Icon d={BOOK} /></span>
            <span className="m-row-main"><span className="m-row-title m-wrap">Getting started</span><span className="m-row-sub m-wrap">A quick tour of where your work lives and what to do first.</span></span>
            <button type="button" className="m-btn m-btn-line" onClick={V.guide.open}>Open guide</button>
          </div>
        </section>
      ) : null}

      <section className="m-section" aria-labelledby="m-ac-prof">
        <SectionLabel><span id="m-ac-prof">Profile</span></SectionLabel>
        <div className="m-listcard">
          <label className="m-field m-ac-field">
            <span className="m-field-label">Name</span>
            <input ref={nameRef} className="m-input" type="text" autoComplete="name" value={pf.name} onChange={pf.onName} />
          </label>
          <label className="m-field m-ac-field">
            <span className="m-field-label">Email</span>
            <input className="m-input" type="email" inputMode="email" autoComplete="email" autoCapitalize="none" spellCheck={false} value={pf.email} onChange={pf.onEmail} onBlur={pf.onEmailBlur} />
          </label>
          <div className="m-field m-ac-field">
            <span className="m-field-label" aria-hidden="true">Account</span>
            {accounts.length ? (
              <Select label="Account" value={(D.account && D.account.id) || accounts[0].id} onChange={(v) => A.switchAccount(v)} options={accounts.map((x) => ({ value: x.id, label: x.name }))} />
            ) : (
              <Select disabled label="Account" value="ws" onChange={() => {}} options={[{ value: 'ws', label: V.wsName }]} />
            )}
            <span className="m-field-help">{accounts.length ? 'Switch between workspaces you belong to.' : pf.roleNote}</span>
          </div>
        </div>
      </section>

      <section className="m-section" aria-labelledby="m-ac-sec">
        <SectionLabel><span id="m-ac-sec">Security</span></SectionLabel>
        <ul className="m-listcard m-plain">
          <li className="m-row">
            <span className="m-icon-chip m-ac-chip" aria-hidden="true"><Icon d={LOCK} /></span>
            <span className="m-row-main"><span className="m-row-title m-wrap">Password</span><span className="m-row-sub m-wrap">{pf.pwSub}</span></span>
            <button type="button" className="m-btn m-btn-line" aria-label="Change password" onClick={pf.changePassword}>Change</button>
          </li>
          <li className="m-row">
            <span className="m-icon-chip m-ac-chip" aria-hidden="true"><Icon d={SHIELD} /></span>
            <span className="m-row-main"><span className="m-row-title m-wrap">Two-step sign-in</span><span className="m-row-sub m-wrap">Authenticator app</span></span>
            <Pill tone={mfaOn ? 'success' : undefined}>{mfaOn ? 'On' : 'Off'}</Pill>
            <Switch checked={mfaOn} label="Two-step sign-in" onChange={pf.mfa.toggle} />
          </li>
        </ul>
      </section>

      <section className="m-section" aria-labelledby="m-ac-pref">
        <SectionLabel><span id="m-ac-pref">Preferences</span></SectionLabel>
        <ul className="m-listcard m-plain">
          {theme ? (
            <li className="m-field m-ac-field">
              <span className="m-field-label" aria-hidden="true">Theme</span>
              <Select label="Theme" value={themeOn} onChange={(v) => theme.options.find((o) => o.label === v).pick()} options={theme.options.map((o) => ({ value: o.label, label: o.label }))} />
            </li>
          ) : null}
          {(pf.notifs || []).map((n) => (
            <li key={n.label} className="m-row">
              <span className="m-row-main"><span className="m-row-title m-wrap">{n.label}</span><span className="m-row-sub m-wrap">{n.desc}</span></span>
              <Switch checked={n.on === 'true'} label={n.label} onChange={n.toggle} />
            </li>
          ))}
        </ul>
      </section>

      <button type="button" className="m-signout m-ac-out" onClick={pf.signOut}><Icon d={EXIT} />Sign out</button>
      <button type="button" className="m-ac-all" onClick={pf.signOutAll}>Sign out of all devices</button>
    </MobileShell>
  );
}
