'use client';
// Phone Performance screen (handoff § Screen by screen > Performance, screenshots/Performance*.png).
// Every number, list and handler is the desktop Performance page's own model (V.perf, lib/studio/vals-perf.js).
// Date range and source sit in the toolbar; the desktop's channel, audience metric and sort selects and its CSV
// export are in the Options sheet. Tapping a channel filters the page to it, as the desktop's Filter button does.
import { css } from '@/lib/studio/css';
import { NAV_PATH } from '@/lib/studio/nav-paths';
import SocialIcon from '../SocialIcon';
import { MobileShell, Select, Segmented, Pill, SectionLabel, StatTile, EmptyState, LoadMore, Sheet, Icon, ICON } from './ui';
import './studio-pages.css';

const P = {
  sync: 'M21 12a9 9 0 0 1-15.5 6.2L3 16M3 12a9 9 0 0 1 15.5-6.2L21 8M21 3v5h-5M3 21v-5h5',
  link: 'M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7',
  pencil: 'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z',
  warn: 'M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z',
  chart: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  download: 'M12 3v12M7 10l5 5 5-5M5 21h14'
};
const SEP = '  ·  ';   // how the view model joins meta parts
const ev = (v) => ({ target: { value: v } });   // the model's change handlers read an input event
const plural = (n, one) => n + ' ' + one + (n === '1' ? '' : 's');
// Text color that reads on a brand color.
const inkOn = (hex) => {
  const v = [1, 3, 5].map((k) => parseInt(hex.substr(k, 2), 16) / 255).map((u) => (u <= 0.03928 ? u / 12.92 : Math.pow((u + 0.055) / 1.055, 2.4)));
  return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2] < 0.45 ? '#FFFFFF' : '#111111';
};

// Change against the previous period: "Up 18%", "Down 7%", "Up 0.6 pts", "New".
function Trend({ d }) {
  if (!d.dir) {
    const none = d.text === '–';
    return <span className="m-pf-trend"><Pill>{none ? <><span aria-hidden="true">–</span><span className="m-vh">No previous period to compare</span></> : 'No change'}</Pill></span>;
  }
  return (
    <span className="m-pf-trend">
      <Pill tone={d.dir > 0 ? 'success' : 'danger'}>{d.text === 'New' ? 'New' : d.aria.replace(/\.0(?=%| pts)/, '')}<span className="m-vh"> vs previous period</span></Pill>
    </span>
  );
}

