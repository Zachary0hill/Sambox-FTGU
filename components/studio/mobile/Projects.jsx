'use client';
// Phone Projects screen, Cards view (handoff § Screen by screen > Projects, screenshots/Projects*.png).
// Data is the board's own: V.groups already carries the role scope, search, saved-view filters, sort and grouping.
// The Channel and Filter selects here narrow that list further and are phone-only state (s.mChannel, s.mFilter).
import BufferDraftQueue from '../BufferDraftQueue';
import { MobileShell, Select, SearchField, Segmented, Pill, Avatar, EmptyState, Fab, Sheet, SheetRow, Switch, Icon, Dots, ICON } from './ui';
import { NAV_PATH } from '@/lib/studio/nav-paths';

const VIEWS = [{ id: 'cards', label: 'Cards' }, { id: 'kanban', label: 'Kanban' }, { id: 'timeline', label: 'Timeline' }, { id: 'calendar', label: 'Calendar' }];
const STAGE_KEYS = [['prod', 'Production', '#F08A5D'], ['post', 'Post', '#E0567F'], ['pub', 'Publishing', '#A66BD6']];
const TONE = { red: 'danger', amber: 'warning', gray: undefined };

// No platform is stored on a project, so the glyph follows the content type's name.
function PlatformIcon({ type }) {
  const t = String(type || '');
  if (/instagram|reel|carousel|\big\b/i.test(t)) {
    return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--ink-2b)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" role="img" aria-label="Instagram"><rect x="3" y="3" width="18" height="18" rx="5"></rect><circle cx="12" cy="12" r="4"></circle></svg>;
  }
  if (/video|short|youtube|feature|vlog|live|podcast/i.test(t)) return <Icon d={ICON.youtube} label="YouTube" style={{ color: 'var(--m-danger)' }} />;
  return null;
}

function ProjectCard({ c }) {
  const m = c.m;
  const pills = [];
  if (m.late.length) pills.push({ text: 'Late · ' + m.late.join(', '), tone: 'danger' });
  if (m.edit && !m.late.includes('Edit')) pills.push({ text: 'Edit: ' + m.edit, colors: m.editTone });
  if (m.thumb && !m.late.includes('Thumb')) pills.push({ text: 'Thumb: ' + m.thumb, colors: m.thumbTone });
  if (!m.edit && !m.thumb && m.status) pills.push({ text: m.status, colors: m.statusTone });
  m.flags.forEach((f) => pills.push({ text: f.text, tone: TONE[f.tone] }));
  return (
    <article className="m-pcard">
      <div className="m-pcard-top">
        {m.job ? <span className="m-idchip">{m.job}</span> : null}
        {m.unread ? <span className="m-dot" role="img" aria-label="Unread update" style={{ background: 'var(--m-unread)' }}></span> : null}
        <span className="m-grow"></span>
        <PlatformIcon type={m.type} />
      </div>
      <h3><a href={NAV_PATH.projects + '?project=' + encodeURIComponent(c.key)} onClick={(e) => { e.preventDefault(); c.open(); }}>{m.title}</a></h3>
      {pills.length ? (
        <div className="m-pcard-pills">
          {pills.map((p, i) => <Pill key={i} size="26" tone={p.tone} colors={p.colors}>{p.text}</Pill>)}
        </div>
      ) : null}
      <div className="m-pcard-foot">
        {m.showAssignee ? (m.assignee
          ? <><Avatar name={m.assignee} color={m.assigneeColor} size={28} /><span className="m-pcard-who">{m.assignee}</span></>
          : <><Avatar empty size={28} /><span className="m-pcard-who" data-none="">Unassigned</span></>
        ) : <span className="m-pcard-who" data-none="">{m.channel}</span>}
        {m.due
          ? <span className="m-pcard-due" data-late={m.due.late ? '' : undefined}><Icon d={ICON.calendar} size={14} />{(m.due.late ? 'Was due ' : 'Due ') + m.due.text}</span>
          : <span className="m-pcard-due" data-none="">No due date</span>}
      </div>
    </article>
  );
}

