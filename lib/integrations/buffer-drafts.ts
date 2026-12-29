import 'server-only';
import { randomUUID } from 'node:crypto';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { getIntegration } from './secrets';
import { createBufferPost, BufferPostRejected } from './providers/buffer';
import { buildPostInput, publicMediaPath } from './providers/buffer-post';
import { PublishSetupError } from './buffer-publish';
import { DriveFinalError, findDriveFinal, importDriveFinal, onlyDraftBrand } from './drive-final';
import { CaptionError, writeCaption } from '@/lib/projects/caption';

type Project = { id: string; workspace_id: string };
type Options = { test: boolean; runId: string | null };
type Destination = { id: string; label: string };
type Result = { detail: string; failed?: boolean; retry?: boolean };

const errorText = (e: unknown) => e instanceof Error ? e.message : String(e);

// prepare_buffer_draft's errors for the two inputs that can be filled in without a person.
const gapOf = (message: string) => message.startsWith('Select a Buffer draft brand') ? 'brand'
  : message.startsWith('Choose the approved Final video') ? 'final' : null;

// What a live run would fill in and hand off, read without saving or copying anything.
async function previewFill(p: Project, gapError: PublishSetupError): Promise<string> {
  const admin = supabaseAdmin();
  const [pub, edit] = await Promise.all([
    admin.from('project_publish').select('draft_brand_id, draft_asset_id').eq('project_id', p.id).maybeSingle(),
    admin.from('project_edits').select('edit_status').eq('project_id', p.id).maybeSingle(),
  ]);
  if (pub.error) throw new Error(pub.error.message);
  if (edit.error) throw new Error(edit.error.message);
  const steps: string[] = [];
  let brand: { id: string; name: string } | null = null;
  if (pub.data?.draft_brand_id) {
    const b = await admin.from('brand_kits').select('id, name').eq('id', pub.data.draft_brand_id).eq('workspace_id', p.workspace_id).maybeSingle();
    brand = b.data;
  }
  if (!brand || gapOf(gapError.message) === 'brand') {
    brand = await onlyDraftBrand(p.id, p.workspace_id);
    if (!brand) throw gapError;
    steps.push('choose ' + brand.name + ' as the draft brand');
  }
  if (edit.data?.edit_status !== 'approved') throw new PublishSetupError('Approve the edit before handing it to Buffer.');
  let file = '';
  if (pub.data?.draft_asset_id && gapOf(gapError.message) !== 'final') {
    const a = await admin.from('project_assets').select('name').eq('id', pub.data.draft_asset_id).eq('project_id', p.id).eq('kind', 'final').maybeSingle();
    file = a.data?.name || '';
  }
  if (!file) {
    try { file = (await findDriveFinal(p.id, p.workspace_id)).file.name; } catch (e) {
      if (e instanceof DriveFinalError) throw new PublishSetupError(e.message);
      throw e;
    }
    steps.push('copy ' + file + ' from the project’s Drive folder as the Final');
  }
  const ch = await admin.from('buffer_channels').select('display_name, name, service').eq('workspace_id', p.workspace_id).eq('draft_brand_id', brand.id);
  if (ch.error) throw new Error(ch.error.message);
  if (!ch.data.length) throw new PublishSetupError('Map a Buffer channel to ' + brand.name + ' under Social post → Buffer drafts.');
  const labels = ch.data.map(c => (c.display_name || c.name) + ' (' + c.service + ')').join(', ');
  return 'Would ' + steps.join(', ') + ', then create editable Buffer drafts for ' + brand.name + ' using ' + file + ' on ' + labels + '.';
}

// Writes a blank caption before the first draft is made. A person reviews every draft, so a caption that cannot be
// written is noted and does not hold the video back.
async function fillCaption(p: Project, channels: Destination[], test: boolean): Promise<string> {
  const admin = supabaseAdmin();
  const [pub, made] = await Promise.all([
    admin.from('project_publish').select('caption').eq('project_id', p.id).maybeSingle(),
    admin.from('buffer_publications').select('channel_id').eq('project_id', p.id).in('status', ['draft_pending', 'draft_review', 'draft_created']),
  ]);
  if (pub.error) throw new Error(pub.error.message);
  if (made.error) throw new Error(made.error.message);
  if (pub.data?.caption?.trim() || channels.every(c => made.data.some(m => m.channel_id === c.id))) return '';
  if (test) return 'The caption is blank, so one would be written from the project’s script or brief.';
  try {
    const got = await writeCaption(p.id, p.workspace_id);
    return got.saved ? 'Wrote the caption from the project’s ' + got.from + '.' : '';
  } catch (e) {
    if (!(e instanceof CaptionError)) console.warn('buffer caption', errorText(e));
    return 'The draft has no caption: ' + (e instanceof CaptionError ? e.message : 'it could not be written.') + ' Add one in Buffer.';
  }
}

