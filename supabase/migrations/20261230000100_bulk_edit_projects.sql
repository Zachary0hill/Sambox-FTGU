-- Projects > table selection: set the status, editor or edit deadline of up to 100 projects at once.
--   p_field: 'status' (p_value = status id), 'editor' (user id, or null to unassign), 'edit_due' (date, or null to clear)
-- All or nothing. Returns the projects that changed; ones that already match are left alone, so a retry is harmless.
-- The same column guards and triggers run as for a single edit. The people involved get one Inbox notification, and a
-- new editor one email, for the whole batch. Each project still gets its own line in the activity log.
create function public.bulk_edit_projects(p_workspace uuid, p_projects uuid[], p_field text, p_value text default null)
returns uuid[] language plpgsql security definer set search_path='' as $$
declare
  wanted uuid[];
  changed uuid[] := '{}';
  st public.project_statuses;
  person uuid;
  person_name text;
  due date;
  pr record;
  did text;
  event_name text;
  shared boolean := false;
  me_label text;
  mail uuid;
  one_due boolean;
begin
  if p_field is null or p_field not in ('status','editor','edit_due') then raise exception 'That field cannot be changed in bulk'; end if;
  if auth.uid() is null or not app.mfa_satisfied() or not coalesce(app.can_manage(p_workspace,
      case when p_field='status' then 'projects' else 'edits' end::public.perm_resource,'edit'),false) then
    raise exception 'You cannot change these projects' using errcode='42501';
  end if;
  select array_agg(distinct x) into wanted from unnest(p_projects) x;
  if coalesce(cardinality(wanted),0) not between 1 and 100 then raise exception 'Choose 1–100 projects'; end if;

  if p_field='status' then
    select * into st from public.project_statuses where workspace_id=p_workspace and id=p_value::uuid;
    if not found then raise exception 'Choose a current status'; end if;
    did := 'set Status to '||st.label||' on'; event_name := 'status'; shared := coalesce(st.notify_sponsor,false);
  elsif p_field='editor' then
    person := p_value::uuid;
    if person is not null then
      if not exists(select from public.workspace_members where workspace_id=p_workspace and user_id=person and role='editor' and status='active') then
        raise exception 'Choose an active editor';
      end if;
      select coalesce(nullif(full_name,''),email) into person_name from public.profiles where id=person;
    end if;
    did := case when person is null then 'cleared Editor on' else 'set Editor to '||person_name||' on' end; event_name := 'assign';
  else
    due := p_value::date;
    did := case when due is null then 'cleared Edit Deadline on' else 'set Edit Deadline to '||to_char(due,'Mon FMDD')||' on' end;
  end if;

  -- Lock in one order, so two people editing at once wait for each other.
  perform 1 from public.projects where workspace_id=p_workspace and id=any(wanted) order by id for update;
  if (select count(*) from public.projects where workspace_id=p_workspace and id=any(wanted) and archived_at is null and app.has_project_access(id))
    <> cardinality(wanted) then
    raise exception 'Some of these projects are not available' using errcode='42501';
  end if;

  for pr in select id,title from public.projects where id=any(wanted) order by array_position(p_projects,id) loop
    begin
      if p_field='status' then
        update public.projects set status_id=st.id where id=pr.id and status_id is distinct from st.id;
      elsif p_field='editor' and person is not null then
        insert into public.project_edits as e (project_id,editor_id,edit_status) values(pr.id,person,'assigned')
          on conflict (project_id) do update set editor_id=excluded.editor_id,edit_status=coalesce(e.edit_status,excluded.edit_status)
          where e.editor_id is distinct from excluded.editor_id;
      elsif p_field='editor' then
        -- Unassigning undoes the automatic Assigned, as a single edit does.
        update public.project_edits set editor_id=null,edit_status=case when edit_status='assigned' then null else edit_status end
          where project_id=pr.id and editor_id is not null;
      elsif due is not null then
        insert into public.project_edits as e (project_id,edit_due) values(pr.id,due)
          on conflict (project_id) do update set edit_due=excluded.edit_due where e.edit_due is distinct from excluded.edit_due;
      else
        update public.project_edits set edit_due=null where project_id=pr.id and edit_due is not null;
      end if;
      if found then
        changed := changed||pr.id;
        perform public.log_activity(p_category=>'project',p_action=>did,p_target_label=>pr.title,p_project=>pr.id,p_external=>shared);
      end if;
    exception when others then
      raise exception '%: %', left(pr.title,80), sqlerrm using errcode=sqlstate;
    end;
  end loop;
  if cardinality(changed)=0 then return changed; end if;

  -- One notification a person, to the same people public.log_activity tells about a single edit.
  if event_name is not null then
    select coalesce(nullif(split_part(full_name,' ',1),''),email) into me_label from public.profiles where id=auth.uid();
    insert into public.notifications(workspace_id,user_id,event,actor_id,actor_label,text,target_label,project_id)
    select p_workspace,r.rid,event_name,auth.uid(),coalesce(me_label,''),did,
      case when count(*)=1 then min(p.title) else count(*)||' projects' end,
      case when count(*)=1 then (array_agg(p.id))[1] end
    from (
      select c.id as pid,m.user_id as rid from unnest(changed) c(id)
        join public.workspace_members m on m.workspace_id=p_workspace and m.role='super_admin'
      union select e.project_id,e.editor_id from public.project_edits e where e.project_id=any(changed)
      union select t.project_id,t.designer_id from public.project_thumbnails t where t.project_id=any(changed)
      union select s.project_id,am.user_id from public.sponsorships s
        join public.accounts a on a.id=s.account_id and a.allow_portal
        join public.account_members am on am.account_id=a.id where shared and s.project_id=any(changed)
      union select p.id,am.user_id from public.projects p join public.channels ch on ch.id=p.channel_id
        join public.accounts a on a.id=ch.owner_account_id and a.allow_portal
        join public.account_members am on am.account_id=a.id where shared and p.id=any(changed)
    ) r join public.projects p on p.id=r.pid
    where r.rid<>auth.uid() and exists(select from public.workspace_members w where w.workspace_id=p_workspace and w.user_id=r.rid and w.status='active')
    group by r.rid;
  end if;

  -- One assignment email, listing every project. Deadlines that differ are listed per project.
  if person is not null and cardinality(changed)>1 then
    select id into mail from public.email_outbox
      where project_id=any(changed) and user_id=person and kind='edit_assigned' and status='queued' and created_at=now()
      order by array_position(changed,project_id) limit 1;
    if mail is not null then
      select count(distinct coalesce(edit_due::text,''))=1 into one_due from public.project_edits where project_id=any(changed);
      update public.email_outbox set data=case when one_due then data else data - 'due' end
        ||jsonb_build_object('batch',(select jsonb_agg(jsonb_build_object('job',p.job_code,'title',p.title)
            ||case when one_due or e.edit_due is null then '{}'::jsonb else jsonb_build_object('due',e.edit_due) end order by m.n)
          from unnest(changed) with ordinality m(id,n) join public.projects p on p.id=m.id join public.project_edits e on e.project_id=m.id)) where id=mail;
      delete from public.email_outbox where project_id=any(changed) and user_id=person and kind='edit_assigned' and status='queued' and created_at=now() and id<>mail;
    end if;
  end if;
  return changed;
end $$;
revoke all on function public.bulk_edit_projects(uuid,uuid[],text,text) from public, anon;
grant execute on function public.bulk_edit_projects(uuid,uuid[],text,text) to authenticated;
