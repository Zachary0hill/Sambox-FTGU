import { readAll } from './paging';
import { signIdeaCovers, heldCover } from './idea-cover';
import { shownRank } from './idea-rank';
// Loads everything the signed-in user may see. Row visibility comes from RLS and the portal RPCs.
import { RUN_COLUMNS } from '../research/catalog';
import { normalizeIdeasRules } from '../ideas/rules-shared';
import { parseRun, parseStoredResearch } from '../ideas/research-shared';
import {
  EDIT_L, THUMB_L, APPROVAL_L, DIST_L, IDEA_STAGE_L, IDEA_FORMAT_L, IDEA_EFFORT_L, STAGE_ID, UI_ROLE, labelOf, first, isImageFile,
} from './model';

const must = (res, what) => {
  if (res.error) throw new Error((what ? what + ': ' : '') + res.error.message);
  return res.data || [];
};
const byId = (list, key = 'id') => Object.fromEntries((list || []).map((x) => [x[key], x]));
const groupBy = (list, key) => {
  const out = {};
  (list || []).forEach((x) => { (out[x[key]] = out[x[key]] || []).push(x); });
  return out;
};

// Daily assistant: whether an AI model is connected, from /api/assistant (members cannot read integrations).
// Cached for 30 seconds so realtime reloads do not refetch it every time.
let aiCache = null;
function assistantInfo() {
  if (typeof fetch === 'undefined') return Promise.resolve({ enabled: false });
  if (aiCache && Date.now() - aiCache.at < 30000) return aiCache.p;
  const p = fetch('/api/assistant', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : { enabled: false })).catch(() => ({ enabled: false }));
  aiCache = { at: Date.now(), p };
  return p;
}

