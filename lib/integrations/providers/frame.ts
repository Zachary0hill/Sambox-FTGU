import 'server-only';
import { createHash } from 'node:crypto';
import { supabaseAdmin } from '@/lib/supabase/admin';
import type { Secret, Config } from '../secrets';
import type { ProviderModule } from './types';
import { drainFramePushes, pushReadiness } from './frame-push';
import { FRAME_EVENTS, isUuid, statusFromMetadata, statusMapProblems, webhookBody, webhookUrl, type FrameEvent } from './frame-utils';

// Frame.io V4 API. Docs used:
// https://developer.frame.io/platform/v4/docs/quick-start (Adobe IMS token endpoint, Basic client auth, Bearer calls)
// https://developer.frame.io/platform/v4/docs/guides/authentication/overview (credential types, scopes, token lifetimes)
// https://developer.frame.io/platform/v4/docs/guides/webhooks (events, id-only payloads, signing secret shown once)
// https://developer.frame.io/platform/v4/api-reference/webhooks/create (POST .../workspaces/{id}/webhooks, data.secret)
// https://developer.frame.io/platform/v4/api-reference/metadata/show (GET .../files/{id}/metadata)
// https://developer.frame.io/platform/v4/api-reference/files/show , /folders/show , /version-stacks/show and /index (parent_id, children)

const API = 'https://api.frame.io/v4';
const IMS_TOKEN = 'https://ims-na1.adobelogin.com/ims/token/v3';
const S2S_SCOPE = 'openid AdobeID frame.s2s.all';

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

export class FrameError extends Error {
  status: number;
  constructor(message: string, status: number) { super(message); this.status = status; }
}

// ---------- Tokens ----------
// Access tokens expire (an hour to a day), and the webhook has to read from the API long after a Super Admin pasted
// one. With a client ID and secret the server mints its own: from the refresh token (OAuth Web App credential) or by
// client credentials (Server-to-Server credential, Adobe Admin Console accounts only). A pasted access token alone
// still works until it expires.
const minted = new Map<string, { token: string; until: number; refreshToken?: string }>();

export async function accessToken(workspaceId: string | null, secret: Secret): Promise<string> {
  const clientId = str(secret.clientId), clientSecret = str(secret.clientSecret), refresh = str(secret.refreshToken);
  if (!clientId || !clientSecret) {
    if (!str(secret.accessToken)) throw new FrameError('Add a client ID and client secret, or an access token.', 401);
    return str(secret.accessToken);
  }
  const key = createHash('sha256').update([clientId, clientSecret, refresh].join('|')).digest('hex');
  const hit = minted.get(key);
  if (hit && hit.until > Date.now()) {
    if (hit.refreshToken && !workspaceId) secret.refreshToken = hit.refreshToken;
    return hit.token;
  }

  const form = new URLSearchParams(refresh
    ? { grant_type: 'refresh_token', refresh_token: refresh }
    : { grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret, scope: S2S_SCOPE });
  const headers: Record<string, string> = { 'Content-Type': 'application/x-www-form-urlencoded' };
  if (refresh) headers.Authorization = 'Basic ' + Buffer.from(clientId + ':' + clientSecret).toString('base64');
  const res = await fetch(IMS_TOKEN, { method: 'POST', headers, body: form, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(8000) });
  const body = (await res.json().catch(() => null)) as { access_token?: string; refresh_token?: string; expires_in?: number; error_description?: string; error?: string } | null;
  if (!res.ok || !body || !body.access_token) {
    throw new FrameError('Adobe did not issue a Frame.io token (' + ((body && (body.error_description || body.error)) || 'HTTP ' + res.status) + '). '
      + (refresh ? 'The refresh token may have expired: generate a new one and save it here.' : 'Check the client ID and secret, and that the credential is Server-to-Server.'), res.status === 400 || res.status === 401 ? 401 : res.status);
  }
  const cached = { token: body.access_token, until: Date.now() + Math.max(0, Number(body.expires_in || 3600) - 120) * 1000 };
  // Adobe may hand back a new refresh token; keep the newest so the connection does not lapse.
  if (refresh && body.refresh_token && body.refresh_token !== refresh) {
    if (workspaceId) {
      const saved = await supabaseAdmin().rpc('merge_integration_secret', { p_workspace: workspaceId, p_provider: 'frame', p_secret: { refreshToken: body.refresh_token }, p_config: null });
      if (saved.error) throw new Error('Could not store the renewed Frame.io credential.');
    } else {
      // Verification runs before the connect route saves the draft credentials.
      secret.refreshToken = body.refresh_token;
    }
    minted.set(createHash('sha256').update([clientId, clientSecret, body.refresh_token].join('|')).digest('hex'), cached);
    minted.set(key, { ...cached, refreshToken: body.refresh_token });
  } else minted.set(key, cached);
  return body.access_token;
}

