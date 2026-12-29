import { randomBytes } from 'node:crypto';
import { NextResponse } from 'next/server';
import { getMember, isSuperAdmin, deny } from '@/lib/integrations/auth';
import { getIntegration } from '@/lib/integrations/secrets';
import { DRIVE_COOKIE, DRIVE_COOKIE_TTL, driveAuthUrl, driveCookie, sealPending } from '@/lib/integrations/drive-oauth';
import { baseUrlFor } from '@/lib/email/invite';

// Starts Connect Google Drive: returns Google's sign-in link and leaves the pending sign-in in a cookie for the
// callback. Blank fields reuse the saved client, so reconnecting needs nothing pasted.
export async function POST(request: Request) {
  const m = await getMember();
  if (!isSuperAdmin(m)) return deny('Only a Super Admin can connect integrations.');
  const base = new URL(baseUrlFor(request)).origin;
  // Google returns to the dashboard's own address; the cookie would be missing there if this page is on another one.
  const from = request.headers.get('origin');
  if (from && from !== base) return deny('Open the dashboard at ' + base + ' to connect Google Drive.', 400);

  const body = await request.json().catch(() => null);
  const val = (k: string) => (typeof body?.fields?.[k] === 'string' ? body.fields[k].trim() : '');
  let saved;
  try { saved = await getIntegration(m.ctx.workspace_id, 'drive'); }
  catch { return deny('Could not read the saved credentials. Check the server configuration and try again.', 503); }
  const clientId = val('clientId') || saved?.secret.clientId || '';
  const clientSecret = val('clientSecret') || saved?.secret.clientSecret || '';
  if (!clientId || !clientSecret) return deny('Add the OAuth client ID and client secret to connect Google Drive.', 400);
  if (!/^[\w-]+\.apps\.googleusercontent\.com$/.test(clientId)) return deny('The OAuth client ID should end in .apps.googleusercontent.com.', 400);
  if (clientSecret.length > 300) return deny('That does not look like an OAuth client secret.', 400);

  const state = randomBytes(24).toString('base64url');
  const res = NextResponse.json({ url: driveAuthUrl(base, clientId, state) });
  res.cookies.set(DRIVE_COOKIE, sealPending({
    state, clientId, clientSecret, user: m.ctx.user_id, workspace: m.ctx.workspace_id, expires: Date.now() + DRIVE_COOKIE_TTL * 1000,
  }), driveCookie(base, DRIVE_COOKIE_TTL));
  return res;
}