export default function Projects({ V }) {
  const { s, set, D } = V.m;
  const view = s.mView || 'cards';
  const channel = s.mChannel || '';
  const filter = s.mFilter || 'none';
  const closed = s.closed || {};

  const all = (V.groups || []).flatMap((g) => g.cards);
  const inChannel = (c) => !channel || c.m.channel === channel;
  const FILTERS = { none: () => true, todos: (c) => c.m.todos > 0, activity: (c) => c.m.unread, late: (c) => c.m.late.length > 0, mine: (c) => c.m.mine };
  const keep = (c) => inChannel(c) && (FILTERS[filter] || FILTERS.none)(c);
  const pool = all.filter(inChannel);
  const filterOptions = [{ value: 'none', label: 'Filter: None' }]
    .concat(V.readOnly ? [] : [
      { value: 'todos', label: 'Has to-dos · ' + pool.filter(FILTERS.todos).length },
      { value: 'activity', label: 'New activity · ' + pool.filter(FILTERS.activity).length },
      { value: 'late', label: 'Late · ' + pool.filter(FILTERS.late).length },
      { value: 'mine', label: 'Assigned to me · ' + pool.filter(FILTERS.mine).length },
    ]);
  const channelNames = Array.from(new Set((D.channels || []).map((x) => x.name).concat(all.map((c) => c.m.channel)).filter(Boolean)));

  const groups = (V.groups || []).map((g) => ({ g, cards: g.cards.filter(keep) }));
  const shown = groups.flatMap((x) => x.cards);
  const firstFilled = groups.find((x) => x.cards.length);
  const isOpen = (x) => (closed[x.g.ck] === undefined ? x === (firstFilled || groups[0]) : !closed[x.g.ck]);
  const toggle = (x) => set({ closed: { ...closed, [x.g.ck]: isOpen(x) } });
  const setAll = (shut) => set({ closed: { ...closed, ...Object.fromEntries(groups.map((x) => [x.g.ck, shut])) }, mSheet: '' });
  const narrowed = !!(s.q || '').trim() || !!channel || filter !== 'none';
  const stageCounts = STAGE_KEYS.map((k) => shown.filter((c) => c.m.g === k[0]).length);
  const sheet = s.mSheet || '';
  const close = () => set({ mSheet: '' });
  const queueRows = V.bufferQueue ? V.bufferQueue.rows || [] : [];

  return (
    <>
      <MobileShell V={V} title={V.boardTitle} sub={V.todayFull} gap="14"
        actions={V.readOnly ? null : (
          <button type="button" className="m-iconbtn" aria-label="More: Buffer draft queue, To-Dos, Activity" aria-haspopup="dialog" onClick={() => set({ mSheet: 'more' })}><Dots /></button>
        )}
        scrollProps={{ 'data-fab': V.canCreateProject ? '' : undefined }}
        floating={V.canCreateProject ? <Fab label="New project" onClick={V.newProject} /> : null}>

        <Segmented label="Project views" options={VIEWS} value={view} onChange={(id) => set({ mView: id })} />

        {view !== 'cards' ? (
          <EmptyState title={VIEWS.find((x) => x.id === view).label + ' is best on desktop'} text="This layout needs a wider screen. Cards has the same projects, filters and stages." />
        ) : (
          <>
            <div className="m-rowgap">
              <SearchField label="Search projects" value={s.q || ''} onChange={(q) => set({ q })} />
              {V.readOnly ? null : (
                <button type="button" className="m-btn m-btn-ink" aria-haspopup="dialog" onClick={() => set({ mSheet: 'view' })}>
                  <Icon d={ICON.filter} size={16} />View{V.viewActive ? <span className="m-btn-n">{V.viewCount}</span> : null}
                </button>
              )}
            </div>

            <div className="m-rowgap">
              {channelNames.length > 1 || channel ? (
                <Select label="Channel" value={channel} onChange={(v) => set({ mChannel: v })}>
                  <option value="">Channel: Any</option>
                  {channelNames.map((n) => <option key={n} value={n}>{n}</option>)}
                </Select>
              ) : null}
              {filterOptions.length > 1 ? <Select label="Filter" value={filter} onChange={(v) => set({ mFilter: v })} options={filterOptions} /> : null}
            </div>

            <div className="m-card m-summary" role="group" aria-label="Projects by stage">
              <div className="m-summary-bar" aria-hidden="true">
                {STAGE_KEYS.map((k, i) => (stageCounts[i] ? <span key={k[0]} style={{ flex: stageCounts[i] + ' 1 0', background: k[2] }}></span> : null))}
                {shown.length ? null : <span style={{ flex: '1 1 0', background: 'var(--m-inset)' }}></span>}
              </div>
              <div className="m-summary-cols">
                {STAGE_KEYS.map((k, i) => (
                  <div key={k[0]}>
                    <span className="m-summary-fig">{stageCounts[i]}</span>
                    <span className="m-summary-key"><span className="m-dot" style={{ background: k[2] }}></span>{k[1]}</span>
                  </div>
                ))}
              </div>
            </div>

            {narrowed && !shown.length ? <EmptyState title="No projects found" text="Nothing matches this search and these filters. Clear one to see more." /> : groups.map((x) => {
              const open = isOpen(x);
              return (
                <section key={x.g.id} className="m-stage" aria-label={x.g.title}>
                  <button type="button" className="m-stage-btn" aria-expanded={open} onClick={() => toggle(x)}>
                    <Icon d={open ? ICON.chevDown : ICON.chevRight} />
                    <span className="m-stage-dot" style={{ background: x.g.color, boxShadow: open ? '0 0 0 4px color-mix(in srgb, ' + x.g.color + ' 25%, transparent)' : undefined }}></span>
                    <span className="m-stage-name">{x.g.title}</span>
                    <span className="m-count" data-tone={open ? 'page' : undefined}>{x.cards.length}</span>
                  </button>
                  {open ? (x.cards.length
                    ? x.cards.map((c) => <ProjectCard key={c.key} c={c} />)
                    : <EmptyState title={'Nothing in ' + x.g.title} text={narrowed ? 'No projects match the search and filters here.' : x.g.emptyText} />) : null}
                </section>
              );
            })}
          </>
        )}
      </MobileShell>

      {sheet === 'view' ? (
        <Sheet title="View" dark={V.dark} onClose={close} foot={<button type="button" className="m-btn m-btn-fill m-btn-lg" onClick={close}>Show projects</button>}>
          {V.showPerson ? (
            <div className="m-sheet-group">
              <span className="m-label">Person</span>
              <Select label="Person" value={String(Math.max(0, V.personItems.findIndex((p) => p.on)))} onChange={(i) => V.personItems[Number(i)].pick()}>
                {V.personItems.map((p, i) => <option key={i} value={i}>{p.label + (p.meta === '' ? '' : ' · ' + p.meta)}</option>)}
              </Select>
            </div>
          ) : null}
          <div className="m-sheet-group">
            <span className="m-label">Group by</span>
            <Select label="Group by" value={(V.vp.group.options.find((o) => o.on) || {}).id || 'stage'} onChange={(id) => { const o = V.vp.group.options.find((x) => x.id === id); if (o) o.pick(); }}
              options={V.vp.group.options.map((o) => ({ value: o.id, label: o.label }))} />
          </div>
          {V.unreadFilter.show ? (
            <div className="m-row" style={{ padding: 0 }}>
              <div className="m-row-main"><span className="m-row-title">Unread only</span><span className="m-row-sub">Projects with comments you have not seen</span></div>
              <Switch label="Unread only" checked={V.unreadFilter.pressed === 'true'} onChange={V.unreadFilter.toggle} />
            </div>
          ) : null}
          {(V.archiveItems || []).map((a, i) => (
            <div key={i} className="m-row" style={{ padding: 0 }}>
              <div className="m-row-main"><span className="m-row-title m-wrap">{a.label}</span></div>
              <Switch label={a.label} checked={a.on} onChange={a.pick} />
            </div>
          ))}
        </Sheet>
      ) : null}

      {sheet === 'more' ? (
        <Sheet title="More" dark={V.dark} onClose={close}>
          <div className="m-sheet-rows">
            {queueRows.length ? <SheetRow icon={ICON.send} label="Buffer draft queue" meta={String(queueRows.length)} chevron onClick={() => set({ mSheet: 'buffer' })} /> : null}
            {V.showTodos ? <SheetRow icon={ICON.list} label="To-Dos" meta={V.pendingCount ? String(V.pendingCount) : ''} chevron onClick={() => set({ mSheet: 'todos' })} /> : null}
            {V.showActivity ? <SheetRow icon={ICON.activity} label="Activity" meta={V.activityCount ? String(V.activityCount) : ''} chevron onClick={() => { set({ mSheet: '' }); V.viewAllActivity(); }} /> : null}
            <SheetRow icon={ICON.collapse} label="Collapse all groups" onClick={() => setAll(true)} />
            <SheetRow icon={ICON.expand} label="Expand all groups" onClick={() => setAll(false)} />
          </div>
        </Sheet>
      ) : null}

      {sheet === 'todos' ? (
        <Sheet title="To-Dos" dark={V.dark} onClose={close}>
          <p className="m-row-sub">{V.pendingText}</p>
          <div>
            {(V.tasks || []).map((t, i) => (
              <div key={i} className="m-task">
                <button type="button" aria-pressed={t.pressed === 'true'} aria-label={t.aria} onClick={t.toggle}>
                  <span className="m-task-box">{t.pressed === 'true' ? <Icon d={ICON.check} size={14} sw={2.6} /> : null}</span>
                </button>
                <span className="m-task-text">{t.text}</span>
                <Pill>{t.pr}</Pill>
              </div>
            ))}
            {(V.tasks || []).length ? null : <EmptyState title="All tasks done" text="Add one below." />}
          </div>
          <label className="m-field">
            <span className="m-vh">Add a task</span>
            <input className="m-input" type="text" autoComplete="off" enterKeyHint="done" placeholder="Add a task and press Enter" value={V.newTask ?? ''} onChange={V.onNewTask} onKeyDown={V.addTask} />
          </label>
        </Sheet>
      ) : null}

      {sheet === 'buffer' ? (
        <Sheet title="Buffer draft queue" dark={V.dark} full onClose={close}>
          <BufferDraftQueue queue={V.bufferQueue} />
        </Sheet>
      ) : null}
    </>
  );
}
