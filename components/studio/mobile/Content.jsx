'use client';
// Phone Content screen (handoff § Screen by screen > Content, screenshots/Content*.png).
// Both tabs are the desktop Content page's own model (V.lib and the header stats in V.pg, lib/studio/vals-pages.js):
// the same cards, posts, totals, sync and Add content dialog. The status filter and the list or cards layout are
// phone-only (s.mContentF, s.mContentLayout); type and channel in the same select are the desktop's own filters.
import { css } from '@/lib/studio/css';
import SocialIcon from '../SocialIcon';
import { MobileShell, Select, Segmented, Pill, StatTile, EmptyState, LoadMore, Sheet, SheetRow, Icon, ICON } from './ui';
import './studio-pages.css';

const P = {
  sync: 'M21 12a9 9 0 0 1-15.5 6.2L3 16M3 12a9 9 0 0 1 15.5-6.2L21 8M21 3v5h-5M3 21v-5h5',
  link: 'M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7',
  cards: 'M5 4h14a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM3 19h18',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
  out: 'M7 17L17 7M8 7h9v9',
  pencil: 'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z'
};
const SEP = '  ·  ';   // how the view model joins meta parts
const LIVE = ['Published', 'Live', 'Live now'];
const TONE = { Published: 'success', Live: 'success', 'Live now': 'danger', Scheduled: 'warning', Upcoming: 'warning' };
// Status filter, in the design's order. Need clipping is the desktop tile's own rule: live, with clipping not done.
const STATUS = [
  ['pub', 'Published', (it) => LIVE.indexOf(it.state) >= 0],
  ['sch', 'Scheduled', (it) => it.state === 'Scheduled' || it.state === 'Upcoming'],
  ['draft', 'Drafts', (it) => it.state === 'Draft'],
  ['clip', 'Need clipping', (it) => LIVE.indexOf(it.state) >= 0 && (it.dist || []).some((d) => d.label === 'Clipping' && d.state !== ': Done')]
];

const platformOf = (it) => (/^Open on /.test(it.linkText) ? it.linkText.slice(8) : it.linkText === 'Watch on YouTube' ? 'YouTube' : '');
// "YouTube · JohnXSantos · Nov 29": platform, channel, date. The state pill already says published or scheduled.
function metaOf(it) {
  const parts = String(it.meta || '').split(SEP).map((x) => x.trim()).filter(Boolean);
  const last = parts.length - 1;
  if (last >= 0) parts[last] = /^Draft/.test(parts[last]) ? 'Not scheduled' : parts[last].replace(/^(Published|Scheduled for) /, '');
  const p = platformOf(it);
  return (p && parts[0] !== p ? [p] : []).concat(parts).join(' · ');
}
const audienceOf = (it) => (it.metrics || []).find((m) => m.label !== 'Likes' && m.label !== 'Comments');
// What the desktop card offers: open the project, open the post where it lives, edit a hand-added card.
const actionsOf = (it) => [
  it.hasProject ? { key: 'p', label: 'Open project', icon: ICON.folder, run: it.open } : null,
  it.hasLink ? { key: 'l', label: it.linkText, icon: P.out, href: it.href } : null,
  it.canEdit ? { key: 'e', label: 'Edit card', icon: P.pencil, run: it.edit } : null
].filter(Boolean);

// One action runs straight away; two or more open the options sheet; none leaves plain text.
function Hit({ it, onMore, className, children }) {
  const acts = actionsOf(it);
  if (!acts.length) return <span className={className}>{children}</span>;
  if (acts.length === 1 && acts[0].href) return <a className={className} href={acts[0].href} target="_blank" rel="noopener noreferrer">{children}</a>;
  return <button type="button" className={className} aria-haspopup={acts.length > 1 ? 'dialog' : undefined} onClick={acts.length > 1 ? onMore : acts[0].run}>{children}</button>;
}

