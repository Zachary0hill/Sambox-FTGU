import 'server-only';
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { DRIVE_CALLBACK_PATH, DRIVE_SCOPES } from './drive-connect';

// Google's web server sign-in for Drive: https://developers.google.com/identity/protocols/oauth2/web-server
// The client ID and secret are entered in Workspace Settings but only stored in Vault once Google has approved them.
// Until then they travel in an encrypted, httpOnly cookie on the browser that started the sign-in. The same cookie
// holds the one-time state, so a callback link made in someone else's Google session cannot be used here.

export const DRIVE_COOKIE = 'drive_oauth';
export const DRIVE_COOKIE_TTL = 600;
export type Pending = { state: string; clientId: string; clientSecret: string; user: string; workspace: string; expires: number };

const key = () => {
  const root = process.env.SUPABASE_SECRET_KEY;
  if (!root) throw new Error('SUPABASE_SECRET_KEY is not set.');
  return Buffer.from(hkdfSync('sha256', root, '', 'drive-oauth-cookie', 32));
};

export function sealPending(p: Pending): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(), iv);
  const body = Buffer.concat([c.update(JSON.stringify(p), 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64url');
}

// The pending sign-in, or null when the cookie is missing, altered, expired or does not match Google's state.
export function openPending(sealed: string | undefined, state: string | null): Pending | null {
  if (!sealed || !state) return null;
  try {
    const raw = Buffer.from(sealed, 'base64url');
    const d = createDecipheriv('aes-256-gcm', key(), raw.subarray(0, 12), { authTagLength: 16 });
    d.setAuthTag(raw.subarray(12, 28));
    const p = JSON.parse(Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8')) as Pending;
    const got = Buffer.from(state), want = Buffer.from(p.state);
    return p.expires > Date.now() && got.length === want.length && timingSafeEqual(got, want) ? p : null;
  } catch { return null; }
}

export const driveCookie = (base: string, maxAge: number) => ({
  httpOnly: true, secure: base.startsWith('https:'), sameSite: 'lax' as const, path: '/api/integrations/drive', maxAge,
});

export const driveRedirectUri = (base: string) => new URL(DRIVE_CALLBACK_PATH, base).toString();

export function driveAuthUrl(base: string, clientId: string, state: string): string {
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({
    client_id: clientId, redirect_uri: driveRedirectUri(base), response_type: 'code', scope: DRIVE_SCOPES.join(' '),
    // Google only sends a refresh token for offline access, and only repeats it when consent is asked for again.
    access_type: 'offline', prompt: 'consent select_account', state,
  }).toString();
  return url.toString();
}

export type Grant = { refreshToken: string; accessToken: string; scopes: string[]; expiresAt: string | null };

export async function exchangeDriveCode(base: string, p: Pending, code: string): Promise<Grant | 'client' | 'exchange'> {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(15000),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code, client_id: p.clientId, client_secret: p.clientSecret, redirect_uri: driveRedirectUri(base), grant_type: 'authorization_code',
    }),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) return body?.error === 'invalid_client' ? 'client' : 'exchange';
  if (typeof body?.refresh_token !== 'string' || typeof body?.access_token !== 'string') return 'exchange';
  // Present only when Google limits how long this sign-in lasts.
  const secs = Number(body.refresh_token_expires_in);
  return {
    refreshToken: body.refresh_token, accessToken: body.access_token, scopes: String(body.scope || '').split(/\s+/).filter(Boolean),
    expiresAt: secs > 0 ? new Date(Date.now() + secs * 1000).toISOString() : null,
  };
}

// The signed-in Google account, so Settings can show whose Drive is connected. Null when Google does not say.
export async function driveAccount(accessToken: string): Promise<string | null> {
  const res = await fetch('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)', {
    headers: { Authorization: 'Bearer ' + accessToken }, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(15000),
  }).catch(() => null);
  const body = res?.ok ? await res.json().catch(() => null) : null;
  return typeof body?.user?.emailAddress === 'string' ? body.user.emailAddress.slice(0, 200) : null;
}
