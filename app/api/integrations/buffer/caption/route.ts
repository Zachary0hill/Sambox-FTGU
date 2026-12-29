import { NextResponse } from 'next/server';
import { getMember, deny } from '@/lib/integrations/auth';
import { CaptionError, writeCaption } from '@/lib/projects/caption';
import { editableProject } from '@/lib/projects/access';

export const maxDuration = 90;

// Social post → Write caption: drafts the caption from the project's script or brief and saves it if the box is still
// blank (lib/projects/caption.ts).
export async function POST(request: Request) {
  const member = await getMember();
  if (!member) return deny('Sign in to write captions.', 401);
  const body = await request.json().catch(() => null);
  const project = await editableProject(member, body?.project);
  if (project instanceof Response) return project;
  try {
    return NextResponse.json(await writeCaption(project.id, project.workspace_id, member.ctx.user_id));
  } catch (e) {
    if (e instanceof CaptionError) return deny(e.message, e.status);
    console.warn('caption', e instanceof Error ? e.message : e);
    return deny('The caption could not be written. Try again.', 500);
  }
}
