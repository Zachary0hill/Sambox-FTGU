import { NextResponse } from 'next/server';
import { getMember, deny } from '@/lib/integrations/auth';
import { DriveFolderError, openDriveUpload } from '@/lib/integrations/drive-folders';
import { editableProject } from '@/lib/projects/access';

export const maxDuration = 120;

const MAX_BYTES = 5 * 1024 ** 4; // Drive's own limit for one file (5 TB).

// Opens an upload for one dropped clip or finished video into the project's Drive folder, making the folder on the first drop, and hands
// the browser the address to send it to. The clip itself goes straight to Google (lib/studio/drive-uploads.js).
export async function POST(request: Request) {
  const member = await getMember();
  if (!member) return deny('Sign in to upload footage.', 401);
  const body = await request.json().catch(() => null);
  const project = await editableProject(member, body?.project);
  if (project instanceof Response) return project;
  const size = body?.size;
  if (!Number.isSafeInteger(size) || size < 1 || size > MAX_BYTES) return deny('That file is empty or too large for Google Drive.', 400);
  const name = (typeof body.name === 'string' ? body.name.replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, 250) : '') || 'Clip';
  const mimeType = typeof body.mimeType === 'string' && /^[\w.+-]+\/[\w.+-]+$/.test(body.mimeType) ? body.mimeType : 'application/octet-stream';
  const origin = request.headers.get('origin');
  try {
    return NextResponse.json(await openDriveUpload(project.workspace_id, project.id, body.to === 'broll' || body.to === 'final' ? body.to : 'footage',
      { name, size, mimeType }, origin && /^https?:\/\/[^/\s]+$/i.test(origin) ? origin : null));
  } catch (e) {
    if (e instanceof DriveFolderError) return NextResponse.json({ error: e.message, code: e.code }, { status: e.status });
    console.warn('drive upload', e instanceof Error ? e.message : e);
    return deny('Google Drive could not be reached. Retry in a moment.', 502);
  }
}
