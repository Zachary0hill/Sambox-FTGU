// Every write the board makes. Calls run with the signed-in user's session, so RLS, column guards and
// workflow triggers decide what sticks. UI updates optimistically and reloads on failure.
import {
  EDIT_V, THUMB_V, APPROVAL_V, DIST_V, IDEA_STAGE_V, IDEA_FORMAT_V, IDEA_EFFORT_V, FIELD_TYPE_V, DB_ROLES, STAGE_ID, isoOf, dateOfLabel, startOfDay,
} from './model';
import { compile as compileFlow } from '../automations/graph';
import { saveIdeaImport } from '../ideas/import-save';
import { videoPayload } from '../ideas/import-videos';
import { isHttp, previewKnown, isPending, markPending, remember } from './previews';

import { createUploadTransport, managedUpload, uploadInProgress, MAX_PROJECT_FILE_BYTES } from './uploads';
import { addFootage } from './drive-uploads';
import { prepareCover, signIdeaCovers, holdCover, heldCover, releaseCover, coverUploading, preload } from './idea-cover';
import { holdRank, releaseRank } from './idea-rank';
import { readAll } from './paging';
import { runBoardRequest } from './board-request';
import { priorBillingMonth } from './editor-reconciliation';
import { bulkEditPatch } from './bulk-edit';

const DIST_KEYS = ['clipping', 'newsletter', 'community', 'distribute'];
// Each idea's full log, fetched once per page load. Newer lines arrive through the regular reload.
const ideaLogs = {};

