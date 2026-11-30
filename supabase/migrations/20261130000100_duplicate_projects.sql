-- Duplicate projects from the board (Dev Note: "when I select a tab can we have an option to duplicate it ... the
-- idea/concept just needs to be tailored but would use same script etc.").
--
-- A copy is a new project with its own number. It keeps what describes the concept: title (+ " (copy)"), client
-- channel, content type, template, brief, the idea package (script, alternatives, references, thumbnail direction),
-- sponsors and their deliverables, custom column values and the checklist steps.
-- It starts over on everything that records work done: status (the workspace default), film and publish dates,
-- editor and designer assignments, edit and thumbnail status, sponsor approval, ticked checklist steps, files,
-- comments, links, publishing and finance.
--
-- Definer, because the copy is not readable by pr_select until its row exists and the child rows have their own
-- insert policies. The caller must be allowed to create projects and must be able to open every source project.
create or replace function public.duplicate_projects(p_ids uuid[]) returns uuid[]
language plpgsql security definer set search_path = '' as $$
declare
  src public.projects;
  new_id uuid;
  owner_name text;
  ct public.content_types;
  st uuid;
  out_ids uuid[] := '{}';
  pid uuid;
begin
  if not app.mfa_satisfied() then raise exception 'Complete sign in first' using errcode = '42501'; end if;
  if p_ids is null or cardinality(p_ids) = 0 or cardinality(p_ids) > 50 then raise exception 'Choose 1–50 projects'; end if;
  foreach pid in array p_ids loop
    select * into src from public.projects where id = pid;
    if not found or not app.has_project_access(pid) or not app.can_manage(src.workspace_id, 'projects', 'create') then
      raise exception 'Some projects are unavailable or you cannot create projects' using errcode = '42501';
    end if;
    select * into ct from public.content_types where id = src.content_type_id;
    owner_name := coalesce(
      (select name from public.channels where id = src.channel_id),
      (select a.name from public.sponsorships s join public.accounts a on a.id = s.account_id
        where s.project_id = src.id order by s.created_at, s.id limit 1));
    st := coalesce(
      (select default_status_id from public.workspace_settings where workspace_id = src.workspace_id),
      (select id from public.project_statuses where workspace_id = src.workspace_id order by sort, label limit 1));
    insert into public.projects (workspace_id, job_code, title, channel_id, content_type_id, status_id, template_id, created_by, brief, idea_package)
      values (src.workspace_id, app.next_job_code(src.workspace_id, owner_name, ct.key, ct.label),
        left(src.title, 190) || ' (copy)', src.channel_id, src.content_type_id, st, src.template_id, (select auth.uid()), src.brief, src.idea_package)
      returning id into new_id;
    insert into public.sponsorships (project_id, account_id, deliverables)
      select new_id, account_id, deliverables from public.sponsorships where project_id = src.id;
    insert into public.project_field_values (project_id, field_id, value)
      select new_id, v.field_id, case when f.type <> 'files' then v.value else
        (select coalesce(jsonb_agg(jsonb_build_object('url', item->>'url', 'name', item->>'name') order by ord), '[]')
         from jsonb_array_elements(case when jsonb_typeof(v.value)='array' then v.value else '[]' end)
           with ordinality as entry(item,ord)
         where item->>'url' ~* '^https?://' and not (item ?| array['asset_id','path'])) end
      from public.project_field_values v join public.custom_fields f on f.id = v.field_id
      where v.project_id = src.id and f.workspace_id = src.workspace_id
      on conflict (project_id, field_id) do update set value = excluded.value;
    insert into public.project_checklist (project_id, label, sort)
      select new_id, label, sort from public.project_checklist where project_id = src.id;
    out_ids := out_ids || new_id;
  end loop;
  return out_ids;
end $$;
revoke all on function public.duplicate_projects(uuid[]) from public, anon;
grant execute on function public.duplicate_projects(uuid[]) to authenticated;