export async function draftProjectToBuffer(p: Project, opts: Options): Promise<Result> {
  const admin = supabaseAdmin();
  const prepare = async (channel: string | null) => {
    const { data, error } = await admin.rpc('prepare_buffer_draft', {
      p_workspace: p.workspace_id, p_project: p.id, p_channel: channel, p_run: opts.runId,
    });
    if (error) throw new Error(error.message);
    if (data.error) throw new PublishSetupError(data.error);
    return data;
  };
  // A missing brand or Final is filled in when it is unambiguous: the project's only linked brand, and the newest
  // Final in its Drive folder. Tests describe the fill without saving or copying anything.
  const filled: string[] = [];
  const notes: string[] = [];
  let plan;
  for (;;) {
    try { plan = await prepare(null); break; } catch (e) {
      const gap = e instanceof PublishSetupError ? gapOf(e.message) : null;
      if (!gap || filled.includes(gap)) throw e;
      if (opts.test) return { detail: await previewFill(p, e as PublishSetupError) };
      filled.push(gap);
      try {
        if (gap === 'brand') {
          const brand = await onlyDraftBrand(p.id, p.workspace_id);
          if (!brand) throw e;
          const saved = await admin.from('project_publish').upsert({ project_id: p.id, draft_brand_id: brand.id }, { onConflict: 'project_id' });
          if (saved.error) throw new Error(saved.error.message);
          notes.push('Chose ' + brand.name + ', the project’s only linked brand.');
        } else {
          const got = await importDriveFinal(p.id, p.workspace_id, { replaceChoice: false });
          notes.push((got.reused ? 'Used ' : 'Copied ') + got.name + ' from the project’s Drive folder as the Final.');
        }
      } catch (err) {
        if (err instanceof DriveFinalError) throw new PublishSetupError(err.message);
        throw err;
      }
    }
  }
  const channels = plan.channels as Destination[];
  if (opts.test) {
    const caption = await fillCaption(p, channels, true);
    return { detail: 'Would create editable Buffer drafts for ' + plan.brand + ' using ' + plan.file + ' on ' + channels.map(c => c.label).join(', ') + '.' + (caption && ' ' + caption) };
  }
  const conn = await getIntegration(p.workspace_id, 'buffer');
  if (!conn) throw new PublishSetupError('Connect Buffer under Workspace Settings → Integrations.');
  const captionNote = await fillCaption(p, channels, false);
  if (captionNote) notes.push(captionNote);
  async function send(channel: Destination): Promise<Result> {
    let row;
    try { row = await prepare(channel.id); }
    catch (e) { return { detail: errorText(e), failed: true, retry: !(e instanceof PublishSetupError) }; }
    if (!row.claim) {
      if (row.status === 'draft_created') return { detail: 'Draft ' + row.postId + ' already exists.' };
      return { detail: 'A previous handoff needs verification in Buffer before sending again.', failed: true };
    }
    const path = publicMediaPath(p.workspace_id, p.id, row.name, randomUUID());
    const media = admin.storage.from('buffer-media');
    const record = async (patch: Record<string, unknown>) => {
      const saved = await admin.from('buffer_publications').update(patch).eq('id', row.claim).eq('status', 'draft_pending').select('id').single();
      if (saved.error) throw new Error(saved.error.message);
    };
    const built = buildPostInput({ channelId: channel.id, service: row.service, text: row.text, title: row.title,
      media: { url: media.getPublicUrl(path).data.publicUrl, kind: 'video' }, schedule: { mode: 'queue' } });
    if ('error' in built) {
      await record({ status: 'draft_failed', error: built.error });
      return { detail: built.error, failed: true };
    }
    await record({ media_path: path });
    let dispatched = false;
    try {
      const copy = await admin.storage.from('project-assets').copy(row.sourcePath, path, { destinationBucket: 'buffer-media' });
      if (copy.error) throw new Error('Could not copy the Final video: ' + copy.error.message);
      dispatched = true;
      const post = await createBufferPost(conn!.secret.apiKey, { ...built.input, saveToDraft: true });
      const confirmed = post.status === 'draft';
      const detail = confirmed ? 'Created draft ' + post.id + '.' : 'Buffer returned ' + (post.status || 'an unknown status') + ' for post ' + post.id + '. Check it in Buffer.';
      await record({ status: confirmed ? 'draft_created' : 'draft_review', buffer_post_id: post.id, error: confirmed ? null : detail });
      return { detail, failed: !confirmed };
    } catch (e) {
      const definiteFailure = !dispatched || e instanceof BufferPostRejected;
      let detail = errorText(e);
      if (definiteFailure) {
        const removed = await media.remove([path]);
        if (!removed.error) {
          await record({ status: 'draft_failed', error: detail, media_path: null });
          return { detail, failed: true, retry: true };
        }
        detail += ' Media cleanup requires review.';
      } else detail += ' Check Buffer Drafts before retrying.';
      await record({ status: 'draft_review', error: detail });
      return { detail, failed: true };
    }
  }
  const results: Result[] = [];
  for (const c of channels) {
    try {
      const result = await send(c);
      results.push({ ...result, detail: c.label + ' — ' + result.detail });
    } catch (e) {
      // The channel reservation remains held if the database loses our confirmation.
      results.push({ failed: true, detail: c.label + ' — ' + errorText(e) + '. Check the project and Buffer Drafts.' });
    }
  }
  return { detail: [...notes, ...results.map(r => r.detail)].join(' '), failed: results.some(r => r.failed), retry: results.some(r => r.retry) };
}
