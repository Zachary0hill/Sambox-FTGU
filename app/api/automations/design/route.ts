import { getMember, isSuperAdmin, deny } from '@/lib/integrations/auth';
import { BuilderError, designWorkflow, workflowBrief } from '@/lib/ai/workflow-builder';

export const maxDuration = 90;

export async function POST(request: Request) {
  const member = await getMember();
  if (!isSuperAdmin(member)) return deny('Only a Super Admin can build automations.');
  const body = await request.json().catch(() => null);
  const input = workflowBrief.safeParse(body?.request);
  if (!input.success) return deny('Describe a workflow in 1–4,000 characters.',400);
  try {
    return Response.json(await designWorkflow(member,input.data,AbortSignal.any([request.signal,AbortSignal.timeout(80000)])));
  } catch (err) {
    return err instanceof BuilderError ? deny(err.message,err.status) : deny('The workflow request could not finish. Try again.',503);
  }
}
