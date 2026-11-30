-- The project, its template defaults and the activity receipt share one transaction.
create function public.create_board_project(
  p_workspace uuid, p_request text, p_job text, p_title text, p_channel uuid,
  p_type uuid, p_status uuid, p_film date, p_publish date, p_template uuid, p_sponsor uuid
) returns uuid language plpgsql security invoker set search_path = '' as $$
declare
  actor uuid := auth.uid();
  pid uuid := md5(p_workspace::text || '/' || actor::text || '/' || p_request)::uuid;
  prior public.projects;
  tpl public.templates;
  settings public.workspace_settings;
begin
  if not app.mfa_satisfied() or not coalesce(app.can_manage(p_workspace, 'projects', 'create'), false) then
    raise exception 'Project creation is unavailable' using errcode='42501';
  end if;
  if p_request is null or length(p_request) not between 1 and 160 then raise exception 'Missing project request ID'; end if;
  perform pg_advisory_xact_lock(hashtextextended(pid::text, 0));
  select * into prior from public.projects where id = pid;
  if found then
    if prior.workspace_id <> p_workspace or prior.created_by is distinct from actor or prior.job_code <> p_job then
      raise exception 'This project request has already been used';
    end if;
    return pid;
  end if;
  if not exists(select from public.project_statuses where workspace_id=p_workspace and id=p_status)
    or (p_channel is not null and not exists(select from public.channels where workspace_id=p_workspace and id=p_channel))
    or (p_type is not null and not exists(select from public.content_types where workspace_id=p_workspace and id=p_type))
    or (p_sponsor is not null and not exists(select from public.accounts where workspace_id=p_workspace and id=p_sponsor))
    then raise exception 'Refresh the project options and try again'; end if;
  if p_template is not null then
    select * into strict tpl from public.templates where workspace_id=p_workspace and id=p_template;
  end if;
  select * into settings from public.workspace_settings where workspace_id=p_workspace;
  insert into public.projects(id, workspace_id, job_code, title, channel_id, content_type_id, status_id, film_date, publish_date, template_id, created_by)
    values(pid, p_workspace, p_job, p_title, p_channel, p_type, p_status, p_film, p_publish, p_template, actor);
  if tpl.default_editor_id is not null then
    insert into public.project_edits(project_id, editor_id, edit_status, edit_due)
      values(pid, tpl.default_editor_id, 'assigned', p_film + coalesce(settings.edit_days, 10));
  end if;
  if tpl.default_designer_id is not null then
    insert into public.project_thumbnails(project_id, designer_id, thumb_status, thumb_due)
      values(pid, tpl.default_designer_id, 'not_started', p_publish - coalesce(settings.thumb_days, 2));
  end if;
  if p_sponsor is not null then
    insert into public.sponsorships(project_id, account_id) values(pid, p_sponsor);
  end if;
  insert into public.project_field_values(project_id, field_id, value)
    select pid, f.id, f.config->'default_value' from public.custom_fields f
    where f.workspace_id=p_workspace and app.member_role(p_workspace)=any(f.editable_roles)
      and f.config->'default_value' not in ('null'::jsonb, '""'::jsonb, '[]'::jsonb);
  insert into public.project_checklist(project_id, label, sort)
    select pid, step, n * 10 from jsonb_array_elements_text(tpl.steps) with ordinality as steps(step,n)
    where nullif(trim(step), '') is not null;
  perform public.log_activity(p_category=>'project', p_action=>'created the project', p_target_label=>p_title, p_project=>pid);
  return pid;
end $$;
revoke all on function public.create_board_project(uuid,text,text,text,uuid,uuid,uuid,date,date,uuid,uuid) from public, anon;
grant execute on function public.create_board_project(uuid,text,text,text,uuid,uuid,uuid,date,date,uuid,uuid) to authenticated;
