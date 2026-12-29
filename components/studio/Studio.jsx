'use client';
// The board talks to an imperative data layer (Supabase client, realtime, optimistic writes). Actions read the
// latest data and member through refs at event time, which the React Compiler lint rules cannot see.
/* eslint-disable react-hooks/refs */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import StudioView from './StudioView';
import { startActivityTracking } from '@/lib/activity-tracking';
import UploadStatus from './UploadStatus';
import DevNotes, { openDevNotes } from './DevNotes';
import ClientRegistry from './ClientRegistry';
import NotificationBanners from './NotificationBanners';

const DEV_NOTE_ROLES = ['admin', 'manager', 'editor', 'designer'];
import MemberWelcome, { welcomeKind } from './MemberWelcome';
import { FlowLayer, flowGuard } from './FlowBuilder';
import WorkflowHub from './workflow/Hub';
import RunDetail from './workflow/RunDetail';
import ApprovalDetail from './workflow/ApprovalDetail';
import Connectors, { ConnectorsReturn } from './workflow/Connectors';
import { supabaseBrowser } from '@/lib/supabase/client';
import { useActivityHistory } from '@/lib/studio/activity-history';
import { readAll } from '@/lib/studio/paging';
import { loadContext, loadWorkspace, workspaceSection, updatedProjectRow, loadPortalDetail } from '@/lib/studio/load';
import { makeActions } from '@/lib/studio/actions';
import { computeVals } from '@/lib/studio/vals';
import { UI_ROLE, first } from '@/lib/studio/model';
import { css } from '@/lib/studio/css';
import { NAV_PATH } from '@/lib/studio/nav-paths';
import { DRIVE_RESULTS, driveResultFrom } from '@/lib/integrations/drive-connect';
import { usePhone } from './mobile/usePhone';

const PATH_NAV = Object.fromEntries(Object.entries(NAV_PATH).map(([k, v]) => [v, k]));
const ACCT_KEY = 'ftgu.account';

export function navFromPath(path) {
  const p = path.replace(/\/+$/, '');
  // Pages under Automations (/admin/automations/runs/<run id>) belong to it.
  return PATH_NAV[p] || (p.startsWith(NAV_PATH.auto + '/') ? 'auto' : 'projects');
}
// The Automations sub page a path names: a run's detail, an approval, or Connectors (with ?app=<provider>).
const autoSub = (path) => {
  const m = /^\/admin\/automations\/(runs|approvals|connectors)(?:\/([^/]+))?/.exec(path || '');
  const id = m && m[2] ? decodeURIComponent(m[2]) : '';
  const app = m && m[1] === 'connectors' && typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('app') || '' : '';
  return { autoRun: m && m[1] === 'runs' ? id : '', autoAppr: m && m[1] === 'approvals' ? id : '', autoConn: m && m[1] === 'connectors' ? app || true : '' };
};
const autoPath = (s) => (s.nav !== 'auto' || s.flowOpen ? '' : s.autoRun ? '/runs/' + encodeURIComponent(s.autoRun) : s.autoAppr ? '/approvals/' + encodeURIComponent(s.autoAppr) : s.autoConn ? '/connectors' : '');
const autoQuery = (s) => (s.autoConn && s.autoConn !== true && !s.autoRun && !s.autoAppr ? '?app=' + encodeURIComponent(s.autoConn) : '');

