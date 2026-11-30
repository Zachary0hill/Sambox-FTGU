create function public.commit_automation_decision(p_workspace uuid, p_run uuid, p_step text, p_asked_at text,
  p_previous jsonb, p_output jsonb) returns boolean language plpgsql security invoker set search_path='' as $$
declare r public.automation_runs;
begin
  select * into r from public.automation_runs where id=p_run and workspace_id=p_workspace for update;
  if not found or r.status<>'retry' or r.output is distinct from p_previous
    or r.output#>>'{approval,stepId}' is distinct from p_step or p_step is null
    or r.output#>>'{approval,askedAt}' is distinct from p_asked_at or p_asked_at is null
    or (r.output#>>'{approval,expiresAt}')::timestamptz <= clock_timestamp() then return false; end if;
  update public.automation_runs set status='queued', next_attempt_at=null, output=p_output where id=p_run;
  return true;
end $$;
revoke all on function public.commit_automation_decision(uuid,uuid,text,text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.commit_automation_decision(uuid,uuid,text,text,jsonb,jsonb) to service_role;
