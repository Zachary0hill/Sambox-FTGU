import { NextResponse } from 'next/server';
import { deny, getMember } from '@/lib/integrations/auth';
import { getIntegration } from '@/lib/integrations/secrets';
import { vidiqChannelStats } from '@/lib/integrations/providers/vidiq';

export async function GET() {
  const member = await getMember();
  if (!member || !['super_admin', 'manager'].includes(member.ctx.role)) return deny('Performance access is required.');
  try {
    const connection = await getIntegration(member.ctx.workspace_id, 'vidiq');
    if (!connection) return NextResponse.json({ connected: false, channels: [] }, { headers: { 'Cache-Control': 'private, no-store' } });
    const channels = await vidiqChannelStats(connection.secret.apiKey);
    return NextResponse.json({ channels }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return deny('Could not load channel totals from vidIQ. Check the connection in Workspace Settings and retry.', 502);
  }
}
