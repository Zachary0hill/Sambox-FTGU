import { after, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { getIntegration, markChecked } from '@/lib/integrations/secrets';
import { accessToken, eventContext, FrameError, type EventContext } from '@/lib/integrations/providers/frame';
import { drainFramePushes } from '@/lib/integrations/providers/frame-push';
import { eventKey, isUuid, parseEvent, verifySignature } from '@/lib/integrations/providers/frame-utils';
import { sendQueuedEmails } from '@/lib/email/notifications';
import { runAutomations } from '@/lib/automations/run';
import { baseUrlFor } from '@/lib/email/invite';

// Frame.io V4 webhook: a new upload, version or Status change on a linked project's review moves
// the board's Edit Status. Registered by Settings > Integrations > Frame.io > Sync as
// <APP_BASE_URL>/api/webhooks/frame?ws=<workspace>. Board -> Frame.io is lib/integrations/providers/frame-push.ts.
// Docs: https://developer.frame.io/platform/v4/docs/guides/webhooks
// - Every request is checked against the workspace's signing secret (X-Frameio-Signature, five-minute window)
//   before anything else.
// - Payloads carry ids only, so the Status value and the file's parents are read from the API.
// - Frame.io waits five seconds and retries twice, but only on 502/503/504 and timeouts, never on 4xx or 500. So a
//   passing fault answers 503 and everything else answers 200.
const DEADLINE_MS = 4000;
const ok = (body: Record<string, unknown> = {}) => NextResponse.json({ ok: true, ...body });

export async function POST(request: Request) {
  const started = Date.now();
  const raw = await request.text();
  const ws = new URL(request.url).searchParams.get('ws') || '';
  if (!isUuid(ws)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let conn;
  try { conn = await getIntegration(ws, 'frame'); }
  catch { return NextResponse.json({ error: 'Try again.' }, { status: 503 }); }
  const timestamp = request.headers.get('x-frameio-request-timestamp');
  if (!conn || !verifySignature(raw, timestamp, request.headers.get('x-frameio-signature'), conn.secret.webhookSecret || '')) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: unknown;
  try { body = JSON.parse(raw); } catch { return NextResponse.json({ error: 'Expected JSON.' }, { status: 400 }); }
  const ev = parseEvent(body);
  if (!ev || !ev.handled || !ev.projectId) return ok({ outcome: 'ignored' });
  const account = typeof conn.config.accountId === 'string' ? conn.config.accountId.trim().toLowerCase() : '';
  if (account && ev.accountId !== account) return ok({ outcome: 'ignored' });

  const admin = supabaseAdmin();
  const links = await admin.from('projects').select('frame_asset_id').eq('workspace_id', ws).eq('frame_project_id', ev.projectId);
  if (links.error) return NextResponse.json({ error: 'Try again.' }, { status: 503 });
  const linked = new Set((links.data || []).map((p) => p.frame_asset_id as string | null).filter((id): id is string => !!id));

  // Nothing here is linked to that Frame.io project: record it and stop, without calling Frame.io.
  let ctx: EventContext = { fileId: '', ids: [], siblings: [], stack: null, label: null };
  const needsApi = !!(links.data || []).length && !!ev.accountId
    && (ev.type === 'metadata.value.updated' || linked.size > 0 || ev.resourceType === 'version_stack');
  if (needsApi) {
    try {
      const token = await accessToken(ws, conn.secret);
      ctx = await eventContext({ token, deadline: started + DEADLINE_MS }, ev, linked, typeof conn.config.statusField === 'string' ? conn.config.statusField : 'Status');
    } catch (err) {
      const status = err instanceof FrameError ? err.status : 500;
      const message = err instanceof Error ? err.message : String(err);
      if (status === 401 || status === 403) {
        await markChecked(ws, 'frame', message);
        return ok({ outcome: 'no_credentials' });
      } else if (status === 404) {
        return ok({ outcome: 'resource_unavailable' });
      } else {
        console.warn('frame webhook', message);
        return NextResponse.json({ error: 'Try again.' }, { status: 503 });
      }
    }
  }

  const eventId = eventKey(ev, timestamp || '', ctx.fileId, ctx.label);
  // Frame.io answering the board's own Status write (lib/integrations/providers/frame-push.ts): recorded, and the board
  // is left where it is, so a slow echo cannot undo a newer board change.
  if (ev.type === 'metadata.value.updated' && ctx.label && ctx.fileId) {
    const echo = await admin.rpc('frame_push_echo', {
      p_workspace: ws, p_event_id: eventId, p_frame_project: ev.projectId, p_resource: ev.resourceId, p_file: ctx.fileId, p_label: ctx.label,
    });
    if (echo.error) {
      console.warn('frame webhook', echo.error.message);
      return NextResponse.json({ error: 'Try again.' }, { status: 503 });
    }
    if (echo.data === true) return ok({ outcome: 'echo' });
  }

  const res = await admin.rpc('apply_frame_event', {
    p_workspace: ws, p_event_id: eventId, p_event_type: ev.type, p_frame_project: ev.projectId,
    p_resource: ev.resourceId, p_ids: ctx.ids, p_siblings: ctx.siblings, p_stack: ctx.stack, p_label: ctx.label,
  });
  if (res.error) {
    console.warn('frame webhook', res.error.message);
    return NextResponse.json({ error: 'Try again.' }, { status: 503 });
  }
  const outcome = (res.data && (res.data as { outcome?: string }).outcome) || 'ignored';
  if (outcome === 'updated') {
    // The status change queued the same emails and automations a board change does; send them now, as the board
    // does after a member's edit. The scheduled ticks cover anything this misses.
    const baseUrl = baseUrlFor(request);
    after(async () => {
      await sendQueuedEmails({ workspaceId: ws, baseUrl }).catch((e) => console.warn('frame webhook emails', e));
      await runAutomations({ workspaceId: ws, baseUrl }).catch((e) => console.warn('frame webhook automations', e));
      // A new cut moved the board to In Review: mark the cut Needs Review in Frame.io too.
      await drainFramePushes(ws).catch((e) => console.warn('frame webhook push', e));
    });
  }
  return ok({ outcome });
}
