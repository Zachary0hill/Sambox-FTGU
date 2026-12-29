import { NextResponse } from 'next/server';
import { getMember, isCron, deny } from '@/lib/integrations/auth';
import { drainFramePushes } from '@/lib/integrations/providers/frame-push';
import { observedWorker } from '@/lib/operations/worker';

export const maxDuration = 60;

// Sends board Edit Status changes to Frame.io (lib/integrations/providers/frame-push.ts). The board calls this after a
// change, for the member's own workspace; the scheduler (pg_cron, every minute while something is due) covers every
// workspace with CRON_SECRET. Nothing is returned but counts: what was pushed, and errors, show in Settings.
export async function POST(request: Request) {
  let workspaceId: string | null = null;
  const cron = isCron(request);
  if (!cron) {
    const m = await getMember();
    if (!m) return deny('Sign in first.', 401);
    if (m.ctx.role === 'sponsor' || m.ctx.role === 'client') return deny('Not available.', 403);
    workspaceId = m.ctx.workspace_id;
  }
  try {
    const run = () => drainFramePushes(workspaceId, { deadline: Date.now() + 45000 });
    const out = cron ? await observedWorker('frame-push', null, run) : await run();
    return NextResponse.json({ pushed: out.pushed, inSync: out.inSync, waiting: out.waiting });
  } catch (err) {
    console.warn('frame push', err instanceof Error ? err.message : err);
    return NextResponse.json({ error: 'Frame.io push did not run. It will be retried.' }, { status: 500 });
  }
}

// Vercel Cron calls with GET. Only the scheduler may use it.
export async function GET(request: Request) {
  if (!isCron(request)) return deny('Scheduled pushes need CRON_SECRET.', 401);
  return POST(request);
}
