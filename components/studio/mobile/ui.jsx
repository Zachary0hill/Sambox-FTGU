'use client';
// Shared pieces of the phone layout (handoff/santosstudios-mobile-handoff-2026-12-14, updated to -2026-12-16, § Component inventory).
// Styles: ./mobile.css. Every control here is 44px or taller and every input renders at 16px.
import { useId, useRef } from 'react';
import FocusDialog from '../FocusDialog';
import { NAV_PATH } from '@/lib/studio/nav-paths';
import './mobile.css';

export const ICON = {
  chevDown: 'M6 9l6 6 6-6', chevRight: 'M9 6l6 6-6 6', chevLeft: 'M15 18l-6-6 6-6', back: 'M19 12H5M12 19l-7-7 7-7',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM21 21l-4.3-4.3', plus: 'M12 5v14M5 12h14', filter: 'M4 6h16M7 12h10M10 18h4',
  calendar: 'M3 4h18v18H3zM16 2v4M8 2v4M3 10h18', check: 'M5 12.5l4.5 4.5L19 7.5', x: 'M18 6 6 18M6 6l12 12',
  home: 'M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  folder: 'M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2z',
  bulb: 'M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7V17h8v-2.3A7 7 0 0 0 12 2z',
  bell: 'M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0',
  menu: 'M4 6h16M4 12h16M4 18h16', person: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
  list: 'M9 6h12M9 12h12M9 18h12M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2', activity: 'M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 3',
  send: 'M22 2 11 13M22 2l-7 20-4-9-9-4z', collapse: 'M7 20l5-5 5 5M7 4l5 5 5-5', expand: 'M7 15l5 5 5-5M7 9l5-5 5 5',
  code: 'M4 17l6-6-6-6M12 19h8', archive: 'M3 4h18v4H3zM5 8v12h14V8M10 12h4',
  youtube: 'M2.5 7.5a3 3 0 0 1 3-3h13a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3h-13a3 3 0 0 1-3-3zM10 9l5 3-5 3z',
};

export function Icon({ d, size = 18, sw = 2, style, label }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" style={style}
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}>
      <path d={d}></path>
    </svg>
  );
}

export function Dots() {
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8"></circle><circle cx="12" cy="12" r="1.8"></circle><circle cx="19" cy="12" r="1.8"></circle></svg>;
}

/* ---------- Shell ---------- */
// Tabs come from the sidebar's own nav items, so a role only gets the tabs it may open. More is always last.
const TAB_DEF = [['daily', 'Daily', ICON.home], ['projects', 'Projects', ICON.folder], ['ideas', 'Ideas', ICON.bulb], ['alerts', 'Inbox', ICON.bell]];

export function TabBar({ V, fixed }) {
  const { s, set } = V.m;
  const byId = Object.fromEntries((V.navItems || []).map((n) => [n.id, n]));
  const tabs = TAB_DEF.filter((t) => byId[t[0]]).map((t) => ({ id: t[0], label: t[1], icon: t[2], count: Number(byId[t[0]].count) || 0 }));
  tabs.push({ id: 'menu', label: 'More', icon: ICON.menu, count: 0 });
  const active = tabs.some((t) => t.id === s.nav) ? s.nav : 'menu';
  const go = (id) => (e) => { e.preventDefault(); set({ nav: id, openJob: '' }); };
  return (
    <nav aria-label="Main" className={'m-tabbar' + (fixed ? ' m-tabbar-fixed' : '')}>
      {tabs.map((t) => {
        const on = t.id === active;
        const text = t.count > 99 ? '99+' : String(t.count);
        return (
          <a key={t.id} href={NAV_PATH[t.id]} className="m-tab" aria-current={on ? 'page' : undefined} onClick={go(t.id)}>
            <span className="m-tab-ico" aria-hidden="true"><Icon d={t.icon} size={22} sw={on ? 2.2 : 2} /></span>
            {t.label}
            {t.count ? (
              <span className="m-tab-badge" data-tone={t.id === 'alerts' ? 'danger' : undefined}>
                <span aria-hidden="true">{text}</span>
                <span className="m-vh">{t.id === 'alerts' ? t.count + ' unread' : t.count + (t.count === 1 ? ' project needs attention' : ' projects need attention')}</span>
              </span>
            ) : null}
          </a>
        );
      })}
    </nav>
  );
}

