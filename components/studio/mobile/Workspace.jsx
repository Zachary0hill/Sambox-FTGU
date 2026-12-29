'use client';
// Phone Workspace Settings screen (handoff § Screen by screen > Workspace, screenshots/Workspace*.png).
// The section picker is the desktop tab list (s.wsTab) and every control writes through the desktop model
// (V.adm.ws, V.adm.wl in lib/studio/vals-admin.js). Save is the desktop "Save changes" action. Templates open the
// desktop template dialog. Client codes, AI usage and Operations readiness are the desktop panels themselves.
import { MobileShell, Select, Segmented, Switch, Pill, SectionLabel, EmptyState, Icon, ICON } from './ui';
import AiUsage from '../AiUsage';
import OperationsPanel from '../OperationsPanel';
import './admin-b.css';

const GEAR = 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.9 1.2V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-2.9-1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0-1.2-2.9H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.2-2.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 2.9-1.2V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 2.9 1.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0 1.2 2.9h.1a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z';
const ev = (value) => ({ target: { value } });
const pickOf = (list) => (list.find((o) => o.on) || list[0] || {}).value;

function Field({ label, help, children }) {
  return (
    <li className="m-field m-ws-field">
      <span className="m-field-label" aria-hidden="true">{label}</span>
      {children}
      {help ? <span className="m-field-help">{help}</span> : null}
    </li>
  );
}