export function makeActions({ sb, getD, setD, getMe, toast, reload, reloadPortal, switchAccount }) {
  const ws = () => getD().ws.id;
  const me = () => getMe();
  const fail = (err) => {
    const msg = (err && (err.message || err.error_description)) || 'Something went wrong.';
    toast(msg);
    reload();
  };
  const check = (res) => { if (res && res.error) throw res.error; return res ? res.data : null; };
  const patchRow = (id, patch) => setD((d) => ({ ...d, rows: d.rows.map((r) => (r.id === id ? { ...r, ...patch } : r)) }));
  const isoFor = (label, extra) => (extra && extra.iso) || (label ? isoOf(dateOfLabel(label, startOfDay(new Date()))) : null);

  async function log(category, action, target, opts = {}) {
    const res = await sb.rpc('log_activity', {
      p_category: category, p_action: action, p_target_label: target || '',
      p_project: opts.projectId || null, p_idea: opts.ideaId || null, p_event: opts.event || null,
      p_quote: opts.quote || null, p_external: !!opts.external,
    });
    if (res.error) console.warn('log_activity', res.error.message);
    if (opts.event) sendEmails();
  }

  // Email notifications and automations: database triggers queue them and this asks the server to send and run what
  // is waiting. Debounced, so a burst of edits makes one call each. The scheduled ticks pick up anything a closed tab
  // leaves behind.
  let mailTimer = null;
  function sendEmails() {
    clearTimeout(mailTimer);
    mailTimer = setTimeout(() => {
      fetch('/api/notifications/send', { method: 'POST' }).catch(() => {});
      // Edit Status changes on projects linked to Frame.io are queued by the database; this sends them now
      // (lib/integrations/providers/frame-push.ts). The scheduler covers anything this misses.
      const D = getD();
      if (D && (D.rows || []).some((x) => x.frameProjectId)) fetch('/api/integrations/frame/push', { method: 'POST' }).catch(() => {});
      // Admins see the run log, so reload only when the tick actually ran or scheduled something.
      fetch('/api/automations/run', { method: 'POST' })
        .then((r) => (r.ok && me() && me().uiRole === 'admin' ? r.json() : null))
        .then((o) => (o && (o.scheduled || o.done || o.retried || o.failed || o.skipped) ? reload() : null))
        .catch(() => {});
    }, 1500);
  }

  // monday: copy a linked project's new status to its monday item. Fire and forget; failures show as a toast.
  function pushMonday(projectId) {
    return fetch('/api/monday/push', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ projectId }) })
      .then((res) => (res.ok ? null : res.json().then((j) => toast('monday: ' + ((j && j.error) || 'status not updated.')))))
      .catch(() => {});
  }

  function assignmentId(role, name, extra) {
    if (!name) return null;
    const matches = getD().directory.filter(p => p.role === role &&
      (extra.memberId ? p.id === extra.memberId : p.name === name || p.full_name === name));
    if (matches.length !== 1) throw new Error('Select the team member by full name to assign this project.');
    return matches[0].id;
  }

  // One field of one project. Returns a promise so callers can chain.
  async function writeField(r, k, val, extra = {}) {
    const D = getD();
    const pid = r.id;
    if (k === 'status') {
      const st = D.statuses.find((x) => x.label === val);
      const res = check(await sb.from('projects').update({ status_id: st ? st.id : r.statusId }).eq('id', pid));
      if (r.mondayItemId) pushMonday(pid);
      return res;
    }
    if (k === 'title') {
      const t = String(val || '').trim();
      if (!t) throw new Error('A project needs a name.');
      return check(await sb.from('projects').update({ title: t }).eq('id', pid));
    }
    if (k === 'type') {
      const t = D.types.find((x) => x.label === val);
      return check(await sb.from('projects').update({ content_type_id: t ? t.id : null }).eq('id', pid));
    }
    if (k === 'channel') {
      const c = D.channels.find((x) => x.name === val);
      return check(await sb.from('projects').update({ channel_id: c ? c.id : null }).eq('id', pid));
    }
    if (k === 'film' || k === 'pub') {
      return check(await sb.from('projects').update({ [k === 'film' ? 'film_date' : 'publish_date']: val ? isoFor(val, extra) : null }).eq('id', pid));
    }
    if (k === 'linkUrl') return check(await sb.from('projects').update({ link_url: val || null }).eq('id', pid));
    // Parsed and stored by the database (public.set_frame_link); a blank link unlinks.
    if (k === 'frameUrl') return check(await sb.rpc('set_frame_link', { p_project: pid, p_url: val || '' }));
    if (k === 'brief') return check(await sb.from('projects').update({ brief: String(val || '').trim() || null }).eq('id', pid));
    if (k === 'editor' || k === 'editStatus' || k === 'editDue') {
      const row = { project_id: pid };
      if (k === 'editor') {
        row.editor_id = assignmentId(k, val, extra);
        if (val && !r.editStatus) row.edit_status = 'assigned';
        // Unassigning undoes the automatic Assigned, so the Pipeline never says Assigned with nobody on it.
        if (!val && r.editStatus === 'Assigned') row.edit_status = null;
      }
      if (k === 'editStatus') row.edit_status = val ? EDIT_V[val] : null;
      if (k === 'editDue') row.edit_due = val ? isoFor(val, extra) : null;
      if (r.editorId || r.editStatus || r.editDue) {
        const { project_id, ...upd } = row;
        return check(await sb.from('project_edits').update(upd).eq('project_id', project_id));
      }
      return check(await sb.from('project_edits').upsert(row, { onConflict: 'project_id' }));
    }
    if (k === 'designer' || k === 'thumb' || k === 'thumbDue') {
      const row = { project_id: pid };
      if (k === 'designer') {
        row.designer_id = assignmentId(k, val, extra);
        if (val && !r.thumb) row.thumb_status = 'not_started';
        if (!val && r.thumb === 'Not Started') row.thumb_status = null;
      }
      if (k === 'thumb') row.thumb_status = val ? THUMB_V[val] : null;
      if (k === 'thumbDue') row.thumb_due = val ? isoFor(val, extra) : null;
      if (r.designerId || r.thumb || r.thumbDue) {
        const { project_id, ...upd } = row;
        return check(await sb.from('project_thumbnails').update(upd).eq('project_id', project_id));
      }
      return check(await sb.from('project_thumbnails').upsert(row, { onConflict: 'project_id' }));
    }
    if (k === 'deliverables') {
      if (!r.sponsorshipId) throw new Error('Add a sponsor before setting deliverables.');
      return check(await sb.from('sponsorships').update({ deliverables: val || null }).eq('id', r.sponsorshipId));
    }
    if (k === 'sponsor') {
      if (!val) return check(await sb.from('sponsorships').delete().eq('project_id', pid));
      const a = D.accounts.find((x) => x.name === val);
      if (!a) throw new Error('Unknown sponsor ' + val);
      if (r.sponsorshipId) return check(await sb.from('sponsorships').update({ account_id: a.id, approval_status: 'pending', decided_at: null, decided_by: null }).eq('id', r.sponsorshipId));
      return check(await sb.from('sponsorships').insert({ project_id: pid, account_id: a.id }));
    }
    if (k === 'approval') {
      if (!r.sponsorshipId) throw new Error('Add a sponsor before setting approval.');
      return check(await sb.from('sponsorships').update({ approval_status: APPROVAL_V[val] || 'pending', decided_by: me().id, decided_at: new Date().toISOString() }).eq('id', r.sponsorshipId));
    }
    if (DIST_KEYS.indexOf(k) >= 0) {
      if (!val) return check(await sb.from('distribution_tasks').delete().eq('project_id', pid).eq('kind', k));
      return check(await sb.from('distribution_tasks').upsert({ project_id: pid, kind: k, status: DIST_V[val] }, { onConflict: 'project_id,kind' }));
    }
    if (D.customFields.some((f) => f.id === k)) {
      return check(await sb.from('project_field_values').upsert({ project_id: pid, field_id: k, value: val === '' ? null : val }, { onConflict: 'project_id,field_id' }));
    }
    throw new Error('That field cannot be edited here.');
  }

  const optimisticFor = (k, val, extra) => {
    const p = { [k]: val };
    if (k === 'status' && extra.stage) p.g = extra.stage;
    // Workload loads count by id, so an assignment moves the person's load before the reload lands.
    if (k === 'editor' || k === 'designer') {
      p[k + 'Id'] = assignmentId(k, val, extra);
    }
    return p;
  };
  const EVENT = { status: 'status', editStatus: 'status', thumb: 'status', approval: 'approval', editor: 'assign', designer: 'assign' };
  // Statuses marked "Notify sponsor" log to the sponsor portal (project_statuses.notify_sponsor).
  const notifiesSponsor = (label) => !!(getD().statuses.find((x) => x.label === label) || {}).notify_sponsor;

  async function setField(r, k, val, extra = {}) {
    try {
      patchRow(r.id, optimisticFor(k, val, extra));
      await writeField(r, k, val, extra);
      sendEmails();
      await log(k === 'approval' ? 'approval' : 'project', extra.text || ('updated ' + k + ' on'), r.title, {
        projectId: r.id, event: extra.event || EVENT[k] || null,
        external: k === 'status' && notifiesSponsor(val),
      });
      reload();
      return true;
    } catch (err) { fail(err); return false; }
  }

  async function applyPatch(r, patch, opts = {}) {
    const opt = {};
    try {
      Object.keys(patch).forEach((k) => Object.assign(opt, optimisticFor(k, patch[k], opts)));
      patchRow(r.id, opt);
      let cur = r;
      for (const k of Object.keys(patch)) { await writeField(cur, k, patch[k], opts); cur = { ...cur, [k]: patch[k] }; }
      sendEmails();
      await log(Object.keys(patch).includes('approval') ? 'approval' : 'project', (opts.text || 'updated') + ' on', r.title, { projectId: r.id, event: opts.event || null, external: !!opts.external });
      reload();
    } catch (err) { fail(err); }
  }

  // Files picked in the comment box upload first, then the comment, then one project_assets row per file linked
  // to it, so they show in the comment and in the Files tab. Attachments on client-visible comments are shared.
  const commentAttempts = new Map();
  async function postComment(r, text, internal, files) {
    const m = me();
    const picked = (files || []).map((f) => (f.file ? f : { file: f }));
    const list = picked.map((f) => f.file);
    if (m.uiRole === 'sponsor') {
      try {
        check(await sb.rpc('portal_add_comment', { p: r.id, acct: getD().account.id, p_body: text }));
        patchRow(r.id, { commentCount: (r.commentCount || 0) + 1 });
        await reloadPortal(r.id);
        return true;
      } catch (err) { fail(err); return false; }
    }
    const key = JSON.stringify([r.id,text,internal,list.map(f => [f.name,f.size,f.lastModified])]);
    let attempt = commentAttempts.get(key);
    if (!attempt) { attempt = { id: crypto.randomUUID(), uploaded: [] }; commentAttempts.set(key, attempt); }
    try {
      for (let i=attempt.uploaded.length;i<list.length;i++) {
        const f=list[i]; attempt.uploaded.push({ name:f.name, size:f.size, mime:f.type || null, path:await putFile(r, 'comments/' + attempt.id, f) });
      }
      check(await sb.rpc('finalize_project_comment', { p_id:attempt.id,p_project:r.id,p_body:text,p_internal:!!internal,p_files:attempt.uploaded }));
      commentAttempts.delete(key);
      await markSeen(r).catch(() => {});
      await reload().catch(() => {});
      return true;
    } catch (err) {
      // Keep completed bytes and the same submission ID: the response may have been lost after a successful commit.
      toast('Comment could not be confirmed. Your draft is preserved; retry to finish. ' + err.message);
      await reload();
      return false;
    }
  }

  const fileCount = (n) => n + (n === 1 ? ' file' : ' files');
  const projectCount = (n) => n + (n === 1 ? ' project' : ' projects');
  // Uploads one file under <workspace>/<project>/<folder>/ and returns its storage path.
  async function putFile(r, folder, file, prefix) {
    const safe = file.name.replace(/[^A-Za-z0-9._-]+/g, '-');
    const path = ws() + '/' + r.id + '/' + folder + '/' + (prefix ? prefix + '-' : '') + Date.now() + '-' + safe;
    await createUploadTransport({ sb, path, file }).run();
    return path;
  }

  async function editComment(r, c, text) {
    setD((d) => ({ ...d, comments: { ...d.comments, [r.id]: (d.comments[r.id] || []).map((x) => (x.id === c.id ? { ...x, body: text, updated_at: new Date().toISOString() } : x)) } }));
    try {
      check(await sb.from('comments').update({ body: text }).eq('id', c.id));
      await log('project', 'edited a comment on', r.title, { projectId: r.id, quote: text });
      reload();
    } catch (err) { fail(err); }
  }
  // Attachments stay in the project's Files tab.
  async function deleteComment(r, c) {
    setD((d) => ({ ...d, comments: { ...d.comments, [r.id]: (d.comments[r.id] || []).filter((x) => x.id !== c.id) }, rows: d.rows.map((x) => (x.id === r.id ? { ...x, commentCount: Math.max(0, (x.commentCount || 1) - 1) } : x)) }));
    try {
      check(await sb.from('comments').delete().eq('id', c.id));
      await log('deletion', 'deleted a comment on', r.title, { projectId: r.id });
      reload();
    } catch (err) { fail(err); }
  }

  async function decide(r, decision, note) {
    patchRow(r.id, { approval: decision === 'approved' ? 'Approved' : 'Changes Requested' });
    try {
      check(await sb.rpc('portal_decide_sponsorship', { p_sponsorship: r.sponsorshipId, p_decision: decision, p_note: note || null }));
      sendEmails();
      toast(decision === 'approved' ? 'Approved. The team has been notified.' : 'Changes requested. The team has been notified.');
      reload();
    } catch (err) { fail(err); }
  }

  async function toggleTask(t) {
    const done = t.done_at ? null : new Date().toISOString();
    setD((d) => ({ ...d, tasks: d.tasks.map((x) => (x.id === t.id ? { ...x, done_at: done } : x)) }));
    try { check(await sb.from('tasks').update({ done_at: done }).eq('id', t.id)); } catch (err) { fail(err); }
  }

  async function addTask(text) {
    try {
      const row = check(await sb.from('tasks').insert({ workspace_id: ws(), owner_id: me().id, text: text, priority: 'med' }).select().single());
      setD((d) => ({ ...d, tasks: d.tasks.concat([row]) }));
    } catch (err) { fail(err); }
  }

  async function markRead(ids) {
    if (!ids.length) return;
    const at = new Date().toISOString();
    setD((d) => ({ ...d, notifications: d.notifications.map((n) => (ids.indexOf(n.id) >= 0 ? { ...n, read_at: at } : n)) }));
    try { check(await sb.from('notifications').update({ read_at: at }).in('id', ids)); } catch (err) { fail(err); }
  }

  // Inbox Messages: read state is one row per person and item.
  async function markInboxRead(ids) {
    if (!ids.length) return;
    setD((d) => ({ ...d, inbox: (d.inbox || []).map((x) => (ids.indexOf(x.id) >= 0 ? { ...x, read: true } : x)) }));
    try {
      check(await sb.from('inbox_reads').upsert(ids.map((id) => ({ item_id: id, user_id: me().id })), { onConflict: 'item_id,user_id', ignoreDuplicates: true }));
    } catch (err) { fail(err); }
  }

  async function sendChat(threadId, title, text) {
    try {
      let id = threadId;
      if (!id) {
        const th = check(await sb.from('ai_threads').insert({ workspace_id: ws(), user_id: me().id, title: title }).select().single());
        id = th.id;
      } else {
        check(await sb.from('ai_threads').update({ updated_at: new Date().toISOString() }).eq('id', id));
      }
      check(await sb.from('ai_messages').insert({ thread_id: id, role: 'user', body: text }));
      await reload();
      return id;
    } catch (err) { fail(err); return null; }
  }

  // Daily assistant with an AI model: /api/assistant stores both turns and streams NDJSON lines
  // ({t:'thread'|'think'|'thought'|'text'|'tool'|'tool-done'|'proposal'|'error'|'done'}). onEvent gets {type:'thread', id},
  // {type:'tool'|'tool-done', name}, {type:'thought', ms} and the reasoning and reply so far as {type:'text', text, thinking},
  // throttled so the board does not re-render on every token. opts: { provider, model, mode, signal } (signal = Stop).
  async function askAssistant(threadId, title, text, onEvent, opts) {
    const o = opts || {};
    const out = { threadId, text: '', thinking: '', thinkMs: 0, error: '', noModel: false, stopped: false, proposals: [] };
    let res;
    try {
      res = await fetch('/api/assistant', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: o.signal,
        body: JSON.stringify({ threadId, title, text, provider: o.provider || undefined, model: o.model || undefined, mode: o.mode || undefined }),
      });
    } catch (err) {
      if (err && err.name === 'AbortError') { out.stopped = true; return out; }
      out.error = 'Could not reach the assistant. Check your connection and try again.';
      return out;
    }
    if (!res.ok || !res.body) {
      const j = await res.json().catch(() => ({}));
      out.error = j.error || 'The assistant could not answer (HTTP ' + res.status + ').';
      out.noModel = j.code === 'no_model';
      return out;
    }
    let timer = null;
    const flush = () => { timer = null; onEvent({ type: 'text', text: out.text, thinking: out.thinking }); };
    const handle = (ev) => {
      if (ev.t === 'thread') { out.threadId = ev.id; onEvent({ type: 'thread', id: ev.id }); }
      else if (ev.t === 'text') { out.text += ev.d || ''; if (!timer) timer = setTimeout(flush, 50); }
      else if (ev.t === 'think') { out.thinking += ev.d || ''; if (!timer) timer = setTimeout(flush, 50); }
      else if (ev.t === 'thought') { out.thinkMs = ev.ms || 0; onEvent({ type: 'thought', ms: out.thinkMs }); }
      else if (ev.t === 'tool' || ev.t === 'tool-done') onEvent({ type: ev.t, name: ev.name });
      else if (ev.t === 'proposal' && ev.p) { out.proposals = out.proposals.concat([ev.p]); onEvent({ type: 'proposal', proposals: out.proposals }); }
      else if (ev.t === 'model') { out.provider = ev.provider; out.model = ev.model; onEvent({ type: 'model', provider: ev.provider, model: ev.model, note: ev.note || '' }); }
      else if (ev.t === 'error') out.error = ev.message || 'The assistant could not finish this answer.';
    };
    try {
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i).trim();
          buf = buf.slice(i + 1);
          if (line) { try { handle(JSON.parse(line)); } catch { /* skip a malformed line */ } }
        }
      }
    } catch (err) {
      if (err && err.name === 'AbortError') out.stopped = true;
      else out.error = out.error || 'The connection dropped before the answer finished.';
    }
    if (timer) { clearTimeout(timer); flush(); }
    await reload();
    return out;
  }

  // The member clicked Create on an assistant proposal card: remember it on the stored reply so the card stays done.
  async function markProposalDone(messageId, index) {
    if (!messageId) return;
    const row = await sb.from('ai_messages').select('meta').eq('id', messageId).maybeSingle();
    const meta = (row.data && row.data.meta) || {};
    const list = Array.isArray(meta.proposals) ? meta.proposals.slice() : [];
    if (!list[index]) return;
    list[index] = { ...list[index], done: true };
    const res = await sb.from('ai_messages').update({ meta: { ...meta, proposals: list } }).eq('id', messageId);
    if (res.error) console.warn('ai_messages', res.error.message);
  }

  // ---------- Ideas ----------
  // Board field names to ideas columns. Only the keys present in p are written.
  const ideaDb = (p) => {
    const db = {};
    const has = (k) => p[k] !== undefined;
    const nz = (v) => (v === '' || v == null ? null : v);
    if (has('title')) db.title = p.title;
    if (has('brandId')) db.brand_id = p.brandId;
    if (has('titleOptions')) db.title_options = p.titleOptions;
    if (has('thumbnailBrief')) db.thumbnail_brief = p.thumbnailBrief;
    if (has('type')) db.idea_type = p.type;
    // Archived is a flag, so an archived idea keeps its stage and restoring only clears the flag.
    if (has('status')) {
      if (p.status === 'Archived') db.archived_at = new Date().toISOString();
      else { db.archived_at = null; db.stage = IDEA_STAGE_V[p.status]; }
    }
    if (has('tags')) db.tags = p.tags;
    if (has('body')) db.body = p.body;
    if (has('refs')) db.refs = p.refs;
    if (has('hook')) db.hook = nz(p.hook);
    if (has('format')) db.format = IDEA_FORMAT_V[p.format] || p.format || null;
    if (has('pillar')) db.pillar = nz(p.pillar);
    if (has('audience')) db.audience = nz(p.audience);
    if (has('promise')) db.promise = nz(p.promise);
    if (has('platforms')) db.platforms = p.platforms;
    if (has('ice')) { db.impact = p.ice[0]; db.confidence = p.ice[1]; db.ease = p.ice[2]; }
    if (has('priority')) db.priority = p.priority;
    if (has('effort')) db.effort = IDEA_EFFORT_V[p.effort] || null;
    if (has('ownerId')) db.owner_id = nz(p.ownerId);
    if (has('window')) db.target_window = nz(p.window);
    if (has('sponsorId')) db.sponsor_id = nz(p.sponsorId);
    if (has('projectId')) db.project_id = nz(p.projectId);
    if (has('researchRunId')) db.research_run_id = nz(p.researchRunId);
    // Board lanes (20261119000100_idea_board_lanes): the side lane the idea sits in, and Parked. The database keeps an idea
    // in one place, so a write that sets one clears the other.
    if (has('boardColumnId')) db.board_column_id = nz(p.boardColumnId);
    if (has('parkedAt')) db.parked_at = nz(p.parkedAt);
    if (has('boardRank')) db.board_rank = p.boardRank;
    if (has('script')) db.script = p.script;
    if (has('research')) db.research = p.research;
    if (has('coverMode')) db.cover_mode = p.coverMode;
    if (has('coverPath')) db.cover_path = nz(p.coverPath);
    if (has('focal')) { db.cover_focal_x = p.focal[0]; db.cover_focal_y = p.focal[1]; }
    if (has('highlight')) db.cover_highlight = p.highlight;
    if (has('hookPos')) db.hook_position = p.hookPos;
    return db;
  };
  // Approval snapshots the persisted idea, so pending edits from this tab must land first.
  const ideaWrites = new Map();
  async function waitForIdeaEdits(i) {
    if (coverUploading(i.id)) throw new Error('Wait for the cover upload to finish before approving.');
    await Promise.all(ideaWrites.get(i.id) || []);
  }
  async function previewIdea(i) {
    await waitForIdeaEdits(i);
    const {data, error} = await sb.rpc('preview_idea_project', {p_idea: i.id});
    if (error) throw new Error(error.message);
    return data;
  }
  async function historicalHandoffs() {
    const {data, error} = await sb.rpc('review_historical_handoffs', {p_workspace: getD().ws.id});
    if (error) throw new Error(error.message);
    return data;
  }
  async function archiveHandoffs(selected) {
    const {data, error} = await sb.rpc('archive_historical_handoffs', {p_workspace: getD().ws.id, p_selected: selected});
    if (error) throw new Error(error.message);
    await reload();
    return data;
  }
  async function approveIdea(i, reviewKey) {
    await waitForIdeaEdits(i);
    const res = await fetch('/api/ideas/approve', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ideaId: i.id, reviewKey }) });
    const out = await res.json();
    if (!res.ok) throw new Error(out.error || 'The idea could not be approved.');
    await reload();
    return out;
  }
  // Ideas > bulk bar > Send to production: one project per idea, all or nothing. The covers copy afterwards through the
  // approval route's retry path, so a cover that fails never undoes the projects. Returns how many covers failed.
  async function sendIdeas(ideas, { status, type, due, editor }) {
    for (const i of ideas) await waitForIdeaEdits(i);
    const workspace = ws();
    const options = { p_ideas: ideas.map(i => i.id), p_status: status, p_type: type || null, p_edit_due: due || null, p_editor: editor || null };
    const ids = await runBoardRequest(workspace, me().id, 'send_ideas', options, async request =>
      check(await sb.rpc('send_ideas_to_production', { p_workspace: workspace, p_request: request, ...options })));
    sendEmails();
    await reload();
    let covers = 0;
    for (const i of ideas.filter(x => x.coverPath)) {
      const out = await fetch('/api/ideas/approve', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ideaId: i.id }) })
        .then(res => res.json().then(body => res.ok && !body.warning)).catch(() => false);
      if (!out) covers += 1;
    }
    if (ideas.some(x => x.coverPath)) reload();
    return { ids, covers };
  }
  // Footage dropped on an idea: makes its project, then uploads the clips there. Throws when no project was made.
  async function filmIdea(i, files, choice, canUseFiles) {
    const { ids, covers } = await sendIdeas([i], choice);
    const r = (getD().rows || []).find(x => x.id === ids[0]) || { id: ids[0], job: '', title: i.title };
    uploadFootage(r, files, 'footage', canUseFiles);
    return { r, covers };
  }
  // Task and Social post targets. Projects go through approveIdea.
  async function convertIdea(i, kind) {
    const res = await fetch('/api/ideas/approve', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ideaId: i.id, kind }) });
    const out = await res.json();
    if (!res.ok) throw new Error(out.error || 'The idea could not be approved.');
    await reload();
    toast(out.warning || (kind === 'task' ? 'Approved and added to Tasks.' : 'Approved and added to Content.'));
    return out;
  }
  async function ideaResearchCall(i, method) {
    const res = await fetch('/api/ideas/research', { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ideaId: i.id }) });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) toast(out.error || 'Research could not be changed.');
    await reload();
    return res.ok;
  }
  const runIdeaResearch = (i) => ideaResearchCall(i, 'POST');
  const cancelIdeaResearch = (i) => ideaResearchCall(i, 'DELETE');
  async function updateIdea(i, p, text) {
    if (p.status === 'Approved' && i.status !== 'Archived' && !p.projectId) {
      try {
        const out = await approveIdea(i);
        toast(out.warning || 'Idea approved and added to In Production on the Projects page.');
        return true;
      } catch (err) { fail(err); return false; }
    }
    const db = ideaDb(p);
    const before = getD().ideas.find((x) => x.id === i.id);
    setD((d) => ({ ...d, ideas: d.ideas.map((x) => (x.id === i.id ? { ...x, ...p, updatedAt: new Date().toISOString() } : x)) }));
    const writes = ideaWrites.get(i.id) || new Set();
    const write = Promise.resolve().then(() => sb.from('ideas').update(db).eq('id', i.id)).then(check);
    writes.add(write);
    ideaWrites.set(i.id, writes);
    try {
      await write;
      if (p.coverPath === '' && i.coverPath && !i.projectId) await sb.storage.from('idea-covers').remove([i.coverPath]);
      if (text) await log('idea', text, p.title || i.title, { ideaId: i.id, event: 'idea' });
      reload();
      return true;
    } catch (err) {
      // Put the card back right away; the reload in fail() confirms what is stored.
      if (before) setD((d) => ({ ...d, ideas: d.ideas.map((x) => (x.id === i.id ? before : x)) }));
      fail(err);
      return false;
    } finally {
      writes.delete(write);
      if (!writes.size) ideaWrites.delete(i.id);
    }
  }
  // One write for many ideas (the bulk bar). Returns the ids the database changed; rows RLS refuses are left out
  // rather than reported as done. Returns null when the write failed and the cards were put back.
  async function updateIdeas(list, p, text) {
    if (!list.length) return [];
    const ids = list.map((i) => i.id);
    const before = getD().ideas.filter((x) => ids.indexOf(x.id) >= 0);
    const at = new Date().toISOString();
    setD((d) => ({ ...d, ideas: d.ideas.map((x) => (ids.indexOf(x.id) >= 0 ? { ...x, ...p, updatedAt: at } : x)) }));
    try {
      const done = (check(await sb.from('ideas').update(ideaDb(p)).in('id', ids).select('id')) || []).map((r) => r.id);
      if (text) await Promise.all(list.filter((i) => done.indexOf(i.id) >= 0).map((i) => log('idea', text, i.title, { ideaId: i.id, event: 'idea' })));
      reload();
      return done;
    } catch (err) {
      setD((d) => ({ ...d, ideas: d.ideas.map((x) => before.find((b) => b.id === x.id) || x) }));
      fail(err);
      return null;
    }
  }
  // Manual board order (20261120000200_idea_board_rank): [{ id, rank }]. Reordering is not an edit, so it writes no
  // activity line and the database leaves updated_at alone. Usually one row; several when a lane is respaced.
  async function rankIdeas(pairs) {
    const by = new Map(pairs.map((p) => [p.id, p.rank]));
    const before = getD().ideas.filter((x) => by.has(x.id));
    // Held so a reload already under way cannot put the card back (idea-rank.js).
    pairs.forEach((p) => holdRank(p.id, p.rank));
    setD((d) => ({ ...d, ideas: d.ideas.map((x) => (by.has(x.id) ? { ...x, boardRank: by.get(x.id) } : x)) }));
    try {
      await Promise.all(pairs.map((p) => sb.from('ideas').update({ board_rank: p.rank }).eq('id', p.id).then(check)));
      reload();
      return true;
    } catch (err) {
      pairs.forEach((p) => releaseRank(p.id, p.rank));
      setD((d) => ({ ...d, ideas: d.ideas.map((x) => before.find((b) => b.id === x.id) || x) }));
      fail(err);
      return false;
    }
  }
  async function deleteIdea(i) {
    try {
      await log('deletion', 'permanently deleted the idea', i.title, {});
      check(await sb.from('ideas').delete().eq('id', i.id));
      if (i.coverPath && !i.projectId) await sb.storage.from('idea-covers').remove([i.coverPath]);
      setD((d) => ({ ...d, ideas: d.ideas.filter((x) => x.id !== i.id) }));
      reload();
    } catch (err) { fail(err); }
  }
  // The board's log only reaches back 400 lines across the workspace, so an open idea fetches its own. Safe to call on
  // every render: each idea is fetched once, and the page re-renders when the lines land.
  function ideaHistory(id) {
    if (!(id in ideaLogs)) {
      ideaLogs[id] = [];
      sb.from('activity_log').select('actor_label, actor_id, action, created_at').eq('idea_id', id).order('created_at', { ascending: false }).limit(500).then((res) => {
        if (res.error) { console.warn('idea history', res.error.message); return; }
        ideaLogs[id] = (res.data || []).map((h) => ({ who: h.actor_label, whoId: h.actor_id, text: h.action, at: h.created_at }));
        setD((d) => ({ ...d }));
      });
    }
    return ideaLogs[id];
  }
  async function commentIdea(i, text) {
    try {
      check(await sb.from('idea_comments').insert({ idea_id: i.id, author_id: me().id, body: text }));
      await log('idea', 'commented on the idea', i.title, { ideaId: i.id, event: 'idea', quote: text });
      reload();
    } catch (err) { fail(err); }
  }
  // Uploads a cover image to idea-covers under <workspace>/<idea>/ and returns its storage path.
  const COVER_MAX = 10 * 1024 * 1024;
  async function putCover(ideaId, file) {
    if (!file || !/^image\//.test(file.type || '')) throw new Error('Covers must be an image file.');
    if (file.size > COVER_MAX) throw new Error('Covers can be up to 10 MB.');
    const ext = (file.name.match(/\.([A-Za-z0-9]+)$/) || [, 'jpg'])[1].toLowerCase();
    const path = ws() + '/' + ideaId + '/cover-' + Date.now() + '.' + ext;
    const up = await sb.storage.from('idea-covers').upload(path, file, { upsert: false, contentType: file.type || undefined, cacheControl: '31536000' });
    if (up.error) throw up.error;
    return path;
  }
  // Shows a picked cover on every card and dialog right away, before anything uploads, and keeps showing it through
  // reloads (see heldCover in load.js) until setIdeaCover swaps in the stored copy. Returns the hold.
  function stageCover(id, file) {
    const prev = heldCover(id);
    if (prev && prev.file === file) return prev;
    const url = URL.createObjectURL(file);
    const cover = holdCover(id, { file, url, thumb: url, uploading: true });
    if (prev) releaseCover(id, prev);
    setD((d) => ({ ...d, ideas: d.ideas.map((x) => (x.id === id ? { ...x, coverUrl: url, coverThumb: url, coverMode: x.coverMode === 'hook' ? 'both' : x.coverMode } : x)) }));
    return cover;
  }
  // Drops a staged cover that will not be saved (the rest of the edit failed) and puts the stored one back.
  function unstageCover(id) {
    const h = heldCover(id);
    if (!h) return;
    releaseCover(id, h);
    reload();
  }
  // Sets a new cover: shows it at once, shrinks it to a 1920 px JPEG, uploads it, saves the path, removes the old file,
  // then swaps the local preview for the signed thumbnail once that has downloaded. Runs fine in the background:
  // a failure puts the old cover back and offers Retry. Returns the new path, or null.
  async function setIdeaCover(i, file, extra, opts) {
    const hold = stageCover(i.id, file);
    try {
      const prep = await prepareCover(file);
      if (prep.thumb && heldCover(i.id) === hold) {
        hold.thumb = prep.thumb;
        setD((d) => ({ ...d, ideas: d.ideas.map((x) => (x.id === i.id ? { ...x, coverThumb: prep.thumb } : x)) }));
      }
      const path = await putCover(i.id, prep.file);
      const p = { coverPath: path, coverMode: i.coverMode === 'hook' ? 'both' : i.coverMode, focal: [50, 50], ...(extra || {}) };
      check(await sb.from('ideas').update(ideaDb(p)).eq('id', i.id));
      if (i.coverPath && i.coverPath !== path && !i.projectId) await sb.storage.from('idea-covers').remove([i.coverPath]);
      hold.uploading = false;
      if (!(opts && opts.quiet)) await log('idea', 'set the cover image', i.title, { ideaId: i.id });
      const signed = await signIdeaCovers(sb, [path]);
      await preload(signed.thumb[path] || signed.full[path]);
      if (heldCover(i.id) === hold) {
        releaseCover(i.id, hold);
        setD((d) => ({ ...d, ideas: d.ideas.map((x) => (x.id === i.id ? { ...x, coverPath: path, coverUrl: signed.full[path] || x.coverUrl, coverThumb: signed.thumb[path] || '' } : x)) }));
      }
      reload();
      return path;
    } catch (err) {
      releaseCover(i.id, hold);
      reload();
      toast('The cover did not upload: ' + ((err && err.message) || 'unknown error') + '.', { label: 'Retry', run: () => setIdeaCover(i, file, extra, opts) });
      return null;
    }
  }
  const ideaCoverUploading = (id) => coverUploading(id);
  // Title, site and thumbnail for reference links, fetched once per URL (see lib/studio/previews). Safe to call on
  // every render: URLs already known or in flight are skipped, and the page re-renders once the batch lands.
  async function loadPreviews(urls) {
    const want = [...new Set((urls || []).map((u) => String(u || '').trim()).filter(isHttp))].filter((u) => !previewKnown(u) && !isPending(u));
    if (!want.length) return;
    want.forEach((u) => markPending(u, true));
    try {
      const res = await fetch('/api/unfurl', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ urls: want }) });
      const out = res.ok ? await res.json().catch(() => ({})) : {};
      want.forEach((u) => remember(u, (out.previews || {})[u] || null));
    } catch {
      want.forEach((u) => remember(u, null));
    } finally {
      want.forEach((u) => markPending(u, false));
      setD((d) => ({ ...d }));
    }
  }
  // Server-made covers: generated by the workspace's image model, or copied from a reference thumbnail. The server
  // stores the file and saves the idea, so the new cover is in place after the reload. Returns { path, url } or null.
  async function makeCover(i, body) {
    try {
      const res = await fetch('/api/ideas/cover', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ideaId: i.id, ...body }) });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(out.error || 'The cover could not be made (' + res.status + ').');
      await reload();
      return out;
    } catch (err) { return { error: err.message }; }
  }
  const generateCover = (i, opts) => makeCover(i, { mode: 'generate', style: (opts || {}).style || 'photo', prompt: (opts || {}).prompt || '' });
  const coverFromUrl = (i, url) => makeCover(i, { mode: 'url', url }).then((r) => { if (r && r.error) { toast(r.error); return null; } return r; });
  // Side lanes on the Ideas board: On Hold and the columns a team adds. RLS limits writes to Super Admins and managers
  // with ideas:edit. Deleting a lane moves its ideas one lane left (app.idea_board_column_release).
  async function createIdeaLane(label, color) {
    try {
      const row = check(await sb.from('idea_board_columns').insert({ workspace_id: ws(), label: label, color: color || 'gray' }).select().single());
      setD((d) => ({ ...d, ideaLanes: (d.ideaLanes || []).concat([{ id: row.id, kind: row.kind, label: row.label, color: row.color, position: row.position }]) }));
      reload();
      return row.id;
    } catch (err) { fail(err); return ''; }
  }
  async function updateIdeaLane(id, p) {
    const before = getD().ideaLanes || [];
    setD((d) => ({ ...d, ideaLanes: (d.ideaLanes || []).map((c) => (c.id === id ? { ...c, ...p } : c)) }));
    try {
      check(await sb.from('idea_board_columns').update(p).eq('id', id));
      reload();
      return true;
    } catch (err) { setD((d) => ({ ...d, ideaLanes: before })); fail(err); return false; }
  }
  async function deleteIdeaLane(id) {
    try {
      check(await sb.from('idea_board_columns').delete().eq('id', id));
      setD((d) => ({ ...d, ideaLanes: (d.ideaLanes || []).filter((c) => c.id !== id) }));
      await reload();
      return true;
    } catch (err) { fail(err); return false; }
  }
  async function saveIdeaRules(rules) {
    const res = await fetch('/api/ideas/rules', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(rules) });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.error || 'The Rules could not be saved.');
    await reload();
    toast('Rules saved.');
  }
  async function importIdeas(ideas) {
    const member = me();
    if (!member || member.uiRole === 'editor' || (member.uiRole === 'manager' && !member.perms.has('ideas:create'))) throw Object.assign(new Error('You do not have permission to import ideas. Ask a workspace admin for idea access.'), { permanent: true });
    const result = await saveIdeaImport({ sb, workspaceId: ws(), userId: member.id, brands: getD().brands, ideas, cover: (getD().ideaRules || {}).cover });
    // Database RLS applies to the whole batch; realtime also refreshes other open boards.
    await reload();
    return result;
  }

  async function createIdea(input) {
    const { title, brandId, type, body, cover } = input;
    const extra = ideaDb({ ...input, title: undefined, type: undefined, body: undefined });
    const row = check(await sb.from('ideas').insert({ ...extra, workspace_id: ws(), brand_id: brandId, idea_type: type || 'Idea', title: title, body: body, author_id: me().id }).select().single());
    await log('idea', 'created the idea', title, { ideaId: row.id, event: 'idea' });
    await reload();
    // The new card shows the picked image at once; the upload and the swap to the stored copy run behind it.
    if (cover) setIdeaCover({ ...row, id: row.id, title, coverPath: '', coverMode: input.coverMode || 'both', projectId: '' }, cover, { coverMode: input.coverMode || 'both' }, { quiet: true });
    // No cover picked: the image model draws one in the background from the title, hook and angle. The idea is
    // already on the page; the banner fills in when the picture lands.
    if (!cover && imageModelOn()) {
      toast('Idea saved. Generating a cover…');
      fetch('/api/ideas/cover', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ideaId: row.id, mode: 'generate', style: 'photo', onlyIfMissing: true }) })
        .then(async (res) => {
          const out = await res.json().catch(() => ({}));
          if (!res.ok) return toast('The cover was not generated: ' + (out.error || res.status) + '. You can add one from Edit.');
          if (!out.skipped) { toast('Cover ready' + (out.model ? ' from ' + out.model : '') + '.'); reload(); }
        })
        .catch(() => {});
    }
    return row.id;
  }
  const imageModelOn = () => (getD().integrations || []).some((g) => (g.provider === 'openai' || g.provider === 'gemini') && g.status === 'connected');
  // Super Admin: covers for every active idea that has none. The server draws them after answering; the page
  // picks each one up through realtime as it lands.
  async function backfillCovers() {
    try {
      const res = await fetch('/api/ideas/cover/backfill', { method: 'POST' });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(out.error || 'Could not start (' + res.status + ').');
      toast(out.count ? 'Generating ' + out.count + (out.count === 1 ? ' cover' : ' covers') + ' in the background. Banners fill in as they finish.' : 'Every active idea already has a cover.');
      return out.count || 0;
    } catch (err) { toast(err.message); return null; }
  }
  // Promote: the idea links to the project and moves to Approved. Resolves false when the link did not save, so
  // New project can retry the link on the project it already made. The brief then lands on the project as an internal
  // comment, so audience, promise, script, references and planning travel with it.
  async function promoteIdea(i, projectId) {
    const ok = await updateIdea(i, { projectId: projectId, status: 'Approved' }, 'promoted the idea to a project');
    if (!ok) return false;
    const D = getD();
    const name = (id) => (D.directory.find((x) => x.id === id) || {}).name || '';
    const sponsor = (D.brands.find((b) => b.id === i.sponsorId) || {}).name || '';
    const lines = [
      'Brief from the idea "' + i.title + '"',
      i.hook && 'Hook: ' + i.hook,
      i.audience && 'Audience: ' + i.audience,
      i.promise && 'Viewer takeaway: ' + i.promise,
      [i.format && 'Format: ' + i.format, i.pillar && 'Pillar: ' + i.pillar, i.effort && 'Effort: ' + i.effort, 'Priority: P' + (i.priority || 3)].filter(Boolean).join('  ·  '),
      (i.platforms || []).length ? 'Platforms: ' + i.platforms.join(', ') : '',
      i.window && 'Target window: ' + i.window.slice(0, 7),
      sponsor && 'Sponsor fit: ' + sponsor,
      i.ownerId && name(i.ownerId) && 'Idea owner: ' + name(i.ownerId),
      (i.body || []).length ? '\n' + i.body.join('\n\n') : '',
      (i.refs || []).length ? '\nReferences:\n' + i.refs.join('\n') : '',
    ].filter(Boolean);
    const res = await sb.from('comments').insert({ project_id: projectId, author_id: me().id, body: lines.join('\n'), internal: true });
    if (res.error) toast('The idea is linked, but its brief did not copy to the project: ' + res.error.message);
    reload();
    return true;
  }
  // Research agent: the server runs the sources and the model with the Super Admin's keys; the page only sees progress.
  async function researchCall(path, method, body) {
    const res = await fetch('/api/research' + (path || ''), {
      method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.error || 'The request failed (' + res.status + ').');
    return out;
  }
  async function startResearch(input) {
    const out = await researchCall('', 'POST', input);
    toast('Research started. Ideas land in Inbox when it finishes.');
    await reload();
    return out.id;
  }
  // Hides a finished run's banner for everyone until the next run. Admins may update research_runs directly (RLS).
  async function dismissResearch(id) {
    const at = new Date().toISOString();
    setD((d) => ({ ...d, researchRuns: (d.researchRuns || []).map((r) => (r.id === id ? { ...r, dismissed_at: at } : r)) }));
    try { check(await sb.from('research_runs').update({ dismissed_at: at }).eq('id', id)); }
    catch (err) { fail(err); }
  }
  async function redraftResearch(id) {
    try {
      await researchCall('/' + id, 'POST');
      toast('Drafting ideas from the saved findings.');
    } catch (err) { toast(err.message); }
    await reload();
  }
  async function cancelResearch(id) {
    try {
      await researchCall('/' + id, 'DELETE');
      toast('Research cancelled.');
    } catch (err) { toast(err.message); }
    await reload();
  }

  // ---------- Profile and preferences ----------
  let nameTimer = null;
  function saveProfileName(name) {
    clearTimeout(nameTimer);
    nameTimer = setTimeout(async () => {
      if (!String(name || '').trim()) return;
      try { check(await sb.from('profiles').update({ full_name: name.trim() }).eq('id', me().id)); } catch (err) { fail(err); }
    }, 700);
  }
  async function changeEmail(email) {
    const res = await sb.auth.updateUser({ email: email });
    if (res.error) return toast(res.error.message);
    toast('Check both inboxes to confirm the new email.');
  }
  let prefTimer = null, prefPending = {};
  function savePrefs(patch) {
    prefPending = { ...prefPending, ...patch };
    clearTimeout(prefTimer);
    prefTimer = setTimeout(async () => {
      const m = me();
      const next = { ...(m.prefs || {}), ...prefPending };
      prefPending = {};
      m.prefs = next;
      try { check(await sb.from('profiles').update({ prefs: next }).eq('id', m.id)); } catch (err) {
        console.warn(err);
        toast('Your settings did not save: ' + ((err && err.message) || 'network error') + '.', { label: 'Retry', run: () => savePrefs(next) });
      }
    }, 400);
  }
  // Two-step sign in: Supabase Auth TOTP factors. enrollMfa returns the QR code and secret; verifyMfa checks the first
  // code, which activates the factor and raises this session to aal2. Studio asks for a code at sign in while the
  // session is aal1 and a verified factor exists.
  async function enrollMfa() {
    const old = await sb.auth.mfa.listFactors();
    for (const f of ((old.data && old.data.all) || []).filter((x) => x.factor_type === 'totp' && x.status !== 'verified')) await sb.auth.mfa.unenroll({ factorId: f.id });
    const res = await sb.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'SantosStudios ' + new Date().toISOString().slice(0, 10) });
    if (res.error) throw res.error;
    return { factorId: res.data.id, qr: res.data.totp.qr_code, secret: res.data.totp.secret };
  }
  async function verifyMfa(factorId, code) {
    const res = await sb.auth.mfa.challengeAndVerify({ factorId, code: String(code || '').replace(/\s+/g, '') });
    if (res.error) throw res.error;
    savePrefs({ mfa: true });
    await log('access', 'turned on two-step sign in for', me().name);
    toast('Two-step sign in is on. You will be asked for a code when you sign in.');
  }
  async function disableMfa() {
    const res = await sb.auth.mfa.listFactors();
    if (res.error) throw res.error;
    for (const f of res.data.all || []) {
      const un = await sb.auth.mfa.unenroll({ factorId: f.id });
      if (un.error) throw un.error;
    }
    savePrefs({ mfa: false });
    await log('access', 'turned off two-step sign in for', me().name);
    toast('Two-step sign in is off.');
  }

  async function resetPassword() {
    const res = await sb.auth.resetPasswordForEmail(me().email, { redirectTo: window.location.origin + '/auth/callback?next=' + encodeURIComponent('/auth/setup?type=recovery') });
    toast(res.error ? res.error.message : 'Password reset link sent to ' + me().email + '.');
  }
  async function signOut(scope) {
    await sb.auth.signOut({ scope: scope || 'local' });
    window.location.href = window.location.origin + '/login';
  }

  // ---------- Admin ----------
  async function saveRoleChanges(changes) {
    try {
      check(await sb.rpc('save_role_changes', { p_workspace: ws(), p_changes: changes }));
      toast('Role settings saved.');
      await reload();
    } catch (err) { fail(err); throw err; }
  }
  async function setRoleViews(uiRole, views, text, label) {
    try {
      check(await sb.from('role_board_config').update({ views: views }).eq('workspace_id', ws()).in('role', DB_ROLES[uiRole]));
      await log('admin', text, label);
      reload();
      return true;
    } catch (err) { fail(err); return false; }
  }
  // Edit property for built-in columns (step 5): which roles see the column, and its property settings.
  async function setRoleColumns(uiRole, cols, text, label) {
    setD((d) => ({ ...d, roleConfigs: d.roleConfigs.map((rc) => (DB_ROLES[uiRole].indexOf(rc.role) >= 0 ? { ...rc, columns: cols } : rc)) }));
    try {
      check(await sb.from('role_board_config').update({ columns: cols }).eq('workspace_id', ws()).in('role', DB_ROLES[uiRole]));
      if (text) await log('admin', text, label || '');
      return true;
    } catch (err) { fail(err); return false; }
  }
  // "Save for <role> view": this view becomes the role's starting view (role_board_config.view_state[view]).
  async function saveRoleView(uiRole, view, state, label) {
    const rows = getD().roleConfigs.filter((rc) => DB_ROLES[uiRole].indexOf(rc.role) >= 0);
    const clean = JSON.parse(JSON.stringify(state || {}));
    setD((d) => ({ ...d, roleConfigs: d.roleConfigs.map((rc) => (DB_ROLES[uiRole].indexOf(rc.role) >= 0 ? { ...rc, view_state: { ...(rc.view_state || {}), [view]: clean } } : rc)) }));
    try {
      for (const rc of rows) {
        check(await sb.from('role_board_config').update({ view_state: { ...(rc.view_state || {}), [view]: clean } }).eq('workspace_id', ws()).eq('role', rc.role));
      }
      await log('admin', 'saved the starting ' + view + ' view for', label);
      toast('Saved as the starting ' + label + ' view. People who changed their own view keep theirs.');
    } catch (err) { fail(err); }
  }
  // Set default per role (column presets): merges a patch into the role's starting view instead of replacing it.
  async function patchRoleView(uiRole, view, patch, label, msg) {
    const rows = getD().roleConfigs.filter((rc) => DB_ROLES[uiRole].indexOf(rc.role) >= 0);
    const next = (rc) => ({ ...(rc.view_state || {}), [view]: { ...((rc.view_state || {})[view] || {}), ...patch } });
    setD((d) => ({ ...d, roleConfigs: d.roleConfigs.map((rc) => (DB_ROLES[uiRole].indexOf(rc.role) >= 0 ? { ...rc, view_state: next(rc) } : rc)) }));
    try {
      for (const rc of rows) {
        check(await sb.from('role_board_config').update({ view_state: next(rc) }).eq('workspace_id', ws()).eq('role', rc.role));
      }
      await log('admin', 'changed the starting columns for', label);
      if (msg) toast(msg);
    } catch (err) { fail(err); }
  }
  // Saved column presets (Save current as preset), shared across the workspace.
  function saveColumnPresets(list, text, name) {
    return updateSettings({ column_presets: list }, text, name);
  }
  function setColumnConfig(key, patch) {
    const all = getD().settings.column_config || {};
    return updateSettings({ column_config: { ...all, [key]: { ...(all[key] || {}), ...patch } } });
  }
  async function updateSettings(patch, text, target) {
    setD((d) => ({ ...d, settings: { ...d.settings, ...patch } }));
    try {
      check(await sb.from('workspace_settings').update(patch).eq('workspace_id', ws()));
      if (text) await log('admin', text, target || '');
    } catch (err) { fail(err); }
  }
  // Workload > Deadline defaults. Saves the setting, then moves the edit or thumbnail date on open projects whose stored
  // date still matches the old rule (edit = film + days, thumbnail = publish - days). Dates someone set by hand stay.
  async function setDeadlineDays(kind, from, to) {
    const D = getD();
    const col = kind === 'edit' ? 'edit_days' : 'thumb_days';
    const add = (iso, n) => { const x = new Date(iso.slice(0, 10) + 'T00:00:00'); x.setDate(x.getDate() + n); return isoOf(x); };
    const open = D.rows.filter((r) => !r.archived && r.status !== 'Live' && r.iso);
    const moves = kind === 'edit'
      ? open.filter((r) => r.iso.film && r.iso.editDue && r.editStatus !== 'Approved' && r.iso.editDue === add(r.iso.film, from)).map((r) => [r, add(r.iso.film, to)])
      : open.filter((r) => r.iso.pub && r.iso.thumbDue && r.thumb !== 'Done' && r.iso.thumbDue === add(r.iso.pub, -from)).map((r) => [r, add(r.iso.pub, -to)]);
    setD((d) => ({ ...d, settings: { ...d.settings, [col]: to } }));
    try {
      check(await sb.from('workspace_settings').update({ [col]: to }).eq('workspace_id', ws()));
      for (const [r, iso] of moves) {
        if (kind === 'edit') check(await sb.from('project_edits').update({ edit_due: iso }).eq('project_id', r.id));
        else check(await sb.from('project_thumbnails').update({ thumb_due: iso }).eq('project_id', r.id));
      }
      await log('admin', 'set ' + (kind === 'edit' ? 'edits due ' + to + (to === 1 ? ' day' : ' days') + ' after film' : 'thumbnails due ' + to + (to === 1 ? ' day' : ' days') + ' before publish') + ' and moved', moves.length + (moves.length === 1 ? ' date' : ' dates'));
      toast(moves.length ? 'Moved ' + moves.length + (kind === 'edit' ? ' edit' : ' thumbnail') + (moves.length === 1 ? ' date.' : ' dates.') : 'Saved. No open dates followed the old rule.');
      reload();
    } catch (err) { fail(err); }
  }

  // Workload > Needs attention > Nudge: emails the sponsor's approvers once per 24 hours (nudge_sponsor RPC).
  async function nudgeSponsor(r) {
    try {
      const n = check(await sb.rpc('nudge_sponsor', { p_project: r.id }));
      patchRow(r.id, { nudgedAt: new Date().toISOString() });
      sendEmails();
      await log('approval', 'sent an approval reminder to ' + (r.sponsor || 'the sponsor') + ' for', r.title, { projectId: r.id });
      toast('Reminder sent to ' + n + (n === 1 ? ' person' : ' people') + ' at ' + (r.sponsor || 'the sponsor') + '.');
      reload();
    } catch (err) { toast((err && err.message) || 'The reminder did not send.'); }
  }

  // Today's Workload tile numbers, for the sparklines. Quiet: a failure only means one missing point.
  async function saveWorkloadSnapshot(v) {
    const day = isoOf(new Date());
    const row = { workspace_id: ws(), day, active: v.active, due_week: v.week, late: v.late, unassigned: v.unassigned, sponsor: v.sponsor, updated_at: new Date().toISOString() };
    const res = await sb.from('workload_snapshots').upsert(row, { onConflict: 'workspace_id,day' });
    if (res.error) { console.warn('workload_snapshots', res.error.message); return; }
    setD((d) => ({ ...d, workloadSnaps: (d.workloadSnaps || []).filter((x) => x.day !== day).concat([row]) }));
  }

  async function updateAccount(raw, patch, text) {
    setD((d) => ({ ...d, accounts: d.accounts.map((a) => (a.id === raw.id ? { ...a, ...patch } : a)) }));
    try {
      check(await sb.from('accounts').update(patch).eq('id', raw.id));
      await log('access', text, raw.name);
      reload();
    } catch (err) { fail(err); }
  }
  // Clients & Sponsors > Projects: link an unsponsored project to a sponsor from its account, or unlink one.
  async function linkSponsor(acct, r) {
    try {
      check(await sb.from('sponsorships').insert({ project_id: r.id, account_id: acct.id }));
      await log('admin', 'linked ' + r.title + ' to', acct.name);
      reload();
    } catch (err) { fail(err); }
  }
  async function unlinkSponsor(acct, r) {
    try {
      check(await sb.from('sponsorships').delete().eq('id', r.sponsorshipId));
      await log('admin', 'unlinked ' + r.title + ' from', acct.name);
      reload();
    } catch (err) { fail(err); }
  }
  async function removeAccount(raw) {
    try {
      check(await sb.from('accounts').delete().eq('id', raw.id));
      await log('deletion', 'removed the account', raw.name);
      reload();
    } catch (err) { fail(err); }
  }
  // Contact email is optional, so pickers can add an account by name alone. Clashes are checked before the insert so
  // a failed brand kit or channel never leaves an orphan account behind. Returns the account plus its brand kit id.
  async function addAccount({ name, type, contact_email, contact_name }) {
    const D = getD();
    const lower = name.toLowerCase();
    if (D.accounts.some((x) => x.name.toLowerCase() === lower)) throw new Error('An account named ' + name + ' already exists.');
    const kitClash = D.brands.find((b) => b.name === name && (b.account_id || (type === 'sponsor' && b.kind !== 'sponsor')));
    if (kitClash) throw new Error('The ' + name + ' brand kit already belongs to ' + (kitClash.kind === 'channel' ? 'a channel' : 'another account') + '.');
    const chClash = D.channels.find((x) => x.name.toLowerCase() === lower && x.owner_account_id);
    if (type === 'client' && chClash) throw new Error('The ' + chClash.name + ' channel already belongs to another client.');
    const a = check(await sb.from('accounts').insert({ workspace_id: ws(), name, type, contact_email: contact_email || '', contact_name: contact_name || '', portal_status: 'off', allow_approve: type === 'sponsor' }).select().single());
    if (type === 'client') await ownChannel(a);
    else {
      const loose = D.brands.find((b) => b.name === name && !b.account_id);
      const kit = loose
        ? check(await sb.from('brand_kits').update({ account_id: a.id }).eq('id', loose.id).select().single())
        : check(await sb.from('brand_kits').insert({ workspace_id: ws(), name, kind: 'sponsor', account_id: a.id }).select().single());
      a.kitId = kit.id;
    }
    await log('admin', 'added the ' + (type === 'client' ? 'client' : 'sponsor') + ' account', name);
    await reload();
    return a;
  }
  // Inline "Add sponsor / client" in pickers: reuses an account of that name when its type matches.
  async function quickAddAccount(name, type, email) {
    if (me().uiRole === 'manager') {
      const account = check(await sb.rpc('manager_save_account', { p_workspace: ws(), p_name: name, p_type: type, p_email: email || '' }));
      await reload();
      return account;
    }
    const have = getD().accounts.find((x) => x.name.toLowerCase() === name.toLowerCase());
    if (have) {
      if (have.type !== type) throw new Error(have.name + ' is already a ' + have.type + '. Change its type in Clients & Sponsors.');
      const kit = getD().brands.find((b) => b.account_id === have.id);
      return Object.assign({}, have, { kitId: kit ? kit.id : null });
    }
    return addAccount({ name, type, contact_email: email || '' });
  }
  // A client owns the channel named after it: an unowned channel of that name is claimed, otherwise one is made.
  async function ownChannel(a) {
    const have = getD().channels.find((x) => x.name.toLowerCase() === a.name.toLowerCase());
    if (have && have.owner_account_id && have.owner_account_id !== a.id) throw new Error('The ' + have.name + ' channel already belongs to another client.');
    const ch = have
      ? check(await sb.from('channels').update({ owner_account_id: a.id }).eq('id', have.id).select().single())
      : check(await sb.from('channels').insert({ workspace_id: ws(), name: a.name, owner_account_id: a.id, sort: 100 }).select().single());
    // Reuse the channel's kit, else the account's own (a sponsor turning client already has one), else one of its name.
    const brands = getD().brands;
    const kit = brands.find((b) => b.channel_id === ch.id) || brands.find((b) => b.account_id === a.id) || brands.find((b) => b.name === a.name);
    if (kit && kit.account_id && kit.account_id !== a.id) throw new Error('The ' + kit.name + ' brand kit already belongs to another account.');
    if (kit) check(await sb.from('brand_kits').update({ kind: 'channel', channel_id: ch.id, account_id: a.id }).eq('id', kit.id));
    else check(await sb.from('brand_kits').insert({ workspace_id: ws(), name: a.name, kind: 'channel', channel_id: ch.id, account_id: a.id }));
  }
  // Clients & Sponsors > Edit: name, contact and type. A rename carries the owned channel and the brand kit of the
  // same name along; an email change drops a pending invite to the old contact; a type change moves the channel.
  async function saveAccountDetails(raw, { name, contact_email, contact_name, type }) {
    if (me().uiRole === 'manager') {
      const account = check(await sb.rpc('manager_save_account', { p_workspace: ws(), p_account: raw.id, p_name: name, p_type: type, p_email: contact_email || '', p_contact: contact_name || '' }));
      await reload();
      return account;
    }
    const res = await sb.from('accounts').update({ name, contact_email, contact_name, type, ...(type !== raw.type ? { allow_approve: type === 'sponsor' } : {}) }).eq('id', raw.id);
    if (res.error) throw new Error(res.error.code === '23505' ? 'That name is taken.' : res.error.message);
    const a = { ...raw, name, contact_email, contact_name, type };
    if (name !== raw.name) {
      check(await sb.from('channels').update({ name }).eq('owner_account_id', raw.id).eq('name', raw.name));
      const kit = await sb.from('brand_kits').update({ name }).eq('account_id', raw.id).eq('name', raw.name);
      if (kit.error && kit.error.code !== '23505') throw kit.error;
    }
    if (raw.contact_email && contact_email.toLowerCase() !== raw.contact_email.toLowerCase()) {
      check(await sb.from('invitations').delete().eq('account_id', raw.id).is('accepted_at', null).eq('email', raw.contact_email.toLowerCase()));
    }
    if (type !== raw.type) {
      if (type === 'client') await ownChannel(a);
      else {
        check(await sb.from('channels').update({ owner_account_id: null }).eq('owner_account_id', raw.id));
        check(await sb.from('brand_kits').update({ kind: 'sponsor', channel_id: null }).eq('account_id', raw.id));
      }
    }
    const what = [name !== raw.name && 'name', (contact_email !== (raw.contact_email || '') || contact_name !== (raw.contact_name || '')) && 'contact', type !== raw.type && 'type'].filter(Boolean);
    if (what.length) await log('admin', 'changed the ' + what.join(' and ') + ' of', name);
    await reload();
    return a;
  }
  async function readEditorMonth(workspace, month) {
    const query = (table, target = month) => sb.from(table).select('*').eq('workspace_id', workspace).eq('billing_month', target + '-01');
    const [entries, terms, links, previousTerms, decisions, statements] = await Promise.all([
      readAll(() => query('editor_billing_lines').order('approved_at').order('id')),
      readAll(() => query('editor_monthly_terms').order('editor_id')),
      readAll(() => query('editor_reconciliation_links').order('editor_id')),
      readAll(() => query('editor_monthly_terms', priorBillingMonth(month)).order('editor_id')),
      readAll(() => query('editor_credit_decisions').order('id', { ascending: false })),
      readAll(() => query('editor_month_statements').order('editor_id').order('version', { ascending: false })),
    ]);
    for (const result of [entries, terms, links, previousTerms, decisions, statements]) if (result.error) throw new Error(result.error.message);
    return { entries: entries.data, terms: terms.data, links: links.data, previousTerms: previousTerms.data, decisions: decisions.data, statements: statements.data };
  }

  const decideEditorCredit = args => sb.rpc('decide_editor_credit', args);
  const previewEditorStatement = args => sb.rpc('preview_editor_statement', args);
  const saveEditorStatement = args => sb.rpc('save_editor_statement', args);
  const confirmEditorTerms = row => sb.from('editor_monthly_terms').insert(row);
  const linkEditorPayout = row => sb.from('editor_reconciliation_links').upsert(row, { onConflict: 'workspace_id,editor_id,billing_month' });
  // Finance > Videos to pay. Month balances are read for every month so unpaid earlier months carry forward.
  async function readEditorPayables(workspace, month) {
    const [lines, months] = await Promise.all([
      readAll(() => sb.from('editor_payable_lines').select('*').eq('workspace_id', workspace).eq('billing_month', month + '-01').order('approved_at').order('id')),
      readAll(() => sb.from('editor_payable_months').select('*').eq('workspace_id', workspace).lte('billing_month', month + '-01').order('billing_month').order('editor_id')),
    ]);
    for (const result of [lines, months]) if (result.error) throw new Error(result.error.message);
    return { lines: lines.data, months: months.data };
  }
  // Records the payout in Contractor payouts. No money moves from here.
  async function settleEditorPayables(args, name) {
    const result = await sb.rpc('settle_editor_payables', args);
    if (result.error) return result;
    await log('approval', args.p_status === 'paid' ? 'recorded a paid payout for' : 'scheduled a payout for', name || '');
    reload();
    return result;
  }
  // The Designers side of Videos to pay. Rows carry the designer as editor_id so lib/studio/editor-payables.js groups both.
  async function readDesignerPayables(workspace, month) {
    const [lines, months] = await Promise.all([
      readAll(() => sb.from('designer_payable_lines').select('*').eq('workspace_id', workspace).eq('billing_month', month + '-01').order('approved_at').order('id')),
      readAll(() => sb.from('designer_payable_months').select('*').eq('workspace_id', workspace).lte('billing_month', month + '-01').order('billing_month').order('designer_id')),
    ]);
    for (const result of [lines, months]) if (result.error) throw new Error(result.error.message);
    return { lines: lines.data.map(row => ({ ...row, editor_id: row.designer_id, editor_name: row.designer_name })), months: months.data.map(row => ({ ...row, editor_id: row.designer_id })) };
  }
  async function settleDesignerPayables({ p_editor, ...args }, name) {
    const result = await sb.rpc('settle_designer_payables', { ...args, p_designer: p_editor });
    if (result.error) return result;
    await log('approval', args.p_status === 'paid' ? 'recorded a paid payout for' : 'scheduled a payout for', name || '');
    reload();
    return result;
  }
  async function setDesignerRate(args, name) {
    const result = await sb.rpc('set_designer_rate', args);
    if (!result.error) await log('admin', 'set the thumbnail rate for', name || '');
    return result;
  }

  // Finance records from the record dialog. Throw on failure so the dialog keeps the draft and shows why.
  async function saveFinRecord(table, id, row, text, target) {
    const res = id ? check(await sb.from(table).update(row).eq('id', id).select('id').single())
      : check(await sb.from(table).insert({ workspace_id: ws(), ...row }).select('id').single());
    await log('admin', text, target || '');
    await reload();
    return res.id;
  }
  async function saveBudget(projectId, budgetCents, spentCents, editing) {
    const row = { project_id: projectId, budget_cents: budgetCents, spent_cents: spentCents };
    check(editing ? await sb.from('project_finance').update(row).eq('project_id', projectId) : await sb.from('project_finance').insert(row));
    await log('admin', editing ? 'updated the budget for' : 'added a budget for', (getD().rows.find((r) => r.id === projectId) || {}).title || '');
    await reload();
  }
  async function deleteFinRecord(table, id, text, target) {
    check(await sb.from(table).delete().eq(table === 'project_finance' ? 'project_id' : 'id', id));
    await log('deletion', text, target || '');
    await reload();
  }
  // Emails the invoice (or a reminder) through the server and Resend. Resolves { sent, error }.
  async function sendInvoice(id, reminder, previousReceipt) {
    const res = await fetch('/api/finance/invoices/send', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, reminder: !!reminder, previousReceipt }) });
    const out = await res.json().catch(() => ({}));
    await reload();
    if (!res.ok) return { sent: false, error: out.error || 'The request failed (' + res.status + ').' };
    if (out.sent) toast((reminder ? 'Reminder emailed to ' : 'Invoice emailed to ') + out.to + '.');
    return out;
  }

  // ---------- Templates and checklists ----------
  async function saveTemplate(raw, row) {
    if (raw) check(await sb.from('templates').update(row).eq('id', raw.id));
    else check(await sb.from('templates').insert({ workspace_id: ws(), ...row }));
    await log('admin', raw ? 'updated the template' : 'created the template', row.name);
    toast(raw ? 'Saved the ' + row.name + ' template.' : 'Created the ' + row.name + ' template.');
    await reload();
  }
  async function deleteTemplate(raw) {
    check(await sb.from('templates').delete().eq('id', raw.id));
    await log('deletion', 'deleted the template', raw.name);
    await reload();
  }
  const patchChecks = (pid, fn) => setD((d) => ({ ...d, checklist: { ...(d.checklist || {}), [pid]: fn((d.checklist || {})[pid] || []) } }));
  // Opening a project's Comments marks them seen (project_reads), which clears the unread dot on its card.
  async function markSeen(r) {
    const at = new Date().toISOString();
    setD((d) => ({ ...d, seen: { ...(d.seen || {}), [r.id]: at } }));
    try { check(await sb.from('project_reads').upsert({ project_id: r.id, user_id: me().id, seen_at: at }, { onConflict: 'project_id,user_id' })); } catch { /* read state is best effort */ }
  }
  // Who the @ picker can offer on a project. A reload clears this, so a change of editor shows up on the next @.
  async function loadMentionables(r) {
    if ((getD().mentionables || {})[r.id]) return;
    setD((d) => ({ ...d, mentionables: { ...(d.mentionables || {}), [r.id]: [] } }));
    const res = await sb.rpc('mention_candidates', { p: r.id });
    if (res.error) { console.warn('mention_candidates', res.error.message); return; }
    setD((d) => ({ ...d, mentionables: { ...(d.mentionables || {}), [r.id]: res.data || [] } }));
  }
  async function toggleCheck(r, item) {
    const done = item.done_at ? null : new Date().toISOString();
    patchChecks(r.id, (list) => list.map((x) => (x.id === item.id ? { ...x, done_at: done, done_by: done ? me().id : null } : x)));
    try {
      check(await sb.from('project_checklist').update({ done_at: done }).eq('id', item.id));
      await log('project', (done ? 'checked off ' : 'unchecked ') + item.label + ' on', r.title, { projectId: r.id });
    } catch (err) { fail(err); }
  }
  async function addCheck(r, label) {
    const text = String(label || '').trim();
    if (!text) return;
    const list = (getD().checklist || {})[r.id] || [];
    const row = { id: crypto.randomUUID(), project_id: r.id, label: text, sort: (list.length ? Math.max(...list.map((x) => x.sort)) : 0) + 10 };
    patchChecks(r.id, (l) => l.concat([{ ...row, done_at: null }]));
    try { check(await sb.from('project_checklist').insert(row)); } catch (err) { fail(err); }
  }
  async function removeCheck(r, item) {
    patchChecks(r.id, (list) => list.filter((x) => x.id !== item.id));
    try { check(await sb.from('project_checklist').delete().eq('id', item.id)); } catch (err) { fail(err); }
  }
  // Starts a checklist on an existing project from a template's steps (projects made before checklists existed).
  async function applyTemplate(r, tpl) {
    const steps = (tpl.steps || []).filter(Boolean);
    if (!steps.length) return toast('That template has no steps.');
    try {
      check(await sb.from('project_checklist').insert(steps.map((label, i) => ({ project_id: r.id, label, sort: (i + 1) * 10 }))));
      await log('project', 'added the ' + tpl.name + ' checklist to', r.title, { projectId: r.id });
      reload();
    } catch (err) { fail(err); }
  }

  // A project's Social post for Buffer (project_publish). The Publish to Buffer automation sends it.
  async function savePublish(r, patch) {
    setD((d) => ({ ...d, publish: { ...(d.publish || {}), [r.id]: { ...((d.publish || {})[r.id] || { caption: '', buffer_channel_ids: [], schedule: 'queue', post_time: '09:00', youtube_title: '' }), ...patch, project_id: r.id } } }));
    try { check(await sb.from('project_publish').upsert({ project_id: r.id, ...patch }, { onConflict: 'project_id' })); } catch (err) { fail(err); reload(); }
  }
  // Copies the newest Final in the project's Drive folder into its Files and chooses it for Buffer drafts.
  const driveImports = new Map(); // project id -> whether to import again afterwards
  // `dropped` is a finished video that just landed in Drive: its upload is already in the log, and one that lands while
  // another import runs is imported after it.
  async function importDriveFinal(r, dropped) {
    if (driveImports.has(r.id)) {
      if (dropped) driveImports.set(r.id, true); else toast('The Final is already being imported.');
      return;
    }
    driveImports.set(r.id, false);
    toast(dropped ? 'Saved to Google Drive. Adding it to Files…' : 'Importing the Final from Drive…');
    try {
      const res = await fetch('/api/integrations/drive/final', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ project: r.id }) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'The Final could not be imported from Drive.');
      if (!body.reused && !dropped) await log('project', 'imported the Final ' + body.name + ' from Drive for', r.title, { projectId: r.id, event: 'status' });
      toast((body.reused ? 'Already imported: ' : 'Imported ') + body.name + (body.selected ? '. It is chosen for Buffer drafts.' : '.'));
      await reload();
    } catch (err) { fail(err); } finally {
      const again = driveImports.get(r.id);
      driveImports.delete(r.id);
      if (again) void importDriveFinal(r, true);
    }
  }
  // Writes the blank caption from the project's script or brief. A caption typed meanwhile is kept and shown.
  async function writeCaption(r) {
    try {
      const res = await fetch('/api/integrations/buffer/caption', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ project: r.id }) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'The caption could not be written. Try again.');
      setD((d) => ({ ...d, publish: { ...(d.publish || {}), [r.id]: { buffer_channel_ids: [], schedule: 'queue', post_time: '09:00', youtube_title: '', ...((d.publish || {})[r.id] || {}), caption: body.caption, project_id: r.id } } }));
      toast(body.saved ? 'Caption written from the ' + body.from + '. Read it before it goes out.' : 'Someone added a caption while this one was being written, so theirs was kept.');
    } catch (err) { fail(err); }
  }
  async function reviewBufferDraft(row, decision) {
    if (decision === 'replace') {
      const res = await fetch('/api/integrations/buffer/draft-media', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ publication: row.publication, asset: row.selectedId, expectedReviews: row.reviewCount }) });
      const body = await res.json();
      if (!res.ok) { await reload(); throw new Error(body.error || 'Buffer media update failed.'); }
    } else {
      check(await sb.rpc('review_buffer_draft_version', { p_publication: row.publication, p_asset: row.selectedId,
        p_decision: decision, p_expected_reviews: row.reviewCount }));
    }
    await reload();
  }
  async function mapBufferDraftChannel(channel, brandId) {
    try {
      let q = sb.from('buffer_channels').update({ draft_brand_id: brandId }).eq('id', channel.id).eq('workspace_id', ws());
      q = channel.draft_brand_id ? q.eq('draft_brand_id', channel.draft_brand_id) : q.is('draft_brand_id', null);
      check(await q.select('id').single());
      await reload();
    } catch (err) { fail(err); reload(); }
  }
  // Lets a channel that already got this project's post be posted again the next time the workflow runs.
  async function clearPublication(r, row) {
    try {
      check(await sb.from('buffer_publications').update({ status: 'cleared' }).eq('id', row.id));
      await log('project', 'allowed a new Buffer post to ' + (row.channelLabel || row.service) + ' on', r.title, { projectId: r.id });
      reload();
    } catch (err) { fail(err); }
  }

  // Content cards added by hand (content_entries). The row is saved first, so a new card has an id for its banner
  // folder (content-covers/<workspace>/<card>/); then the new image uploads and the old one is removed.
  // cover: { file } to set a new image, { remove: true } to drop the current one, or nothing to keep it.
  async function saveContentEntry(id, row, cover = {}, oldPath = null, onSaved = () => {}) {
    // Validate before inserting, then publish the committed identity before any
    // fallible banner/log/reload work so a retry updates this same card.
    if (cover.file && !/^image\//.test(cover.file.type || '')) throw new Error('Banners must be an image file.');
    if (cover.file && cover.file.size > COVER_MAX) throw new Error('Banners can be up to 10 MB.');
    const res = id ? check(await sb.from('content_entries').update(row).eq('id', id).select('id').single())
      : check(await sb.from('content_entries').insert({ workspace_id: ws(), ...row }).select('id').single());
    const eid = res.id;
    onSaved(eid);
    if (cover.file) {
      const f = cover.file;
      const ext = (f.name.match(/\.([A-Za-z0-9]+)$/) || [, 'jpg'])[1].toLowerCase();
      const path = ws() + '/' + eid + '/cover-' + Date.now() + '.' + ext;
      const up = await sb.storage.from('content-covers').upload(path, f, { upsert: false, contentType: f.type || undefined });
      if (up.error) throw new Error('The card saved, but the banner image did not upload: ' + up.error.message);
      check(await sb.from('content_entries').update({ cover_path: path }).eq('id', eid));
    } else if (cover.remove && oldPath) {
      check(await sb.from('content_entries').update({ cover_path: null }).eq('id', eid));
    }
    if (oldPath && (cover.file || cover.remove)) await sb.storage.from('content-covers').remove([oldPath]);
    await log('project', id ? 'updated the content card' : 'added the content card', row.title, { projectId: row.project_id || null });
    await reload();
    return eid;
  }
  async function deleteContentEntry(id, title, coverPath) {
    check(await sb.from('content_entries').delete().eq('id', id));
    if (coverPath) await sb.storage.from('content-covers').remove([coverPath]);
    await log('deletion', 'deleted the content card', title);
    await reload();
  }

  async function setFinStatus(table, id, status, text, target) {
    try {
      check(await sb.from(table).update({ status }).eq('id', id));
      await log(status === 'paid' || status === 'scheduled' ? 'approval' : 'admin', text, target);
      reload();
    } catch (err) { fail(err); }
  }
  async function updateAutomation(raw, patch, text) {
    setD((d) => ({ ...d, automations: d.automations.map((a) => (a.id === raw.id ? { ...a, ...patch } : a)) }));
    try {
      check(await sb.from('automations').update(patch).eq('id', raw.id));
      await log('admin', text, patch.name || raw.name);
      return true;
    } catch (err) { fail(err); return false; }
  }
  // Test run: the server describes what each action would do on the newest project, and saves it as a test run.
  // flow: the flow builder's unsaved graph; the builder shows the result in its own panel, so no toast.
  async function testAutomation(id, flow, projectId) {
    const out = await postJson('/api/automations/' + id + '/test', flow ? { flow, projectId } : {});
    const steps = ((out.run || {}).output || {}).steps || [];
    if (!flow) toast(steps.length ? 'Test run: ' + steps.map((x) => (x.ok ? '' : 'Failed: ') + x.detail).join(' ') : 'Test run finished. ' + ((out.run || {}).error || ''));
    await reload();
    return out.run;
  }
  // from 'start': a new run from the first step (returns { runId }); otherwise the failed run resumes where it stopped.
  async function retryRun(run, from) {
    let out = null;
    try {
      out = await postJson('/api/automations/runs/' + run.id + '/retry', from ? { from } : {});
      toast(from === 'start' ? 'Started a new run.' : 'Retried the run.');
    } catch (err) { toast(err.message); }
    await reload();
    return out;
  }
  // A Super Admin's decision on a waiting approval step (the id is the run's). body: an edited message to send instead.
  async function decideApproval(approval, decision, body) {
    try {
      await postJson('/api/automations/approvals/' + approval.id, { decision, stepId: approval.stepId, askedAt: approval.waitingSince, ...(typeof body === 'string' ? { body } : {}) });
      await reload();
      return true;
    } catch (err) { toast(err.message); await reload(); return false; }
  }
  async function deleteAutomation(raw) {
    setD((d) => ({ ...d, automations: d.automations.filter((a) => a.id !== raw.id) }));
    try {
      check(await sb.from('automations').delete().eq('id', raw.id));
      await log('deletion', 'deleted the automation', raw.name);
    } catch (err) { fail(err); }
  }
  // Flow builder (components/studio/FlowBuilder.jsx): the graph goes in flow; trigger, actions and the card summary
  // are compiled from it so the runner and the Automations cards keep reading the columns they always have.
  // Returns the saved row. New automations start as drafts; processes and ideas never run, so they stay off.
  async function saveFlow(raw, graph, meta) {
    const c = compileFlow(graph);
    const row = {
      name: meta.name, category: meta.category || (raw && raw.category) || 'custom', flow: graph, trigger: c.trigger, actions: c.actions,
      when_text: c.when_text, then_text: c.then_text, app: c.app,
    };
    if (graph.kind !== 'automation') Object.assign(row, { enabled: false, is_draft: false });
    if (meta.status === 'live') Object.assign(row, { enabled: true, is_draft: false });
    if (meta.status === 'off') Object.assign(row, { enabled: false, is_draft: false });
    if (meta.status === 'draft') Object.assign(row, { enabled: true, is_draft: true });
    try {
      if (raw?.revision_source_id && meta.status === 'live') {
        const id = check(await sb.rpc('apply_workflow_revision',{
          p_revision:raw.id,p_expected_flow:raw.flow,p_changes:row,
        }));
        await log('admin','applied the workflow revision',meta.name);
        await reload();
        return {id};
      }
      if (!raw && meta.revisionSource) row.revision_source_id = meta.revisionSource;
      const saved = raw
        ? check(await sb.from('automations').update(row).eq('id', raw.id).select('*').single())
        : check(await sb.from('automations').insert({ workspace_id: ws(), enabled: true, is_draft: graph.kind === 'automation', ...row }).select('*').single());
      setD((d) => ({ ...d, automations: raw ? d.automations.map((a) => (a.id === saved.id ? saved : a)) : d.automations.concat([saved]) }));
      // quiet: the builder's autosave of a draft, which would otherwise fill the Activity Log with one entry per pause in typing.
      if (!meta.quiet) await log('admin', raw ? (meta.status === 'live' ? 'turned on the automation' : 'edited the flow') : 'created the flow', saved.name);
      return saved;
    } catch (err) { fail(err); return null; }
  }
  async function createAutomation(row) {
    try {
      check(await sb.from('automations').insert({ workspace_id: ws(), ...row }));
      await log('admin', 'created the automation', row.name);
      await reload();
    } catch (err) { fail(err); throw err; }
  }
  // Integration keys go through the server: it checks the key with the provider, then stores it in Vault.
  async function integrationCall(provider, method, path, body) {
    const res = await fetch('/api/integrations/' + provider + (path || ''), {
      method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.error || 'The request failed (' + res.status + ').');
    return out;
  }
  async function saveIntegration(g, fields) {
    try {
      await integrationCall(g.provider, 'POST', '', { fields });
      toast(g.name + ' is connected.');
      await reload();
      return true;
    } catch (err) { toast(err.message); return { error: err.message || 'Could not connect. Try again.' }; }
  }
  // Providers connected by signing in (registry signIn): the server checks the client and answers with the provider's
  // sign-in page. Its callback returns to Workspace Settings with the result.
  async function signInIntegration(g, fields) {
    try {
      const { url } = await integrationCall(g.provider, 'POST', '/connect', { fields });
      window.location.assign(url);
      return true;
    } catch (err) { toast(err.message); return { error: err.message || 'Could not connect. Try again.' }; }
  }
  // The models an AI key can use. An empty apiKey means the saved key. Throws with the provider's reason.
  async function listModels(provider, apiKey) {
    const out = await integrationCall(provider, 'POST', '/models', { apiKey: apiKey || '' });
    return Array.isArray(out.models) ? out.models : [];
  }
  async function disconnectIntegration(g) {
    try {
      await integrationCall(g.provider, 'DELETE');
      toast(g.name + ' is disconnected. Its key was deleted.');
    } catch (err) { toast(err.message); }
    await reload();
  }
  // What a sync would bring over, grouped as checklists ({ groups }). Empty groups mean there is nothing to pick.
  async function previewSync(g) {
    const out = await integrationCall(g.provider, 'POST', '/sync', { preview: true });
    return Array.isArray(out.groups) ? out.groups : [];
  }
  // `pick` (group id -> item ids, from previewSync) limits what comes over. `quiet` skips the toast and the reload
  // and returns the outcome, so a caller syncing several at once can report them together (Performance > Sync now).
  async function syncIntegration(g, opts = {}) {
    let res;
    try {
      const out = await integrationCall(g.provider, 'POST', '/sync', opts.pick ? { pick: opts.pick } : undefined);
      res = { ok: true, msg: out.summary || g.name + ' is up to date.' };
    } catch (err) { res = { ok: false, msg: err.message }; }
    if (opts.quiet) return res;
    toast(res.msg);
    await reload();
    return res;
  }
  function exportCsv(rows, name) {
    const esc = (v) => { const t = v == null ? '' : String(v); return /[",\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
    const blob = new Blob([rows.map((r) => r.map(esc).join(',')).join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = String(name || 'export').toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-' + isoOf(new Date()) + '.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function saveWorkspace(w) {
    try {
      check(await sb.from('workspaces').update({ name: w.name }).eq('id', ws()));
      check(await sb.from('workspace_settings').update({ timezone: w.tz, default_view: w.view, week_start: w.week }).eq('workspace_id', ws()));
      await log('admin', 'saved workspace settings for', w.name);
      toast('Workspace settings saved.');
      await reload();
    } catch (err) { fail(err); throw err; }
  }
  async function removeStatus(x) {
    try {
      check(await sb.from('project_statuses').delete().eq('id', x.id));
      await log('deletion', 'removed the status', x.label);
      reload();
    } catch (err) { fail(err); }
  }
  async function addStatus(label, stage, sort) {
    try {
      check(await sb.from('project_statuses').insert({ workspace_id: ws(), label, stage, sort: sort + 100, color_token: 'gray' }));
      await log('admin', 'added the status', label);
      reload();
    } catch (err) { fail(err); }
  }
  // Status options from the board (step 4). Built-in statuses keep their name and group and cannot be deleted; the
  // database enforces that too (supabase/migrations/20261023000900_status_options.sql).
  const patchStatus = (id, patch) => setD((d) => ({ ...d, statuses: d.statuses.map((x) => (x.id === id ? { ...x, ...patch } : x)) }));
  async function saveStatus(st, patch, note) {
    const prevLabel = st.label;
    patchStatus(st.id, patch);
    // Projects on this status follow a new name or group (their board group comes from the status's stage).
    if ((patch.label && patch.label !== prevLabel) || patch.stage) {
      setD((d) => ({ ...d, rows: d.rows.map((r) => (r.statusId === st.id ? { ...r, status: patch.label || r.status, g: patch.stage ? STAGE_ID[patch.stage] || r.g : r.g } : r)) }));
    }
    try {
      check(await sb.from('project_statuses').update(patch).eq('id', st.id));
      if (note) await log('admin', note, patch.label || prevLabel);
    } catch (err) { fail(err); }
  }
  // Adds a status at the end of its group and returns it at once.
  function createStatus(label, stage, tone) {
    const name = (label || '').trim();
    const D = getD();
    if (!name) return null;
    if (D.statuses.some((x) => x.label.toLowerCase() === name.toLowerCase())) { toast('There is already a status named ' + name + '.'); return null; }
    const inStage = D.statuses.filter((x) => x.stage === stage);
    const after = inStage.length ? inStage[inStage.length - 1].sort : Math.max(0, ...D.statuses.map((x) => x.sort));
    const st = { id: crypto.randomUUID(), workspace_id: ws(), label: name, stage, sort: after + 1, color_token: tone || 'gray', is_system: false, notify_sponsor: false, editors_can_set: false };
    setD((d) => ({ ...d, statuses: d.statuses.concat([st]).sort((a, b) => a.sort - b.sort) }));
    (async () => {
      try {
        check(await sb.from('project_statuses').insert(st));
        await log('admin', 'added the status', name);
      } catch (err) { fail(err); }
    })();
    return st;
  }
  // Saves a new order: ids in board order. Only rows whose sort changes are written.
  async function orderStatuses(ids) {
    const D = getD();
    const next = ids.map((id, i) => ({ id, sort: (i + 1) * 10 }));
    const changed = next.filter((n) => (D.statuses.find((x) => x.id === n.id) || {}).sort !== n.sort);
    setD((d) => ({ ...d, statuses: d.statuses.map((x) => { const n = next.find((y) => y.id === x.id); return n ? { ...x, sort: n.sort } : x; }).sort((a, b) => a.sort - b.sort) }));
    try {
      for (const n of changed) check(await sb.from('project_statuses').update({ sort: n.sort }).eq('id', n.id));
    } catch (err) { fail(err); }
  }
  async function setDefaultStatus(id) {
    setD((d) => ({ ...d, settings: { ...d.settings, default_status_id: id } }));
    try { check(await sb.from('workspace_settings').update({ default_status_id: id }).eq('workspace_id', ws())); } catch (err) { fail(err); }
  }
  // code is the client code for project numbers; blank lets the database make one from the name.
  async function addChannel(name, code) {
    const D = getD();
    check(await sb.from('channels').insert({ workspace_id: ws(), name, sort: (D.channels.length + 1) * 100, ...(code ? { job_prefix: code } : {}) }));
    await log('admin', 'added the channel', name);
    await reload();
  }
  // Workspace Settings > Client codes. Throws so the row can show why a code was refused.
  async function setClientCode(from, to) {
    check(await sb.rpc('set_client_code', { p_ws: ws(), p_old: from, p_new: to }));
    await log('admin', 'changed the client code ' + from + ' to', to);
    await reload();
  }
  async function removeField(f) {
    try {
      check(await sb.from('custom_fields').delete().eq('id', f.id));
      await log('deletion', 'deleted the custom field', f.label);
      reload();
    } catch (err) { fail(err); }
  }
  async function setFieldOnBoard(f, on) {
    setD((d) => ({ ...d, customFields: d.customFields.map((x) => (x.id === f.id ? { ...x, on_board: on } : x)) }));
    try {
      check(await sb.from('custom_fields').update({ on_board: on }).eq('id', f.id));
      await log('admin', (on ? 'added the column ' : 'removed the column ') + f.label + (on ? ' to' : ' from'), 'the board');
      toast(on ? f.label + ' is on the board.' : f.label + ' is off the board. Its values are kept.');
    } catch (err) { fail(err); }
  }
  async function setFieldRoles(f, uiRoles) {
    const roles = Array.from(new Set(['super_admin'].concat(...uiRoles.map((r) => DB_ROLES[r] || []))));
    setD((d) => ({ ...d, customFields: d.customFields.map((x) => (x.id === f.id ? { ...x, visible_roles: roles } : x)) }));
    try { check(await sb.from('custom_fields').update({ visible_roles: roles }).eq('id', f.id)); } catch (err) { fail(err); }
  }
  // Resolves to the new field's id (null on failure) so the board can point at the new column.
  // Kinds that store as another type keep which kind they are in config.kind (Email and Phone are text, and so on).
  // Created time and Last edited by are system columns: read-only, filled from projects.created_at and project_last_edit.
  const FIELD_KIND = { Email: 'email', Phone: 'phone', Relation: 'relation', Formula: 'formula', 'Created time': 'created_time', 'Last edited by': 'last_edited_by' };
  // Add a column step 2 can pass the options, settings and Visible to roles it collected before the column exists.
  async function addField({ label, type, onBoard, options, config, roles }) {
    try {
      const id = crypto.randomUUID();
      const visible = Array.from(new Set(['super_admin'].concat(...(roles || []).map((r) => DB_ROLES[r] || []))));
      const cfg = { ...(config || {}), ...(FIELD_KIND[type] ? { kind: FIELD_KIND[type] } : {}) };
      check(await sb.from('custom_fields').insert({ id, workspace_id: ws(), label, type: FIELD_TYPE_V[type] || 'text', on_board: !!onBoard, visible_roles: visible, editable_roles: ['super_admin'], sort: 100, config: cfg, ...(options && options.length ? { options } : {}) }));
      await log('admin', onBoard ? 'added the board column' : 'added the custom field', label);
      await reload();
      if (onBoard) toast('Added the ' + label + ' column.');
      return id;
    } catch (err) { fail(err); return null; }
  }
  // Header menu schema actions (Super Admin). Type changes, duplicates and deletes run as database functions so the
  // values convert or copy in the same transaction (supabase/migrations/20261023000600_field_schema_actions.sql).
  async function renameField(f, label) {
    const next = (label || '').trim();
    const prev = f.label;
    if (!next || next === prev) return;
    setD((d) => ({ ...d, customFields: d.customFields.map((x) => (x.id === f.id ? { ...x, label: next } : x)) }));
    try {
      check(await sb.from('custom_fields').update({ label: next }).eq('id', f.id));
      await log('admin', 'renamed the column ' + prev + ' to', next);
    } catch (err) { fail(err); }
  }
  async function changeFieldType(f, type) {
    const t = FIELD_TYPE_V[type] || 'text';
    if (t === f.type) return;
    setD((d) => ({ ...d, customFields: d.customFields.map((x) => (x.id === f.id ? { ...x, type: t } : x)) }));
    try {
      check(await sb.rpc('change_field_type', { p_field: f.id, p_type: t }));
      // A new type ends the old kind (an Email column changed to Number is a plain Number).
      if ((f.config || {}).kind) {
        const rest = { ...f.config };
        delete rest.kind;
        check(await sb.from('custom_fields').update({ config: rest }).eq('id', f.id));
      }
      await log('admin', 'changed the column type to ' + type + ' for', f.label);
      await reload();
    } catch (err) { fail(err); }
  }
  async function duplicateField(f) {
    try {
      const id = check(await sb.rpc('duplicate_field', { p_field: f.id }));
      await log('admin', 'duplicated the column', f.label);
      await reload();
      return id;
    } catch (err) { fail(err); return null; }
  }
  // Deletes right away; the toast's Undo puts the column and its values back from the snapshot.
  async function deleteField(f) {
    setD((d) => ({ ...d, customFields: d.customFields.filter((x) => x.id !== f.id) }));
    try {
      const snap = check(await sb.rpc('delete_field', { p_field: f.id }));
      await log('deletion', 'deleted the column', f.label);
      toast('Deleted the ' + f.label + ' column.', { label: 'Undo', run: () => restoreField(snap, f.label) });
      reload();
    } catch (err) { fail(err); }
  }
  async function restoreField(snap, label) {
    try {
      check(await sb.rpc('restore_field', { p_snapshot: snap }));
      await log('admin', 'restored the column', label);
      await reload();
      toast('Restored the ' + label + ' column.');
    } catch (err) { fail(err); }
  }
  // Select and Multi select (step 3). Values store option labels, so renaming, deleting or merging an option also
  // rewrites values; those run as database functions (supabase/migrations/20261023000800_select_options.sql).
  // Creating, recoloring, reordering and the sort mode only write custom_fields.options and config.
  const patchField = (id, patch) => setD((d) => ({ ...d, customFields: d.customFields.map((x) => (x.id === id ? { ...x, ...patch } : x)) }));
  const fieldNow = (f) => getD().customFields.find((x) => x.id === f.id) || f;
  const optsOf = (f) => (Array.isArray(fieldNow(f).options) ? fieldNow(f).options : []);
  const shown = (raw) => (raw == null ? '' : Array.isArray(raw) ? raw.join(', ') : String(raw));
  // Rewrites one field's stored values on every row in view, for the optimistic part of an option change.
  const remapValues = (f, fn) => setD((d) => ({ ...d, rows: d.rows.map((r) => {
    const cur = (r.cf || {})[f.id];
    if (cur == null) return r;
    const next = fn(cur);
    const empty = next == null || next === '' || (Array.isArray(next) && !next.length);
    return { ...r, [f.id]: empty ? '' : shown(next), cf: { ...r.cf, [f.id]: empty ? null : next } };
  }) }));
  async function saveOptions(f, options, note) {
    patchField(f.id, { options });
    try {
      check(await sb.from('custom_fields').update({ options }).eq('id', f.id));
      if (note) await log('admin', note, f.label);
    } catch (err) { fail(err); }
  }
  async function setFieldConfig(f, patch) {
    const config = { ...(fieldNow(f).config || {}), ...patch };
    patchField(f.id, { config });
    try { check(await sb.from('custom_fields').update({ config }).eq('id', f.id)); } catch (err) { fail(err); }
  }
  // Adds an option at the end and returns it right away, so a picker can select it in the same step.
  function createOption(f, label, tone) {
    const name = (label || '').trim();
    if (!name) return null;
    const list = optsOf(f);
    const dup = list.find((o) => o.label.toLowerCase() === name.toLowerCase());
    if (dup) return dup;
    const o = { id: crypto.randomUUID(), label: name, color_token: tone || 'gray', sort: (list.length + 1) * 100 };
    saveOptions(f, list.concat([o]), 'added the option ' + name + ' to');
    return o;
  }
  async function optionRpc(fn, args, note, f) {
    try {
      check(await sb.rpc(fn, args));
      await log('admin', note, f.label);
      await reload();
    } catch (err) { fail(err); }
  }
  function renameOption(f, id, label) {
    const name = (label || '').trim();
    const o = optsOf(f).find((x) => x.id === id);
    if (!o || !name || name === o.label) return;
    if (optsOf(f).some((x) => x.id !== id && x.label.toLowerCase() === name.toLowerCase())) { toast('There is already an option named ' + name + '.'); return; }
    patchField(f.id, { options: optsOf(f).map((x) => (x.id === id ? { ...x, label: name } : x)) });
    remapValues(f, (v) => (Array.isArray(v) ? v.map((x) => (x === o.label ? name : x)) : v === o.label ? name : v));
    optionRpc('rename_field_option', { p_field: f.id, p_option: id, p_label: name }, 'renamed the option ' + o.label + ' to ' + name + ' in', f);
  }
  function deleteOption(f, id) {
    const o = optsOf(f).find((x) => x.id === id);
    if (!o) return;
    patchField(f.id, { options: optsOf(f).filter((x) => x.id !== id) });
    remapValues(f, (v) => (Array.isArray(v) ? v.filter((x) => x !== o.label) : v === o.label ? null : v));
    optionRpc('delete_field_option', { p_field: f.id, p_option: id }, 'deleted the option ' + o.label + ' from', f);
  }
  function mergeOption(f, id, intoId) {
    const o = optsOf(f).find((x) => x.id === id), into = optsOf(f).find((x) => x.id === intoId);
    if (!o || !into || id === intoId) return;
    patchField(f.id, { options: optsOf(f).filter((x) => x.id !== id) });
    remapValues(f, (v) => (Array.isArray(v) ? Array.from(new Set(v.map((x) => (x === o.label ? into.label : x)))) : v === o.label ? into.label : v));
    optionRpc('merge_field_option', { p_field: f.id, p_option: id, p_into: intoId }, 'merged the option ' + o.label + ' into ' + into.label + ' in', f);
  }
  // Files & media columns: each upload is also a project file (project_assets, kind other), so it shows in the
  // drawer's Files tab. The column's value lists them: { asset_id, name, size, mime, path } or { url, name } for links.
  async function uploadFieldFiles(r, f, files) {
    const list = Array.from(files || []);
    if (!list.length) return;
    toast('Uploading ' + (list.length === 1 ? list[0].name : fileCount(list.length)) + '…');
    const added = [];
    try {
      for (const file of list) {
        const path = await putFile(r, 'fields/' + f.id, file);
        const row = check(await sb.from('project_assets').insert({ project_id: r.id, kind: 'other', name: file.name, storage_path: path, version: 1, uploaded_by: me().id, mime_type: file.type || null, size_bytes: file.size }).select('id').single());
        added.push({ asset_id: row.id, name: file.name, size: file.size, mime: file.type || '', path });
      }
      const cur = (getD().rows.find((x) => x.id === r.id) || r).cf || {};
      if (!await setCustomValue(r, f, (Array.isArray(cur[f.id]) ? cur[f.id] : []).concat(added))) return;
      toast('Uploaded ' + (list.length === 1 ? list[0].name : fileCount(added.length)) + '.');
      reload();
    } catch (err) { fail(err); }
  }
  async function removeFieldFile(r, f, item) {
    const cur = (getD().rows.find((x) => x.id === r.id) || r).cf || {};
    const next = (Array.isArray(cur[f.id]) ? cur[f.id] : []).filter((x) => (item.asset_id ? x.asset_id !== item.asset_id : x.url !== item.url));
    // Keep the underlying file if the cell could not be saved; it is still referenced.
    if (!await setCustomValue(r, f, next)) return;
    if (!item.asset_id) return;
    try {
      const asset = check(await sb.from('project_assets').delete().eq('project_id', r.id).eq('id', item.asset_id).select('storage_path').maybeSingle());
      if (asset?.storage_path) { const rm = await sb.storage.from('project-assets').remove([asset.storage_path]); if (rm.error) console.warn('remove file', rm.error.message); }
      reload();
    } catch (err) { fail(err); }
  }
  function openFieldFile(r, item) {
    if (item.url) return window.open(item.url, '_blank', 'noopener');
    return openAsset({ storage_path: item.path }, r);
  }

  // Sets a custom field's value on a project. Writes to one cell run in order, so quick multi select clicks land.
  const valueChains = {};
  function setCustomValue(r, f, raw) {
    const empty = raw == null || raw === '' || (Array.isArray(raw) && !raw.length);
    const val = empty ? null : raw;
    setD((d) => ({ ...d, rows: d.rows.map((x) => (x.id === r.id ? { ...x, [f.id]: shown(val), cf: { ...(x.cf || {}), [f.id]: val } } : x)) }));
    const k = r.id + ':' + f.id;
    valueChains[k] = (valueChains[k] || Promise.resolve()).then(async () => {
      try {
        check(await sb.from('project_field_values').upsert({ project_id: r.id, field_id: f.id, value: val }, { onConflict: 'project_id,field_id' }));
        await log('project', empty ? 'cleared ' + f.label + ' on' : 'set ' + f.label + ' to ' + shown(val) + ' on', r.title, { projectId: r.id });
        // Like setField: a reload already in flight may have read the old value, so read again once this lands.
        reload();
        return true;
      } catch (err) { fail(err); return false; }
    });
    return valueChains[k];
  }
  // Each member's own board view, per board role and view kind. Debounced per view so a drag makes one write.
  const viewTimers = {};
  function saveView(boardRole, view, state) {
    const k = boardRole + ':' + view;
    clearTimeout(viewTimers[k]);
    viewTimers[k] = setTimeout(async () => {
      const res = await sb.from('board_view_state').upsert({ workspace_id: ws(), user_id: me().id, board_role: boardRole, view, state },
        { onConflict: 'workspace_id,user_id,board_role,view' });
      if (res.error) {
        console.warn('board_view_state', res.error.message);
        toast('Your board layout did not save: ' + res.error.message + '.', { label: 'Retry', run: () => saveView(boardRole, view, state) });
      }
    }, 500);
  }
  // Invite emails go out through Resend from the /api/invites routes (secret key stays on the server).
  async function postJson(url, body) {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Request failed (' + res.status + ').');
    return data;
  }
  const mailNote = (data, ok, who) => data.emailSent ? ok : who + ' The email did not send: ' + (data.emailError || 'unknown error') + '.';
  async function resendInvite(raw) {
    try {
      const data = await postJson('/api/invites/resend', { invitationId: raw.id });
      await log('access', 'resent the invite to', raw.full_name || raw.email);
      toast(mailNote(data, 'Invite email sent again to ' + raw.email + '.', 'Invite renewed.'), data.emailSent ? undefined : { label: 'Copy link', run: () => copyInviteLink(raw) });
      reload();
      return !!data.emailSent;
    } catch (err) { fail(err); return false; }
  }
  async function sendAccessEmail(raw) {
    try {
      const data = await postJson('/api/invites/access', { userId: raw.user_id });
      toast(mailNote(data, 'Access email submitted. Delivery status will appear in Users.', 'Access is unchanged.'));
    } catch (err) { fail(err); }
    await reload();
  }
  // Clients & Sponsors > Invite: a named person gets a real invitation for that account (a new one, or the pending
  // one sent again), through the same routes as Users > Add user. Without a person, it invites the account's contact.
  async function invitePortalContact(acct, person) {
    const email = String((person && person.email) || acct.contact_email || '').trim().toLowerCase();
    const name = String((person && person.name) || acct.contact_name || '').trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { toast('Add a contact email to ' + acct.name + ' first.'); return false; }
    if (!name) { toast('Add the name of the person at ' + acct.name + ' first.'); return false; }
    // A login is either on the team or on the portal, never both, so say so before the invite route refuses it.
    const onTeam = (getD().members || []).some((m) => ['super_admin', 'manager', 'editor', 'designer'].includes(m.role) && String((getD().profileEmail || {})[m.user_id] || '').toLowerCase() === email);
    if (onTeam) { toast(email + ' is already on your team, so it cannot also be a portal login. Use a different email.'); return false; }
    const pending = (getD().invitations || []).find((x) => x.account_id === acct.id && String(x.email).toLowerCase() === email);
    if (pending) return resendInvite(pending);
    const teamInvite = (getD().invitations || []).find((x) => !['sponsor', 'client'].includes(x.role) && String(x.email).toLowerCase() === email);
    if (teamInvite) {
      toast(email + ' has a pending team invite. Open Users to cancel it before inviting them as a client or sponsor, or use a different email.');
      return false;
    }
    const role = acct.type === 'client' ? 'client' : 'sponsor';
    try {
      // No views of their own: they follow the role's views in Roles & Permissions.
      await inviteMember({ email, name, role, views: [], accountId: acct.id, roleLabel: role === 'client' ? 'Client' : 'Sponsor' });
      if (acct.portal_status === 'off') {
        check(await sb.from('accounts').update({ portal_status: 'invited' }).eq('id', acct.id).eq('portal_status', 'off'));
        reload();
      }
      return true;
    } catch (err) { toast(err.message); return false; }
  }
  // Clients & Sponsors > People: takes one person off an account. With no accounts left they have nothing to see, so
  // they leave the workspace too.
  async function removeAccountPerson(acct, person) {
    try {
      const D = getD();
      check(await sb.from('account_members').delete().eq('account_id', acct.id).eq('user_id', person.userId));
      const others = (D.accountMembers || []).some((am) => am.user_id === person.userId && am.account_id !== acct.id);
      if (!others) check(await sb.from('workspace_members').delete().eq('workspace_id', ws()).eq('user_id', person.userId));
      const left = (D.accountMembers || []).some((am) => am.account_id === acct.id && am.user_id !== person.userId);
      if (!left) {
        const pending = (D.invitations || []).some((x) => x.account_id === acct.id);
        check(await sb.from('accounts').update({ portal_status: pending ? 'invited' : 'off' }).eq('id', acct.id));
      }
      await log('access', 'removed ' + person.name + ' from', acct.name);
      toast(person.name + ' no longer has access to ' + acct.name + '.');
      await reload();
    } catch (err) { fail(err); }
  }
  // Shareable link for when email is not an option. The clipboard write happens before any await so Safari keeps
  // the click's permission; the expiry is renewed afterwards so a copied link is good for another 14 days.
  async function copyInviteLink(raw) {
    try {
      const renewed = check(await sb.from('invitations').update({ expires_at: new Date(Date.now() + 14 * 86400000).toISOString() })
        .eq('id', raw.id).is('accepted_at', null).select('id').single());
      if (!renewed) throw new Error('This invite is no longer pending. Refresh Users.');
    } catch (err) { fail(err); return; }
    const link = window.location.origin + '/auth/invite/' + raw.token_hash;
    try {
      await navigator.clipboard.writeText(link);
      toast('Invite link copied. Send it to ' + raw.email + '. They sign up with that email.');
    } catch {
      window.prompt('Copy this invite link for ' + raw.email + ':', link);
    }
  }
  async function setMemberStatus(raw, status, text, name) {
    try {
      check(await sb.from('workspace_members').update({ status }).eq('workspace_id', raw.workspace_id).eq('user_id', raw.user_id));
      await log('admin', text, name);
      reload();
    } catch (err) { fail(err); }
  }
  async function setMemberRole(raw, role, verb, name, roleText) {
    try {
      check(await sb.from('workspace_members').update({ role, views: null }).eq('workspace_id', raw.workspace_id).eq('user_id', raw.user_id));
      await log('access', verb, name + ' ' + roleText);
      toast(name + (role === 'super_admin' ? ' is now a Super Admin.' : ' is now an Editor.'));
      reload();
    } catch (err) { fail(err); }
  }
  // Edit access: the user type (Super Admin, Editor, Designer; or Sponsor, Client) and board views. The database's
  // protect_super_admin trigger still keeps the owner and the last Super Admin in place.
  async function updateMember(raw, patch, name) {
    check(await sb.from('workspace_members').update({ role: patch.role, views: patch.views }).eq('workspace_id', raw.workspace_id).eq('user_id', raw.user_id));
    await log('access', 'changed access for', name + (patch.role !== raw.role ? ' to ' + patch.role.replace('_', ' ') : ''));
    toast('Saved access for ' + name + '. It applies the next time they load the board.');
    await reload();
  }
  async function removeMember(m) {
    try {
      if (m.isInvite) check(await sb.from('invitations').delete().eq('id', m.raw.id));
      else check(await sb.from('workspace_members').delete().eq('workspace_id', m.raw.workspace_id).eq('user_id', m.raw.user_id));
      await log('deletion', 'removed', m.name);
      reload();
    } catch (err) { fail(err); }
  }
  async function inviteMember({ email, name, role, views, accountId, roleLabel }) {
    const data = await postJson('/api/invites', { email, name, role, views, accountId });
    await log('admin', 'invited ' + name + ' as', roleLabel);
    toast(data.status === 'added'
      ? mailNote(data, name + ' already had an account. They now have access and got an email.', name + ' already had an account and now has access.')
      : mailNote(data, 'Invite emailed to ' + email + '.', 'Invite saved.'),
    // The invite is saved even when the email fails, so its link can still be shared by hand.
    data.emailSent || data.status === 'added' ? undefined : { label: 'Copy link', run: () => { const inv = (getD().invitations || []).find((x) => String(x.email).toLowerCase() === String(email).toLowerCase()); if (inv) copyInviteLink(inv); } });
    await reload();
  }

  // Copies text and says so only once the clipboard took it; otherwise shows the text to copy by hand.
  async function copyText(text, done) {
    try {
      if (!navigator.clipboard || !window.isSecureContext) throw new Error('no clipboard');
      await navigator.clipboard.writeText(text);
      toast(done || 'Copied.');
      return true;
    } catch {
      window.prompt('Copy this:', text);
      return false;
    }
  }

  // ---------- Files ----------
  async function openAsset(a, r) {
    try {
      if (a.storage_path) {
        const res = await sb.storage.from('project-assets').createSignedUrl(a.storage_path, 3600);
        if (res.error) throw res.error;
        return window.open(res.data.signedUrl, '_blank', 'noopener');
      }
      if (a.external_url) return window.open(a.external_url, '_blank', 'noopener');
      if ((a.kind === 'final' || a.kind === 'draft') && r.linkUrl) return window.open(r.linkUrl, '_blank', 'noopener');
      toast('No file is attached yet. Upload one from this tab.');
    } catch (err) { toast(err.message); }
  }
  async function downloadAsset(a) {
    try {
      if (!a.storage_path) return a.external_url ? window.open(a.external_url, '_blank', 'noopener') : toast('No file is attached yet.');
      const res = await sb.storage.from('project-assets').createSignedUrl(a.storage_path, 3600, { download: a.name });
      if (res.error) throw res.error;
      window.location.assign(res.data.signedUrl);
    } catch (err) { toast(err.message); }
  }
  // Project files stay with the team until a Super Admin shares them with the project's portal account.
  async function setAssetShared(a, r, on, names) {
    try {
      check(await sb.from('project_assets').update({ external_visible: on }).eq('id', a.id));
      await log('project', (on ? 'shared ' + a.name + ' with ' + names + ' on' : 'stopped sharing ' + a.name + ' on'), r.title, { projectId: r.id });
      toast(on ? a.name + ' is now shared with ' + names + '.' : a.name + ' is no longer shared.');
      await reload();
    } catch (err) { fail(err); }
  }
  async function removeAsset(a, r) {
    setD((d) => ({ ...d, assets: { ...d.assets, [r.id]: (d.assets[r.id] || []).filter((x) => x.id !== a.id) } }));
    try {
      check(await sb.from('project_assets').delete().eq('id', a.id));
      if (a.storage_path) {
        const rm = await sb.storage.from('project-assets').remove([a.storage_path]);
        if (rm.error) console.warn('remove file', rm.error.message);
      }
      await log('project', 'removed ' + a.name + ' from', r.title, { projectId: r.id });
      toast('Removed ' + a.name + '.');
      reload();
    } catch (err) { fail(err); }
  }
  function pickFiles(accept, multiple, then) {
    const input = document.createElement('input');
    input.type = 'file';
    if (accept) input.accept = accept;
    input.multiple = !!multiple;
    input.onchange = () => { const files = Array.from(input.files || []); if (files.length) then(files); };
    input.click();
  }
  function pickAndUpload(r, kind, accept) {
    pickFiles(accept, kind !== 'draft', (files) => uploadFiles(r, kind, files));
  }
  // Drafts get the next version number each; thumbnails and other files keep version 1.
  async function uploadFiles(r, kind, files) {
    const list = Array.from(files || []);
    if (!list.length) return;
    const key = ws() + ':' + r.id + ':' + kind;
    if (uploadInProgress(key)) { toast('An upload is already in progress. Use File uploads to retry it if needed.'); return; }
    if (list.some((file) => file.size > MAX_PROJECT_FILE_BYTES)) { toast('Project files can be up to 1 GB.'); return; }
    const base = kind === 'draft' ? (getD().assets[r.id] || []).filter((a) => a.kind === 'draft').reduce((m, a) => Math.max(m, a.version || 1), 0) : 0;
    const uploadAt = async (i) => {
      const file = list[i];
      const version = kind === 'draft' ? base + i + 1 : 1;
      const id = crypto.randomUUID();
      const path = ws() + '/' + r.id + '/' + kind + '/' + id + '-' + file.name.replace(/[^A-Za-z0-9._-]+/g, '-');
      const name = kind === 'draft' ? 'Edit v' + version : kind === 'thumbnail' ? (r.thumb === 'Done' ? 'Thumbnail final' : 'Thumbnail concepts') : file.name;
      return managedUpload({ key, file,
        onComplete: () => { if (i + 1 < list.length) void uploadAt(i + 1); },
        transfer: (onProgress, onRetry) => createUploadTransport({ sb, path, file, onProgress, onRetry }),
        commit: async () => {
          // A lost insert response is recoverable without duplicate asset rows.
          const found = check(await sb.from('project_assets').select('id').eq('id', id).maybeSingle());
          if (!found) check(await sb.from('project_assets').insert({ id, project_id: r.id, kind, name, storage_path: path, version, uploaded_by: me().id, mime_type: file.type || null, size_bytes: file.size }));
          if (kind === 'draft' && (r.editorId === me().id || (me().uiRole === 'admin' && (r.editorId || r.editStatus)))) {
            check(await sb.from('project_edits').update({ draft_version: version }).eq('project_id', r.id));
          }
          await log('project', kind === 'draft' ? 'uploaded draft v' + version + ' for' : 'uploaded ' + name + ' for', r.title, { projectId: r.id, event: 'status' });
          await reload();
        },
      });
    };
    return uploadAt(0);
  }

  // Footage for the project's Google Drive folder, or for its client's shared B-roll. `to` 'final' is a finished video: it
  // goes in the Final folder, then is copied to Files and chosen for Buffer. The folder is made on the first
  // clip and linked in Files & media by the server. When Drive cannot be used the tray offers Files instead.
  // `quiet` skips the success toast, for an import that reports every project in one place.
  let filesTurn = Promise.resolve();
  function uploadFootage(r, files, to, canUseFiles, quiet) {
    const final = to === 'final';
    const clips = (n) => n + (final ? ' finished video' : ' clip') + (n === 1 ? '' : 's');
    const repeats = addFootage({
      projectId: r.id, to, label: [r.job, r.title].filter(Boolean).join(' · '), files, onFolder: () => reload(),
      useFiles: canUseFiles ? (list) => {
        if (list.some((f) => f.size > MAX_PROJECT_FILE_BYTES)) return 'Files holds up to 1 GB per file, so ' + (final ? 'this video needs' : 'these clips need') + ' Google Drive.';
        // One project after another, so an import does not upload them all at once.
        filesTurn = filesTurn.then(() => uploadFiles(r, final ? 'final' : 'other', list)).catch(() => {});
        return '';
      } : null,
      onSettled: async ({ uploaded, already, failed, folder, blocked }) => {
        const where = to === 'broll' ? 'the shared B-roll' : 'Google Drive';
        if (final && !blocked && !failed) { /* importDriveFinal reports it */ }
        else if (quiet) { /* the import dialog and the tray show it */ }
        else if (blocked) toast(blocked.message);
        else if (failed) toast(clips(failed) + ' did not upload. Retry from File uploads.');
        else toast(uploaded ? 'Saved ' + clips(uploaded) + ' to ' + where + '.' + (already ? ' ' + clips(already) + ' already there.' : '') : 'Already in ' + where + '.',
          folder ? { label: 'Open folder', run: () => window.open(folder.url, '_blank', 'noopener') } : undefined);
        if (uploaded) await log('project', 'added ' + clips(uploaded) + ' to ' + where + ' for', r.title, { projectId: r.id, event: 'status' });
        if (final && (uploaded || already)) await importDriveFinal(r, true);
        else if (uploaded) reload();
      },
    });
    if (repeats) toast(clips(repeats) + (repeats === 1 ? ' is' : ' are') + ' already in this upload.');
  }
  // A drop on a project's card or window (readDrop): footage goes to Drive, anything else to Files. `finished` is a drop
  // on the window's Finished video side.
  async function dropOnProject(r, reading, canUseFiles, finished) {
    const { footage, other } = await reading;
    if (finished) {
      if (footage.length !== 1 || other.length) toast('Drop one finished video at a time.');
      else uploadFootage(r, footage, 'final', canUseFiles);
      return;
    }
    if (footage.length) uploadFootage(r, footage, 'footage', canUseFiles);
    if (other.length && canUseFiles) await uploadFiles(r, 'other', other);
    else if (other.length) toast('Only footage can be dropped here with your access.');
    else if (!footage.length) toast('There were no files in that drop.');
  }

  // The project's card banner and modal cover. The new file goes in first, so a failed upload keeps the old banner.
  async function setBanner(r, file, old) {
    try {
      if (!/^image\//.test(file.type || '')) throw new Error('Banners must be an image (JPG, PNG or WebP).');
      if (file.size > COVER_MAX) throw new Error('Banners can be up to 10 MB.');
      toast('Uploading banner…');
      const path = await putFile(r, 'banner', file);
      check(await sb.from('project_assets').insert({ project_id: r.id, kind: 'banner', name: 'Banner', storage_path: path, version: 1, uploaded_by: me().id, mime_type: file.type || null, size_bytes: file.size }));
      for (const a of old) {
        const del = await sb.from('project_assets').delete().eq('id', a.id);
        const rm = del.error ? null : await sb.storage.from('project-assets').remove([a.storage_path]);
        if (del.error || (rm && rm.error)) console.warn('remove old banner', (del.error || rm.error).message);
      }
      await log('project', 'set the banner for', r.title, { projectId: r.id });
      toast('Banner updated.');
      reload();
    } catch (err) { fail(err); }
  }

  // ---------- Archive and delete projects ----------
  // Archived projects leave the board; Live ones still count on the Content page. Delete is only offered on
  // archived projects, and removes the project's uploaded files from storage too.
  async function archiveProject(r, on) {
    patchRow(r.id, { archived: on });
    try {
      check(await sb.from('projects').update({ archived_at: on ? new Date().toISOString() : null }).eq('id', r.id));
      await log('project', on ? 'archived the project' : 'restored the project', r.title, { projectId: r.id });
      toast(on ? r.title + ' is archived. Show archived projects from the board\'s More menu.' : r.title + ' is back on the board.');
      reload();
    } catch (err) { fail(err); }
  }
  async function deleteProject(r) {
    try {
      check(await sb.rpc('delete_project_records', { p_ids: [r.id] }));
      await log('deletion', 'permanently deleted the project', r.title + ' (' + r.job + ')');
      setD((d) => ({ ...d, rows: d.rows.filter((x) => x.id !== r.id) }));
      toast(r.title + ' was deleted.');
      reload();
    } catch (err) { fail(err); }
  }
  // Board bulk actions (table checkboxes). Delete is permanent and works on active projects too; the board asks
  // for a confirm first.
  async function archiveProjects(rows, on) {
    if (!rows.length) return;
    const ids = rows.map((r) => r.id);
    setD((d) => ({ ...d, rows: d.rows.map((r) => (ids.includes(r.id) ? { ...r, archived: on } : r)) }));
    try {
      check(await sb.from('projects').update({ archived_at: on ? new Date().toISOString() : null }).in('id', ids));
      await log('project', on ? 'archived ' + projectCount(rows.length) : 'restored ' + projectCount(rows.length), rows.map((r) => r.title).slice(0, 5).join(', '));
      toast(projectCount(rows.length) + (on ? ' archived.' : ' restored.'));
      reload();
    } catch (err) { fail(err); }
  }
  // One status, editor or edit deadline on every checked project, all or nothing. See lib/studio/bulk-edit.js for the
  // plan the bar confirms first and 20261230000100_bulk_edit_projects.sql for the write, history and notifications.
  async function bulkEditProjects(rows, edit, done) {
    const ids = rows.map((r) => r.id);
    const st = edit.field === 'status' ? getD().statuses.find((x) => x.id === edit.value) : null;
    try {
      setD((d) => ({ ...d, rows: d.rows.map((r) => (ids.includes(r.id) ? { ...r, ...bulkEditPatch(r, edit, st && STAGE_ID[st.stage]) } : r)) }));
      const changed = check(await sb.rpc('bulk_edit_projects', { p_workspace: ws(), p_projects: ids, p_field: edit.field, p_value: edit.value || null }));
      // One at a time, so a large batch does not hit monday's limit.
      if (st) rows.filter((r) => r.mondayItemId && changed.includes(r.id)).reduce((p, r) => p.then(() => pushMonday(r.id)), Promise.resolve());
      sendEmails();
      toast(done);
      reload();
      return true;
    } catch (err) { fail(err); return false; }
  }
  // Copies keep the concept (brief, script package, client, type, sponsors, custom columns, checklist steps) and start
  // over on status, dates, assignments, approvals and files. See 20261130000100_duplicate_projects.sql.
  async function duplicateProjects(rows) {
    if (!rows.length) return [];
    try {
      const workspace = ws();
      const sources = rows.map(row => row.id).sort();
      const ids = await runBoardRequest(workspace, me().id, 'duplicate', sources, async request => {
        const result = check(await sb.rpc('duplicate_board_projects', {
          p_workspace: workspace, p_request: request, p_ids: sources,
        }));
        await reload();
        return result;
      });
      toast(projectCount(ids.length) + ' duplicated. ' + (ids.length === 1 ? 'The copy has' : 'The copies have') + ' a new number and no dates or assignments yet.');
      return ids;
    } catch (err) { fail(err); return []; }
  }
  async function deleteProjects(rows) {
    if (!rows.length) return;
    const ids = rows.map((r) => r.id);
    try {
      check(await sb.rpc('delete_project_records', { p_ids: ids }));
      await log('deletion', 'permanently deleted ' + projectCount(rows.length), rows.map(r => r.title).join(', '));
      setD((d) => ({ ...d, rows: d.rows.filter((x) => !ids.includes(x.id)) }));
      toast(projectCount(rows.length) + ' deleted.');
      reload();
    } catch (err) { fail(err); reload(); }
  }

  // ---------- Brands ----------
  // A channel brand gets its own channel so projects on that channel link to it. A sponsor brand is linked to a
  // sponsor account (account 'new' creates one with the portal off), since that link is what lets the sponsor and
  // the team see it. account '' leaves it unlinked: Super Admins only.
  async function createBrand({ name, kind, account }) {
    const workspace = ws();
    const options = {
      p_name: name.trim(), p_kind: kind,
      p_account: kind === 'sponsor' && account && account !== 'new' ? account : null,
      p_new_sponsor: kind === 'sponsor' && account === 'new',
    };
    return runBoardRequest(workspace, me().id, 'brand', options, async request => {
      const id = check(await sb.rpc('create_board_brand', {
        p_workspace: workspace, p_request: request, ...options,
      }));
      await reload();
      return id;
    });
  }
  async function updateBrand(kit, patch) {
    check(await sb.rpc('save_brand_details', { p_id: kit.id, p_patch: patch }));
    await log('admin', 'updated the brand', patch.name || kit.name);
    await reload();
  }
  async function deleteBrand(kit) {
    try {
      check(await sb.from('brand_kits').delete().eq('id', kit.id));
      await log('deletion', 'deleted the brand', kit.name);
      reload();
    } catch (err) { fail(err); }
  }
  function uploadBrandFile(kit, kind) {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    if (kind === 'logo') input.accept = 'image/*';
    input.onchange = async () => {
      const files = Array.from(input.files || []);
      if (!files.length) return;
      toast('Uploading ' + (files.length === 1 ? files[0].name : files.length + ' files') + '…');
      let attached = 0;
      try {
        for (const file of files) {
          const safe = file.name.replace(/[^A-Za-z0-9._-]+/g, '-');
          const path = ws() + '/' + kit.id + '/' + kind + '/' + crypto.randomUUID() + '/' + (safe || 'file');
          const up = await sb.storage.from('brand-assets').upload(path, file, { upsert: false, contentType: file.type || undefined });
          if (up.error) throw up.error;
          const asset = { kind, name: file.name, path, size: file.size, type: file.type || '', at: new Date().toISOString() };
          check(await sb.rpc('change_brand_asset', { p_brand: kit.id, p_path: path, p_asset: asset }));
          attached++;
        }
        await log('admin', 'uploaded ' + (kind === 'logo' ? 'a logo' : 'a file') + ' for', kit.name);
        toast('Uploaded ' + (files.length === 1 ? files[0].name : files.length + ' files') + '.');
      } catch (err) {
        toast((attached ? attached + ' of ' + files.length + ' files saved. ' : '') + (err.message || String(err)));
      } finally { await reload(); }
    };
    input.click();
  }
  async function openBrandFile(a) {
    try {
      const res = await sb.storage.from('brand-assets').createSignedUrl(a.path, 3600, { download: a.name });
      if (res.error) throw res.error;
      window.open(res.data.signedUrl, '_blank', 'noopener');
    } catch (err) { toast(err.message); }
  }
  // A brand image as a File, so New idea can use it as a cover (covers live in their own bucket).
  async function brandFileAsFile(a) {
    const res = await sb.storage.from('brand-assets').download(a.path);
    if (res.error) throw res.error;
    return new File([res.data], a.name || a.path.split('/').pop(), { type: res.data.type || 'image/jpeg' });
  }
  async function removeBrandFile(kit, a) {
    try {
      check(await sb.rpc('change_brand_asset', { p_brand: kit.id, p_path: a.path, p_asset: null }));
      const removed = await sb.storage.from('brand-assets').remove([a.path]);
      if (removed.error) toast('The file was removed from the brand. Storage cleanup will retry automatically.');
      await log('deletion', 'removed ' + a.name + ' from', kit.name);
      reload();
    } catch (err) { fail(err); }
  }

  // ---------- Projects ----------
  async function createProject({ requestId, title, job, channel, type, status, film, pub, sponsor, template }) {
    const D = getD();
    const st = D.statuses.find((x) => x.label === status) || D.statuses[0];
    const ch = D.channels.find((x) => x.name === channel);
    const ct = D.types.find((x) => x.label === type);
    const account = sponsor ? D.accounts.find(x => x.name === sponsor) : null;
    if (sponsor && !account) throw new Error('Choose a current sponsor.');
    const res = await sb.rpc('create_board_project', {
      p_workspace: ws(), p_request: requestId, p_title: title, p_job: job,
      p_channel: ch?.id ?? null, p_type: ct?.id ?? null, p_status: st.id,
      p_film: film || null, p_publish: pub || null, p_template: template?.id ?? null, p_sponsor: account?.id ?? null,
    });
    if (res.error?.code === '23505') throw new Error('That job number is already in use.');
    check(res);
    if (template && (template.default_editor_id || template.default_designer_id)) sendEmails();
    await reload();
    return res.data;
  }

  // Projects > Import videos: filmed videos go straight to the board, all or nothing.
  // An unconfirmed import of the same rows reuses its request, so a retry never makes a second set.
  async function importVideos(rows, batch) {
    const workspace = ws();
    const options = { p_rows: videoPayload(rows, batch), p_status: batch.status, p_editor: batch.editor || null };
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(options)));
    const key = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
    const ids = await runBoardRequest(workspace, me().id, 'import_projects', key, async request => {
      const made = check(await sb.rpc('import_board_projects', { p_workspace: workspace, p_request: request, ...options }));
      // Inside the request: if the refresh fails, a retry returns these projects instead of making more.
      await reload();
      return made;
    });
    if (options.p_editor) sendEmails();
    return ids;
  }

  // The video files an import was made from, each to its new project. `ids` are in the order of `rows`.
  function footageAfterImport(ids, rows, canUseFiles) {
    rows.forEach((row, i) => {
      if (row.clip) uploadFootage(getD().rows.find((r) => r.id === ids[i]) || { id: ids[i], job: '', title: row.title.trim() }, [row.clip], 'footage', canUseFiles, true);
    });
  }
  // One editor for every imported project that has none, with one email. Throws with the reason.
  async function assignImported(ids, person) {
    const n = check(await sb.rpc('assign_projects_editor', { p_workspace: ws(), p_projects: ids, p_editor: person.id }));
    if (n) { sendEmails(); await log('project', 'assigned ' + person.name + ' to', n + (n === 1 ? ' imported project' : ' imported projects')); }
    await reload();
    return n;
  }

  return {
    toast, log: (cat, text, target) => log(cat, text, target).then(reload), reload, switchAccount, sendEmails,
    setField, applyPatch, postComment, decide, toggleTask, addTask, markRead, sendChat, askAssistant, markProposalDone,
    createIdeaLane, updateIdeaLane, deleteIdeaLane, previewIdea, historicalHandoffs, archiveHandoffs, approveIdea, sendIdeas, convertIdea, runIdeaResearch, cancelIdeaResearch, updateIdea, updateIdeas, rankIdeas, deleteIdea, ideaHistory, commentIdea, createIdea, saveIdeaRules, importIdeas, setIdeaCover, stageCover, unstageCover, ideaCoverUploading, loadPreviews, generateCover, coverFromUrl, backfillCovers, promoteIdea, startResearch, redraftResearch, cancelResearch, dismissResearch,
    saveProfileName, changeEmail, savePrefs, resetPassword, signOut,
    readEditorMonth, readEditorPayables, settleEditorPayables, readDesignerPayables, settleDesignerPayables, setDesignerRate, confirmEditorTerms, linkEditorPayout, decideEditorCredit, previewEditorStatement, saveEditorStatement,
    saveRoleChanges, setRoleViews, setRoleColumns, saveRoleView, patchRoleView, saveColumnPresets, setColumnConfig, updateSettings, setDeadlineDays, nudgeSponsor, saveWorkloadSnapshot, updateAccount, removeAccount, addAccount, quickAddAccount, setFinStatus,
    updateAutomation, deleteAutomation, createAutomation, saveFlow, archiveProject, deleteProject, archiveProjects, deleteProjects, saveIntegration, signInIntegration, listModels, disconnectIntegration, syncIntegration, previewSync, exportCsv, saveWorkspace,
    duplicateProjects, bulkEditProjects, removeStatus, addStatus, saveStatus, createStatus, orderStatuses, setDefaultStatus, addChannel, setClientCode, removeField, setFieldRoles, addField, renameField, changeFieldType, duplicateField, deleteField, saveView,
    sendAccessEmail, saveOptions, setFieldConfig, createOption, uploadFieldFiles, removeFieldFile, openFieldFile, renameOption, deleteOption, mergeOption, setCustomValue, resendInvite, copyInviteLink, setMemberStatus, setMemberRole, removeMember, inviteMember,
    importDriveFinal, openAsset, downloadAsset, removeAsset, pickFiles, pickAndUpload, uploadFiles, uploadFootage, dropOnProject, filmIdea, setBanner, createProject, importVideos, footageAfterImport, assignImported,
    createBrand, updateBrand, deleteBrand, uploadBrandFile, openBrandFile, removeBrandFile, brandFileAsFile,
    markInboxRead, editComment, deleteComment, updateMember, invitePortalContact, removeAccountPerson, setAssetShared, saveAccountDetails, linkSponsor, unlinkSponsor, copyText, testAutomation, retryRun, decideApproval, saveFinRecord, saveBudget, deleteFinRecord, sendInvoice,
    saveTemplate, deleteTemplate, toggleCheck, addCheck, removeCheck, applyTemplate, setFieldOnBoard, enrollMfa, verifyMfa, disableMfa,
    savePublish, writeCaption, reviewBufferDraft, mapBufferDraftChannel, clearPublication, saveContentEntry, deleteContentEntry, markSeen, loadMentionables,
  };
}
