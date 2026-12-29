import { NextResponse } from 'next/server';
import { getMember, deny } from '@/lib/integrations/auth';
import { DriveFinalError, importDriveFinal } from '@/lib/integrations/drive-final';
import { editableProject } from '@/lib/projects/access';

export const maxDuration = 300;

// Social post → Buffer drafts → Import Final from Drive: copies the newest Final in the project's Drive folder into
// its Files and chooses it for Buffer drafts (lib/integrations/drive-final.ts).
export async function POST(request: Request) {
  const member = await getMember();
  if (!member) return deny('Sign in to import the Final.', 401);
  const body = await request.json().catch(() => null);
  const project = await editableProject(member, body?.project);
  if (project instanceof Response) return project;
  try {
    return NextResponse.json(await importDriveFinal(project.id, project.workspace_id, { replaceChoice: true, actor: member.ctx.user_id }));
  } catch (e) {
    if (e instanceof DriveFinalError) return deny(e.message, 409);
    console.warn('drive final', e instanceof Error ? e.message : e);
    return deny(e instanceof Error ? e.message : 'The Final could not be imported from Drive.', 500);
  }
}
