import 'server-only';
import type { ProviderModule } from './types';
import { googleAccessToken, googleApiError } from './google-oauth';
import { hasDriveScopes } from '../drive-connect';

// https://developers.google.com/workspace/drive/api/reference/rest/v3/files/list
// A read-only probe; connecting never creates folders or uploads files. Buffer drafts copy each project's
// Final from its Drive folder (lib/integrations/drive-final.ts).
const provider: ProviderModule = {
  async verify(secret) {
    const { token, scopes } = await googleAccessToken(secret);
    if (!hasDriveScopes(scopes)) return 'Google did not grant all the Drive access. Connect again and tick both Drive boxes on Google’s screen.';
    const res = await fetch('https://www.googleapis.com/drive/v3/files?pageSize=1&fields=files(id)', {
      headers: { Authorization: 'Bearer ' + token }, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) return googleApiError(res.status, 'Google Drive');
    const body = await res.json().catch(() => null);
    return Array.isArray(body?.files) ? null : 'Google Drive returned an unexpected response. Try again.';
  },
};
export default provider;
