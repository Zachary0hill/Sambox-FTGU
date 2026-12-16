'use client';
// Phone Workload screen (handoff § Screen by screen > Workload, screenshots/Workload*.png).
// Tiles, Needs attention, Team capacity, Assignments and the assign options are the desktop Workload page's own
// (V.adm.wl, lib/studio/vals-admin.js; desktop body: components/studio/Workload.jsx). The Person select is the desktop
// person filter (s.wlPerson); the Stage select is phone-only (s.mWorkloadStage). The desktop assign picker is an inline
// panel, so here its options show in a sheet.
import { css } from '@/lib/studio/css';
import { MobileShell, Select, Pill, Avatar, SectionLabel, StatTile, EmptyState, LoadMore, Sheet, SheetRow, Icon, ICON } from './ui';
import './admin-a.css';

const P = {
  people: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8',
  clock: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 6v6l4 2',
  shield: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z'
};
// The four tiles the design draws, with the figure color it gives each one.
const TILES = [['all', ''], ['late', 'var(--m-danger)'], ['unassigned', 'var(--amber-ink)'], ['sponsor', 'var(--violet-ink)']];
const STAGE_COLOR = { 'In Production': '#F08A5D', 'Post Production': '#E0567F', Publishing: '#A66BD6' };
const ATT = {
  late: { tone: 'red', icon: P.clock, pill: 'Late', pillTone: 'danger' },
  today: { tone: 'amber', icon: P.clock, pill: 'Due today', pillTone: 'warning' },
  unassigned: { tone: 'amber', icon: P.people, pill: 'Unassigned', pillTone: 'warning' },
  sponsor: { tone: 'violet', icon: P.shield, pill: 'Pending', pillTone: 'violet' }
};
const ATT_SHOWN = 5;
const ROWS_SHOWN = 6;

// The model gives due dates as labels ("Dec 4"), so the next due item is found from the day of the year.
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const CUM = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
const dayOfYear = (t) => { const m = MON.indexOf(String(t).slice(0, 3)); const d = parseInt(String(t).slice(4), 10); return m < 0 || !d ? null : CUM[m] + d; };
const daysFrom = (t, today) => {
  const a = dayOfYear(t);
  if (a === null || today === null) return null;
  const n = a - today;
  return n > 183 ? n - 365 : n < -183 ? n + 365 : n;
};
function nextDue(r, today) {
  const list = [];
  const add = (text, what, who) => { const n = daysFrom(text, today); if (n !== null) list.push({ n, what, who, date: text }); };
  if (r.editText !== 'Done') add(r.editText, 'Edit', 'editor');
  if (r.thumbText !== 'Done') add(r.thumbText, 'Thumbnail', 'designer');
  add(r.pubText, 'Publish', '');
  list.sort((a, b) => a.n - b.n);
  const d = list[0];
  if (!d) return { text: 'No dates set', late: false, who: '' };
  return { text: d.n < 0 ? d.what + ' was due ' + d.date : d.what === 'Publish' ? 'Goes live ' + d.date : d.what + ' due ' + d.date, late: d.n < 0, who: d.who };
}

const pubOf = (t) => (/^Pub /.test(t) ? 'publishes ' + String(t).slice(4) : String(t).replace(/^./, (c) => c.toLowerCase()));
const kindOf = (a) => (a.picker ? 'unassigned' : a.reason === 'Sponsor pending' ? 'sponsor' : /today/i.test(a.reason) ? 'today' : 'late');
const reasonOf = (a, kind) => {
  if (kind === 'late') return String(a.due).replace(' due ', ' was due ');
  if (kind === 'today') return a.reason;
  if (kind === 'unassigned') return a.reason + ' assigned';
  const who = String(a.meta).split(' · ').slice(1).join(', ');
  return 'Sponsor approval pending' + (who ? ', ' + who : '');
};
const projectOf = (a) => String(a.key).split(':')[1];

const Face = ({ style, text, size }) => <span className="m-avatar" aria-hidden="true" style={{ ...css(style), width: size, height: size, fontSize: size >= 36 ? 13 : 12 }}>{text}</span>;

