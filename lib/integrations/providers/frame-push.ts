import 'server-only';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { getIntegration, markChecked, type Config } from '@/lib/integrations/secrets';
import { accessToken, api, target, FrameError, type Call } from './frame';
import {
  EDIT_LABEL, isUuid, pushCandidates, pushOption, readStatusField, statusOfLabel, statusWriteBody, titleCase,
  type EditStatus, type StatusPair,
} from './frame-utils';

// Board -> Frame.io status (supabase/migrations/20261216000200_frame_status_push.sql queues; this sends).
// Docs used:
// https://developer.frame.io/platform/v4/api-reference/metadata/show (current value, field id and select options)
// https://developer.frame.io/platform/v4/api-reference/metadata/bulk-update (PATCH .../projects/{id}/metadata/values,
//   10 calls a minute per user, select values as [<option id>])
// https://developer.frame.io/platform/v4/api-reference/files/show , /version-stacks/show (head_version)
//
// For each claimed project: find the newest cut (the linked file, the head of its version stack, or for a folder or
// whole-project link the last cut Frame.io reported), read its Status, and write the option that means the board's
// Edit Status unless Frame.io already shows one that does. Writes for the same option in the same Frame.io project go
// in one call.

type Claim = {
  project_id: string; workspace_id: string; revision: number; attempts: number; edit_status: EditStatus | null;
  frame_project_id: string | null; frame_asset_id: string | null; last_file: string | null;
};
type Outcome = 'pushed' | 'in_sync' | 'no_option' | 'no_file' | 'no_field' | 'skipped' | 'retry' | 'failed';
export type PushSummary = { pushed: number; inSync: number; waiting: number; problems: string[] };

// Frame.io allows 10 metadata writes a minute per user. A run stops at this many and leaves room for the next.
const MAX_WRITES = 6;
const CHUNK = 50;
const AUTH_RETRY_S = 900;
const RATE_RETRY_S = 60;

const lower = (v: unknown) => (isUuid(v) ? v.toLowerCase() : '');
const statusOf = (v: unknown): EditStatus | null => (typeof v === 'string' && v in EDIT_LABEL ? (v as EditStatus) : null);

// Folder and whole-project ids are not cuts. Remember them for a while so every push does not ask Frame.io again.
const notACut = new Map<string, number>();
const NOT_A_CUT_MS = 10 * 60 * 1000;

async function headOf(c: Call, acct: string, stack: string): Promise<string | null> {
  const s = (await api<{ data?: { head_version?: { id?: string } | null } }>(c, '/accounts/' + acct + '/version_stacks/' + stack)).data;
  return lower(s && s.head_version && s.head_version.id) || null;
}

const missing = (err: unknown) => err instanceof FrameError && [400, 404, 422].includes(err.status);

// The cut an id stands for: a file is itself, or its version stack's newest version; a version stack is its newest
// version; anything else (a folder) is null.
async function cutOf(c: Call, acct: string, id: string): Promise<string | null> {
  const seen = notACut.get(id);
  if (seen && seen > Date.now()) return null;
  try {
    const file = (await api<{ data?: { parent?: { id?: string; type?: string } | null } }>(c, '/accounts/' + acct + '/files/' + id + '?include=parent')).data || {};
    const parent = file.parent && file.parent.type === 'version_stack' ? lower(file.parent.id) : '';
    return (parent && (await headOf(c, acct, parent))) || id;
  } catch (err) { if (!missing(err)) throw err; }
  try {
    const head = await headOf(c, acct, id);
    if (head) return head;
  } catch (err) { if (!missing(err)) throw err; }
  notACut.set(id, Date.now() + NOT_A_CUT_MS);
  if (notACut.size > 1000) for (const [k, until] of notACut) if (until <= Date.now()) notACut.delete(k);
  return null;
}

// The linked cut first; for a folder or whole-project link, the newest cut Frame.io reported for this project.
async function cutFor(c: Call, acct: string, row: Claim): Promise<string | null> {
  for (const id of [lower(row.frame_asset_id), lower(row.last_file)]) {
    if (!id) continue;
    const cut = await cutOf(c, acct, id);
    if (cut) return cut;
  }
  return null;
}

const accountOf = (config: Config) => {
  const hook = config.webhook as { accountId?: unknown } | null | undefined;
  return lower(hook && hook.accountId) || lower(typeof config.accountId === 'string' ? config.accountId.trim() : '');
};

async function finish(row: Claim, outcome: Outcome, extra: { label?: string; file?: string; error?: string; retry?: number } = {}) {
  const res = await supabaseAdmin().rpc('finish_frame_push', {
    p_project: row.project_id, p_revision: row.revision, p_outcome: outcome, p_label: extra.label || null,
    p_file: extra.file || null, p_error: extra.error || null, p_retry_seconds: extra.retry ?? null,
  });
  if (res.error) console.warn('frame push finish', res.error.message);
  return (res.data as string | null) || outcome;
}

