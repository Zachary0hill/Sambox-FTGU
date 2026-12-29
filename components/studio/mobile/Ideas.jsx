'use client';
// Phone Ideas screen (handoff § Screen by screen > Ideas & Research, screenshots/Ideas*.png).
// Stages, cards, search, filters and sort are the desktop Ideas board's own (V.ids, lib/studio/vals-ideas.js), so
// what is picked here is what the desktop board shows too. Idea details, capture and research open the board's dialogs.
import { css } from '@/lib/studio/css';
import { NAV_PATH } from '@/lib/studio/nav-paths';
import FilmList from '../FilmList';
import { MobileShell, Select, EmptyState, LoadMore, Fab, Sheet, SheetRow, Icon, Dots, ICON } from './ui';

const STAGE_NAME = { all: 'All stages', Inbox: 'Idea Inbox', Research: 'In Development', Ready: 'Ready for Review', Approved: 'Approved' };
const NEXT = { Inbox: 'Develop', Research: 'To review', Ready: 'Approve', Approved: 'Hand off', Parked: 'Restore', Archived: 'Restore' };
const P = {
  spark: 'M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z',
  bolt: 'M13 2 4 14h7l-1 8 9-12h-7z',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
  history: 'M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 2',
  image: 'M3 3h18v18H3zM8.5 10a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM21 15l-5-5L5 21'
};

function IdeaCard({ c }) {
  // The button names the card's next stage; where the board asks for a decision, it opens the idea instead.
  const act = c.unpark ? c.unpark : c.review ? (c.canApprove ? c.approve : null) : c.canMove ? c.move : c.lane === 'Approved' ? c.open : null;
  const label = NEXT[c.lane] || 'Open';
  return (
    <li className="m-idea">
      {c.media ? (
        <span className="m-idea-cover" style={css(c.mediaStyle)}>
          {c.showOrigin ? <span className="m-idea-chip">{c.originLabel}</span> : null}
          {c.run ? <span className="m-idea-chip">{c.run.label}</span> : null}
        </span>
      ) : c.showStrip ? (
        <span className="m-idea-strip" data-ai={c.ai ? '' : undefined}>
          {c.showOrigin ? <><span className="m-dot" style={{ width: 6, height: 6, background: 'currentColor' }}></span>{c.originLabel}</> : null}
          {c.run ? <span>{(c.showOrigin ? '· ' : '') + c.run.label}</span> : null}
        </span>
      ) : null}
      <div className="m-idea-body">
        {c.kicker ? <p className="m-idea-hook">{c.kicker}</p> : null}
        <h3><a href={NAV_PATH.ideas} onClick={(e) => { e.preventDefault(); c.open(); }}>{c.title}</a></h3>
        {c.context ? <p className="m-idea-ctx">{c.context}</p> : null}
        {c.failed ? <p className="m-idea-ctx" style={{ color: 'var(--red-ink)' }}>Research run failed</p> : null}
        <div className="m-idea-foot">
          {c.brand ? <span className="m-idea-brand"><span className="m-dot" style={{ background: c.brandColor }}></span><span>{c.brand}</span></span> : <span className="m-grow"></span>}
          {c.score ? <span className="m-pill" data-size="26" title={c.scoreLabel} style={css(c.scoreStyle)}>{c.score}</span> : null}
          {c.retry ? <button type="button" className="m-btn m-btn-line" aria-label={c.retryLabel} onClick={c.retry}>Retry</button>
            : act ? <button type="button" className="m-btn m-btn-line" aria-label={label + ': ' + c.title} onClick={act}>{label}</button> : null}
        </div>
      </div>
    </li>
  );
}

function Lane({ l, add, filtering }) {
  return (
    <section className="m-section" aria-label={l.label}>
      <div className="m-lanehd">
        <span className="m-lane-n" style={{ color: l.key === 'Inbox' || l.kind === 'list' ? 'var(--m-ink-5)' : l.color }}>{l.count}</span>
        <div className="m-lane-text">
          <h2>{l.label}</h2>
          <p>{l.desc}</p>
        </div>
        {l.canAdd ? <button type="button" className="m-iconbtn" data-line="" aria-label="Add idea to this stage" onClick={add}><Icon d={ICON.plus} /></button> : null}
      </div>
      {l.empty
        ? <EmptyState title={'Nothing in ' + l.label} text={filtering ? 'No ideas match the search or filters.' : l.desc + '.'} />
        : <ul className="m-plain m-idealist">{l.cards.map((c) => <IdeaCard key={c.id} c={c} />)}</ul>}
      {l.more ? <LoadMore onClick={l.showMore}>{l.more}</LoadMore> : null}
    </section>
  );
}