function Thumb({ it, big }) {
  const st = css(it.thumbStyle) || {};
  const tag = css(it.typeStyle) || {};
  return (
    <span className={big ? 'm-ct-cover' : 'm-ct-thumb'} style={{ background: it.hasImg ? undefined : st.background, color: st.color }}>
      {/* eslint-disable-next-line @next/next/no-img-element -- remote thumbnail from YouTube or Buffer, sized by CSS */}
      {it.hasImg ? <img src={it.img} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" /> : null}
      {it.hasHook ? <span className="m-ct-hook"><b>{it.hookHi}</b>{it.hookRest ? ' ' + it.hookRest : ''}</span> : null}
      {it.type ? <span className="m-ct-type" style={big ? undefined : { background: tag.color, color: tag.background }}>{it.type}</span> : null}
      {big ? <Pill tone={TONE[it.state]}>{it.state}</Pill> : null}
      {big && it.hasDur ? <span className="m-ct-dur">{it.dur}</span> : null}
    </span>
  );
}

function ListRow({ it, onMore }) {
  const aud = audienceOf(it);
  return (
    <li>
      <Hit it={it} onMore={onMore} className="m-ct-row">
        <Thumb it={it} />
        <span className="m-ct-main">
          <span className="m-ct-title">{it.title}</span>
          <span className="m-ct-meta">{metaOf(it)}</span>
          <span className="m-ct-state">
            <Pill tone={TONE[it.state]}>{it.state}</Pill>
            {aud ? <span className="m-ct-aud">{aud.value + ' ' + aud.label.toLowerCase()}</span> : null}
          </span>
        </span>
      </Hit>
    </li>
  );
}

function Card({ it, onMore }) {
  return (
    <li className="m-ct-card">
      <Thumb it={it} big />
      <div className="m-ct-card-body">
        <h3><Hit it={it} onMore={onMore} className="m-ct-hit">{it.title}</Hit></h3>
        <span className="m-ct-card-meta">{metaOf(it)}</span>
        {it.hasMetrics ? (
          <dl className="m-ct-stats">{it.metrics.map((m) => <div key={m.label}><dt>{m.label}</dt><dd>{m.value}</dd></div>)}</dl>
        ) : <p className="m-ct-pending">{it.pendingText}</p>}
      </div>
    </li>
  );
}

function Post({ sp }) {
  const meta = String(sp.meta || '').split(SEP);
  const body = (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element -- remote post thumbnail from Buffer, sized by CSS */}
      {sp.hasImg ? <img className="m-ct-post-img" src={sp.img} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" />
        : <span className="m-ct-post-img" aria-hidden="true"><SocialIcon id={sp.service} size={22} mono /></span>}
      <span className="m-ct-main">
        <span className="m-ct-post-meta">{meta.slice(0, 2).join(' · ')}{meta[2] ? <span>{' · ' + meta[2]}</span> : null}</span>
        <span className="m-ct-post-text">{sp.text}</span>
        {sp.hasMetrics ? (
          <span className="m-ct-post-nums">{sp.metrics.map((m) => <span key={m.label}><strong>{m.value}</strong> {m.label.toLowerCase()}</span>)}</span>
        ) : <span className="m-ct-post-nums">{sp.pendingText}</span>}
      </span>
    </>
  );
  return (
    <li>
      {sp.hasUrl
        ? <a className="m-ct-post" href={sp.url} target="_blank" rel="noopener noreferrer">{body}<span className="m-vh">{sp.openLabel}</span></a>
        : <span className="m-ct-post">{body}</span>}
    </li>
  );
}

