import 'server-only';
import { deny, type Member } from '@/lib/integrations/auth';
import { supabaseAdmin } from '@/lib/supabase/admin';

const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;

// The project a member may edit, or the response that says why not. Their own session decides project access; edit
// rights follow role_permissions like the board does. Call it before any work done with the admin client.
export async function editableProject(member: Member, id: unknown): Promise<{ id: string; workspace_id: string } | Response> {
  const { role, workspace_id: ws } = member.ctx;
  if (role === 'sponsor' || role === 'client') return deny('Not available.', 403);
  if (typeof id !== 'string' || !uuid.test(id)) return deny('Choose a project.', 400);
  const project = await member.supabase.from('projects').select('id, workspace_id').eq('id', id).maybeSingle();
  if (project.error || !project.data || project.data.workspace_id !== ws) return deny('Open a project you can access.', 404);
  if (role !== 'super_admin') {
    const perm = await supabaseAdmin().from('role_permissions').select('allowed')
      .eq('workspace_id', ws).eq('role', role).eq('resource', 'projects').eq('action', 'edit').maybeSingle();
    if (!perm.data?.allowed) return deny('You need permission to edit projects.', 403);
  }
  return project.data;
}
