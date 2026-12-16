-- Projects > Import videos. Filmed videos go straight to the board instead of through Ideas.
-- Each row is made by public.create_board_project, so an imported video gets the same checks, custom field defaults
-- and activity entry as one made with New project.
--   p_rows: [{"title": text, "brief": text, "channel": uuid, "type": uuid, "due": date or null}]
-- All or nothing. An unchanged retry with the same request ID returns the projects the first one made.
create function public.import_board_projects(p_workspace uuid, p_request uuid, p_rows jsonb, p_status uuid, p_editor uuid default null)
returns uuid[] language plpgsql security definer set search_path='' as $$
declare
  payload jsonb := jsonb_build_array(md5(p_rows::text),p_status,p_editor);
  made uuid[];
  item jsonb;
  n bigint;
  ct public.content_types;
  channel_name text;
  item_due date;
  pid uuid;
  mail uuid;
  one_due boolean;
begin
  if auth.uid() is null or not app.mfa_satisfied() or not coalesce(app.can_manage(p_workspace,'projects','create'),false) then
    raise exception 'You cannot import videos to the board' using errcode='42501';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) not between 1 and 100 then
    raise exception 'Choose 1–100 videos';
  end if;
  if (p_editor is not null or exists(select from jsonb_array_elements(p_rows) r where r->>'due' is not null))
    and not coalesce(app.can_manage(p_workspace,'edits','edit'),false) then
    raise exception 'You cannot assign editors or set edit due dates' using errcode='42501';
  end if;

  made := app.prior_board_write(p_workspace,'import_projects',p_request,payload);
  if made is not null then return made; end if;

  -- Nothing past editing: an Approved project would be billed as finished work.
  if not exists(select from public.project_statuses where workspace_id=p_workspace and id=p_status and stage in ('in_production','post_production')) then
    raise exception 'Refresh the project options and try again';
  end if;
  if p_editor is not null and not exists(select from public.workspace_members
    where workspace_id=p_workspace and user_id=p_editor and role='editor' and status='active') then
    raise exception 'Choose an active editor';
  end if;

  made := '{}';
  for item, n in select r.value, r.ordinality from jsonb_array_elements(p_rows) with ordinality r loop
    begin
      if length(btrim(coalesce(item->>'title',''))) not between 1 and 300 then raise exception 'Use a title of 1–300 characters'; end if;
      if length(coalesce(item->>'brief','')) > 100000 then raise exception 'The description is too long'; end if;
      select name into channel_name from public.channels where workspace_id=p_workspace and id=(item->>'channel')::uuid;
      if not found then raise exception 'Choose a current channel'; end if;
      select * into ct from public.content_types where workspace_id=p_workspace and id=(item->>'type')::uuid;
      if not found then raise exception 'Choose a current content type'; end if;
      item_due := (item->>'due')::date;
      pid := public.create_board_project(p_workspace,p_request||':'||n,app.next_job_code(p_workspace,channel_name,ct.key,ct.label),
        btrim(item->>'title'),(item->>'channel')::uuid,ct.id,p_status,null,null,null,null);
      if btrim(coalesce(item->>'brief','')) <> '' then
        update public.projects set brief=btrim(item->>'brief') where id=pid;
      end if;
      if p_editor is not null or item_due is not null then
        insert into public.project_edits(project_id,editor_id,edit_status,edit_due)
          values(pid,p_editor,case when p_editor is not null then 'assigned'::public.edit_status end,item_due);
      end if;
    exception when others then
      raise exception 'Video % "%": %', n, left(coalesce(item->>'title',''),80), sqlerrm using errcode=sqlstate;
    end;
    made := made || pid;
  end loop;

  -- One assignment email for the import: keep the first queued row and list every project on it.
  -- When the deadlines differ, each project carries its own and the shared one is dropped.
  if cardinality(made) > 1 then
    select id into mail from public.email_outbox where project_id=made[1] and user_id=p_editor and kind='edit_assigned';
    if mail is not null then
      select count(distinct coalesce(edit_due::text,''))=1 into one_due from public.project_edits where project_id=any(made);
      update public.email_outbox set data=case when one_due then data else data - 'due' end
        ||jsonb_build_object('batch',(select jsonb_agg(jsonb_build_object('job',p.job_code,'title',p.title)
            ||case when one_due or e.edit_due is null then '{}'::jsonb else jsonb_build_object('due',e.edit_due) end order by m.n)
          from unnest(made) with ordinality m(id,n) join public.projects p on p.id=m.id left join public.project_edits e on e.project_id=m.id)) where id=mail;
      delete from public.email_outbox where project_id=any(made) and user_id=p_editor and kind='edit_assigned' and id<>mail;
    end if;
  end if;
  insert into app.board_write_receipts values(p_workspace,auth.uid(),'import_projects',p_request,payload,made);
  return made;
end $$;
revoke all on function public.import_board_projects(uuid,uuid,jsonb,uuid,uuid) from public, anon;
grant execute on function public.import_board_projects(uuid,uuid,jsonb,uuid,uuid) to authenticated;
