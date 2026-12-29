-- After Projects > Import videos: give one editor every new project that has none, with one email for all of them.
-- A project that already has an editor is left alone. Returns how many were assigned, so a retry is harmless.
create function public.assign_projects_editor(p_workspace uuid, p_projects uuid[], p_editor uuid)
returns integer language plpgsql security definer set search_path='' as $$
declare
  given uuid[];
  mail uuid;
  one_due boolean;
begin
  if auth.uid() is null or not app.mfa_satisfied() or not coalesce(app.can_manage(p_workspace,'edits','edit'),false) then
    raise exception 'You cannot assign editors' using errcode='42501';
  end if;
  if p_projects is null or cardinality(p_projects) not between 1 and 100 then raise exception 'Choose 1–100 projects'; end if;
  if not exists(select from public.workspace_members where workspace_id=p_workspace and user_id=p_editor and role='editor' and status='active') then
    raise exception 'Choose an active editor';
  end if;
  -- Lock in one order, so two people assigning at once wait for each other.
  perform 1 from public.projects where workspace_id=p_workspace and id=any(p_projects) order by id for update;
  if (select count(*) from public.projects where workspace_id=p_workspace and id=any(p_projects) and archived_at is null and app.has_project_access(id))
    <> (select count(distinct x) from unnest(p_projects) x) then
    raise exception 'Some of these projects are not available' using errcode='42501';
  end if;
  with done as (
    insert into public.project_edits as e (project_id,editor_id,edit_status) select distinct x,p_editor,'assigned'::public.edit_status from unnest(p_projects) x
      on conflict (project_id) do update set editor_id=excluded.editor_id,edit_status=coalesce(e.edit_status,excluded.edit_status) where e.editor_id is null
      returning project_id)
  select coalesce(array_agg(project_id order by array_position(p_projects,project_id)),'{}') into given from done;

  -- One assignment email, listing every project. Deadlines that differ are listed per project.
  if cardinality(given) > 1 then
    select id into mail from public.email_outbox
      where project_id=any(given) and user_id=p_editor and kind='edit_assigned' and status='queued' and created_at=now()
      order by array_position(given,project_id) limit 1;
    if mail is not null then
      select count(distinct coalesce(edit_due::text,''))=1 into one_due from public.project_edits where project_id=any(given);
      update public.email_outbox set data=case when one_due then data else data - 'due' end
        ||jsonb_build_object('batch',(select jsonb_agg(jsonb_build_object('job',p.job_code,'title',p.title)
            ||case when one_due or e.edit_due is null then '{}'::jsonb else jsonb_build_object('due',e.edit_due) end order by m.n)
          from unnest(given) with ordinality m(id,n) join public.projects p on p.id=m.id join public.project_edits e on e.project_id=m.id)) where id=mail;
      delete from public.email_outbox where project_id=any(given) and user_id=p_editor and kind='edit_assigned' and status='queued' and created_at=now() and id<>mail;
    end if;
  end if;
  return cardinality(given);
end $$;
revoke all on function public.assign_projects_editor(uuid,uuid[],uuid) from public, anon;
grant execute on function public.assign_projects_editor(uuid,uuid[],uuid) to authenticated;
