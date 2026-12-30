// Connect Google Drive: what the sign-in asks for and what each outcome tells the Super Admin. Shared by the server
// routes (app/api/integrations/drive) and Workspace Settings, so nothing secret lives here.

export const DRIVE_CALLBACK_PATH = '/api/integrations/drive/callback';

// drive.readonly finds folders and Finals people made themselves. drive.file creates folders and uploads files, inside
// those folders too, and can only change files this app made. Both are asked for at once so the owner signs in a single
// time.
const SCOPE = 'https://www.googleapis.com/auth/';
export const DRIVE_SCOPES = [SCOPE + 'drive.readonly', SCOPE + 'drive.file'];
// Full Drive access covers both.
export const hasDriveScopes = (granted: string[]) => granted.includes(SCOPE + 'drive') || DRIVE_SCOPES.every((s) => granted.includes(s));

export const DRIVE_RESULTS = {
  connected: '',
  signin: 'Sign in to the dashboard as a Super Admin, then connect Google Drive again.',
  state: 'That Google sign-in expired or was started in another browser. Connect Google Drive again.',
  denied: 'Google Drive was not connected because access was declined on Google’s screen.',
  scopes: 'Google did not grant all the Drive access. Connect again and tick both Drive boxes on Google’s screen.',
  client: 'Google rejected the OAuth client ID or client secret. Copy both from the same client in Google Cloud and try again.',
  exchange: 'Google could not finish the sign-in. Connect Google Drive again.',
  api: 'Google signed in, but Drive could not be read. Enable the Google Drive API in the same Google Cloud project, then connect again.',
  save: 'Google signed in, but the connection could not be saved. Connect Google Drive again.',
} as const;
export type DriveResult = keyof typeof DRIVE_RESULTS;

// The page the callback returns to, and the reverse: the result named in that page's URL.
export const driveResultPath = (result: DriveResult) => '/admin/workspace?integration=drive&result=' + result;
export function driveResultFrom(search: string): DriveResult | null {
  const q = new URLSearchParams(search);
  const r = q.get('result') || '';
  return q.get('integration') === 'drive' && Object.hasOwn(DRIVE_RESULTS, r) ? (r as DriveResult) : null;
}