const hubFromUrl = () => { const q = new URLSearchParams(window.location.search); return { autoTab: q.get('tab') || 'workflows', autoSt: q.get('status') || 'all' }; };
const hubQuery = (s) => { const q = new URLSearchParams(); if (s.autoTab && s.autoTab !== 'workflows') q.set('tab', s.autoTab); if (s.autoSt && s.autoSt !== 'all' && (s.autoTab || 'workflows') === 'workflows') q.set('status', s.autoSt); const t = q.toString(); return t ? '?' + t : ''; };
// The builder keeps its open dialog in the URL (?panel=settings&step=…, components/studio/FlowBuilder.jsx); keep it
// when this effect rewrites the URL for the same flow, so a reload reopens the dialog.
const builderPanel = (flowId) => {
  const q = new URLSearchParams(window.location.search);
  if (q.get('flow') !== flowId || !q.get('panel')) return '';
  return '&panel=' + encodeURIComponent(q.get('panel')) + (q.get('step') ? '&step=' + encodeURIComponent(q.get('step')) : '');
};
// Connect Google Drive returns to /admin/workspace?integration=drive&result=…: reopen its card with the outcome.
const driveReturn = (role) => {
  const result = typeof window === 'undefined' || role !== 'super_admin' ? null : driveResultFrom(window.location.search);
  return result ? { wsTab: 'integ', integExpanded: 'drive', integFocus: 'drive', ...(DRIVE_RESULTS[result] ? { integErrors: { drive: DRIVE_RESULTS[result] } } : {}) } : {};
};
const readAcct = () => { try { return window.localStorage.getItem(ACCT_KEY) || ''; } catch { return ''; } };
const initialUi = (c, data, path, project) => {
  const prefs = (c.profile && c.profile.prefs) || {};
  const settings = data.settings || {};
  let projectDrafts={};
  try { projectDrafts=JSON.parse(sessionStorage.getItem('santos-drafts:'+c.user_id)||'{}'); } catch { /* storage unavailable */ }
  return {
    projectDrafts, ...(projectDrafts[project] || {}),
    role: UI_ROLE[c.role], nav: navFromPath(path || '/'), openJob: project || '', ideaOpen: new URLSearchParams(window.location.search).get('idea') || '', dTab: project && new URLSearchParams(window.location.search).get('tab') === 'comments' ? 'comments' : 'overview',
    panel: prefs.panel === undefined ? true : !!prefs.panel, theme: prefs.theme || settings.default_theme || 'light',
    density: prefs.density || 'Comfortable', view: prefs.view || settings.default_view || 'table',
    person: 'All', ftype: {}, fchannel: {}, fstatus: {}, sort: 'default', hidden: {}, groupBy: 'stage', closed: {},
    q: '', menu: '', todos: false, added: {}, modal: '', mq: '', newColName: '',
    // The flow builder stays open across a reload (/admin/automations?flow=<id>).
    flowOpen: (typeof window === 'undefined' ? '' : new URLSearchParams(window.location.search).get('flow')) || '',
    // The Automations hub keeps its tab and status filter in the URL (/admin/automations?tab=runs&status=live).
    ...(typeof window === 'undefined' ? {} : hubFromUrl()), ...autoSub(path || '/'), ...driveReturn(c.role),
  };
};
const writeAcct = (id) => { try { window.localStorage.setItem(ACCT_KEY, id); } catch { /* storage off */ } };