// Super Admin only: whether invite email can reach anyone (Resend key set, sender not the resend.dev test address).
function emailInfo() {
  if (typeof fetch === 'undefined') return Promise.resolve(null);
  return fetch('/api/email/health', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
}

// After AI settings change: the next load asks /api/assistant again instead of using the cached answer.
export function forgetAssistantInfo() { aiCache = null; }

export async function loadContext(sb) {
  const res = await sb.rpc('my_context');
  if (res.error) throw new Error(res.error.message);
  return res.data || null;
}

function projectFields(p, status, channel, type) {
  return {
    id: p.id, job: p.job_code, title: p.title, channel: channel?.name || '', channelId: p.channel_id,
    type: type?.label || '', typeId: p.content_type_id, status: status?.label || '', statusId: p.status_id,
    g: STAGE_ID[status?.stage] || 'prod', film: labelOf(p.film_date), pub: labelOf(p.publish_date),
    linkUrl: p.link_url || '', archived: !!p.archived_at, createdAt: p.created_at, createdBy: p.created_by,
    brief: p.brief || '', ideaPackage: p.idea_package || null, mondayItemId: p.monday_item_id || null,
    frameProjectId: p.frame_project_id || null, driveFolderId: p.drive_folder_id || null, driveUrl: p.drive_folder_url || '',
  };
}

// A board-row update has the same projection as a cold load. Changes affecting related data use a fresh snapshot.
export function updatedProjectRow(data, row, p) {
  if (!row || p.workspace_id !== data.ws.id || !Object.hasOwn(p,'film_date') || !Object.hasOwn(p,'idea_package') ||
    !!p.archived_at !== row.archived || (p.frame_project_id || null) !== row.frameProjectId ||
    (p.drive_folder_id || null) !== (row.driveFolderId || null)) return null;
  const status = data.statuses.find(x => x.id === p.status_id);
  const channel = data.channels.find(x => x.id === p.channel_id);
  const type = data.types.find(x => x.id === p.content_type_id);
  if (!status || (p.channel_id && !channel) || (p.content_type_id && !type)) return null;
  return { ...row, ...projectFields(p, status, channel, type), iso: { ...row.iso, film: p.film_date, pub: p.publish_date } };
}

export function workspaceSection(nav) {
  if (nav === 'content' || nav === 'perf') return 'reporting';
  if (['projects', 'finance', 'auto', 'pm', 'daily', 'ideas'].includes(nav)) return nav;
  return 'general';
}

export async function loadWorkspace(sb, ctx, accountId, section = 'all', subscribed = Promise.resolve()) {
  const needs = name => section === 'all' || section === name;
  const reporting = needs('reporting');
  const empty = { data: [] };
  const ws = ctx.workspace_id;
  const uiRole = UI_ROLE[ctx.role];
  const external = uiRole === 'sponsor';
  const account = external ? (ctx.accounts.find((a) => a.id === accountId) || ctx.accounts[0] || null) : null;
  const q = (t) => sb.from(t).select('*').eq('workspace_id', ws);
  const aiP = assistantInfo();
  const mailP = uiRole === 'admin' ? emailInfo() : Promise.resolve(null);
  // Additive rollout: missing onboarding tables must not prevent the board from loading.
  const deliveryP = uiRole === 'admin' ? q('invite_delivery_latest').then((r) => r.error ? [] : r.data || []) : Promise.resolve([]);
  // Highest number ever used per project-number series, so the New project dialog skips deleted projects' numbers.
  const seriesP = external ? Promise.resolve([]) : q('job_number_series').then((r) => r.error ? [] : r.data || []);
  const membershipP = sb.from('workspace_members').select('onboarding_required, onboarding_version, onboarding_completed_at, onboarding_dismissed_at')
    .eq('workspace_id', ws).eq('user_id', ctx.user_id).maybeSingle().then((r) => r.error ? null : r.data);

  const afterSubscribe = read => subscribed.then(read);
  const common = Promise.all([
    sb.from('workspaces').select('id, name, slug').eq('id', ws).single(),
    q('workspace_settings').maybeSingle(),
    q('project_statuses').order('sort'),
    q('content_types').order('sort'),
    q('channels').order('sort'),
    q('accounts').order('name'),
    sb.rpc('directory'),
    afterSubscribe(() => readAll(() => sb.from('ideas').select('*').eq('workspace_id', ws).order('created_at', { ascending: false }).order('id'))),
    afterSubscribe(() => readAll(() => sb.from('idea_comments').select('*').order('created_at').order('id'))),
    readAll(() => q('brand_kits').order('created_at').order('id')),
    afterSubscribe(() => sb.from('notifications').select('*').eq('workspace_id', ws).order('created_at', { ascending: false }).limit(200)),
    afterSubscribe(() => sb.from('activity_log').select('*').eq('workspace_id', ws).order('created_at', { ascending: false }).order('id', { ascending: false }).limit(section === 'projects' ? 40 : 400)),
    !needs('daily') ? empty : readAll(() => sb.from('ai_threads').select('*, ai_messages(*)').eq('workspace_id', ws).order('updated_at', { ascending: false }).order('id')),
    q('role_board_config'),
    q('custom_fields').order('sort'),
    afterSubscribe(() => q('ideas_rules').maybeSingle()),
    // Side lanes on the Ideas board (On Hold and custom columns, 20261119000100_idea_board_lanes).
    afterSubscribe(() => q('idea_board_columns').order('position').order('created_at')),
  ]);
  await subscribed;

  let projects = [], edits = [], thumbs = [], spons = [], dist = [], comments = [], assets = [], tasks = [];
  let members = [], invitations = [], accountMembers = [], metrics = [], budgets = [], deals = [], invoices = [], payouts = [];
  let automations = [], integrations = [], fieldValues = [], templates = [], rolePerms = [];
  let portalRows = [], profiles = [];
  // YouTube videos from the sync (Content page). Started now so it runs alongside the reads below.
  const ytP = external || !(reporting || needs('auto')) ? null : readAll(() => sb.from('youtube_videos').select('*').eq('workspace_id', ws).order('published_at', { ascending: false }).order('id')).then((x) => x, (error) => ({ error }));
  // Buffer channels and sent posts with metrics (Content > Social), internal roles only.
  const bufP = external ? null : Promise.all([
    readAll(() => sb.from('buffer_channels').select('*').eq('workspace_id', ws).order('service').order('id')),
    !reporting ? empty : readAll(() => sb.from('buffer_posts').select('*').eq('workspace_id', ws).order('sent_at', { ascending: false, nullsFirst: false }).order('id')),
  ]).then((x) => x, (error) => [{ error }, { error }]);
  // Inbox Messages (Slack; Buffer once its API shares comments), internal roles only. inbox_reads comes back as this person's own reads.
  // This person's saved board views (column order, widths, frozen, wrap, sort, group by). RLS returns only their own rows.
  const viewP = sb.from('board_view_state').select('*').eq('workspace_id', ws).then((x) => x, (error) => ({ error }));
  // Project checklists and who last edited each project (supabase/migrations/20261025000100_workflow_completion.sql).
  // Before that migration runs, both read as empty.
  const soft = (p, what) => p.then((x) => (x.error ? (console.warn(what, x.error.message), []) : x.data || []), (err) => (console.warn(what, err), []));
  const checkP = external ? Promise.resolve([]) : soft(readAll(() => sb.from('project_checklist').select('*').order('sort').order('id')), 'project_checklist');
  const lastP = external ? Promise.resolve([]) : soft(readAll(() => sb.from('project_last_edit').select('*').order('project_id')), 'project_last_edit');
  // This person's last look at each project's Comments, for the unread dot on cards (20261026000500_project_card.sql).
  const seenP = external ? Promise.resolve([]) : soft(readAll(() => sb.from('project_reads').select('project_id, seen_at').order('project_id')), 'project_reads');
  // Each project's Social post and what was sent to Buffer (supabase/migrations/20261026000100_buffer_publish.sql).
  const pubP = external ? Promise.resolve([]) : soft(readAll(() => sb.from('project_publish').select('*').order('project_id')), 'project_publish');
  // Content cards added by hand on the Content page (supabase/migrations/20261026000300_content_entries.sql).
  const entryP = external || !reporting ? Promise.resolve([]) : soft(readAll(() => sb.from('content_entries').select('*').eq('workspace_id', ws).order('published_on', { ascending: false, nullsFirst: false }).order('id')), 'content_entries');
  const draftReadinessP = external ? Promise.resolve([]) : soft(readAll(() => sb.rpc('buffer_draft_readiness', { p_workspace: ws }).order('project_id')), 'buffer_draft_readiness');
  const bpubP = external ? Promise.resolve([]) : soft(readAll(() => sb.from('buffer_publications').select('*').eq('workspace_id', ws).order('created_at', { ascending: false }).order('id')), 'buffer_publications');
  // Workload page: status stays (open ones plus those that ended in the last 90 days) and the daily tile numbers for
  // the sparklines (supabase/migrations/20261027000300_workload.sql). Before that migration both read as empty.
  const since90 = new Date(Date.now() - 90 * 86400000).toISOString();
  const pseP = uiRole === 'admin' && needs('pm') ? soft(readAll(() => sb.from('project_status_events').select('project_id, status_id, entered_at, left_at, estimated').eq('workspace_id', ws).or('left_at.is.null,left_at.gte.' + since90).order('id')), 'project_status_events') : Promise.resolve([]);
  const snapP = uiRole === 'admin' && needs('pm') ? soft(readAll(() => sb.from('workload_snapshots').select('*').eq('workspace_id', ws).gte('day', new Date(Date.now() - 70 * 86400000).toISOString().slice(0, 10)).order('day')), 'workload_snapshots') : Promise.resolve([]);
  const runsP = uiRole === 'admin' && (needs('auto') || needs('ideas')) ? soft(readAll(() => sb.from('automation_runs').select('*').eq('workspace_id', ws).order('created_at', { ascending: false }).order('id')), 'automation_runs') : Promise.resolve([]);
  const inboxP = external ? null : sb.from('inbox_items').select('*, inbox_reads(read_at)').eq('workspace_id', ws).order('occurred_at', { ascending: false }).limit(300).then((x) => x, (error) => ({ error }));

  if (!external) {
    const r = await Promise.all([
      readAll(() => sb.from('projects').select('*').eq('workspace_id', ws).order('created_at').order('id')),
      readAll(() => sb.from('project_edits').select('*').order('project_id')),
      readAll(() => sb.from('project_thumbnails').select('*').order('project_id')),
      readAll(() => sb.from('sponsorships').select('*').order('created_at').order('id')),
      readAll(() => sb.from('distribution_tasks').select('*').order('project_id').order('kind')),
      readAll(() => sb.from('comments').select('*').order('created_at').order('id')),
      readAll(() => sb.from('project_assets').select('*').order('created_at').order('id')),
      readAll(() => sb.from('tasks').select('*').eq('workspace_id', ws).order('created_at').order('id')),
      readAll(() => sb.from('workspace_members').select('*').eq('workspace_id', ws).order('created_at').order('user_id')),
      readAll(() => q('invitations').is('accepted_at', null).order('created_at').order('id')),
      readAll(() => sb.from('content_metrics').select('*').order('captured_at', { ascending: false }).order('id')),
      !needs('finance') ? empty : readAll(() => sb.from('project_finance').select('*').order('project_id')),
      !needs('finance') ? empty : readAll(() => q('deals').order('created_at').order('id')),
      !needs('finance') ? empty : readAll(() => q('invoices').order('created_at').order('id')),
      !needs('finance') ? empty : readAll(() => q('payouts').order('created_at').order('id')),
      q('automations').order('created_at'),
      q('integrations').order('sort'),
      readAll(() => sb.from('project_field_values').select('*').order('project_id').order('field_id')),
      q('templates').order('created_at'),
      q('role_permissions'),
      readAll(() => sb.from('profiles').select('id, email').order('id')),
      readAll(() => sb.from('account_members').select('*').order('account_id').order('user_id')),
    ]);
    [projects, edits, thumbs, spons, dist, comments, assets, tasks, members, invitations, metrics, budgets, deals,
      invoices, payouts, automations, integrations, fieldValues, templates, rolePerms, profiles, accountMembers] = r.map((x, i) => must(x, 'load ' + i));
  } else if (account) {
    portalRows = must(await sb.rpc('portal_projects', { acct: account.id }), 'portal');
  }
  // Research agent runs, Super Admin only. A missing table or error leaves the list empty.
  const rrRes = uiRole !== 'admin' ? null : needs('ideas')
    ? await readAll(() => sb.from('research_runs').select(RUN_COLUMNS).eq('workspace_id', ws).order('created_at', { ascending: false }).order('id'))
    : await sb.from('research_runs').select('id,status').eq('workspace_id', ws).in('status', ['queued','running']).limit(1);
  const researchRuns = rrRes && !rrRes.error ? rrRes.data || [] : [];

  const [wsRes, setRes, stRes, ctRes, chRes, acRes, dirRes, ideaRes, icRes, bkRes, nRes, logRes, thRes, rcRes, cfRes, ideaRulesRes, ideaLanesRes] = await common;
  const statuses = must(stRes, 'statuses');
  const types = must(ctRes, 'content types');
  const channels = must(chRes, 'channels');
  const accounts = must(acRes, 'accounts');
  const directory = must(dirRes, 'directory');
  const people = byId(directory);

  const st = byId(statuses), ct = byId(types), ch = byId(channels), acc = byId(accounts);
  const editOf = byId(edits, 'project_id'), thumbOf = byId(thumbs, 'project_id');
  const sponsorshipsByProject = groupBy(spons, 'project_id');
  const distOf = groupBy(dist, 'project_id');
  const cmtOf = groupBy(comments, 'project_id');
  const [checkRows, lastRows, automationRuns, pubRows, bpubRows, entryRows, seenRows, statusEvents, workloadSnaps] = await Promise.all([checkP, lastP, runsP, pubP, bpubP, entryP, seenP, pseP, snapP]);
  const entryCovers = await signCovers(sb, entryRows.map((e) => e.cover_path).filter(Boolean), 'content-covers');
  const contentEntries = entryRows.map((e) => ({ ...e, coverUrl: e.cover_path ? entryCovers[e.cover_path] || '' : '' }));
  const lastOf = byId(lastRows, 'project_id');
  const fvOf = groupBy(fieldValues, 'project_id');

  let rows;
  if (!external) {
    rows = projects.map((p) => {
      const s = st[p.status_id] || {};
      const e = editOf[p.id] || {};
      const t = thumbOf[p.id] || {};
      const projectSponsors = sponsorshipsByProject[p.id] || [];
      const sp = projectSponsors[0] || null;
      const d = Object.fromEntries((distOf[p.id] || []).map((x) => [x.kind, DIST_L[x.status]]));
      const row = {
        ...projectFields(p, s, ch[p.channel_id], ct[p.content_type_id]),
        editor: e.editor_id ? (people[e.editor_id] || {}).name || '' : '', editorId: e.editor_id || null,
        editStatus: EDIT_L[e.edit_status] || '', editDue: labelOf(e.edit_due), draftVersion: e.draft_version || 0,
        frameUrl: p.frame_project_id ? e.review_url || '' : '',
        designer: t.designer_id ? (people[t.designer_id] || {}).name || '' : '', designerId: t.designer_id || null,
        thumb: THUMB_L[t.thumb_status] || '', thumbDue: labelOf(t.thumb_due),
        sponsor: sp ? (acc[sp.account_id] || {}).name || '' : '', sponsorAccountId: sp ? sp.account_id : null, sponsorAccountIds: projectSponsors.map(x => x.account_id),
        sponsorships: projectSponsors.map(x => ({ accountId: x.account_id, sponsorshipId: x.id, approval: APPROVAL_L[x.approval_status], deliverables: x.deliverables || '' })),
        sponsorshipId: sp ? sp.id : null, approval: sp ? APPROVAL_L[sp.approval_status] : '', deliverables: sp ? sp.deliverables || '' : '',
        nudgedAt: sp ? sp.nudged_at || null : null,
        clipping: d.clipping || '', newsletter: d.newsletter || '', community: d.community || '', distribute: d.distribute || '',
        // Canonical days behind the "Oct 24" labels, so calendar and timeline math keeps the year.
        iso: { film: p.film_date || null, pub: p.publish_date || null, editDue: e.edit_due || null, thumbDue: t.thumb_due || null },
        commentCount: (cmtOf[p.id] || []).length,
        lastEditedBy: lastOf[p.id] && lastOf[p.id].user_id ? (people[lastOf[p.id].user_id] || {}).name || '' : '',
        lastEditedById: lastOf[p.id] ? lastOf[p.id].user_id : null, lastEditedAt: lastOf[p.id] ? lastOf[p.id].edited_at : p.updated_at,
      };
      // Custom values: row[id] is the display text (Multi select joins with commas), row.cf[id] the stored value.
      row.cf = {};
      (fvOf[p.id] || []).forEach((fv) => {
        row.cf[fv.field_id] = fv.value;
        row[fv.field_id] = fv.value == null ? '' : Array.isArray(fv.value) ? fv.value.join(', ') : String(fv.value);
      });
      return row;
    });
  } else {
    rows = portalRows.map((p) => ({
      id: p.id, job: p.job_code, title: p.title, channel: p.channel || '', type: p.content_type || '',
      status: p.status, statusId: null, g: STAGE_ID[p.stage] || 'prod',
      film: labelOf(p.film_date), pub: labelOf(p.publish_date),
      editor: '', editStatus: '', editDue: '', designer: '', thumb: '', thumbDue: '',
      sponsor: p.sponsor || '', sponsorAccountId: p.sponsor ? account.id : null, sponsorshipId: p.sponsorship_id,
      approval: p.approval ? APPROVAL_L[p.approval] : '', deliverables: p.deliverables || '',
      clipping: '', newsletter: '', community: '', distribute: '', linkUrl: p.link_url || '', archived: false,
      createdAt: null, commentCount: p.comment_count || 0, statusSort: p.status_sort,
      iso: { film: p.film_date || null, pub: p.publish_date || null },
    }));
  }

  const nameOf = (id) => (people[id] || {}).name || '';
  // Channels first in channel order (internal channel leads), then sponsors A to Z.
  const chSort = Object.fromEntries(channels.map((c) => [c.id, (c.is_internal ? 0 : 1000) + (c.sort || 0)]));
  const brands = must(bkRes, 'brands').slice().sort((a, b) =>
    (a.kind === b.kind ? 0 : a.kind === 'channel' ? -1 : 1) || ((chSort[a.channel_id] || 0) - (chSort[b.channel_id] || 0)) || a.name.localeCompare(b.name));
  // Brand logos render as previews, so sign their URLs up front (one call for every brand).
  const logoPaths = brands.flatMap((b) => (b.assets || []).filter((a) => a && a.kind === 'logo' && a.path).map((a) => a.path));
  if (logoPaths.length) {
    const signed = await sb.storage.from('brand-assets').createSignedUrls(logoPaths, 3600);
    const urlOf = Object.fromEntries((signed.data || []).filter((x) => x.signedUrl).map((x) => [x.path, x.signedUrl]));
    brands.forEach((b) => { b.logoUrls = urlOf; });
  }
  const bk = byId(brands);
  const archivedIds = new Set(projects.filter((p) => p.archived_at).map((p) => p.id));
  // Project images render as previews in the drawer's Files and Comments tabs.
  const previews = await signPreviews(sb, assets);
  const banners = await signBanners(sb, assets.filter((a) => !archivedIds.has(a.project_id)));
  const ideaComments = groupBy(must(icRes, 'idea comments'), 'idea_id');
  const activity = must(logRes, 'activity');
  const ideaHist = groupBy(activity.filter((l) => l.idea_id), 'idea_id');
  const authorLabel = (uid) => {
    const p = people[uid];
    if (!p) return 'Team';
    return (p.role === 'sponsor' || p.role === 'client') && p.account ? p.account : p.name;
  };
  const ideaRows = must(ideaRes, 'ideas');
  const covers = await signIdeaCovers(sb, ideaRows.map((i) => i.cover_path).filter(Boolean));
  const num = (v) => (v == null ? null : Number(v));
  // Brief columns arrive with the idea_brief migration; older rows (or a database without it) read as defaults.
  const ideas = ideaRows.map((i) => ({
    id: i.id, title: i.title, titleOptions: i.title_options || [], thumbnailBrief: i.thumbnail_brief || '', brand: (bk[i.brand_id] || {}).name || '', brandId: i.brand_id,
    type: i.idea_type, stage: IDEA_STAGE_L[i.stage], status: i.archived_at ? 'Archived' : IDEA_STAGE_L[i.stage],
    by: authorLabel(i.author_id), byId: i.author_id, date: labelOf(i.created_at), hook: i.hook || '',
    body: i.body || [], tags: i.tags || [], refs: i.refs || [], findings: Array.isArray(i.findings) ? i.findings : [],
    at: i.created_at, updatedAt: i.updated_at || i.created_at,
    format: IDEA_FORMAT_L[i.format] || i.format || '', pillar: i.pillar || '', audience: i.audience || '', promise: i.promise || '',
    platforms: i.platforms || [], ice: [num(i.impact), num(i.confidence), num(i.ease)],
    priority: num(i.priority) || 3, effort: IDEA_EFFORT_L[i.effort] || '',
    ownerId: i.owner_id || i.author_id, owner: authorLabel(i.owner_id || i.author_id),
    window: i.target_window || '', sponsorId: i.sponsor_id || '', source: i.source || 'manual',
    boardColumnId: i.board_column_id || '', parkedAt: i.parked_at || '', boardRank: shownRank(i.id, Number(i.board_rank) || 0),
    researchRunId: i.research_run_id || '', projectId: i.project_id || '', converted: Array.isArray(i.converted) ? i.converted : [], run: parseRun(i.run), research: parseStoredResearch(i.research),
    script: i.script && Array.isArray(i.script.beats) ? i.script : null,
    coverMode: i.cover_mode || 'hook', coverPath: i.cover_path || '',
    // A cover picked on this page shows from the local file until its signed thumbnail has downloaded.
    coverUrl: heldCover(i.id) ? heldCover(i.id).url : i.cover_path ? covers.full[i.cover_path] || '' : '',
    coverThumb: heldCover(i.id) ? heldCover(i.id).thumb : i.cover_path ? covers.thumb[i.cover_path] || '' : '',
    focal: [i.cover_focal_x ?? 50, i.cover_focal_y ?? 50], highlight: i.cover_highlight || '#FFE14D', hookPos: i.hook_position || 'bottom',
    comments: (ideaComments[i.id] || []).map((c) => ({ id: c.id, who: authorLabel(c.author_id), whoId: c.author_id, at: c.created_at, text: c.body })),
    hist: (ideaHist[i.id] || []).map((h) => ({ who: h.actor_label, whoId: h.actor_id, text: h.action, at: h.created_at })),
  }));

  const threads = must(thRes, 'threads').map((t) => {
    const msgs = (t.ai_messages || []).slice().sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : a.role === 'user' ? -1 : 1))
      .map((m) => ({ id: m.id, role: m.role, body: m.body, at: m.created_at, meta: m.meta || {} }));
    return { id: t.id, title: t.title, at: t.updated_at, msgs, q: msgs.filter((m) => m.role === 'user').map((m) => m.body) };
  });
  const assistant = await aiP;
  const emailHealth = await mailP;

  const memberRows = members.map((m) => ({ ...m, person: people[m.user_id] || { name: '', full_name: '' } }));
  const ytRes = ytP ? await ytP : null;
  if (ytRes && ytRes.error) console.warn('youtube_videos', ytRes.error.message);
  const youtube = ytRes && !ytRes.error ? ytRes.data || [] : [];
  if (reporting && ytRes?.error) throw new Error('YouTube reporting: ' + ytRes.error.message);
  const reportingConnections = reporting && uiRole === 'manager'
    ? must(await sb.rpc('reporting_connections', { p_workspace: ws }), 'Reporting connections') : null;
  const bufRes = bufP ? await bufP : [null, null];
  if (reporting) bufRes.forEach(x => { if (x?.error) throw new Error('Buffer reporting: ' + x.error.message); });
  bufRes.forEach((x, i) => { if (x && x.error) console.warn(i ? 'buffer_posts' : 'buffer_channels', x.error.message); });
  const buffer = { channels: bufRes[0] && !bufRes[0].error ? bufRes[0].data || [] : [], posts: bufRes[1] && !bufRes[1].error ? bufRes[1].data || [] : [] };
  const inboxRes = inboxP ? await inboxP : null;
  if (inboxRes && inboxRes.error) console.warn('inbox_items', inboxRes.error.message);
  const viewRes = await viewP;
  if (viewRes.error) console.warn('board_view_state', viewRes.error.message);
  const viewStates = !viewRes.error ? viewRes.data || [] : [];
  const inbox = inboxRes && !inboxRes.error ? (inboxRes.data || []).map((x) => ({ ...x, read: !!(x.inbox_reads && x.inbox_reads.length) })) : [];

  return {
    ws: must(wsRes), settings: setRes.data || {}, statuses, types, channels, accounts, directory, people,
    rows, comments: cmtOf, assets: groupBy(assets, 'project_id'), previews, banners, tasks, ideas, brands,
    notifications: must(nRes, 'notifications'), activity, threads, assistant, emailHealth,
    inviteDeliveries: await deliveryP, myMembership: await membershipP, jobSeries: await seriesP,
    members: memberRows, invitations, accountMembers, metrics, budgets, deals, invoices, payouts,
    automations, integrations, reportingConnections, customFields: must(cfRes, 'fields'), templates, rolePerms,
    roleConfigs: must(rcRes, 'board config'), account, authorLabel, nameOf,
    profileEmail: Object.fromEntries(profiles.map((p) => [p.id, p.email])), portalDetail: {},
    researchRuns,
    // A missing row, or a database without the table yet, reads as the defaults.
    ideaRules: normalizeIdeasRules(ideaRulesRes.error ? null : ideaRulesRes.data && ideaRulesRes.data.rules),
    ideaLanes: ideaLanesRes.error ? [] : (ideaLanesRes.data || []).map((c) => ({ id: c.id, kind: c.kind, label: c.label, color: c.color, position: c.position })),
    checklist: groupBy(checkRows, 'project_id'), automationRuns,
    seen: Object.fromEntries((seenRows || []).map((x) => [x.project_id, x.seen_at])),
    youtube,
    buffer,
    bufferReadiness: byId(await draftReadinessP, 'project_id'),
    publish: byId(pubRows, 'project_id'), bufferPubs: groupBy(bpubRows, 'project_id'),
    contentEntries,
    statusEvents, workloadSnaps,
    inbox,
    viewStates,
  };
}