// The fixed frame every phone screen sits in: header, optional toolbar, the one scroll region, optional floating
// layer (floating action button, composer, save bar) and the tab bar. `gap` overrides the 18px space between
// scroll sections where the artboard uses another (Daily and Inbox 20, Brand 16, Content and Projects 14, Ideas 10).
export function MobileShell({ V, title, sub, back, lead, actions, toolbar, floating, scrollProps, gap, children }) {
  const { set } = V.m;
  return (
    <div className="m-app" data-theme={V.dark ? 'dark' : 'light'}>
      <div className="m-top">
        <header className="m-hd">
          {back ? (
            <a className="m-back" href={NAV_PATH.menu} aria-label="Back to menu" onClick={(e) => { e.preventDefault(); set({ nav: 'menu', openJob: '' }); }}>
              <Icon d={ICON.chevLeft} size={20} />
            </a>
          ) : null}
          {lead ? <span className="m-hd-lead" aria-hidden="true">{lead}</span> : null}
          <div className="m-hd-text">
            <h1 className="m-title">{title}</h1>
            {sub ? <span className="m-sub">{sub}</span> : null}
          </div>
          {actions ? <div className="m-hd-actions">{actions}</div> : null}
        </header>
        {toolbar ? <div className="m-tb">{toolbar}</div> : null}
      </div>
      <div className="m-body">
        <main className="m-scroll" data-gap={gap || undefined} {...scrollProps}>{children}</main>
        {floating}
      </div>
      <TabBar V={V} />
    </div>
  );
}