export default function Studio({ initialPath, initialProject }) {
  const sb = supabaseBrowser();
  const [ctx, setCtx] = useState(null);
  const [D, setDState] = useState(null);
  const [error, setError] = useState('');
  // Two-step sign in: the session is aal1 but the person has a verified authenticator, so ask for a code first.
  const [mfa, setMfa] = useState(null);
  const [s, setS] = useState(null);
  // The getting started guide, reopened from Settings.
  const [guide, setGuide] = useState(false);
  const dRef = useRef(null);
  const meRef = useRef(null);
  const loading = useRef(false);
  const again = useRef(false);
  const subscription = useRef(null);
  const navNow = s?.flowOpen ? 'auto' : s?.nav || navFromPath(initialPath || '/');
  // The phone Menu is a list of links: it reads nothing of its own, so it keeps whichever section is already loaded.
  const section = navNow === 'menu' && D?.loadedSection ? D.loadedSection : workspaceSection(navNow);
  const sectionRef = useRef(section);
  sectionRef.current = section;

  const setD = useCallback((fn) => setDState((prev) => { const next = typeof fn === 'function' ? fn(prev) : fn; dRef.current = next; return next; }), []);
  const set = useCallback((o) => setS(prev => {
    const patch = typeof o === 'function' ? o(prev) : o;
    if (prev && Object.hasOwn(patch,'openJob') && patch.openJob !== prev.openJob) {
      const drafts = { ...(prev.projectDrafts || {}) };
      if (prev.openJob) drafts[prev.openJob] = { draft: prev.draft || '', dFiles: prev.dFiles || [], dBrief: prev.dBrief || null };
      return { ...prev, ...patch, draft: '', dFiles: [], dBrief: null, ...(drafts[patch.openJob] || {}), projectDrafts: drafts };
    }
    return { ...prev, ...patch };
  }), []);

  const toastTimer = useRef(null);
  // An action ({ label, run, ms }) adds a button, such as Undo, and keeps the toast up for ms (default 10 seconds).
  const toast = useCallback((msg, action) => {
    set({ toast: msg, toastAction: action || null });
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => set({ toast: '', toastAction: null }), action ? (action.ms || 10000) : 4200);
  }, [set]);

  const reload = useCallback(async () => {
    if (loading.current) { again.current = true; return; }
    loading.current = true;
    try {
      const aal = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
      if (aal.data && aal.data.nextLevel === 'aal2' && aal.data.currentLevel !== 'aal2') {
        setMfa((m) => m || { code: '', err: '', busy: false });
        return;
      }
      setMfa(null);
      const c = await loadContext(sb);
      if (!c) { setError('no-access'); return; }
      // Keep the same object when nothing changed: the realtime channel and other effects key on ctx, and a new
      // object on every reload re-subscribed, which reloaded again (4-5 full loads per page visit).
      const key = c.workspace_id + '/' + c.user_id;
      if (subscription.current?.key !== key) {
        let ready;
        const promise = new Promise(resolve => { ready = resolve; });
        subscription.current = { key, ready, promise, snapshotStarted: false };
      }
      setCtx((prev) => (prev && JSON.stringify(prev) === JSON.stringify(c) ? prev : c));
      const channel = subscription.current;
      // Static workspace settings can load during the handshake. Mutable board reads start after subscription.
      const ready = channel.snapshotStarted ? Promise.resolve() :
        Promise.race([channel.promise, new Promise(resolve => setTimeout(resolve, 1200))]).then(() => { channel.snapshotStarted = true; });
      const requested = sectionRef.current;
      const data = await loadWorkspace(sb, c, readAcct(), requested, ready);
      if (requested !== sectionRef.current) { again.current = true; return; }
      data.loadedSection = requested;
      data.refreshedAt = new Date().toISOString();
      setD((prev) => ({ ...data, portalDetail: prev ? prev.portalDetail : {}, projectActivity: prev ? prev.projectActivity || {} : {} }));
      setS((prev) => prev || initialUi(c, data, initialPath, initialProject));
      setError('');
    } catch (err) {
      setError(err.message || String(err));
    } finally {
      loading.current = false;
      if (again.current) { again.current = false; reload(); }
    }
  }, [sb, setD, initialPath, initialProject]);

  const reloadPortal = useCallback(async (projectId) => {
    const d = dRef.current;
    if (!d || !d.account) return;
    try {
      const detail = await loadPortalDetail(sb, projectId, d.account.id);
      setD((prev) => ({ ...prev, portalDetail: { ...prev.portalDetail, [projectId]: detail } }));
    } catch (err) { toast(err.message); }
  }, [sb, setD, toast]);

  const switchAccount = useCallback((id) => { writeAcct(id); set({ openJob: '' }); reload(); }, [reload, set]);

  useEffect(() => { reload(); }, [reload, section]);
  useEffect(() => {
    if (!ctx?.user_id || !ctx?.workspace_id || mfa || error) return;
    return startActivityTracking(() => sb.rpc('record_dashboard_activity', { p_workspace_id: ctx.workspace_id }));
  }, [sb, ctx?.user_id, ctx?.workspace_id, mfa, error]);


  // Connector cards open the matching credential form, including cards below the fold.
  useEffect(() => {
    if (s?.nav !== 'workspace' || s?.wsTab !== 'integ' || !s?.integFocus) return;
    const card = document.getElementById('ig-card-' + s.integFocus);
    if (card) { card.scrollIntoView({ block: 'center' }); card.focus({ preventScroll: true }); }
  }, [s?.nav, s?.wsTab, s?.integFocus]);

  // Keep the URL in step with the page and the open project.
  useEffect(() => {
    if (!s) return;
    const path = (NAV_PATH[s.nav] || '/projects') + autoPath(s);
    const url = path + (s.openJob ? '?project=' + encodeURIComponent(s.openJob) : s.nav === 'ideas' && s.ideaOpen ? '?idea=' + encodeURIComponent(s.ideaOpen) : s.nav === 'auto' && s.flowOpen && s.flowOpen !== 'new' ? '?flow=' + encodeURIComponent(s.flowOpen) + builderPanel(s.flowOpen) : s.nav === 'auto' && autoPath(s) ? autoQuery(s) : s.nav === 'auto' ? hubQuery(s) : '');
    if (window.location.pathname + window.location.search === url) return;
    // Opening or closing the flow builder replaces the entry, so Back leaves the page instead of toggling the builder.
    const flowOnly = window.location.pathname === path && !s.openJob && !new URLSearchParams(window.location.search).get('project');
    window.history[flowOnly ? 'replaceState' : 'pushState']({ nav: s.nav, openJob: s.openJob }, '', url);
  }, [s && s.nav, s && s.openJob, s && s.flowOpen, s && s.ideaOpen, s && s.autoTab, s && s.autoSt, s && s.autoRun, s && s.autoAppr, s && s.autoConn]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const onPop = () => {
      // Unsaved flow builder changes: stay put and ask first (components/studio/FlowBuilder.jsx).
      if (flowGuard.dirty && flowGuard.ask) { window.history.pushState(null, '', flowGuard.url); flowGuard.ask(); return; }
      const p = new URLSearchParams(window.location.search).get('project') || '';
      set({ nav: navFromPath(window.location.pathname), openJob: p, flowOpen: new URLSearchParams(window.location.search).get('flow') || '', ideaOpen: new URLSearchParams(window.location.search).get('idea') || '', ...(navFromPath(window.location.pathname) === 'auto' ? { ...hubFromUrl(), ...autoSub(window.location.pathname) } : {}) });
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [set]);

  useEffect(() => {
    if (!s || !ctx) return;
    const drafts={...(s.projectDrafts || {})};
    if(s.openJob)drafts[s.openJob]={draft:s.draft||'',dBrief:s.dBrief||null};
    const safe=Object.fromEntries(Object.entries(drafts).map(([job,d])=>[job,{draft:d.draft||'',dBrief:d.dBrief||null}]));
    try { sessionStorage.setItem('santos-drafts:'+ctx.user_id,JSON.stringify(safe)); } catch { /* storage unavailable */ }
  }, [s?.draft,s?.dBrief,s?.openJob,s?.projectDrafts,ctx]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const dirty=s?.draft?.trim() || s?.dFiles?.length || s?.dBrief || s?.ideaScript?.dirty;
    if(!dirty)return;
    const leave=e=>{e.preventDefault();e.returnValue='';};
    window.addEventListener('beforeunload',leave);return()=>window.removeEventListener('beforeunload',leave);
  },[s?.draft,s?.dFiles,s?.dBrief,s?.ideaScript?.dirty]);

  // Sponsor and client drawers fetch comments and files through the portal RPCs.
  const openId = s && D && s.openJob ? (D.rows.find((r) => r.job === s.openJob) || {}).id : null;
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- async fetch; state updates after the response
    if (openId && ctx && UI_ROLE[ctx.role] === 'sponsor') reloadPortal(openId);
  }, [openId, ctx, reloadPortal]);

  useEffect(() => {
    if (!openId || !ctx || UI_ROLE[ctx.role] === 'sponsor') return;
    let live = true;
    readAll(() => sb.from('activity_log').select('*').eq('project_id', openId).order('created_at', { ascending: false }).order('id')).then(result => {
      if (!live) return;
      if (result.error) { toast('Project history could not load. Close and reopen to retry.'); return; }
      setD(d => ({ ...d, projectActivity: { ...d.projectActivity, [openId]: result.data } }));
    });
    return () => { live = false; };
  }, [openId, ctx, sb, setD, toast]);

  // Realtime: RLS applies per subscriber, so each person only hears about rows they can read. Keyed on the workspace
  // and user, not the ctx object, so a reload that changes the profile does not re-subscribe (and reload again).
  const rtWs = ctx ? ctx.workspace_id : '';
  const rtUser = ctx ? ctx.user_id : '';
  useEffect(() => {
    if (!rtWs) return;
    let t = null;
    const bump = () => { clearTimeout(t); t = setTimeout(() => reload(), 350); };
    const channel = subscription.current;
    const ch = sb.channel('board-' + rtWs);
    ['projects', 'project_edits', 'project_thumbnails', 'sponsorships', 'comments', 'project_assets', 'distribution_tasks', 'inbox_items', 'research_runs',
      'ideas', 'ideas_rules', 'idea_board_columns', 'idea_comments', 'project_checklist', 'project_last_edit', 'automation_runs', 'project_publish', 'buffer_publications', 'content_entries'].forEach((table) =>
      ch.on('postgres_changes', { event: '*', schema: 'public', table }, event => {
        const data = dRef.current;
        if (sectionRef.current === 'projects' && data?.loadedSection === 'projects' && !data.account && !loading.current) {
          const rec = event.new;
          const id = table === 'projects' ? rec?.id : rec?.project_id;
          const row = id && data.rows.find(r => r.id === id);
          if (table === 'projects' && event.eventType === 'UPDATE' && updatedProjectRow(data, row, rec)) {
            setD(d => ({ ...d, rows: d.rows.map(r => r.id === id ? updatedProjectRow(d, r, rec) || r : r) }));
            return;
          }
          if (table === 'project_last_edit' && row && rec?.edited_at) {
            setD(d => ({ ...d, rows: d.rows.map(r => r.id === id ? { ...r, lastEditedAt: rec.edited_at,
              lastEditedById: rec.user_id, lastEditedBy: d.people[rec.user_id]?.name || '' } : r) }));
            return;
          }
        }
        if (table === 'content_entries' && sectionRef.current !== 'reporting') return;
        if (table === 'automation_runs' && !['auto','ideas'].includes(sectionRef.current)) return;
        bump();
      }));
    ch.on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'activity_log', filter: 'workspace_id=eq.' + rtWs }, ({ new: entry }) => {
      if (sectionRef.current !== 'projects' || loading.current) { bump(); return; }
      setD(d => d ? { ...d, activity: [entry, ...d.activity.filter(x => x.id !== entry.id)].slice(0,40),
        projectActivity: entry.project_id && d.projectActivity?.[entry.project_id] ? { ...d.projectActivity,
          [entry.project_id]: [entry, ...d.projectActivity[entry.project_id].filter(x => x.id !== entry.id)] } : d.projectActivity } : d);
    });
    ch.on('postgres_changes', { event: '*', schema: 'public', table: 'invite_deliveries', filter: 'workspace_id=eq.' + rtWs }, bump);
    ch.on('postgres_changes', { event: '*', schema: 'public', table: 'notifications', filter: 'user_id=eq.' + rtUser }, bump);
    // If the realtime connection drops, poll every 45 seconds while the tab is visible, and catch up when the tab
    // comes back or the network returns.
    let live = false;
    ch.subscribe((status) => {
      const was = live;
      live = status === 'SUBSCRIBED';
      if (live && !was) {
        channel.ready();
        if (channel.snapshotStarted) bump();
      }
    });
    const poll = setInterval(() => { if (!live && document.visibilityState === 'visible') reload(); }, 45000);
    const wake = () => { if (document.visibilityState === 'visible') bump(); };
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('online', wake);
    return () => {
      clearTimeout(t); clearInterval(poll); sb.removeChannel(ch);
      document.removeEventListener('visibilitychange', wake); window.removeEventListener('online', wake);
    };
  }, [rtWs, rtUser, sb, reload, setD]);

  // While a research run is going, check on it every 20 seconds. GET /api/research also marks runs that died with their
  // server process as failed, so an interrupted run never looks stuck, and progress shows even if realtime drops.
  const rsActive = !!(D && ctx && UI_ROLE[ctx.role] === 'admin' && (D.researchRuns || []).some((r) => r.status === 'queued' || r.status === 'running'));
  useEffect(() => {
    if (!rsActive) return;
    const t = setInterval(() => { fetch('/api/research', { cache: 'no-store' }).catch(() => {}).finally(() => reload()); }, 20000);
    return () => clearInterval(t);
  }, [rsActive, reload]);

  // New notifications while the board is open (Settings > My notifications). Notifications from before this visit stay
  // silent. Pop-up banners: an in-app banner for each one, unless the Inbox list is already on screen. Desktop push: a
  // system notification when the browser allowed it and quiet hours are not on; with banners on it is kept for when the
  // tab is in the background, so the same notification does not show twice.
  const pushSeen = useRef(null);
  useEffect(() => {
    if (!D || !ctx) return;
    const list = D.notifications || [];
    if (!pushSeen.current) { pushSeen.current = new Set(list.map((n) => n.id)); return; }
    const fresh = list.filter((n) => !pushSeen.current.has(n.id) && !n.read_at);
    list.forEach((n) => pushSeen.current.add(n.id));
    const myN = ((meRef.current && meRef.current.prefs) || {}).myN || {};
    const h = new Date().getHours();
    if (!fresh.length) return;
    const banner = myN.banner !== false;
    if (banner) setS((p) => (!p || (p.nav === 'alerts' && (p.naTab || 'notif') === 'notif') ? p : { ...p, banners: fresh.map((n) => n.id).concat(p.banners || []).slice(0, 20) }));
    if (banner && document.visibilityState === 'visible' && document.hasFocus()) return;
    if (!myN.push || (myN.quiet && (h >= 19 || h < 8)) || typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    fresh.slice(0, 3).forEach((n) => {
      try {
        const note = new Notification([n.actor_label, n.text].filter(Boolean).join(' '), { body: n.target_label + (n.quote ? '\n' + n.quote : ''), tag: n.id, icon: '/icon.png' });
        const row = n.project_id ? (D.rows || []).find((r) => r.id === n.project_id) : null;
        note.onclick = () => { window.focus(); set({ nav: row ? 'projects' : 'alerts', openJob: row ? row.job : '' }); note.close(); };
      } catch { /* some browsers only allow notifications from a service worker */ }
    });
  }, [D, ctx, set]);

  // Page shortcuts (Ideas & Research: Esc, Cmd/Ctrl+Enter, Cmd/Ctrl+S). The handler comes from the latest render and
  // returns true when it used the key. Capture phase. N is never claimed here: it belongs to the Dev Notes dock.
  // Phone layout below 768px (components/studio/mobile). The Menu screen (/menu) only exists there; on a wider
  // screen that section falls back to the Projects board.
  const phone = usePhone();
  const hotkey = useRef(null);
  useEffect(() => {
    const onKey = (e) => { if (hotkey.current && hotkey.current(e)) e.stopPropagation(); };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  useEffect(() => {
    if (s && s.theme) document.body.dataset.theme = s.theme;
  }, [s && s.theme]); // eslint-disable-line react-hooks/exhaustive-deps

  const me = useMemo(() => {
    if (!ctx) return null;
    const p = ctx.profile || {};
    const m = {
      id: ctx.user_id, name: first(p.full_name) || (p.email || '').split('@')[0], fullName: p.full_name || '', email: p.email || '',
      dbRole: ctx.role, uiRole: UI_ROLE[ctx.role], isOwner: !!ctx.is_owner, prefs: p.prefs || {},
      perms: new Set((ctx.perms || []).map((x) => x[0] + ':' + x[1])), accounts: ctx.accounts || [], views: ctx.views || null,
    };
    return m;
  }, [ctx]);
  useEffect(() => { meRef.current = me; }, [me]);

  const A = useMemo(() => makeActions({
    sb, getD: () => dRef.current, setD, getMe: () => meRef.current, toast, reload, reloadPortal, switchAccount,
  }), [sb, setD, toast, reload, reloadPortal, switchAccount]);

  // Once per visit: send emails still waiting and queue tomorrow's deadline reminders.
  const mailed = useRef(false);
  useEffect(() => {
    if (ctx && !mailed.current) { mailed.current = true; A.sendEmails(); }
  }, [ctx, A]);

  // Opening a project marks its comments seen right away, so closing the tab counts too. The thread's "New since your
  // last visit" line keeps the time from before this visit (s.dSeen).
  useEffect(() => {
    if (!openId || !ctx || UI_ROLE[ctx.role] === 'sponsor' || (s.dTab !== 'overview' && s.dTab !== 'comments')) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- a snapshot taken once per opened project
    set({ dSeen: { id: openId, at: (D.seen || {})[openId] || null } });
    A.markSeen({ id: openId });
  }, [openId]); // eslint-disable-line react-hooks/exhaustive-deps

  const history = useActivityHistory(sb, s?.nav === 'logs' && ctx?.role === 'super_admin' ? ctx.workspace_id : null,
    s?.logQ || '', s?.logCat || 'all', D?.refreshedAt);

  if (mfa) return <MfaGate state={mfa} setState={setMfa} sb={sb} onDone={() => { setMfa(null); reload(); }} />;
  if (error === 'no-access') return <Gate title="No workspace access yet" body="Your account is signed in but is not an active member of a workspace. Ask a Super Admin to invite this email, then sign in again." action={() => A.signOut('local')} actionLabel="Sign out" />;
  if (error && (!ctx || !D || !s || !me)) return <><Gate title="Could not load the board" body={error} action={() => { setError(''); reload(); }} actionLabel="Try again" /><UploadStatus /></>;
  if (!ctx || !D || !s || !me) return <Loading />;

  if (D.loadedSection !== section) return error
    ? <Gate title="Could not load this section" body={error} action={reload} actionLabel="Try again" />
    : <Loading />;

  const V = computeVals({ s, set, D: s.nav === 'logs' ? { ...D, history } : D, A, me, now: new Date() });
  hotkey.current = V.ids && V.ids.hotkey;
  // The phone screens read section state and actions directly (components/studio/mobile).
  V.phone = phone;
  V.m = { s, set, D, A, me };
  // Dev Notes dock (press N, or Dev notes in the sidebar) for every team role. Super Admins share the whole backlog;
  // managers, editors and designers see and manage only their own open notes (RLS: 20261112000100_dev_notes_team).
  // Rendered inside the board root so it picks up the theme tokens.
  const notesRole = DEV_NOTE_ROLES.includes(me.uiRole);
  V.devNotes = notesRole ? <DevNotes people={D.directory} projects={D.rows} navigation={V.navItems} sb={sb} me={me} workspaceId={ctx.workspace_id} admin={me.uiRole === 'admin'} /> : null;
  V.devNotesOpen = notesRole ? openDevNotes : null;
  // Workspace Settings > Client codes: the client code that starts every project number.
  V.clientRegistry = s.nav === 'workspace' ? <ClientRegistry channels={D.channels} accounts={D.accounts} jobs={D.rows.map((r) => r.job)} canEdit={me.uiRole === 'admin'} onSetCode={A.setClientCode} onAdd={A.addChannel} /> : null;
  V.bannerLayer = <NotificationBanners items={V.inbox.banners} onMore={V.inbox.bannersMore} />;
  // Automations > New flow and the flow builder canvas (s.flowOpen: 'new' or a workflow id).
  V.workflowHub = me.uiRole === 'admin' && s.nav === 'auto' ? <WorkflowHub D={D} A={A} s={s} set={set} /> : null;
  // Full-screen layers over the board: the flow builder, or a run's detail page (/admin/automations/runs/<id>).
  V.flowLayer = me.uiRole !== 'admin' ? null
    : s.flowOpen || s.flowReturn ? <FlowLayer D={D} A={A} open={s.flowOpen} review={!!s.flowReview} back={s.flowReturn} set={set} />
      : s.nav === 'auto' && s.autoRun ? <RunDetail key={s.autoRun} D={D} A={A} runId={s.autoRun} set={set} />
        : s.nav === 'auto' && s.autoAppr ? <ApprovalDetail D={D} A={A} id={s.autoAppr} set={set} />
          : s.nav === 'auto' && s.autoConn ? <Connectors D={D} s={s} set={set} />
            : s.connReturn && s.nav !== 'auto' ? <ConnectorsReturn D={D} app={s.connReturn} set={set} /> : null;
  // Settings shows a Getting started card for roles that have a guide.
  V.guide = welcomeKind(ctx.role) ? { open: () => setGuide(true) } : null;
  return <MemberWelcome key={ctx.workspace_id + ctx.user_id} sb={sb} ctx={ctx} D={D} set={set} reload={reload} openMyQueue={V.openMyQueue} rootStyle={V.rootStyle} manual={guide} onManualClose={() => setGuide(false)}><StudioView V={V} />{error && <div role="alert" style={{ position: 'fixed', top: 12, left: '50%', transform: 'translateX(-50%)', zIndex: 10000, maxWidth: 'calc(100vw - 24px)', padding: '12px 16px', borderRadius: 12, background: '#fff4d6', color: '#493600', boxShadow: '0 2px 12px #0002', fontSize: 14 }}>Could not refresh. Last successful refresh <time dateTime={D.refreshedAt}>{new Date(D.refreshedAt).toLocaleString()}</time>. <button type="button" onClick={reload}>Try again</button></div>}<UploadStatus /></MemberWelcome>;
}

function Shell({ children }) {
  return (
    <div style={css('--page: #EBEBEB; --surface: #FFFFFF; --ink: #111111; --muted: #666666; --line: #F0F0F0; --inv: #111111; --inv-ink: #FFFFFF; min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 16px; box-sizing: border-box; background: var(--page); font-family: var(--font-main); color: var(--ink);')}>
      {children}
    </div>
  );
}

function Loading() {
  return (
    <Shell>
      <p role="status" style={css('margin: 0; font-size: 14px; font-weight: 600; color: var(--muted);')}>Loading the board…</p>
    </Shell>
  );
}

// The second step of signing in: a 6-digit code from the authenticator app.
function MfaGate({ state, setState, sb, onDone }) {
  const submit = async (e) => {
    e.preventDefault();
    if (state.busy) return;
    setState({ ...state, busy: true, err: '' });
    const f = await sb.auth.mfa.listFactors();
    const factor = f.data && (f.data.totp || []).find((x) => x.status === 'verified');
    if (!factor) { setState({ ...state, busy: false, err: 'No authenticator is set up for this account.' }); return; }
    const res = await sb.auth.mfa.challengeAndVerify({ factorId: factor.id, code: state.code.replace(/\s+/g, '') });
    if (res.error) { setState({ ...state, busy: false, code: '', err: res.error.message || 'That code did not work. Try the newest one.' }); return; }
    onDone();
  };
  return (
    <Shell>
      <form onSubmit={submit} style={css('width: 400px; max-width: 100%; box-sizing: border-box; padding: 28px; background: var(--surface); border-radius: 24px; box-shadow: 0 1px 2px rgba(0,0,0,0.04), 0 24px 60px rgba(0,0,0,0.06); display: flex; flex-direction: column; gap: 14px;')}>
        <h1 style={css('margin: 0; font-family: var(--font-title); font-size: var(--text-h4); font-weight: var(--weight-black); letter-spacing: -0.02em;')}>Two-step sign in</h1>
        <p style={css('margin: 0; font-size: 14px; line-height: 1.5; color: var(--muted);')}>Enter the 6-digit code from your authenticator app.</p>
        <label htmlFor="mfa-code" style={css('font-size: 13px; font-weight: 600;')}>Code</label>
        <input id="mfa-code" autoFocus inputMode="numeric" autoComplete="one-time-code" maxLength={8} value={state.code} onChange={(e) => setState({ ...state, code: e.target.value, err: '' })}
          style={css('min-height: 48px; padding: 0 14px; border: 1px solid #D4D4D4; border-radius: 12px; font-size: 20px; letter-spacing: 0.3em; font-variant-numeric: tabular-nums;')} />
        {state.err ? <p role="alert" style={css('margin: 0; font-size: 13px; font-weight: 600; color: #B42318;')}>{state.err}</p> : null}
        <button type="submit" disabled={state.busy || state.code.replace(/\s+/g, '').length < 6} style={css('min-height: 44px; padding: 0 18px; border: 0; border-radius: 14px; background: var(--inv); color: var(--inv-ink); cursor: pointer;' + (state.busy ? ' opacity: 0.6;' : ''))}>{state.busy ? 'Checking…' : 'Verify'}</button>
        <button type="button" onClick={async () => { await sb.auth.signOut({ scope: 'local' }); window.location.href = window.location.origin + '/login'; }} style={css('min-height: 40px; border: 0; background: transparent; color: var(--muted); cursor: pointer;')}>Sign out</button>
      </form>
    </Shell>
  );
}

function Gate({ title, body, action, actionLabel }) {
  return (
    <Shell>
      <section style={css('width: 440px; max-width: 100%; box-sizing: border-box; padding: 28px; background: var(--surface); border-radius: 24px; box-shadow: 0 1px 2px rgba(0,0,0,0.04), 0 24px 60px rgba(0,0,0,0.06); display: flex; flex-direction: column; gap: 12px;')}>
        <h1 style={css('margin: 0; font-family: var(--font-title); font-size: var(--text-h4); font-weight: var(--weight-black); letter-spacing: -0.02em;')}>{title}</h1>
        <p style={css('margin: 0; font-size: 14px; line-height: 1.5; color: var(--muted);')}>{body}</p>
        <button type="button" onClick={action} style={css('align-self: flex-start; min-height: 44px; padding: 0 18px; border: 0; border-radius: 14px; background: var(--inv); color: var(--inv-ink); cursor: pointer;')}>{actionLabel}</button>
      </section>
    </Shell>
  );
}