type Pending = { row: Claim; file: string };
type Group = { frameProject: string; fieldId: string; optionId: string; label: string; items: Pending[] };

async function drainWorkspace(ws: string, rows: Claim[], deadline: number, out: PushSummary) {
  const tally = (o: string) => {
    if (o === 'pushed') out.pushed++;
    else if (o === 'in_sync') out.inSync++;
    else if (o === 'retry' || o === 'requeued') out.waiting++;
  };
  // Shown in Settings > Integrations > Frame.io as "Needs attention", once per run.
  const problem = async (msg: string) => {
    if (out.problems.includes(msg)) return;
    out.problems.push(msg);
    await markChecked(ws, 'frame', msg);
  };
  const retryAll = async (list: Claim[], error: string, retry?: number) => { for (const r of list) tally(await finish(r, 'retry', { error, retry })); };

  const conn = await getIntegration(ws, 'frame');
  if (!conn) { for (const r of rows) await finish(r, 'skipped'); return; }

  let c: Call, acct: string, pairs: StatusPair[];
  try {
    c = { token: await accessToken(ws, conn.secret), deadline };
    acct = accountOf(conn.config) || (await target(c, conn.config)).accountId;
    const p = await supabaseAdmin().rpc('frame_status_pairs', { p_workspace: ws });
    if (p.error) throw new Error(p.error.message);
    pairs = ((p.data || []) as { signal: string; status: string | null }[]).map((x) => ({ signal: x.signal, status: statusOf(x.status) }));
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (err instanceof FrameError && (err.status === 401 || err.status === 403)) await problem(msg);
    await retryAll(rows, msg, err instanceof FrameError && (err.status === 401 || err.status === 403) ? AUTH_RETRY_S : undefined);
    return;
  }
  const fieldName = typeof conn.config.statusField === 'string' && conn.config.statusField.trim() ? conn.config.statusField.trim() : 'Status';

  // Read every cut's Status, decide, and collect the writes.
  const groups = new Map<string, Group>();
  let stop: { error: string; retry?: number } | null = null;
  for (const row of rows) {
    if (stop || Date.now() > deadline - 2000) { await retryAll([row], stop ? stop.error : 'Run ended before this project.', stop ? stop.retry : 0); continue; }
    const status = row.edit_status;
    if (!status || !row.frame_project_id || !pushCandidates(pairs, status).length) { await finish(row, 'skipped'); continue; }
    try {
      const file = await cutFor(c, acct, row);
      if (!file) { await finish(row, 'no_file', { error: 'No cut uploaded to the linked Frame.io folder yet.' }); continue; }
      const field = readStatusField(await api(c, '/accounts/' + acct + '/files/' + file + '/metadata'), fieldName);
      if (!field || !field.mutable) {
        const msg = field ? 'The Frame.io ' + fieldName + ' field is read-only, so board changes cannot be written to it.'
          : 'The linked Frame.io cut has no ' + fieldName + ' field. Check Status field name in Settings > Integrations > Frame.io.';
        await finish(row, 'no_field', { file, error: msg });
        await problem(msg);
        continue;
      }
      if (statusOfLabel(pairs, field.label) === status) { tally(await finish(row, 'in_sync', { file })); continue; }
      const opt = pushOption(pairs, status, field.options);
      if (!opt) {
        const want = titleCase(pushCandidates(pairs, status)[0]);
        const msg = 'Add a "' + want + '" option to the Frame.io ' + fieldName + ' field so ' + EDIT_LABEL[status] + ' on the board can be written to Frame.io.';
        await finish(row, 'no_option', { file, error: msg });
        await problem(msg);
        continue;
      }
      const key = row.frame_project_id + '|' + field.fieldId + '|' + opt.id;
      const g = groups.get(key) || { frameProject: row.frame_project_id, fieldId: field.fieldId, optionId: opt.id, label: opt.label, items: [] };
      g.items.push({ row, file });
      groups.set(key, g);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const status = err instanceof FrameError ? err.status : 0;
      if (status === 404) { await finish(row, 'no_file', { error: 'The linked Frame.io item is gone or this credential cannot see it.' }); continue; }
      if (status === 401 || status === 403) { await problem(msg); stop = { error: msg, retry: AUTH_RETRY_S }; }
      else if (status === 429) stop = { error: msg, retry: RATE_RETRY_S };
      await retryAll([row], msg, stop ? stop.retry : undefined);
    }
  }

  // Write, one call per option per Frame.io project, up to MAX_WRITES calls.
  let writes = 0;
  for (const g of groups.values()) {
    for (let i = 0; i < g.items.length; i += CHUNK) {
      const part = g.items.slice(i, i + CHUNK);
      if (stop || writes >= MAX_WRITES || Date.now() > deadline - 2000) {
        await retryAll(part.map((p) => p.row), stop ? stop.error : 'Waiting for the Frame.io write limit.', stop ? stop.retry : RATE_RETRY_S);
        continue;
      }
      try {
        writes++;
        await api(c, '/accounts/' + acct + '/projects/' + g.frameProject + '/metadata/values', {
          method: 'PATCH', body: statusWriteBody([...new Set(part.map((p) => p.file))], g.fieldId, g.optionId),
        });
        for (const p of part) tally(await finish(p.row, 'pushed', { label: g.label, file: p.file }));
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const status = err instanceof FrameError ? err.status : 0;
        if (status === 401 || status === 403) { await problem(msg); stop = { error: msg, retry: AUTH_RETRY_S }; }
        else if (status === 429) stop = { error: msg, retry: RATE_RETRY_S };
        if ([400, 404, 409, 422].includes(status)) {
          await problem('Frame.io refused a status write: ' + msg);
          for (const p of part) await finish(p.row, 'failed', { file: p.file, label: g.label, error: msg });
        } else await retryAll(part.map((p) => p.row), msg, stop ? stop.retry : undefined);
      }
    }
  }
}

