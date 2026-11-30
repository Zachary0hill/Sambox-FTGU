import { NextResponse } from 'next/server';
import { getMember, isSuperAdmin, deny } from '@/lib/integrations/auth';
import { supabaseAdmin } from '@/lib/supabase/admin';
export async function GET() {
  const member = await getMember();
  if (!isSuperAdmin(member)) return deny('Only a Super Admin can view operations.');
  const admin = supabaseAdmin(), ws = member.ctx.workspace_id;
  const count = (table: string, states: string[]) => admin.from(table).select('*', { count: 'exact', head: true }).eq('workspace_id', ws).in('status', states);
  const [health, automation, email, cleanup, research, conflicts, connections, oldest, ideaResearch, failures] = await Promise.all([
    admin.from('worker_health').select('*').in('scope', ['scheduler', ws]),
    count('automation_runs', ['failed']), count('email_outbox', ['failed']).is('acknowledged_at',null),
    admin.from('storage_cleanup').select('*', { count: 'exact', head: true }).eq('workspace_id', ws).is('completed_at', null),
    count('research_runs', ['failed']),
    admin.from('assignment_reconciliation').select('*', { count: 'exact', head: true }).eq('workspace_id', ws).not('result', 'in', '(reconciled,already_matches)'),
    admin.from('integrations').select('provider,name,status,last_synced_at,last_checked_at,last_error').eq('workspace_id', ws).order('sort'),
    admin.from('automation_runs').select('created_at').eq('workspace_id', ws).in('status', ['queued','retry']).order('created_at').limit(1).maybeSingle(),
    admin.from('ideas').select('id', { count: 'exact', head: true }).eq('workspace_id', ws).filter('run->>state', 'eq', 'failed'),
    admin.from('email_outbox').select('id,kind,created_at,claimed_at,attempts,error,acknowledged_at,provider_receipt,delivery_started_at')
      .eq('workspace_id',ws).eq('status','failed').order('acknowledged_at',{nullsFirst:true}).order('created_at',{ascending:false}).limit(100),
  ]);
  const bad = [health,automation,email,cleanup,research,conflicts,connections,oldest,ideaResearch,failures].find(x=>x.error);
  if (bad?.error) return deny('Operations status could not load. Try Refresh.', 503);
  return NextResponse.json({ workers: health.data, emailFailures: failures.data, connections: connections.data, oldestQueued: oldest.data?.created_at || null,
    counts: { automation: automation.count, email: email.count, cleanup: cleanup.count, research: (research.count || 0) + (ideaResearch.count || 0), assignments: conflicts.count } }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: Request) {
  const member = await getMember();
  if (!isSuperAdmin(member)) return deny('Only a Super Admin can review failed emails.');
  const body = await request.json().catch(() => ({}));
  if (!['acknowledge', 'retry'].includes(body.action) || typeof body.id !== 'string') return deny('Choose a failed email.', 400);
  const result = await member.supabase.rpc('review_failed_email', {
    p_workspace: member.ctx.workspace_id, p_id: body.id, p_retry: body.action === 'retry',
  });
  return result.error ? deny(result.error.message, 409) : NextResponse.json({ ok: true });
}