export default function Ideas({ V }) {
  const { s, set } = V.m;
  const ids = V.ids, tb = ids.tb;
  const close = () => set({ mSheet: '' });
  // The desktop triggers live in the hidden frame; press one once the sheet has closed and released the page.
  const press = (id) => () => { close(); setTimeout(() => { const el = document.getElementById(id); if (el) el.click(); }, 60); };

  // Stage select: the workflow stages, then the Parked and Archived lists the desktop keeps under Views.
  const views = tb.views.rows;
  const offView = views.find((v) => v.on && (v.key === 'parked' || v.key === 'archived'));
  const active = views.find((v) => v.key === 'active');
  const stageOpts = tb.status.options.map((o) => ({ value: 'st:' + o.key, label: (STAGE_NAME[o.key] || o.label) + ' · ' + o.count, pick: () => { ids.film.hide(); if (offView && active) active.pick(); o.pick(); } }))
    .concat(views.filter((v) => v.key === 'parked' || v.key === 'archived').map((v) => ({ value: 'vw:' + v.key, label: v.label + ' · ' + v.count, pick: () => { ids.film.hide(); v.pick(); } })))
    .concat([{ value: 'film', label: 'To film · ' + ids.film.count, pick: ids.film.show }]);
  const stageOn = ids.film.on ? 'film' : offView ? 'vw:' + offView.key : 'st:' + tb.status.value;
  const lanes = ids.board.lanes;
  const dot = lanes.length === 1 ? lanes[0].color : 'var(--muted-2)';
  const brand = ids.dds.ideaBrand;   // [options, onChange]
  const brandOn = (brand[0].find((o) => o.on) || brand[0][0] || {}).value;
  const filtering = !!tb.search.value || tb.filters.count > 0;

  const tools = [
    ids.autoProps ? <SheetRow key="a" icon={P.bolt} label="Automate" onClick={press('idea-automate-open')} /> : null,
    ids.rulesProps ? <SheetRow key="r" icon={P.list} label="Rules" onClick={press('idea-rules-open')} /> : null,
    ids.historicalReview ? <SheetRow key="h" icon={P.history} label="Review historical handoffs" onClick={press('idea-handoffs-open')} /> : null,
    ids.missingCovers > 0 || ids.fillBusy ? <SheetRow key="c" icon={P.image} label={ids.fillLabel} meta={ids.missingCovers ? String(ids.missingCovers) : ''} onClick={() => { ids.fillCovers(); close(); }} /> : null
  ].filter(Boolean);

  return (
    <>
      <MobileShell V={V} title="Ideas" gap="10"
        actions={<>
          {ids.showBrandFilter ? (
            <Select label="Brand" style={{ flex: 'none', maxWidth: 150 }} value={brandOn} onChange={(v) => brand[1]({ target: { value: v } })} options={brand[0]} />
          ) : null}
          {tools.length ? <button type="button" className="m-iconbtn" aria-label="Research tools" aria-haspopup="dialog" onClick={() => set({ mSheet: 'tools' })}><Dots /></button> : null}
        </>}
        toolbar={<Select label="Stage" lead={<span className="m-dot" style={{ background: dot }}></span>} value={stageOn}
          onChange={(v) => { const o = stageOpts.find((x) => x.value === v); if (o) o.pick(); }} options={stageOpts} />}
        scrollProps={V.pg.hasPrimary ? { 'data-fab': '' } : undefined}
        floating={V.pg.hasPrimary ? <Fab label={V.pg.primary} onClick={V.pg.primaryPick} /> : null}>
        {ids.noIdeas ? <EmptyState page icon={ICON.bulb} title="No ideas yet" text={ids.emptyText} /> : (
          <>
            <div className="m-rowgap">
              <label className="m-search">
                <Icon d={ICON.search} />
                <span className="m-vh">Search ideas</span>
                <input type="search" placeholder="Search ideas or #tag" value={tb.search.value} onChange={tb.search.onChange} autoComplete="off" enterKeyHint="search" />
              </label>
              {ids.film.on ? null : <button type="button" className="m-btn m-btn-line" aria-haspopup="dialog" onClick={() => set({ mSheet: 'ifilters' })}>
                <Icon d={ICON.funnel || ICON.filter} />Filters{tb.filters.count ? <span className="m-btn-n">{tb.filters.count}</span> : null}
              </button>}
            </div>
            {ids.film.on ? <FilmList f={ids.film} /> : <>
            <div className="m-card m-research">
              <span className="m-dot" style={{ background: /on$/.test(ids.autoResearch) ? 'var(--green-ink)' : 'var(--muted-2)' }}></span>
              <span className="m-research-text">{ids.autoResearch}{ids.runsActive ? <span> · {ids.runsActive}</span> : null}</span>
              {V.pg.hasGhost ? <button type="button" className="m-btn m-btn-soft" onClick={V.pg.ghostPick}><Icon d={P.spark} size={16} />{V.pg.ghost}</button> : null}
            </div>
            {ids.rs.hasPanel ? (
              <section className="m-card m-run" aria-label={ids.rs.strip.title} aria-live="polite">
                <p className="m-run-title">{ids.rs.strip.title} <span style={css(ids.rs.panel.statusStyle)}>{ids.rs.panel.status}</span></p>
                <p className="m-row-sub m-wrap">{ids.rs.strip.text}</p>
                {ids.rs.strip.active ? <div className="m-bar" role="progressbar" aria-label="Research run progress" aria-valuemin="0" aria-valuemax={ids.rs.strip.max} aria-valuenow={ids.rs.strip.now}><span style={css(ids.rs.strip.bar)}></span></div> : null}
                {ids.rs.panel.hasError ? <p role="alert" className="m-run-err">{ids.rs.panel.error}</p> : null}
                <div className="m-run-actions">
                  {ids.rs.panel.canShow ? <button type="button" className="m-btn m-btn-fill" onClick={ids.rs.panel.show}>Show new ideas</button> : null}
                  {ids.rs.panel.canRedraft ? <button type="button" className="m-btn m-btn-fill" onClick={ids.rs.panel.redraft}>Draft ideas again</button> : null}
                  {ids.rs.panel.active ? <button type="button" className="m-btn m-btn-line" onClick={ids.rs.panel.cancel}>Cancel run</button> : null}
                  {ids.rs.panel.canDismiss ? <button type="button" className="m-btn m-btn-line" onClick={ids.rs.panel.dismiss}>Dismiss</button> : null}
                </div>
              </section>
            ) : null}
            {tb.search.resultText ? <p className="m-note" role="status">{tb.search.resultText}</p> : null}
            {lanes.map((l) => <Lane key={l.key} l={l} add={ids.board.add} filtering={filtering} />)}
            </>}
          </>
        )}
      </MobileShell>

      {s.mSheet === 'ifilters' ? (
        <Sheet title="Filters" onClose={close} onReset={tb.filters.count ? tb.filters.clearAll : undefined} dark={V.dark}
          foot={<button type="button" className="m-btn m-btn-fill m-btn-lg" onClick={close}>Show ideas</button>}>
          <div className="m-sheet-scroll">
            {tb.filters.groups.filter((g) => g.options.length).map((g) => (
              <div key={g.key} className="m-sheet-group" role="group" aria-label={g.label}>
                <span className="m-field-label">{g.label}</span>
                <div className="m-toggles">
                  {g.options.map((o) => <button key={o.key} type="button" className="m-toggle" aria-pressed={o.on ? 'true' : 'false'} onClick={o.toggle}>{o.label}</button>)}
                </div>
              </div>
            ))}
            <div className="m-sheet-group" role="group" aria-label="Sort">
              <span className="m-field-label">Sort</span>
              <div className="m-toggles">
                {tb.sort.rows.map((r) => <button key={r.key} type="button" className="m-toggle" aria-pressed={r.on ? 'true' : 'false'} onClick={r.pick}>{r.label}</button>)}
              </div>
              {tb.sort.dirs.length > 1 ? (
                <div className="m-toggles">
                  {tb.sort.dirs.map((d) => <button key={d.id} type="button" className="m-toggle" aria-pressed={tb.sort.dir === d.id ? 'true' : 'false'} onClick={() => tb.sort.pickDir(d.id)}>{d.label}</button>)}
                </div>
              ) : null}
            </div>
          </div>
        </Sheet>
      ) : null}
      {s.mSheet === 'tools' ? (
        <Sheet title="Research tools" onClose={close} dark={V.dark}>
          <div className="m-sheet-rows">{tools}</div>
        </Sheet>
      ) : null}
    </>
  );
}