// ---------- API ----------
export type Call = { token: string; deadline?: number };

export async function api<T = Record<string, unknown>>(c: Call, path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const left = c.deadline ? c.deadline - Date.now() : 15000;
  if (left <= 0) throw new FrameError('Frame.io took too long to answer.', 504);
  let res: Response;
  try {
    res = await fetch(API + path, {
      method: init.method || 'GET',
      headers: { Authorization: 'Bearer ' + c.token, ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
      body: init.body ? JSON.stringify(init.body) : undefined,
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(Math.min(left, 15000)),
    });
  } catch { throw new FrameError('Could not reach Frame.io.', 504); }
  if (res.status === 401) throw new FrameError('The Frame.io token is invalid or expired. Save a client ID, client secret and refresh token so the board can renew it.', 401);
  if (res.status === 403) throw new FrameError('This Frame.io credential cannot read that. Check the Adobe app and the Frame.io account access.', 403);
  if (!res.ok) {
    // Frame.io explains refused writes in errors[0].detail (a missing option, a read-only field); Settings shows it.
    const body = (await res.json().catch(() => null)) as { errors?: { detail?: unknown }[] } | null;
    const detail = body && Array.isArray(body.errors) && body.errors[0] && typeof body.errors[0].detail === 'string' ? ': ' + body.errors[0].detail.slice(0, 200) : '';
    throw new FrameError('Frame.io returned HTTP ' + res.status + detail + '.', res.status);
  }
  if (res.status === 204) return {} as T;
  return (await res.json().catch(() => ({}))) as T;
}

type Node = { id?: string; type?: string; parent_id?: string | null; head_version?: { id?: string } | null };
const one = async (c: Call, path: string) => ((await api<{ data?: Node }>(c, path)).data || {}) as Node;
const lower = (v: unknown) => (isUuid(v) ? v.toLowerCase() : '');

export type EventContext = { fileId: string; ids: string[]; siblings: string[]; stack: string | null; label: string | null };

// What the database needs to place an event: the file, its parents (nearest first), the version stack it sits in,
// and for a Status change the label. `linked` is the set of folder/file/stack ids board projects are linked to in
// this Frame.io project; when it is empty (whole-project links only) the parents are not needed and no call is made.
export async function eventContext(c: Call, ev: FrameEvent, linked: Set<string>, statusField: string): Promise<EventContext> {
  const acct = '/accounts/' + ev.accountId;
  const out: EventContext = { fileId: '', ids: [], siblings: [], stack: null, label: null };
  let fileId = ev.resourceId;
  let parent = '';

  if (ev.resourceType === 'version_stack') {
    // The event names the stack: its newest version is the cut that was uploaded.
    const stack = await one(c, acct + '/version_stacks/' + ev.resourceId);
    out.stack = ev.resourceId;
    fileId = lower(stack.head_version && stack.head_version.id);
    if (!fileId) throw new FrameError('Frame.io has not returned the newest file in the version stack yet.', 503);
    parent = lower(stack.parent_id);
    out.ids.push(ev.resourceId);
  }
  out.fileId = fileId;
  if (fileId !== ev.resourceId) out.ids.unshift(fileId);

  if (ev.type === 'metadata.value.updated') {
    out.label = statusFromMetadata(await api(c, acct + '/files/' + fileId + '/metadata'), statusField);
  }
  if (!linked.size) return out;
  const hit = () => out.ids.some((id) => linked.has(id)) || linked.has(ev.resourceId);

  if (!out.stack && !hit()) {
    const file = (await api<{ data?: Node & { parent?: Node | null } }>(c, acct + '/files/' + fileId + '?include=parent')).data || {};
    parent = lower(file.parent_id);
    if (parent && file.parent && file.parent.type === 'version_stack') {
      out.stack = parent;
      out.ids.push(parent);
      parent = hit() ? '' : lower((await one(c, acct + '/version_stacks/' + parent)).parent_id);
    }
  }
  // Up through the folders until a linked one, or the top of the project.
  while (parent && !hit()) {
    if (out.ids.includes(parent)) throw new FrameError('Frame.io returned a circular folder hierarchy.', 502);
    out.ids.push(parent);
    if (hit()) break;
    parent = lower((await one(c, acct + '/folders/' + parent)).parent_id);
  }
  // A link to an earlier cut is more specific than its containing folder. Older cuts may be on later pages.
  if (out.stack && !linked.has(fileId) && !linked.has(out.stack) && [...linked].some(id => !out.ids.includes(id))) {
    const path = acct + '/version_stacks/' + out.stack + '/children?page_size=100';
    const cursors = new Set<string>();
    let cursor = '';
    do {
      const kids = await api<{ data?: Node[]; links?: { next?: string | null } }>(c, path + (cursor ? '&after=' + encodeURIComponent(cursor) : ''));
      out.siblings = (kids.data || []).map(k => lower(k.id)).filter(id => linked.has(id));
      if (out.siblings.length) {
        out.ids = [...new Set([fileId, out.stack, ...out.siblings, ...out.ids])];
        break;
      }
      if (!kids.links?.next) break;
      cursor = new URL(kids.links.next, API).searchParams.get('after') || '';
      if (!cursor || cursors.has(cursor)) throw new FrameError('Frame.io returned an invalid version stack cursor.', 502);
      cursors.add(cursor);
    } while (cursor);
  }
  return out;
}

// ---------- Webhook registration ----------
function publicBase(): string | null {
  try {
    const u = new URL(process.env.APP_BASE_URL || '');
    if (u.protocol !== 'https:' || /^(localhost|127\.|0\.0\.0\.0|\[::1\])|\.local(host)?$/.test(u.hostname)) return null;
    return u.origin;
  } catch { return null; }
}

type Named = { id: string; name?: string; display_name?: string };
type Hook = { key: string; id: string; accountId: string; workspaceId: string };

// The Frame.io account and workspace the webhook belongs to: the ones in Settings, or the only ones the credential
// can see. With several, the message lists them so a Super Admin can paste the right id.
export async function target(c: Call, config: Config): Promise<{ accountId: string; workspaceId: string }> {
  let accountId = lower(str(config.accountId));
  if (!accountId) {
    const accounts = ((await api<{ data?: Named[] }>(c, '/accounts')).data || []).filter((a) => a && a.id);
    if (!accounts.length) throw new Error('This credential has no accessible Frame.io accounts.');
    if (accounts.length > 1) throw new Error('This credential can see several Frame.io accounts. Add the Account ID: ' + accounts.map((a) => (a.display_name || 'Account') + ' = ' + a.id).join(', ') + '.');
    accountId = accounts[0].id.toLowerCase();
  }
  let workspaceId = lower(str(config.frameWorkspaceId));
  if (!workspaceId) {
    const spaces = ((await api<{ data?: Named[] }>(c, '/accounts/' + accountId + '/workspaces')).data || []).filter((w) => w && w.id);
    if (!spaces.length) throw new Error('This Frame.io account has no workspaces the credential can see.');
    if (spaces.length > 1) throw new Error('This Frame.io account has several workspaces. Add the Workspace ID: ' + spaces.map((w) => (w.name || 'Workspace') + ' = ' + w.id).join(', ') + '.');
    workspaceId = spaces[0].id.toLowerCase();
  }
  return { accountId, workspaceId };
}

// Creates the webhook on the Frame.io workspace and stores the signing secret, which Frame.io shows only in the
// create response. Re-creates it when the URL or workspace changes or the webhook was deleted in Frame.io.
async function ensureWebhook(ws: string, c: Call, secret: Secret, config: Config): Promise<string> {
  const base = publicBase();
  if (!base) return 'Real-time review sync starts once APP_BASE_URL is a public https URL.';
  const t = await target(c, config);
  const url = webhookUrl(base, ws);
  const key = createHash('sha256').update([url, t.accountId, t.workspaceId, ...FRAME_EVENTS].join('|')).digest('base64url').slice(0, 24);
  const prev = (config.webhook || null) as Hook | null;
  const live = ((await api<{ data?: { id: string; url?: string; active?: boolean }[] }>(c, '/accounts/' + t.accountId + '/workspaces/' + t.workspaceId + '/webhooks')).data || []);
  if (prev && prev.key === key && str(secret.webhookSecret) && live.some((w) => w.id === prev.id && w.url === url && w.active !== false)) {
    return 'Real-time review sync on.';
  }
  // Keep the current webhook working until its replacement and signing secret are saved.
  const stale = new Set(live.filter((w) => w.url === url).map((w) => w.id));
  if (prev && prev.id) stale.add(prev.id);
  const made = (await api<{ data?: { id?: string; secret?: string } }>(c, '/accounts/' + t.accountId + '/workspaces/' + t.workspaceId + '/webhooks', { method: 'POST', body: webhookBody(url) })).data || {};
  if (!made.id || !made.secret) throw new Error('Frame.io created the webhook but returned no signing secret.');
  const hook: Hook = { key, id: made.id, accountId: t.accountId, workspaceId: t.workspaceId };
  const saved = await supabaseAdmin().rpc('merge_integration_secret', { p_workspace: ws, p_provider: 'frame', p_secret: { webhookSecret: made.secret }, p_config: { webhook: hook } });
  if (saved.error) {
    await api(c, '/accounts/' + t.accountId + '/webhooks/' + made.id, { method: 'DELETE' }).catch(() => null);
    throw new Error('Could not store the Frame.io signing secret: ' + saved.error.message);
  }
  stale.delete(made.id);
  for (const id of stale) await api(c, '/accounts/' + (prev && prev.id === id ? prev.accountId : t.accountId) + '/webhooks/' + id, { method: 'DELETE' }).catch(() => null);
  return 'Real-time review sync on.';
}

const provider: ProviderModule = {
  async verify(secret, config) {
    try {
      const bad = statusMapProblems(config.statusMap);
      if (bad.length) return 'Use Frame.io status=Edit status. Only Changes Requested maps to Needs Revision. Check these entries: ' + bad.join(', ') + '.';
      for (const k of ['accountId', 'frameWorkspaceId']) if (str(config[k]) && !isUuid(str(config[k]))) return 'The ' + (k === 'accountId' ? 'Account ID' : 'Workspace ID') + ' is the id in the Frame.io link, like 6f70f1bd-7e89-4a7e-b4d3-7e576585a181.';
      const body = await api<{ data?: { id?: string }[] }>({ token: await accessToken(null, secret) }, '/accounts');
      if (!Array.isArray(body.data)) return 'Frame.io returned an unexpected response. Check that this is a V4 account.';
      if (!body.data.some((a) => a && a.id)) return 'This credential has no accessible Frame.io accounts. Grant the app access in Adobe and try again.';
      const want = lower(str(config.accountId));
      if (want && !body.data.some((a) => a && String(a.id).toLowerCase() === want)) return 'This credential cannot see the Frame.io account in Account ID.';
      return null;
    } catch (err) {
      return err instanceof Error ? err.message : String(err);
    }
  },
  // "Sync" turns real-time updates on: it registers the webhook, reports which board statuses can be written to
  // Frame.io, and sends any board changes still waiting. Frame.io changes always arrive by webhook.
  async sync(ws, secret, config) {
    const c = { token: await accessToken(ws, secret) };
    const hooks = await ensureWebhook(ws, c, secret, config);
    const { count } = await supabaseAdmin().from('projects').select('id', { count: 'exact', head: true }).eq('workspace_id', ws).not('frame_project_id', 'is', null);
    const parts = [hooks, (count || 0) + ' project' + (count === 1 ? '' : 's') + ' linked to Frame.io.'];
    parts.push(await pushReadiness(ws, c, config).catch((err) => 'Could not read the Frame.io Status field (' + (err instanceof Error ? err.message : String(err)) + ').'));
    const sent = await drainFramePushes(ws).catch(() => null);
    if (sent && sent.pushed) parts.push(sent.pushed + ' board change' + (sent.pushed === 1 ? '' : 's') + ' sent to Frame.io.');
    if (sent && sent.problems.length) parts.push(sent.problems[0]);
    return { summary: parts.join(' ') };
  },
};
export default provider;