export default function Workload({ V }) {
  const { s, set } = V.m;
  if (!V.adm.isPM) {
    return <MobileShell V={V} back title="Workload"><EmptyState page icon={ICON.folder} title="Not available" text="Only a Super Admin can open Workload." /></MobileShell>;
  }
  const wl = V.adm.wl;
  const today = dayOfYear(String(V.ap.date).split(', ')[1]);
  const stageOf = Object.fromEntries((wl.flow || []).map((f) => [f.label, f.stage]));
  const stages = (wl.stages || []).map((x) => x.label);
  const stage = stages.includes(s.mWorkloadStage) ? s.mWorkloadStage : '';
  const person = (wl.team.find((p) => p.pressed) || {}).id || '';

  const rows = wl.rows.filter((r) => !stage || stageOf[r.status] === stage);
  // The toolbar narrows the whole page: attention items follow the projects the two selects leave in Assignments.
  const narrowed = !!stage || !!person;
  const keep = narrowed ? new Set(rows.map((r) => r.id)) : null;
  const att = keep ? wl.attItems.filter((a) => keep.has(projectOf(a))) : wl.attItems;
  const attAll = !!s.mWorkloadAtt;
  const rowsAll = !!s.mWorkloadAll;
  const tiles = TILES.map((t) => ({ k: wl.kpis.find((x) => x.id === t[0]), color: t[1] })).filter((t) => t.k);
  // Filters set on the desktop page (tile focus, status, search, only issues) have no control here, so they show as chips.
  const roleTab = (wl.roleTabs || []).find((t) => t.selected && t.id !== 'all');
  const allRoles = (wl.roleTabs || []).find((t) => t.id === 'all');
  const chips = (wl.filterChips || []).filter((c) => !/^Person: /.test(c.label))
    .concat(roleTab && allRoles ? [{ label: 'Team: ' + roleTab.label, aria: 'Show the whole team', clear: allRoles.pick }] : []);

  const sheet = String(s.mSheet || '');
  const close = () => set({ mSheet: '', wlPicker: '' });
  const assign = (key) => () => set({ wlPicker: key, mSheet: 'wl:assign' });
  const picker = ((wl.attItems.find((a) => a.picker && a.picker.open) || wl.rows.find((r) => r.picker) || {}).picker) || null;
  const unassigned = wl.attItems.filter((a) => a.picker);
  const sp = sheet.startsWith('wl:sp:') ? wl.attItems.find((a) => 'wl:sp:' + a.key === sheet) : null;
  const spRow = sp ? wl.rows.find((r) => r.id === projectOf(sp)) : null;
  const tap = (a, kind) => (kind === 'unassigned' ? assign(a.key) : kind === 'sponsor' ? () => set({ mSheet: 'wl:sp:' + a.key }) : a.act);

  return (
    <>
      <MobileShell V={V} back title="Workload" sub={V.ap.date}
        actions={<button type="button" className="m-btn m-btn-fill" aria-label={V.ap.primary || 'Assign open work'} aria-haspopup="dialog" onClick={() => set({ wlPicker: '', mSheet: 'wl:assign' })}><Icon d={P.people} size={16} sw={2.2} />Assign</button>}
        toolbar={
          <div className="m-tb-row">
            <Select label="Person" value={person} onChange={(v) => set({ wlPerson: v, wlHl: '', mWorkloadAll: false, mWorkloadAtt: false })}>
              <option value="">Everyone</option>
              {wl.team.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </Select>
            <Select label="Stage" value={stage} onChange={(v) => set({ mWorkloadStage: v, mWorkloadAll: false, mWorkloadAtt: false })}>
              <option value="">All stages</option>
              {stages.map((n) => <option key={n} value={n}>{n}</option>)}
            </Select>
          </div>
        }>
        <div role="status" className={wl.hasLast ? 'm-wl-undo' : 'm-vh'}>
          {wl.hasLast ? (
            <>
              <span>{wl.lastText}</span>
              <button type="button" onClick={wl.undo}>Undo</button>
              <button type="button" aria-label="Dismiss" onClick={wl.dismiss}><Icon d={ICON.x} size={16} /></button>
            </>
          ) : null}
        </div>

        <section aria-label="Summary" className="m-statgrid">
          {tiles.map(({ k, color }) => <StatTile key={k.id} label={k.label} figure={k.value} caption={k.sub} color={color && Number(k.value) > 0 ? color : undefined} />)}
        </section>

        {chips.length ? (
          <div className="m-wl-chips" role="group" aria-label="Filters set on the desktop page">
            {chips.map((c) => <button key={c.label} type="button" className="m-btn m-btn-line" aria-label={c.aria + ': ' + c.label} onClick={c.clear}>{c.label}<Icon d={ICON.x} size={14} /></button>)}
          </div>
        ) : null}

        <section className="m-section" aria-labelledby="m-wl-h-att">
          <SectionLabel action={att.length > ATT_SHOWN ? <button type="button" aria-expanded={attAll ? 'true' : 'false'} onClick={() => set({ mWorkloadAtt: !attAll })}>{attAll ? 'Show less' : 'See all'}</button> : null}>
            <span id="m-wl-h-att">{'Needs attention · ' + att.length}</span>
          </SectionLabel>
          {att.length ? (
            <ul className="m-listcard m-plain">
              {att.slice(0, attAll ? att.length : ATT_SHOWN).map((a) => {
                const kind = kindOf(a);
                const k = ATT[kind];
                return (
                  <li key={a.key}>
                    <button type="button" className="m-wl-att" aria-haspopup={kind === 'late' || kind === 'today' ? undefined : 'dialog'} onClick={tap(a, kind)}>
                      <span className="m-wl-chip" data-tone={k.tone} aria-hidden="true"><Icon d={k.icon} /></span>
                      <span className="m-wl-main">
                        <span className="m-wl-title">{a.title}</span>
                        <span className="m-wl-sub">{reasonOf(a, kind)}</span>
                      </span>
                      <Pill tone={k.pillTone}>{k.pill}</Pill>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : <EmptyState title="All clear" text="Nothing in this filter needs you right now." />}
        </section>

        <section className="m-section" aria-labelledby="m-wl-h-team">
          <SectionLabel><span id="m-wl-h-team">Team capacity</span></SectionLabel>
          {wl.team.length ? (
            <ul className="m-listcard m-plain">
              {wl.team.map((p) => {
                const [n, cap] = String(p.loadText).split('/').map(Number);
                const full = n >= cap;
                return (
                  <li key={p.id} className="m-wl-cap">
                    <Face style={p.avStyle} text={p.initial} size={36} />
                    <span className="m-wl-cap-main">
                      <span className="m-wl-cap-top"><span>{p.name}</span><span>{n + ' of ' + cap}{full ? <span className="m-vh">, at capacity</span> : null}</span></span>
                      <span className="m-bar m-wl-bar" data-over={full ? '' : undefined} aria-hidden="true"><span style={{ width: Math.min(100, Math.round((n / (cap || 1)) * 100)) + '%' }}></span></span>
                    </span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <>
              <EmptyState title={wl.teamEmpty ? 'No editors or designers yet.' : 'Nobody in this role yet.'} />
              <button type="button" className="m-btn m-btn-line m-center" onClick={wl.goUsers}>Add people in Users</button>
            </>
          )}
        </section>

        <section className="m-section" aria-labelledby="m-wl-h-asg">
          <SectionLabel><span id="m-wl-h-asg">Assignments</span></SectionLabel>
          {rows.length ? (
            <ul className="m-listcard m-plain">
              {rows.slice(0, rowsAll ? rows.length : ROWS_SHOWN).map((r) => {
                const due = nextDue(r, today);
                const role = due.who || 'editor';
                const who = due.who === 'designer' ? r.designer : due.who === 'editor' ? r.editor : r.editor || r.designer;
                return (
                  <li key={r.id} className="m-wl-asg">
                    <button type="button" className="m-wl-open" aria-haspopup="dialog" onClick={r.open}>
                      <span className="m-wl-rule" aria-hidden="true" style={{ background: STAGE_COLOR[stageOf[r.status]] }}></span>
                      <span className="m-wl-main">
                        <span className="m-wl-title">{r.title}</span>
                        <span className="m-wl-sub" data-late={due.late ? '' : undefined}>{(stageOf[r.status] || r.status) + ' · ' + due.text}</span>
                      </span>
                    </button>
                    {who
                      ? <span className="m-wl-who"><Face style={who.av} text={who.initial} size={28} /><span className="m-vh">{who.name}</span></span>
                      : <button type="button" className="m-wl-who" aria-label={'Assign ' + role + ' to ' + r.title} aria-haspopup="dialog" onClick={assign('tbl:' + r.id + ':' + role)}><Avatar empty size={28} /></button>}
                  </li>
                );
              })}
            </ul>
          ) : <EmptyState title={wl.noProjects ? 'No open projects' : 'No projects match'} text={wl.noProjects ? 'New projects show here once they are on the board.' : 'Clear a filter to see more of the board.'} />}
        </section>
        {!rowsAll && rows.length > ROWS_SHOWN ? <LoadMore onClick={() => set({ mWorkloadAll: true })}>Show all assignments</LoadMore> : null}
      </MobileShell>

      {sheet === 'wl:assign' ? (
        <Sheet title="Assign" dark={V.dark} onClose={close}>
          {picker ? (
            <>
              <p className="m-note">{picker.label}</p>
              {picker.empty ? (
                <>
                  <EmptyState title="Nobody to assign" text={picker.emptyText} />
                  <button type="button" className="m-btn m-btn-line m-center" onClick={() => { close(); wl.goUsers(); }}>Open Users</button>
                </>
              ) : (
                <ul className="m-plain m-wl-opts">
                  {picker.options.map((o) => (
                    <li key={o.name}>
                      <button type="button" className="m-wl-opt" aria-label={o.aria} onClick={() => { o.pick(); set({ mSheet: '' }); }}>
                        <Face style={o.avStyle} text={o.initial} size={36} />
                        <span className="m-wl-main">
                          <span className="m-row-title">{o.name}</span>
                          <span className="m-row-sub">{o.load + (o.full ? ' · at capacity' : '')}</span>
                        </span>
                        <span className="m-bar" aria-hidden="true"><span style={css(o.fillStyle)}></span></span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {unassigned.length ? <button type="button" className="m-btn m-btn-line" onClick={picker.close}>Back to open work</button> : null}
            </>
          ) : unassigned.length ? (
            <ul className="m-plain m-wl-opts">
              {unassigned.map((a) => (
                <li key={a.key}>
                  <button type="button" className="m-wl-opt" aria-label={a.actAria} onClick={() => set({ wlPicker: a.key })}>
                    <span className="m-wl-chip" data-tone="amber" aria-hidden="true"><Icon d={P.people} /></span>
                    <span className="m-wl-main">
                      <span className="m-wl-title">{a.title}</span>
                      <span className="m-wl-sub">{reasonOf(a, 'unassigned') + ' · ' + pubOf(a.due)}</span>
                    </span>
                    <Icon d={ICON.chevRight} style={{ flex: 'none', color: 'var(--m-chev)' }} />
                  </button>
                </li>
              ))}
            </ul>
          ) : <EmptyState title="Nothing to assign" text="No open project in this view is waiting for an editor or designer." />}
        </Sheet>
      ) : null}

      {sp ? (
        <Sheet title={sp.title} dark={V.dark} onClose={close}>
          <p className="m-note">{reasonOf(sp, 'sponsor') + ' · ' + sp.due}</p>
          <div className="m-sheet-rows">
            {spRow ? <SheetRow icon={ICON.folder} label="Open project" chevron onClick={() => { close(); spRow.open(); }} /> : null}
            <button type="button" className="m-sheet-row" disabled={sp.disabled} onClick={sp.act}>
              <Icon d={ICON.send} size={20} /><span>{sp.actLabel === 'Sending…' ? sp.actLabel : sp.actAria}</span>
            </button>
          </div>
        </Sheet>
      ) : null}
    </>
  );
}
