import { NextResponse } from 'next/server';
import { getMember, deny } from '@/lib/integrations/auth';
import { DriveFolderError, MAX_CHUNK, isDriveSession, sendDriveChunk } from '@/lib/integrations/drive-folders';
import { editableProject } from '@/lib/projects/access';

export const maxDuration = 150;

const RANGE = /^bytes (?:(\d+)-(\d+)|\*)\/(\d+)$/;

// Asks Google how much of an interrupted upload it has (an empty body with `bytes */total`), and carries pieces for
// browsers that cannot reach Google themselves. The upload address stays in a header, out of request logs.
export async function PUT(request: Request) {
  const member = await getMember();
  if (!member) return deny('Sign in to upload footage.', 401);
  const project = await editableProject(member, request.headers.get('x-project'));
  if (project instanceof Response) return project;
  const session = request.headers.get('x-upload-session') || '';
  const range = request.headers.get('x-upload-range') || '';
  const match = RANGE.exec(range);
  if (!isDriveSession(session) || !match) return deny('Not a Google Drive upload.', 400);
  const expected = match[1] === undefined ? 0 : Number(match[2]) - Number(match[1]) + 1;
  if (expected < 0 || expected > MAX_CHUNK) return deny('That piece is too large.', 413);
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength !== expected) return deny('Part of that piece was lost. Retry.', 400);
  try {
    return NextResponse.json(await sendDriveChunk(session, range, expected ? bytes : null));
  } catch (e) {
    if (e instanceof DriveFolderError) return NextResponse.json({ error: e.message, code: e.code }, { status: e.status });
    console.warn('drive chunk', e instanceof Error ? e.message : e);
    return deny('Google Drive could not be reached. Retry in a moment.', 502);
  }
}
