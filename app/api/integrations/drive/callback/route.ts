import { NextResponse, type NextRequest } from 'next/server';
import { getMember, isSuperAdmin } from '@/lib/integrations/auth';
import { markChecked } from '@/lib/integrations/secrets';
import { driveResultPath, hasDriveScopes, type DriveResult } from '@/lib/integrations/drive-connect';
import { DRIVE_COOKIE, driveAccount, driveCookie, exchangeDriveCode, openPending } from '@/lib/integrations/drive-oauth';
import driveProvider from '@/lib/integrations/providers/drive';
import { baseUrlFor } from '@/lib/email/invite';

// Google returns here after Connect Google Drive. The sign-in is checked with a live Drive read before it is stored,
// and the result goes back to Workspace Settings as a short code, never as text from Google.
export async function GET(request: NextRequest) {
  const base = new URL(baseUrlFor(request)).origin;
  const result = await finish(request, base).catch((e): DriveResult => {
    console.warn('drive callback', e instanceof Error ? e.message : e);
    return 'exchange';
  });
  const res = NextResponse.redirect(new URL(driveResultPath(result), base));
  res.cookies.set(DRIVE_COOKIE, '', driveCookie(base, 0));
  return res;
}

async function finish(request: NextRequest, base: string): Promise<DriveResult> {
  const m = await getMember();
  if (!isSuperAdmin(m)) return 'signin';
  const q = request.nextUrl.searchParams;
  const pending = openPending(request.cookies.get(DRIVE_COOKIE)?.value, q.get('state'));
  if (!pending || pending.user !== m.ctx.user_id || pending.workspace !== m.ctx.workspace_id) return 'state';
  const code = q.get('code');
  if (!code) return q.get('error') === 'access_denied' ? 'denied' : 'exchange';

  const grant = await exchangeDriveCode(base, pending, code);
  if (typeof grant === 'string') return grant;
  if (!hasDriveScopes(grant.scopes)) return 'scopes';
  const secret = { clientId: pending.clientId, clientSecret: pending.clientSecret, refreshToken: grant.refreshToken };
  const problem = await driveProvider.verify(secret, {}).catch(() => 'unreachable');
  if (problem) return 'api';

  const ws = m.ctx.workspace_id;
  const row = await m.supabase.from('integrations').select('config, status').eq('workspace_id', ws).eq('provider', 'drive').maybeSingle();
  if (row.error) return 'save';
  const config: Record<string, unknown> = { ...(row.data?.config || {}), account: await driveAccount(grant.accessToken), signInEnds: grant.expiresAt };
  delete config.keyHint;
  const saved = await m.supabase.rpc('set_integration_secret', {
    p_workspace: ws, p_provider: 'drive', p_secret: secret, p_hint: pending.clientSecret.slice(-4), p_config: config,
  });
  if (saved.error) { console.warn('drive callback', saved.error.message); return 'save'; }
  await markChecked(ws, 'drive', null);
  await m.supabase.rpc('log_activity', {
    p_category: 'admin', p_action: row.data?.status === 'connected' ? 'updated the integration' : 'connected', p_target_label: 'Google Drive',
    p_project: null, p_idea: null, p_event: null, p_quote: null, p_external: false,
  });
  return 'connected';
}