// Sponsor and client drawers read comments and files through the portal RPCs.
export async function loadPortalDetail(sb, projectId, accountId) {
  const [c, a] = await Promise.all([
    sb.rpc('portal_comments', { p: projectId, acct: accountId }),
    sb.rpc('portal_assets', { p: projectId, acct: accountId }),
  ]);
  const comments = must(c, 'comments'), assets = must(a, 'assets');
  const previews = await signPreviews(sb, assets.concat(comments.flatMap((x) => x.attachments || [])));
  return { comments, assets, previews };
}

// Idea and content-card cover images, signed the same way as previews but from their own bucket.
async function signCovers(sb, paths, bucket = 'idea-covers') {
  const now = Date.now();
  const key = (p) => bucket + ':' + p;
  const missing = [...new Set(paths)].filter((p) => !(signed.get(key(p)) && now - signed.get(key(p)).at < 50 * 60 * 1000));
  if (missing.length) {
    const res = await sb.storage.from(bucket).createSignedUrls(missing, 3600);
    if (res.error) console.warn(bucket, res.error.message);
    (res.data || []).forEach((x) => { if (x.signedUrl) signed.set(key(x.path), { url: x.signedUrl, at: now }); });
  }
  return Object.fromEntries(paths.filter((p) => signed.get(key(p))).map((p) => [p, signed.get(key(p)).url]));
}