// Sends due pushes for one workspace, or for every workspace (scheduler). Safe to call often and concurrently: claims
// are leased, and an empty queue costs one query.
export async function drainFramePushes(workspaceId: string | null, opts: { deadline?: number; limit?: number } = {}): Promise<PushSummary> {
  const out: PushSummary = { pushed: 0, inSync: 0, waiting: 0, problems: [] };
  const deadline = opts.deadline || Date.now() + 45000;
  const claim = await supabaseAdmin().rpc('claim_frame_pushes', { p_workspace: workspaceId, p_limit: opts.limit || 25 });
  if (claim.error) throw new Error(claim.error.message);
  const rows = (Array.isArray(claim.data) ? claim.data : []) as Claim[];
  const byWs = new Map<string, Claim[]>();
  for (const r of rows) byWs.set(r.workspace_id, [...(byWs.get(r.workspace_id) || []), r]);
  for (const [ws, list] of byWs) {
    try { await drainWorkspace(ws, list, deadline, out); }
    catch (err) { console.warn('frame push', ws, err instanceof Error ? err.message : err); }
  }
  return out;
}

// For Settings > Sync: which board statuses can be written, read from the account's field definitions.
// https://developer.frame.io/platform/v4/api-reference/metadata-fields/metadata-field-definitions-index
export async function pushReadiness(ws: string, c: Call, config: Config): Promise<string> {
  const fieldName = typeof config.statusField === 'string' && config.statusField.trim() ? config.statusField.trim() : 'Status';
  const acct = accountOf(config) || (await target(c, config)).accountId;
  type Def = { name?: string; field_type?: string; field_configuration?: { options?: { id?: string; display_name?: string }[] } };
  let found: Def | null = null;
  let path = '/accounts/' + acct + '/metadata/field_definitions?page_size=100';
  for (let page = 0; page < 5 && path && !found; page++) {
    const body = await api<{ data?: Def[]; links?: { next?: string | null } }>(c, path);
    found = (body.data || []).find((d) => d && typeof d.name === 'string' && d.name.trim().toLowerCase() === fieldName.toLowerCase()) || null;
    const next = body.links && body.links.next ? new URL(body.links.next, 'https://api.frame.io').searchParams.get('after') : null;
    path = next ? '/accounts/' + acct + '/metadata/field_definitions?page_size=100&after=' + encodeURIComponent(next) : '';
  }
  const options = ((found && found.field_configuration && found.field_configuration.options) || [])
    .filter((o) => isUuid(o.id) && typeof o.display_name === 'string').map((o) => ({ id: o.id as string, label: (o.display_name as string).trim() }));
  if (!found || !options.length) return 'Board changes are written to the Frame.io ' + fieldName + ' field once a linked cut has one.';
  const p = await supabaseAdmin().rpc('frame_status_pairs', { p_workspace: ws });
  if (p.error) throw new Error(p.error.message);
  const pairs = ((p.data || []) as { signal: string; status: string | null }[]).map((x) => ({ signal: x.signal, status: statusOf(x.status) }));
  const ok: string[] = [], gaps: string[] = [];
  for (const s of ['editing', 'in_review', 'needs_revision', 'approved'] as EditStatus[]) {
    const want = pushCandidates(pairs, s);
    if (!want.length) continue;
    const opt = pushOption(pairs, s, options);
    if (opt) ok.push(EDIT_LABEL[s] + ' as ' + opt.label);
    else gaps.push('add a "' + titleCase(want[0]) + '" option for ' + EDIT_LABEL[s]);
  }
  return (ok.length ? 'Board changes write ' + ok.join(', ') + '.' : 'No board status can be written yet.')
    + (gaps.length ? ' In Frame.io, ' + gaps.join('; ') + '.' : '');
}