export default function Content({ V }) {
  const { s, set } = V.m;
  const ct = V.lib, pg = V.pg, so = ct.social;
  const close = () => set({ mSheet: '' });
  const social = !!ct.isSocial;
  const cards = s.mContentLayout === 'cards';

  // Header: sync status, the desktop's sync or connect button (Super Admin), and Add content.
  const busy = /^Syncing/.test(pg.ghost);
  const viewOn = String(Math.max(0, (ct.views || []).findIndex((v) => v.selected === 'true')));
  const stats = (pg.stats || []).filter((st) => !(social && /^(Impressions|Reach), /.test(st.label) && st.value === '–'));

  // All content: one select carries the design's status filter plus the desktop's type and channel filters.
  const types = ct.tabs.slice(1), channels = ct.channels.slice(1);
  const typeOn = types.find((t) => t.pressed === 'true'), chOn = channels.find((c) => c.on);
  const status = STATUS.find((f) => f[0] === s.mContentF);
  const filterOn = status ? status[0] : typeOn ? 't:' + typeOn.label : chOn ? 'c:' + chOn.value : '';
  const onFilter = (v) => {
    const type = v.slice(0, 2) === 't:' ? types.find((t) => 't:' + t.label === v) : null;
    (type || ct.tabs[0]).pick();
    ct.onChannel({ target: { value: v.slice(0, 2) === 'c:' ? v.slice(2) : 'all' } });
    set({ mContentF: STATUS.some((f) => f[0] === v) ? v : '', mSheet: '' });
  };
  const shown = ct.items.map((it, i) => ({ it: it, i: i })).filter((x) => !status || status[2](x.it));
  const more = (i) => () => set({ mSheet: 'contentItem', mContentItem: i });
  const sheetItem = s.mSheet === 'contentItem' ? ct.items[s.mContentItem] : null;

  // Social: channel filter, as on desktop. A channel Buffer has locked or disconnected says so in its option.
  const chTabs = so.tabs.map((t, i) => {
    const ch = i ? so.channels[i - 1] : null;
    return { value: String(i), label: t.label + ' · ' + t.count + (ch && ch.hasWarn ? ' · ' + ch.warn : '') };
  });
  const chTabOn = String(Math.max(0, so.tabs.findIndex((t) => t.pressed === 'true')));

  return (
    <>
      <MobileShell V={V} back title="Content" gap="14" sub={String(pg.note || '').split(SEP).join(' · ')}
        actions={<>
          {pg.hasGhost ? (
            <button type="button" className={'m-iconbtn' + (busy ? ' m-ct-spin' : '')} aria-label={pg.ghost} aria-busy={busy || undefined} onClick={pg.ghostPick}>
              <Icon d={/^Connect/.test(pg.ghost) ? P.link : P.sync} size={20} />
            </button>
          ) : null}
          {ct.canAdd ? <button type="button" className="m-btn m-btn-fill" aria-label="Add content" onClick={ct.add}><Icon d={ICON.plus} size={16} sw={2.2} />Add</button> : null}
        </>}
        toolbar={ct.hasViews ? (
          <div className="m-ct-tabs">
            <Segmented label="Content views" options={ct.views.map((v, i) => ({ id: String(i), label: v.label }))} value={viewOn}
              onChange={(id) => { ct.views[Number(id)].pick(); set({ mContentF: '', mSheet: '' }); }} />
          </div>
        ) : null}>

        <section className="m-statgrid" aria-label="Stats">
          {stats.map((st) => <StatTile key={st.label} label={st.label} figure={st.value} caption={st.sub} />)}
        </section>

        {social ? (
          <>
            {so.hasTabs ? <Select label="Channel" value={chTabOn} onChange={(v) => so.tabs[Number(v)].pick()} options={chTabs} /> : null}
            {so.hasItems ? <ul className="m-listcard m-plain">{so.items.map((sp, i) => <Post key={i} sp={sp} />)}</ul> : null}
            {so.empty ? (
              <>
                <EmptyState title="No posts here" text={so.emptyText} />
                {so.canConnect ? <button type="button" className="m-btn m-btn-line m-center" onClick={so.goConnect}>Open Integrations</button> : null}
              </>
            ) : null}
            {so.gap ? <p className="m-note">{so.gap}</p> : null}
            {so.more ? <LoadMore onClick={so.loadMore}>Load more</LoadMore> : null}
          </>
        ) : (
          <>
            <div className="m-ct-filter">
              <Select label="Filter content" value={filterOn} onChange={onFilter}>
                <option value="">All content</option>
                {STATUS.map((f) => <option key={f[0]} value={f[0]}>{f[1]}</option>)}
                {types.length ? <optgroup label="Type">{types.map((t) => <option key={t.label} value={'t:' + t.label}>{t.label + ' · ' + t.count}</option>)}</optgroup> : null}
                {channels.length ? <optgroup label="Channel">{channels.map((c) => <option key={c.value} value={'c:' + c.value}>{c.label}</option>)}</optgroup> : null}
              </Select>
              <button type="button" className="m-iconbtn" data-line="" aria-label={cards ? 'Show as list' : 'Show as cards'} onClick={() => set({ mContentLayout: cards ? '' : 'cards' })}>
                <Icon d={cards ? P.list : P.cards} />
              </button>
            </div>
            {ct.empty ? <EmptyState title="Nothing here yet" text={ct.emptyText} />
              : !shown.length ? <EmptyState title="Nothing matches this filter." text={ct.more ? 'Load more to look through older content.' : ''} />
              : cards ? <ul className="m-plain m-ct-cards">{shown.map((x) => <Card key={x.i} it={x.it} onMore={more(x.i)} />)}</ul>
              : <ul className="m-listcard m-plain">{shown.map((x) => <ListRow key={x.i} it={x.it} onMore={more(x.i)} />)}</ul>}
            {ct.more ? <LoadMore onClick={ct.loadMore}>Load more</LoadMore> : null}
          </>
        )}
      </MobileShell>

      {sheetItem ? (
        <Sheet title="Content options" onClose={close} dark={V.dark}>
          <p className="m-note">{sheetItem.title}</p>
          <div className="m-sheet-rows">
            {actionsOf(sheetItem).map((a) => (a.href
              ? <a key={a.key} className="m-sheet-row" href={a.href} target="_blank" rel="noopener noreferrer" onClick={close}><Icon d={a.icon} size={20} /><span>{a.label}</span></a>
              : <SheetRow key={a.key} icon={a.icon} label={a.label} onClick={() => { close(); setTimeout(a.run, 60); }} />))}
          </div>
        </Sheet>
      ) : null}
    </>
  );
}
