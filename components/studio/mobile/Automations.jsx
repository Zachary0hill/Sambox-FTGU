'use client';
// Phone Automations screen (handoff § Screen by screen > Automations, screenshots/Automations*.png).
// Reads what the desktop hub reads (components/studio/workflow/Hub.jsx: D.automations, D.automationRuns,
// D.integrations) and saves through the same actions. New flow, a workflow, a run, an approval and a connector all
// open the desktop's own full-screen layers (s.flowOpen, s.autoRun, s.autoAppr, s.autoConn).
import { useMemo } from 'react';
import { relTime } from '@/lib/studio/model';
import { providerById } from '@/lib/integrations/registry';
import { BUILDER_MODELS, builderModelLabel } from '@/lib/automations/builder-models';
import { RUN_STATUS, HUB, TEMPLATES } from '@/lib/workflow/copy';
import { workflowOf, graphFromTemplate, reasonOf } from '@/lib/workflow/graph';
import { workflowConnections } from '@/lib/workflow/authoring';
import { runState } from '@/lib/workflow/runs';
import { approvalsOf, span } from '@/lib/workflow/approvals';
import RunnerHealth from '../workflow/RunnerHealth';
import { MobileShell, Select, Switch, Pill, SectionLabel, StatTile, EmptyState, LoadMore, Icon, ICON } from './ui';
import './admin-b.css';

const TABS = ['workflows', 'templates', 'runs', 'approvals', 'connectors', 'settings'];
const RUN_FILTERS = [['all', 'All results'], ['passed', 'Passed'], ['failed', 'Failed'], ['test', 'Tests']];
const RUN_TONE = { passed: 'success', failed: 'danger', retry: 'warning', waiting: 'warning', running: 'info' };
const BOLT = 'M13 2 3 14h9l-1 8 10-12h-9l1-8z';
const WARN = 'M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0zM12 9v4M12 17h.01';
const PAGE = 40;
const DAY = 86400000;
const plural = (n, one) => n + ' ' + one + (n === 1 ? '' : 's');
const dayOf = (iso) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

const ResultPill = ({ r }) => (r.is_test ? <Pill>Test</Pill> : <Pill tone={RUN_TONE[runState(r)]}>{RUN_STATUS[runState(r)]}</Pill>);

function Alert({ tone, text, action, onAction }) {
  return (
    <div className="m-alert m-au-alert" data-tone={tone} role={tone ? 'status' : 'alert'}>
      <Icon d={WARN} />
      <span>{text}</span>
      {action ? <button type="button" className="m-btn" onClick={onAction}>{action}</button> : null}
    </div>
  );
}

