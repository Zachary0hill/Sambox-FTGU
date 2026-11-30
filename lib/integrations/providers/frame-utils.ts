import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

// Pure helpers for the Frame.io V4 webhook: no network, no database, so tests/frame-sync.test.cjs can load them.
// Docs: https://developer.frame.io/platform/v4/docs/guides/webhooks (events, payload, signature, retries)
//       https://developer.frame.io/platform/v4/api-reference/metadata/show (metadata values)

// The events the board acts on. Frame.io has no "changes requested" or approval event: approval is the Status
// metadata field (metadata.value.updated) and only an explicit Changes Requested status requests revisions.
export const FRAME_EVENTS = ['file.upload.completed', 'file.versioned', 'metadata.value.updated'] as const;
export type FrameEventType = (typeof FRAME_EVENTS)[number];

export type FrameEvent = {
  type: string;
  handled: boolean;
  resourceId: string;
  resourceType: string;
  accountId: string;
  projectId: string;
  workspaceId: string;
  userId: string;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);
const idOf = (v: unknown) => (v && typeof v === 'object' && isUuid((v as { id?: unknown }).id) ? ((v as { id: string }).id).toLowerCase() : '');

// A payload is { type, resource: { id, type }, account: { id }, project: { id }, workspace: { id }, user: { id } }.
// Nothing beyond ids is included, so anything else is read from the API. Null when it is not a Frame.io event.
export function parseEvent(body: unknown): FrameEvent | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const b = body as Record<string, unknown>;
  const type = typeof b.type === 'string' ? b.type : '';
  const resourceId = idOf(b.resource);
  if (!type || !resourceId) return null;
  const rt = (b.resource as { type?: unknown }).type;
  return {
    type, handled: (FRAME_EVENTS as readonly string[]).includes(type), resourceId,
    resourceType: typeof rt === 'string' ? rt : '',
    accountId: idOf(b.account), projectId: idOf(b.project), workspaceId: idOf(b.workspace), userId: idOf(b.user),
  };
}

// X-Frameio-Signature is "v0=" + hex HMAC-SHA256 of "v0:<X-Frameio-Request-Timestamp>:<raw body>", keyed with the
// secret returned when the webhook was created. Frame.io recommends rejecting anything older than five minutes.
export const SIGNATURE_WINDOW_SECONDS = 300;
export const signPayload = (secret: string, timestamp: string, raw: string) =>
  'v0=' + createHmac('sha256', secret).update('v0:' + timestamp + ':' + raw).digest('hex');

export function verifySignature(raw: string, timestamp: string | null, signature: string | null, secret: string, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (!secret || !timestamp || !signature || !/^\d{1,12}$/.test(timestamp)) return false;
  if (Math.abs(nowSeconds - Number(timestamp)) > SIGNATURE_WINDOW_SECONDS) return false;
  const want = Buffer.from(signPayload(secret, timestamp, raw));
  const got = Buffer.from(signature.trim());
  return want.length === got.length && timingSafeEqual(want, got);
}

// Frame.io sends no delivery id, so the key that makes a replay a no-op is built here. An upload and the
// file.versioned that follows it are the same new cut: both key on the file, so the draft version goes up once.
// Metadata can change twice in one signed second. Include the observed status in its key.
export function eventKey(ev: Pick<FrameEvent, 'type' | 'resourceId'>, timestamp: string, fileId?: string, label?: string | null) {
  if (ev.type === 'file.upload.completed' || ev.type === 'file.versioned') return 'version:' + (fileId || ev.resourceId);
  return ev.type + ':' + ev.resourceId + ':' + timestamp + ':' + createHash('sha256').update((label || '').trim().toLowerCase()).digest('hex');
}

// The value of the Status field in GET /v4/accounts/{account}/files/{file}/metadata:
// { data: { file_id, metadata: [{ field_definition_name, field_type, value }] } } where a select value is a list of
// { id, display_name }. Returns '' when the file has no such field or it is empty.
export function statusFromMetadata(body: unknown, fieldName = 'Status'): string {
  const data = body && typeof body === 'object' ? (body as { data?: { metadata?: unknown } }).data : null;
  const list = data && Array.isArray(data.metadata) ? data.metadata : [];
  const want = fieldName.trim().toLowerCase() || 'status';
  const field = list.find((m) => m && typeof m === 'object' && String((m as { field_definition_name?: unknown }).field_definition_name || '').trim().toLowerCase() === want) as { value?: unknown } | undefined;
  if (!field) return '';
  const v = Array.isArray(field.value) ? field.value[0] : field.value;
  if (typeof v === 'string') return v.trim();
  if (v && typeof v === 'object') return String((v as { display_name?: unknown }).display_name || '').trim();
  return '';
}

// Status mapping text from Settings: "Frame.io status=Edit status, ...". The database applies it
// (app.frame_status_map); this only tells a Super Admin which lines it will not understand.
export const EDIT_TARGETS = ['assigned', 'editing', 'in review', 'needs revision', 'approved', 'ignore'];
export function statusMapProblems(text: unknown): string[] {
  if (typeof text !== 'string' || !text.trim()) return [];
  return text.split(/[,\n]+/).map((p) => p.trim()).filter(Boolean).filter((pair) => {
    const at = pair.indexOf('=');
    if (at < 1) return true;
    const signal = pair.slice(0, at).trim().toLowerCase().replace(/\s+/g, ' ');
    const target = pair.slice(at + 1).trim().toLowerCase().replace(/[\s_]+/g, ' ');
    return !EDIT_TARGETS.includes(target) || (target === 'needs revision') !== (signal === 'changes requested');
  });
}

// The request URL Frame.io posts to. It names the board workspace; the signature proves the caller.
export const webhookUrl = (base: string, workspaceId: string) => base.replace(/\/+$/, '') + '/api/webhooks/frame?ws=' + workspaceId;

// Body of POST /v4/accounts/{account}/workspaces/{workspace}/webhooks.
export const webhookBody = (url: string) => ({ data: { name: 'Production board status sync', url, events: [...FRAME_EVENTS] } });