/* ---------- Controls ---------- */
export function Select({ label, value, onChange, options, children, lead, leadKind, fill, style, disabled }) {
  return (
    <label className="m-select" data-lead={lead ? leadKind || 'dot' : undefined} data-fill={fill ? '' : undefined} style={style}>
      <span className="m-vh">{label}</span>
      {lead ? <span className="m-select-lead" aria-hidden="true">{lead}</span> : null}
      <select value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
        {children || (options || []).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
      <span className="m-select-chev"><Icon d={ICON.chevDown} /></span>
    </label>
  );
}

export function SearchField({ label, value, onChange, placeholder }) {
  return (
    <label className="m-search">
      <Icon d={ICON.search} />
      <span className="m-vh">{label}</span>
      <input type="search" value={value} placeholder={placeholder || label} onChange={(e) => onChange(e.target.value)} autoComplete="off" enterKeyHint="search" />
    </label>
  );
}

// mode "tabs": switches views (tablist, arrow keys move). mode "pressed": a sort or option set (aria-pressed).
export function Segmented({ label, options, value, onChange, mode = 'tabs', on }) {
  const ref = useRef(null);
  const onKey = (e) => {
    if (mode !== 'tabs' || (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft')) return;
    e.preventDefault();
    const i = options.findIndex((o) => o.id === value);
    const next = options[(i + (e.key === 'ArrowRight' ? 1 : options.length - 1)) % options.length];
    onChange(next.id);
    const btn = ref.current && ref.current.querySelector('[data-seg="' + next.id + '"]');
    if (btn) btn.focus();
  };
  return (
    <div ref={ref} className="m-seg" data-on={on} role={mode === 'tabs' ? 'tablist' : 'group'} aria-label={label} onKeyDown={onKey}>
      {options.map((o) => {
        const sel = o.id === value;
        const a = mode === 'tabs' ? { role: 'tab', 'aria-selected': sel, tabIndex: sel ? 0 : -1 } : { 'aria-pressed': sel };
        return (
          <button key={o.id} type="button" data-seg={o.id} {...a} onClick={() => onChange(o.id)}>
            {o.label}{o.count ? <span className="m-seg-n">{o.count}</span> : null}
          </button>
        );
      })}
    </div>
  );
}

export function Switch({ checked, onChange, label, disabled }) {
  return (
    <button type="button" className="m-switch" role="switch" aria-checked={!!checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)}>
      <span className="m-switch-track"><span className="m-switch-thumb"></span></span>
    </button>
  );
}

/* ---------- Small pieces ---------- */
export function Pill({ tone, size, colors, children }) {
  return <span className="m-pill" data-tone={tone} data-size={size} style={colors ? { background: colors[0], color: colors[1] } : undefined}>{children}</span>;
}

export function Avatar({ name, color, size = 36, empty }) {
  const font = size >= 64 ? 22 : size >= 48 ? 16 : size >= 36 ? 13 : 12;
  if (empty) return <span className="m-avatar" data-empty="" aria-hidden="true" style={{ width: size, height: size, fontSize: font }}>+</span>;
  return <span className="m-avatar" aria-hidden="true" style={{ width: size, height: size, fontSize: font, background: color || undefined }}>{String(name || '?').trim().slice(0, 1).toUpperCase()}</span>;
}

export function SectionLabel({ children, action }) {
  return <h2 className="m-label"><span>{children}</span>{action}</h2>;
}

export function StatTile({ label, figure, caption, color, children }) {
  return (
    <div className="m-stat">
      <span className="m-stat-label">{label}</span>
      <span className="m-stat-fig" style={color ? { color } : undefined}>{figure}</span>
      {caption ? <span className="m-stat-cap">{caption}</span> : null}
      {children}
    </div>
  );
}

export function EmptyState({ title, text, page, icon }) {
  if (page) {
    return (
      <div className="m-empty-page">
        <span className="m-empty-tile" aria-hidden="true"><Icon d={icon || ICON.bell} size={24} /></span>
        <p className="m-empty-title">{title}</p>
        {text ? <p className="m-empty-text">{text}</p> : null}
      </div>
    );
  }
  return (
    <div className="m-empty">
      <p className="m-empty-title">{title}</p>
      {text ? <p className="m-empty-text">{text}</p> : null}
    </div>
  );
}

export function LoadMore({ children, onClick }) {
  return <button type="button" className="m-loadmore" onClick={onClick}>{children}</button>;
}

export function Fab({ label, onClick }) {
  return <button type="button" className="m-fab" onClick={onClick}><Icon d={ICON.plus} sw={2.2} />{label}</button>;
}

/* ---------- Bottom sheet ---------- */
// Built on the board's focus-trapping dialog: focus moves in, Tab stays inside, focus returns to the trigger on close.
export function Sheet({ title, onClose, onReset, full, dark, children, foot }) {
  const id = useId();
  return (
    <div className="m-layer" data-theme={dark ? 'dark' : 'light'}>
      <button type="button" className="m-scrim" aria-label="Close" onClick={onClose}></button>
      <FocusDialog open className="m-sheet" data-full={full ? '' : undefined} aria-modal="true" aria-labelledby={id}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>
        <span className="m-sheet-grab" aria-hidden="true"></span>
        <div className="m-sheet-hd">
          <h2 id={id} className="m-sheet-title">{title}</h2>
          {onReset ? <button type="button" className="m-sheet-reset" onClick={onReset}>Reset</button> : null}
        </div>
        {children}
        {foot ? <div className="m-sheet-foot">{foot}</div> : null}
      </FocusDialog>
    </div>
  );
}

export function SheetRow({ icon, label, meta, danger, onClick, chevron }) {
  return (
    <button type="button" className="m-sheet-row" data-danger={danger ? '' : undefined} onClick={onClick}>
      {icon ? <Icon d={icon} size={20} /> : null}
      <span>{label}</span>
      {meta ? <span className="m-count">{meta}</span> : null}
      {chevron ? <Icon d={ICON.chevRight} style={{ color: 'var(--m-chev)' }} /> : null}
    </button>
  );
}