function Sources({ p }) {
  return (
    <section className="m-section" aria-label="Sources">
      <SectionLabel>Sources</SectionLabel>
      <ul className="m-listcard m-plain">
        {p.sources.map((r) => {
          const manual = r.status === 'Content page';
          const posts = r.stats[0];
          const sub = !r.on ? 'Not connected' : r.hasErr || manual ? r.sub : [r.sub, posts !== '–' ? plural(posts, 'post') : ''].filter(Boolean).join(' · ');
          const act = r.action && !/^Sync/.test(r.action);   // Connect or Fix; the header button syncs every source
          return (
            <li key={r.name} className="m-pf-row">
              <span className="m-pf-tile" data-tone={r.logo === 'youtube' ? 'red' : manual ? undefined : 'blue'} aria-hidden="true">
                {r.logo ? <SocialIcon id={r.logo} size={18} mono /> : <Icon d={manual ? P.pencil : P.sync} />}
              </span>
              <span className="m-pf-main">
                <span className="m-pf-name">{r.name}</span>
                <span className="m-pf-sub" data-err={r.hasErr ? '' : undefined}>{sub}</span>
              </span>
              {act ? <button type="button" className="m-btn m-btn-line" aria-label={r.actAria} onClick={r.act} disabled={r.actDisabled}>{r.action}</button>
                : manual ? <span className="m-pill">{posts}<span className="m-vh"> in this period</span></span>
                : r.on ? <Pill tone={r.hasErr ? 'danger' : r.status === 'Connected' ? 'success' : undefined}>{r.status === 'Connected' ? 'Live' : r.status}</Pill>
                : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export default function Performance({ V }) {
  const { s, set, D } = V.m;
  const p = V.perf;
  const close = () => set({ mSheet: '' });
  if (!p) {
    return <MobileShell V={V} back title="Performance"><EmptyState page icon={P.chart} title="No performance data yet" /></MobileShell>;
  }

  const busy = /^Syncing/.test(p.syncLabel);
  const syncBtn = p.syncLabel ? (
    <button type="button" className={'m-iconbtn' + (busy ? ' m-pf-spin' : '')} aria-label={p.syncLabel === 'Sync now' ? 'Sync all sources' : p.syncLabel} aria-busy={busy || undefined} onClick={p.syncPick}>
      <Icon d={/^Connect/.test(p.syncLabel) ? P.link : P.sync} size={20} />
    </button>
  ) : null;
  const sub = String(V.pg.note || '').replace(/^Updated /, 'Synced ');

  if (!p.hasAny) {
    return (
      <MobileShell V={V} back title="Performance" sub={sub} actions={syncBtn}>
        <EmptyState page icon={P.chart} title={p.vidiqWorkspace ? 'No published posts synced yet' : 'No performance data yet'} text={p.emptyText} />
        {p.openInteg ? <button type="button" className="m-btn m-btn-line m-center" onClick={p.openInteg}>Open Integrations</button> : null}
        <Sources p={p} />
      </MobileShell>
    );
  }

  const c = p.chart;
  const metricLow = p.metricLabel.toLowerCase();
  // The design's order: audience, engagement rate, link clicks, posts sent; then the desktop's other two totals.
  const kp = p.kpis;
  const tiles = [kp[1], kp[4], kp[5], kp[0], kp[3], kp[2]].filter(Boolean);
  const tileLabel = (k) => (k === kp[1] ? p.metricLabel : k === kp[0] ? 'Posts sent' : k.label);
  const active = (p.ch !== 'all' ? 1 : 0) + (p.metric !== 'views' ? 1 : 0) + (p.sort !== 'audience' ? 1 : 0);
  const reset = () => { p.onCh(ev('all')); p.onMetric(ev('views')); p.onSort(ev('audience')); };
  // Top content shows the number it is ranked by.
  const figIdx = p.sort === 'eng' ? 1 : p.sort === 'rate' ? 2 : 0;
  const figLabel = [metricLow, 'engagements', 'engagement rate'][figIdx];
  const contentNav = (V.navItems || []).find((n) => n.id === 'content');
  const brandColor = (name) => { const b = (D.brands || []).find((x) => x.name === name); return b && /^#[0-9a-f]{6}$/i.test(b.color || '') ? b.color : ''; };

  return (
    <>
      <MobileShell V={V} back title="Performance" sub={sub}
        actions={<>
          <button type="button" className="m-iconbtn m-pf-opt" aria-haspopup="dialog" aria-label={'Options' + (active ? ', ' + active + ' changed' : '')} onClick={() => set({ mSheet: 'perfOptions' })}>
            <Icon d={ICON.filter} size={20} />
            {active ? <span className="m-pf-badge" aria-hidden="true">{active}</span> : null}
          </button>
          {syncBtn}
        </>}
        toolbar={
          <div className="m-tb-row">
            <Select label="Date range" value={p.range} onChange={(v) => p.onRange(ev(v))} options={p.rangeOpts} />
            <Select label="Source" value={p.src} onChange={(v) => p.onSrc(ev(v))} options={p.srcOpts} />
          </div>
        }>

        {p.hasStale ? (
          <div className="m-pf-stale" role="note">
            <Icon d={P.warn} />
            <span>{p.staleText}</span>
            {p.staleFix ? <button type="button" className="m-btn m-btn-line" onClick={p.openInteg}>Open Integrations</button> : null}
          </div>
        ) : null}

        <section className="m-statgrid m-pf-kpis" aria-label="Totals for this period">
          {tiles.map((k) => <StatTile key={k.label} label={tileLabel(k)} figure={k.value}><Trend d={k.delta} /></StatTile>)}
        </section>
        <p className="m-note">{p.periodText}{p.historyNote ? ' ' + p.historyNote : ''}</p>

        <section className="m-section" aria-label={p.metricLabel + ' over time'}>
          <SectionLabel>{p.metricLabel + ' over time'}</SectionLabel>
          <div className="m-pf-chart">
            {c.empty ? <p className="m-note m-pf-none">{'No ' + p.metric + ' reported for this period yet.'}</p> : (
              <>
                <svg role="img" aria-label={c.aria} viewBox={'0 0 ' + c.w + ' ' + c.h} preserveAspectRatio="none">
                  <line x1="0" x2={c.w} y1={c.h} y2={c.h} stroke="var(--m-chrome)" strokeWidth="1" vectorEffect="non-scaling-stroke"></line>
                  {c.rects.map((r) => <rect key={r.key} x={r.x} y={r.y} width={r.w} height={r.h} fill={r.fill}></rect>)}
                </svg>
                <div className="m-pf-axis" aria-hidden="true">
                  <span>{c.ticks[0].label}</span>
                  {c.ticks.length > 1 ? <span>{c.ticks[c.ticks.length - 1].label}</span> : null}
                </div>
              </>
            )}
            <ul className="m-pf-legend" aria-label="Sources in the chart">
              {c.legend.map((l) => <li key={l.label}><span aria-hidden="true" style={css(l.swatch)}></span>{l.label}</li>)}
            </ul>
            <p className="m-note">{c.caption}{c.empty ? '' : ' Tallest bar: ' + c.yMax + '.'}</p>
          </div>
        </section>

        <Sources p={p} />

        <section className="m-section" aria-label="Top content">
          <SectionLabel action={contentNav ? <a href={NAV_PATH.content} onClick={(e) => { e.preventDefault(); contentNav.pick(); }}>See all</a> : null}>Top content</SectionLabel>
          {p.noTop ? <p className="m-note">{p.topEmpty}</p> : (
            <ul className="m-listcard m-plain">
              {p.top.map((r) => {
                const meta = String(r.meta || '').split(SEP).reverse().concat(p.sort === 'date' ? r.date : '').filter(Boolean).join(' · ');
                const noThumb = css(r.noThumbStyle) || {};
                const body = (
                  <>
                    <span className="m-pf-rank">{r.rank}</span>
                    {/* eslint-disable-next-line @next/next/no-img-element -- remote YouTube or Buffer thumbnail, sized by CSS */}
                    {r.hasThumb ? <img className="m-pf-thumb" src={r.thumb} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" />
                      : <span className="m-pf-thumb" aria-hidden="true" style={{ background: noThumb.background, opacity: noThumb.opacity }}></span>}
                    <span className="m-pf-main">
                      <span className="m-pf-name" data-clamp="">{r.title}</span>
                      <span className="m-pf-sub">{meta}</span>
                    </span>
                    <span className="m-pf-fig">{r.stats[figIdx]}<span className="m-vh">{' ' + figLabel}</span></span>
                  </>
                );
                return (
                  <li key={r.key}>
                    {r.hasUrl ? <a className="m-pf-row" href={r.url} target="_blank" rel="noopener noreferrer">{body}</a> : <span className="m-pf-row">{body}</span>}
                  </li>
                );
              })}
            </ul>
          )}
          {p.hasMore ? <LoadMore onClick={p.toggleMore}>{p.moreLabel}</LoadMore> : null}
        </section>

        <section className="m-section" aria-label="Channels">
          <SectionLabel>Channels</SectionLabel>
          {p.noChannels ? <p className="m-note">No channel published in this period.</p> : (
            <>
              <ul className="m-listcard m-plain">
                {p.channels.map((r) => {
                  const color = brandColor(r.name);
                  return (
                    <li key={r.name + r.sub}>
                      <button type="button" className="m-pf-row" aria-pressed={r.pressed} onClick={r.pick}>
                        <span className="m-pf-tile" aria-hidden="true" style={color ? { background: color, color: inkOn(color) } : undefined}>{String(r.name || '?').trim().slice(0, 1).toUpperCase()}</span>
                        <span className="m-pf-main">
                          <span className="m-pf-name">{r.name}</span>
                          <span className="m-pf-sub">
                            <SocialIcon id={r.logo} size={12} />
                            <span className="m-vh">{String(r.sub || '').split(SEP).join(', ') + ', '}</span>
                            {plural(r.stats[0], 'post') + ' · ' + r.stats[1] + ' ' + metricLow}
                          </span>
                        </span>
                        <span className="m-pf-fig">{r.stats[3]}<span className="m-vh"> engagement rate</span></span>
                        {r.on ? <Icon d={ICON.check} style={{ flex: 'none' }} label="Page filtered to this channel" /> : null}
                      </button>
                    </li>
                  );
                })}
              </ul>
              <p className="m-note">Tap a channel to filter the whole page to it. Tap it again to clear.</p>
            </>
          )}
        </section>
      </MobileShell>

      {s.mSheet === 'perfOptions' ? (
        <Sheet title="Options" onClose={close} onReset={active ? reset : undefined} dark={V.dark}
          foot={<button type="button" className="m-btn m-btn-fill m-btn-lg" onClick={close}>Show results</button>}>
          <div className="m-sheet-scroll">
            <div className="m-field">
              <span className="m-field-label" aria-hidden="true">Audience metric</span>
              <Segmented label="Audience metric" mode="pressed" options={p.metricOptions.map((o) => ({ id: o.value, label: o.label }))} value={p.metric} onChange={(v) => p.onMetric(ev(v))} />
            </div>
            <div className="m-field">
              <span className="m-field-label" aria-hidden="true">Channel</span>
              <Select label="Channel" value={p.ch} onChange={(v) => p.onCh(ev(v))} options={p.chOpts} />
            </div>
            <div className="m-field">
              <span className="m-field-label" aria-hidden="true">Sort top content by</span>
              <Select label="Sort top content by" value={p.sort} onChange={(v) => p.onSort(ev(v))} options={p.sortOpts} />
            </div>
            {p.canExport ? <button type="button" className="m-btn m-btn-line" onClick={p.exportCsv}><Icon d={P.download} />Export CSV</button> : null}
          </div>
        </Sheet>
      ) : null}
    </>
  );
}