// One signed URL per image file, keyed by storage path. URLs last an hour and are reused for 50 minutes, so
// realtime reloads do not make every preview download again. A failed call leaves those previews out.
const signed = new Map();
async function signPreviews(sb, assets) {
  const now = Date.now();
  const paths = [...new Set(assets.filter((a) => a && a.storage_path && isImageFile(a)).map((a) => a.storage_path))];
  const missing = paths.filter((p) => !(signed.get(p) && now - signed.get(p).at < 50 * 60 * 1000));
  if (missing.length) {
    const res = await sb.storage.from('project-assets').createSignedUrls(missing, 3600);
    if (res.error) console.warn('previews', res.error.message);
    (res.data || []).forEach((x) => { if (x.signedUrl) signed.set(x.path, { url: x.signedUrl, at: now }); });
  }
  return Object.fromEntries(paths.filter((p) => signed.get(p)).map((p) => [p, signed.get(p).url]));
}

// Kanban banners use a resized copy instead of the original file. Supabase signs these one file at a time, so only the
// images an active card can pick get one: a project's banner, else its newest thumbnail, else its newest image of each kind (roles see different
// kinds). Supabase counts an image toward the transformation quota when it is viewed, not when signed. Files over its
// 25 MB limit and failed calls are left out, and the card falls back to the full-size preview.
// 'contain' scales the whole image to fit; the default 'cover' would crop it to the box.
const BANNER_TRANSFORM = { width: 800, height: 800, resize: 'contain', quality: 75 };
const BANNER_MAX_BYTES = 25 * 1024 * 1024;
async function signBanners(sb, assets) {
  const now = Date.now();
  const key = (p) => 'banner:' + p;
  const newest = {};
  assets.filter((a) => a.storage_path && !a.comment_id && isImageFile(a) && !(a.size_bytes > BANNER_MAX_BYTES)).forEach((a) => {
    const kinds = newest[a.project_id] || (newest[a.project_id] = {});
    if (!kinds[a.kind] || kinds[a.kind].created_at <= a.created_at) kinds[a.kind] = a;
  });
  const paths = [...new Set(Object.values(newest).flatMap((k) => (k.banner ? [k.banner] : k.thumbnail ? [k.thumbnail] : Object.values(k)).map((a) => a.storage_path)))];
  const missing = paths.filter((p) => !(signed.get(key(p)) && now - signed.get(key(p)).at < 50 * 60 * 1000));
  await Promise.all(missing.map(async (p) => {
    const res = await sb.storage.from('project-assets').createSignedUrl(p, 3600, { transform: BANNER_TRANSFORM });
    if (res.error) console.warn('banners', res.error.message);
    else if (res.data && res.data.signedUrl) signed.set(key(p), { url: res.data.signedUrl, at: now });
  }));
  return Object.fromEntries(paths.filter((p) => signed.get(key(p))).map((p) => [p, signed.get(key(p)).url]));
}

export { first };