export default function Automations({ V }) {
  const { s, set, D, A, me } = V.m;
  const now = useMemo(() => new Date(), [D.automations, D.automationRuns]); // eslint-disable-line react-hooks/exhaustive-deps
  const connected = useMemo(() => workflowConnections(D), [D]);
  const flows = useMemo(() => (D.automations || []).map((a) => ({ ...workflowOf(a, connected), raw: a })), [D.automations, connected]);

  // Same gate as the desktop hub (Studio.jsx builds it for Super Admins only).
  if (!V.adm.isAuto || me.uiRole !== 'admin') {
    return <MobileShell V={V} back title="Automations" sub="Automation management"><EmptyState page icon={BOLT} title="Super Admins only" text="Automations are managed by Super Admins." /></MobileShell>;
  }

  const tab = TABS.includes(s.autoTab) ? s.autoTab : 'workflows';
  const autoSet = (D.settings || {}).automation || {};
  const allRuns = D.automationRuns || [];
  const realRuns = allRuns.filter((r) => !r.is_test);
  const count = (st) => flows.filter((w) => w.status === st).length;
  const week = realRuns.filter((r) => now - new Date(r.created_at) < 7 * DAY);
  const weekPassed = week.filter((r) => r.status === 'done').length;
  const failedDay = realRuns.filter((r) => r.status === 'failed' && now - new Date(r.created_at) < DAY).length;
  const nameOf = Object.fromEntries((D.automations || []).map((a) => [a.id, a.name]));
  const lastRun = {};
  allRuns.forEach((r) => { const cur = lastRun[r.automation_id]; if (!cur || new Date(r.created_at) > new Date(cur.created_at)) lastRun[r.automation_id] = r; });

  // Connectors, and the one app the most live or draft workflows wait on (the desktop hub's alert).
  const conns = (D.integrations || []).map((g) => ({
    key: g.provider, name: g.name, managed: !!providerById(g.provider),
    state: g.status === 'connected' ? (g.last_error ? 'error' : 'connected') : 'not_connected',
    usedBy: flows.filter((w) => w.needs.includes(g.provider)),
  }));
  const blocked = conns.filter((c) => c.state !== 'connected' && c.usedBy.some((w) => w.status !== 'off')).sort((x, y) => y.usedBy.length - x.usedBy.length)[0];
  const appr = approvalsOf(D);

  const open = (id) => { const row = (D.automations || []).find((a) => a.id === id); set({ flowOpen: row && row.revision_applied_at ? row.revision_source_id : id }); };
  // Same rules as the desktop switch: a workflow that is not ready, has no passing test since its last edit, or
  // sends outside the team goes to the builder's Review and turn on instead.
  const toggle = async (w) => {
    const on = w.status === 'live';
    if (!on && (w.raw.revision_source_id || w.fixes.length || !(w.lastTest && w.lastTest.ok) || w.sendsOut)) { set({ flowOpen: w.id, flowReview: true }); return; }
    const ok = await A.updateAutomation(w.raw, { enabled: !on, is_draft: false, updated_at: new Date().toISOString() }, (on ? 'turned off' : 'turned on') + ' the automation');
    if (ok) A.toast(w.name + (on ? ' is off' : ' is live'));
  };
  const addFromTemplate = async (tp) => {
    if (s.mAutoBusy) return;
    set({ mAutoBusy: tp.id });
    const row = await A.saveFlow(null, graphFromTemplate(tp), { name: tp.name, category: tp.category });
    set(row ? { mAutoBusy: '', flowOpen: row.id } : { mAutoBusy: '' });
  };
  const decide = async (a, decision) => {
    if (s.mAutoBusy) return;
    set({ mAutoBusy: a.id });
    const ok = await A.decideApproval(a, decision);
    set({ mAutoBusy: '' });
    if (ok) A.toast(decision === 'approve' ? 'Approved. ' + a.workflow + ' continues.' : 'Rejected. The run stopped.');
  };

  const metaOf = (w) => (w.raw.revision_applied_at ? 'Revision applied to the live workflow'
    : !w.runs ? (w.mapKind === 'process' ? 'Process map, never runs' : 'Idea sketch, never runs')
      : w.status === 'draft' ? reasonOf(w.fixes)
        : w.status === 'off' ? (w.updatedAt ? 'Off since ' + dayOf(w.updatedAt) : 'Turned off') : 'Has not run yet');
  const triggerOf = (w) => { const t = w.steps[0]; return w.trigger.value && t.chip && t.chip !== t.title ? t.title + ' · ' + t.chip : t.title; };

  const rf = RUN_FILTERS.some((f) => f[0] === s.runSt) ? s.runSt : 'all';
  const runIn = (r, k) => (k === 'all' ? true : k === 'test' ? !!r.is_test : !r.is_test && runState(r) === k);
  const runs = allRuns.filter((r) => runIn(r, rf));
  const runLimit = s.mAutoN || PAGE;

  return (
    <MobileShell V={V} back title="Automations" sub="Automation management"
      actions={<button type="button" className="m-btn m-btn-fill" onClick={V.ap.primaryPick}><Icon d={ICON.plus} sw={2.2} />New flow</button>}
      toolbar={<>
        <Select label="Section" value={tab} onChange={(v) => set({ autoTab: v, mAutoN: PAGE })} options={TABS.map((k) => ({ value: k, label: HUB.tabs[k] }))} />
        {tab === 'runs' ? (
          <Select label="Run result" value={rf} onChange={(v) => set({ runSt: v, mAutoN: PAGE })}
            options={RUN_FILTERS.map((f) => ({ value: f[0], label: f[1] + ' · ' + allRuns.filter((r) => runIn(r, f[0])).length }))} />
        ) : null}
      </>}>
      {failedDay ? <Alert text={failedDay + (failedDay === 1 ? ' run' : ' runs') + ' failed in the last 24 hours'} action="Review" onAction={() => set({ autoTab: 'runs', runSt: 'failed', mAutoN: PAGE })} /> : null}
      {blocked ? <Alert text={blocked.name + ' is not connected. ' + blocked.usedBy.length + (blocked.usedBy.length === 1 ? ' workflow uses it.' : ' workflows use it.')} action="Connect" onAction={() => set({ autoConn: blocked.key })} /> : null}
      {autoSet.paused ? <Alert tone="warning" text={HUB.paused} action="Resume all" onAction={() => A.updateSettings({ automation: { ...autoSet, paused: false } }, 'resumed', 'all automations')} /> : null}

      <section className="m-statgrid" aria-label="Summary">
        <StatTile label="Active flows" figure={count('live')} caption={count('off') + ' off' + (count('draft') ? ' · ' + plural(count('draft'), 'draft') : '')} />
        <StatTile label="Runs, 7 days" figure={week.length} caption={week.length ? Math.round((weekPassed / week.length) * 100) + '% passed' : 'No runs yet'} />
      </section>

      {tab === 'workflows' ? (
        <section className="m-section" aria-labelledby="m-au-wf">
          <SectionLabel><span id="m-au-wf">Workflows</span></SectionLabel>
          {flows.length ? (
            <ul className="m-listcard m-plain">
              {flows.map((w) => {
                const r = lastRun[w.id];
                return (
                  <li key={w.id} className="m-au-row">
                    <div className="m-au-top">
                      <span className="m-icon-chip m-au-bolt" aria-hidden="true"><Icon d={BOLT} /></span>
                      <button type="button" className="m-au-open" aria-label={'Open ' + w.name} onClick={() => open(w.id)}>
                        <span className="m-au-h3">{w.name}</span>
                        <span className="m-au-sub">{triggerOf(w)}</span>
                      </button>
                      {!w.runs || w.raw.revision_applied_at ? null : w.status === 'draft'
                        ? <button type="button" className="m-btn m-btn-line" aria-label={HUB.setUp + ' ' + w.name} onClick={() => open(w.id)}>{HUB.setUp}</button>
                        : <Switch checked={w.status === 'live'} label={'Turn ' + w.name + ' on or off'} onChange={() => toggle(w)} />}
                    </div>
                    <div className="m-au-foot">
                      {w.status === 'draft' ? <Pill tone="warning">Draft</Pill> : null}
                      {r ? <><ResultPill r={r} /><span>Last run {relTime(r.created_at, now)}</span></> : <span>{metaOf(w)}</span>}
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : <EmptyState title="No workflows yet" text="Start from a template, or build one with New flow." />}
          <button type="button" className="m-btn m-btn-line" onClick={() => set({ flowOpen: 'agent' })}>Build with Automations Agent</button>
        </section>
      ) : null}

      {tab === 'templates' ? (
        <section className="m-section" aria-labelledby="m-au-tp">
          <SectionLabel><span id="m-au-tp">Templates</span></SectionLabel>
          <p className="m-note">{HUB.templatesSub}</p>
          <ul className="m-au-cards m-plain">
            {TEMPLATES.map((tp) => (
              <li key={tp.id} className="m-card">
                <h3 className="m-au-h3">{tp.name}</h3>
                <p className="m-au-sub">{tp.desc}</p>
                <p className="m-au-sub">Needs {tp.needs.join(', ')}</p>
                <div className="m-au-actions">
                  <button type="button" className="m-btn m-btn-fill" disabled={s.mAutoBusy === tp.id} aria-label={'Use the ' + tp.name + ' template'} onClick={() => addFromTemplate(tp)}>{s.mAutoBusy === tp.id ? 'Adding…' : HUB.use}</button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {tab === 'runs' ? (
        <section className="m-section" aria-labelledby="m-au-rn">
          <SectionLabel><span id="m-au-rn">Run history</span></SectionLabel>
          {runs.length ? (
            <ul className="m-listcard m-plain">
              {runs.slice(0, runLimit).map((r) => {
                const st = runState(r), out = r.output || {};
                const note = (out.project && out.project.title) || (out.idea && out.idea.title) || (st === 'failed' ? r.error : '') || out.trigger || '';
                const name = nameOf[r.automation_id] || 'Deleted workflow';
                return (
                  <li key={r.id} className="m-au-run">
                    <button type="button" className="m-au-open" aria-label={'View run of ' + name} onClick={() => set({ autoRun: r.id })}>
                      <span className="m-au-h3">{name}</span>
                      {note ? <span className={'m-au-sub' + (st === 'failed' && !out.project ? ' m-au-err' : '')}>{note}</span> : null}
                      <span className="m-au-meta"><ResultPill r={r} /><span>{relTime(r.created_at, now)}</span></span>
                    </button>
                    {r.status === 'failed' && !r.is_test ? <button type="button" className="m-btn m-btn-line" aria-label={'Retry run of ' + name} onClick={() => A.retryRun(r)}>Retry</button> : null}
                  </li>
                );
              })}
            </ul>
          ) : <EmptyState title="No runs" text={rf === 'all' ? HUB.noRuns : 'No runs match this result.'} />}
          {runs.length > runLimit ? <LoadMore onClick={() => set({ mAutoN: runLimit + PAGE })}>Show more runs</LoadMore> : null}
        </section>
      ) : null}

      {tab === 'approvals' ? (
        <section className="m-section" aria-labelledby="m-au-ap">
          <SectionLabel><span id="m-au-ap">{'Approvals' + (appr.length ? ' · ' + appr.length : '')}</span></SectionLabel>
          {appr.length ? (
            <ul className="m-au-cards m-plain">
              {appr.map((a) => (
                <li key={[a.id, a.stepId, a.waitingSince].join('/')} className="m-card">
                  <div className="m-au-meta"><Pill tone="warning">Waiting on you</Pill><span>{a.workflow} · {span(now - new Date(a.waitingSince))} ago</span></div>
                  <h3 className="m-au-h3">{a.title}</h3>
                  <p className="m-au-quote">{(a.draft && a.draft.body) || a.reason}</p>
                  <div className="m-au-actions">
                    <button type="button" className="m-btn m-btn-fill" disabled={s.mAutoBusy === a.id} onClick={() => decide(a, 'approve')}>{a.draft ? 'Approve and send' : 'Approve'}</button>
                    <button type="button" className="m-btn m-btn-line" onClick={() => set({ autoAppr: a.id })}>Review and edit</button>
                    <button type="button" className="m-btn m-btn-danger" disabled={s.mAutoBusy === a.id} onClick={() => decide(a, 'reject')}>Reject</button>
                  </div>
                </li>
              ))}
            </ul>
          ) : <EmptyState title="Nothing waiting" text="Approvals show here when a workflow pauses for sign off." />}
        </section>
      ) : null}

      {tab === 'connectors' ? (
        <section className="m-section" aria-labelledby="m-au-cn">
          <SectionLabel><span id="m-au-cn">Connectors</span></SectionLabel>
          <p className="m-note">{HUB.connectorsNote}</p>
          <ul className="m-listcard m-plain">
            {conns.map((c) => {
              const label = c.state === 'connected' ? 'Connected' : c.state === 'error' ? 'Needs attention' : 'Not connected';
              return (
                <li key={c.key} className="m-row">
                  <span className="m-row-main">
                    <span className="m-row-title m-wrap">{c.name}</span>
                    <span className="m-row-sub m-wrap">{label} · {c.usedBy.length ? 'Used by ' + plural(c.usedBy.length, 'workflow') : 'Not in use'}</span>
                  </span>
                  {c.managed
                    ? <button type="button" className={'m-btn ' + (c.state === 'connected' ? 'm-btn-line' : 'm-btn-fill')} aria-label={(c.state === 'connected' ? 'Manage ' : c.state === 'error' ? 'Reconnect ' : 'Connect ') + c.name} onClick={() => set({ autoConn: c.key })}>{c.state === 'connected' ? 'Manage' : c.state === 'error' ? 'Reconnect' : 'Connect'}</button>
                    : <span className="m-au-na">Coming soon</span>}
                </li>
              );
            })}
          </ul>
          <button type="button" className="m-btn m-btn-line" onClick={() => set({ autoConn: true })}>{HUB.manageConnectors}</button>
        </section>
      ) : null}

      {tab === 'settings' ? (
        <>
          <section className="m-section" aria-labelledby="m-au-st">
            <SectionLabel><span id="m-au-st">Run settings</span></SectionLabel>
            <div className="m-card m-au-health"><RunnerHealth /></div>
            <ul className="m-listcard m-plain">
              {(V.adm.runSettings || []).map((rs) => (
                <li key={rs.label} className="m-row">
                  <span className="m-row-main"><span className="m-row-title m-wrap">{rs.label}</span><span className="m-row-sub m-wrap">{rs.desc}</span></span>
                  <Switch checked={rs.on === 'true'} label={rs.label} onChange={rs.toggle} />
                </li>
              ))}
              <li className="m-field m-au-field">
                <span className="m-field-label" aria-hidden="true">Run history</span>
                <Select label="Run history" value={((V.adm.retOpts || []).find((o) => o.on) || {}).value || '90'} onChange={(v) => V.adm.onRet({ target: { value: v } })} options={V.adm.retOpts} />
                <span className="m-field-help">How long run logs are kept</span>
              </li>
              <li className="m-field m-au-field">
                <span className="m-field-label" aria-hidden="true">Automations Agent model</span>
                <Select label="Automations Agent model" value={autoSet.builderModel || ''} onChange={(v) => A.updateSettings({ automation: { ...autoSet, builderModel: v } }, 'updated the Automations Agent model')}>
                  <option value="">Automatic · Prefer Claude Opus 5.5</option>
                  {BUILDER_MODELS.map((m) => <option key={m.model} value={m.model} disabled={!connected[m.provider]}>{builderModelLabel(m)}{connected[m.provider] ? '' : ' · Connect first'}</option>)}
                </Select>
                <span className="m-field-help">When the preferred model is unavailable, the agent tries the other available models, including Gemini Flash-Lite.</span>
              </li>
            </ul>
          </section>
          <section className="m-section" aria-labelledby="m-au-nt">
            <SectionLabel><span id="m-au-nt">Notifications</span></SectionLabel>
            <ul className="m-au-cards m-plain">
              {(V.adm.notif || []).map((nt) => (
                <li key={nt.label} className="m-card">
                  <h3 className="m-au-h3">{nt.label}</h3>
                  <div className="m-toggles" role="group" aria-label={nt.label}>
                    {nt.cells.map((nc, i) => (nc.na
                      ? <span key={i} className="m-au-na">{V.adm.ntHead[i].label}: not available</span>
                      : <button key={i} type="button" className="m-toggle" aria-pressed={!!nc.on} aria-label={nc.aria} onClick={nc.pick}>{V.adm.ntHead[i].label}</button>))}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        </>
      ) : null}
    </MobileShell>
  );
}
