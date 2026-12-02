import type { Member } from '@/lib/integrations/auth';
import { BuilderError, saveAssistantWorkflow } from './workflow-builder';

export function workflowHandoff(member: Member, thread: string, turn: string, request: string, signal: AbortSignal) {
  const stream = new ReadableStream({
    async start(controller) {
      const encoder = new TextEncoder();
      function send(event: Record<string,unknown>) {
        try { controller.enqueue(encoder.encode(JSON.stringify(event)+'\n')); } catch { /* Disconnected browser. */ }
      }
      send({t:'thread',id:thread});
      send({t:'tool',name:'build_workflow'});
      let reply: string;
      let card: Record<string,unknown>;
      try {
        const draft = await saveAssistantWorkflow(member,request,turn,signal);
        card = draft.proposal;
        reply = draft.proposal.blockers.length
          ? 'The Automations Agent saved your draft. Open the workflow to finish its setup.'
          : 'The Automations Agent saved your draft. Open the workflow to preview it and turn it on.';
      } catch (err) {
        reply = err instanceof BuilderError ? err.message : 'The workflow could not be built. Try again.';
        card = {kind:'workflow_setup',title:'Automations Agent setup'};
      }
      send({t:'tool-done',name:'build_workflow'});
      const saved = await member.supabase.from('ai_messages').insert({thread_id:thread,role:'assistant',body:reply,
        meta:{tools:['build_workflow'],model:card.model || '',proposals:[card]}});
      send({t:'proposal',p:card});
      send({t:'text',d:reply});
      if (saved.error) send({t:'error',message:'Chat history could not be saved. Check From Assistant in Automations for the draft.'});
      send({t:'done'});
      try { controller.close(); } catch { /* Already closed. */ }
    },
  });
  return new Response(stream,{headers:{'Content-Type':'application/x-ndjson; charset=utf-8','Cache-Control':'no-store','X-Accel-Buffering':'no'}});
}