export default function Workspace({ V }) {
  const { s, set, D, A } = V.m;
  const a = V.adm;
  if (!a.isWorkspace) {
    return <MobileShell V={V} back title="Workspace" sub="Workspace settings"><EmptyState page icon={GEAR} title="Super Admins only" text="Workspace settings are managed by Super Admins." /></MobileShell>;
  }
  const ws = a.ws;
  const tabs = a.wsTabs || [];
  const tab = String(Math.max(0, tabs.findIndex((t) => t.current === 'page')));

  // Edit due: typed here, saved with Save. The desktop stepper (Workload) saves the same setting and moves the same dates.
  const step = a.wl.steppers[0];
  const savedDays = Number((D.settings || {}).edit_days ?? 10);
  const daysText = s.mWsEditDays == null ? String(savedDays) : String(s.mWsEditDays);
  const daysN = /^\d{1,2}$/.test(daysText) ? Number(daysText) : NaN;
  const daysOk = daysN >= 1 && daysN <= 30;
  const daysDirty = daysOk && daysN !== savedDays;
  const canSave = !!s.wsDirty || daysDirty;
  const save = () => {
    if (daysDirty) A.setDeadlineDays('edit', savedDays, daysN).then(() => set({ mWsEditDays: null }));
    if (s.wsDirty && V.ap.hasPrimary && V.ap.primary !== 'New template') V.ap.primaryPick();
  };
  const week = (ws.weeks || []).map((w) => ({ id: w.label, label: w.label }));
  const weekOn = ((ws.weeks || []).find((w) => w.on === 'true') || {}).label;

  return (
    <MobileShell V={V} back title="Workspace" sub="Workspace settings"
      actions={<button type="button" className="m-btn m-btn-fill" disabled={!canSave} onClick={save}><Icon d={ICON.check} size={16} sw={2.2} />Save</button>}
      toolbar={<Select label="Section" value={tab} onChange={(v) => tabs[Number(v)].pick()} options={tabs.map((t, i) => ({ value: String(i), label: t.label }))} />}>
      {a.wsGeneral ? (
        <>
          <section className="m-section" aria-labelledby="m-ws-gen">
            <SectionLabel><span id="m-ws-gen">General</span></SectionLabel>
            <ul className="m-listcard m-plain">
              <li className="m-ws-field">
                <label className="m-field">
                  <span className="m-field-label">Workspace name</span>
                  <input className="m-input" type="text" autoComplete="organization" value={ws.name} onChange={ws.onName} />
                </label>
              </li>
              <Field label="Time zone">
                <Select label="Time zone" value={pickOf(ws.tzs)} onChange={(v) => ws.onTz(ev(v))} options={ws.tzs} />
              </Field>
              <li className="m-ws-field">
                <label className="m-field">
                  <span className="m-field-label">Edit due</span>
                  <span className="m-ws-days">
                    <span aria-hidden="true">Film +</span>
                    <input className="m-input" type="text" inputMode="numeric" maxLength={2} aria-label="Edit due, days after the film date" aria-invalid={!daysOk}
                      value={daysText} onChange={(e) => set({ mWsEditDays: e.target.value.replace(/\D/g, '') })} />
                    <span aria-hidden="true">{daysN === 1 ? 'day' : 'days'}</span>
                  </span>
                  <span className="m-field-help">{daysOk ? step.hint : 'Enter a number from 1 to 30.'}</span>
                </label>
              </li>
              <Field label="Default board view">
                <Select label="Default board view" value={pickOf(ws.views)} onChange={(v) => ws.onView(ev(v))} options={ws.views} />
              </Field>
              <Field label="Week starts on">
                <Segmented mode="group" label="Week starts on" options={week} value={weekOn} onChange={(id) => ws.weeks.find((w) => w.label === id).pick()} />
              </Field>
            </ul>
          </section>
          <section className="m-section" aria-labelledby="m-ws-rules">
            <SectionLabel><span id="m-ws-rules">Workflow rules</span></SectionLabel>
            <ul className="m-listcard m-plain">
              {a.wl.rules.map((r) => (
                <li key={r.label} className="m-row">
                  <span className="m-row-main"><span className="m-row-title m-wrap">{r.label}</span><span className="m-row-sub m-wrap">{r.desc}</span></span>
                  <Switch checked={r.on === true || r.on === 'true'} label={r.label} onChange={r.toggle} />
                </li>
              ))}
            </ul>
          </section>
        </>
      ) : null}

      {a.wsStatuses ? (
        <section className="m-section" aria-labelledby="m-ws-st">
          <SectionLabel><span id="m-ws-st">Project statuses</span></SectionLabel>
          <p className="m-note">The pipeline order projects move through. Each status belongs to one stage.</p>
          <ol className="m-listcard m-plain">
            {ws.statuses.map((st) => (
              <li key={st.n} className="m-row">
                <span className="m-ws-n" aria-hidden="true">{st.n}</span>
                <span className="m-row-main">
                  <span><Pill tone={st.tone}>{st.label}</Pill></span>
                  <span className="m-row-sub m-wrap">{st.stage} · {st.used}</span>
                </span>
                {st.canRemove ? <button type="button" className="m-iconbtn" data-line="" aria-label={st.aria} onClick={st.remove}><Icon d={ICON.x} /></button> : null}
              </li>
            ))}
          </ol>
          <form className="m-card m-ws-stack" onSubmit={(e) => { e.preventDefault(); ws.addStatus(); }}>
            <label className="m-field">
              <span className="m-field-label">New status</span>
              <input className="m-input" type="text" value={ws.newStatus} onChange={ws.onNewStatus} placeholder="Status name" />
            </label>
            <div className="m-field">
              <span className="m-field-label" aria-hidden="true">Stage</span>
              <Select label="Stage for the new status" value={pickOf(ws.stages)} onChange={(v) => ws.onNewStage(ev(v))} options={ws.stages} />
            </div>
            <button type="submit" className="m-btn m-btn-ink">Add status</button>
          </form>
        </section>
      ) : null}

      {a.wsFields ? (
        <section className="m-section" aria-labelledby="m-ws-cf">
          <SectionLabel><span id="m-ws-cf">Custom fields</span></SectionLabel>
          <p className="m-note">Extra columns on the board. Turn one off the board to keep its values without showing it, and pick which user types can see each one.</p>
          {ws.fields.length ? (
            <ul className="m-ws-cards m-plain">
              {ws.fields.map((f) => (
                <li key={f.label} className="m-card">
                  <div className="m-ws-head">
                    <div><h3 className="m-ws-h3">{f.label}</h3><p className="m-ws-sub">{f.type}</p></div>
                    <button type="button" className="m-iconbtn" data-line="" aria-label={f.aria} onClick={f.remove}><Icon d={ICON.x} /></button>
                  </div>
                  <div className="m-ws-switch"><span aria-hidden="true">On the board</span><Switch checked={f.board.on === 'true'} label={f.board.aria} onChange={f.board.toggle} /></div>
                  <div className="m-toggles" role="group" aria-label={'Who can see ' + f.label}>
                    {f.roles.map((r) => <button key={r.label} type="button" className="m-toggle" aria-pressed={r.pressed} aria-label={r.aria} onClick={r.pick}>{r.label}</button>)}
                  </div>
                </li>
              ))}
            </ul>
          ) : <EmptyState title="No custom fields" text="Add the first one below." />}
          <form className="m-card m-ws-stack" onSubmit={(e) => { e.preventDefault(); ws.addField(); }}>
            <label className="m-field">
              <span className="m-field-label">New field</span>
              <input className="m-input" type="text" value={ws.newField} onChange={ws.onNewField} placeholder="Field name" />
            </label>
            <div className="m-field">
              <span className="m-field-label" aria-hidden="true">Type</span>
              <Select label="Type for the new field" value={pickOf(ws.ftypes)} onChange={(v) => ws.onNewFType(ev(v))} options={ws.ftypes} />
            </div>
            <button type="submit" className="m-btn m-btn-ink">Add field</button>
          </form>
        </section>
      ) : null}

      {a.wsTemplates ? (
        <section className="m-section" aria-labelledby="m-ws-tp">
          <SectionLabel><span id="m-ws-tp">Project templates</span></SectionLabel>
          {(ws.templates || []).length ? (
            <ul className="m-ws-cards m-plain">
              {ws.templates.map((tp, i) => (
                <li key={i} className="m-card">
                  <div><Pill>{tp.type}</Pill></div>
                  <h3 className="m-ws-h3">{tp.name}</h3>
                  <dl className="m-ws-facts">{(tp.facts || []).map((tf) => <div key={tf.label}><dt>{tf.label}</dt><dd>{tf.value}</dd></div>)}</dl>
                  <div className="m-ws-actions"><button type="button" className="m-btn m-btn-line" aria-label={tp.editAria} onClick={tp.edit}>Edit template</button></div>
                </li>
              ))}
            </ul>
          ) : <EmptyState title="No templates yet" text="A template fills in a new project's type, dates and checklist." />}
          {V.ap.hasPrimary && V.ap.primary === 'New template'
            ? <button type="button" className="m-btn m-btn-ink" onClick={V.ap.primaryPick}><Icon d={ICON.plus} sw={2.2} />New template</button>
            : <p className="m-note">Save your changes to add a template.</p>}
        </section>
      ) : null}

      {a.wsClients ? <div className="m-ws-embed">{V.clientRegistry}</div> : null}
      {a.wsAi ? <div className="m-ws-embed"><AiUsage /></div> : null}

      {a.wsInteg ? (
        <>
          <section className="m-section" aria-labelledby="m-ws-in">
            <SectionLabel><span id="m-ws-in">Integrations</span></SectionLabel>
            <p className="m-note">{ws.integNote}</p>
            <button type="button" className="m-btn m-btn-line" onClick={ws.goAuto}>Use them in Automations</button>
          </section>
          <div className="m-ws-embed"><OperationsPanel /></div>
          {(ws.integGroups || []).map((g) => (
            <section key={g.id} className="m-section" aria-labelledby={'m-ws-ig-' + g.id}>
              <SectionLabel><span id={'m-ws-ig-' + g.id}>{g.title}</span></SectionLabel>
              <p className="m-note">{g.desc}</p>
              <ul className="m-listcard m-plain">
                {g.cards.map((ic) => (
                  <li key={ic.id}>
                    <button type="button" className="m-ws-ig" aria-expanded={!!ic.open} aria-controls={ic.open ? 'm-ws-ig-panel-' + ic.id : undefined} onClick={ic.toggle}>
                      <span className="m-ws-dot" data-on={ic.canDisconnect ? '' : undefined} aria-hidden="true"></span>
                      <span className="m-row-main"><span className="m-row-title m-wrap">{ic.name}</span><span className="m-row-sub m-wrap">{ic.tileNote}</span></span>
                      <Icon d={ic.open ? ICON.chevDown : ICON.chevRight} />
                    </button>
                    {ic.open ? (
                      <div id={'m-ws-ig-panel-' + ic.id} role="region" aria-label={ic.name + ' connection settings'} className="m-ws-stack m-ws-field">
                        <p className="m-ws-sub">{ic.keyNote}</p>
                        <p className="m-ws-sub">{ic.desc}</p>
                        {ic.setupNote ? <p className="m-ws-sub">{ic.setupNote}</p> : null}
                        {ic.redirectUri ? <p className="m-ws-sub">Redirect address: <code style={{ userSelect: 'all', overflowWrap: 'anywhere' }}>{ic.redirectUri}</code></p> : null}
                        {ic.hasErr ? <div className="m-alert" role="alert"><span>{ic.err}</span></div> : null}
                        {ic.isAi ? <div><button type="button" className="m-toggle" aria-pressed={ic.aiOn} onClick={ic.aiPick}>{ic.aiLabel}</button></div> : null}
                        <form className="m-ws-stack" onSubmit={(e) => { e.preventDefault(); ic.save(); }}>
                          {ic.fields.map((fl) => (
                            <div key={fl.id} className="m-field">
                              <label className="m-field-label" htmlFor={'m-' + fl.id}>{fl.label}</label>
                              {fl.isSelect ? (
                                <span className="m-select">
                                  <select id={'m-' + fl.id} disabled={ic.disabled} value={fl.value} onChange={fl.onInput}>
                                    {fl.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                                  </select>
                                  <span className="m-select-chev"><Icon d={ICON.chevDown} /></span>
                                </span>
                              ) : <input id={'m-' + fl.id} className="m-input" disabled={ic.disabled} type={fl.type} value={fl.value} onChange={fl.onInput} placeholder={fl.placeholder} autoComplete={fl.auto} autoCapitalize="none" spellCheck={false} />}
                              {fl.hasHelp ? <span className="m-field-help">{fl.help}</span> : null}
                            </div>
                          ))}
                          <div className="m-ws-actions">
                            <button type="submit" className="m-btn m-btn-fill" disabled={ic.disabled} aria-label={ic.saveAria}>{ic.saveLabel}</button>
                            {ic.canSync ? <button type="button" className="m-btn m-btn-line" disabled={ic.disabled} aria-label={ic.syncAria} onClick={ic.sync}>{ic.syncLabel}</button> : null}
                            {ic.canDisconnect ? <button type="button" className="m-btn m-btn-danger" disabled={ic.disabled} aria-label={ic.disconnectAria} onClick={ic.disconnect}>Disconnect</button> : null}
                          </div>
                        </form>
                        <div className="m-ws-actions">
                          <a className="m-btn m-btn-line" href={ic.keyUrl} target="_blank" rel="noreferrer">{ic.credentialLabel}</a>
                          <a className="m-btn m-btn-line" href={ic.docs} target="_blank" rel="noreferrer">API docs</a>
                        </div>
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </>
      ) : null}
    </MobileShell>
  );
}
