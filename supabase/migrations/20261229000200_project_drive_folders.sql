-- Drop footage, get a Drive folder. The app makes one numbered Google Drive folder per project on the first drop:
--   Santos Studios/<Client>/<job code> <title>/{Footage,Final}
-- lib/integrations/drive-folders.ts makes the folders; the database decides which one is the project's, so two people
-- dropping at once end up in the same folder.
alter table public.projects
  add column if not exists drive_folder_id text,
  add column if not exists drive_folder_url text;
comment on column public.projects.drive_folder_id is 'Google Drive folder this app made for the project. Buffer Finals come only from its Final subfolder.';

-- Only the server sets the folder. Editors may update projects they can change the status of, and Finals are read from
-- this folder, so the columns are guarded like the Frame.io link.
create or replace function app.guard_drive_folder() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null then return new; end if;
  if tg_op = 'INSERT' then
    if new.drive_folder_id is null and new.drive_folder_url is null then return new; end if;
  elsif (new.drive_folder_id, new.drive_folder_url) is not distinct from (old.drive_folder_id, old.drive_folder_url) then
    return new;
  end if;
  raise exception 'Drop footage on the project to make its Drive folder' using errcode = '42501';
end $$;
revoke all on function app.guard_drive_folder() from public, anon, authenticated;
drop trigger if exists guard_drive_folder on public.projects;
create trigger guard_drive_folder before insert or update of drive_folder_id, drive_folder_url on public.projects
  for each row execute function app.guard_drive_folder();

-- Adds a Drive link to the project's first Files & media column, once. p_replaces is the link of a folder that is gone.
-- A workspace without a Files & media column keeps the link on the project only.
create or replace function public.add_project_drive_link(p_project uuid, p_url text, p_name text, p_replaces text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare ws uuid; field uuid;
begin
  if p_url is null or p_url !~ '^https://drive\.google\.com/' then raise exception 'Not a Google Drive link'; end if;
  select workspace_id into ws from public.projects where id = p_project for update;
  if not found then raise exception 'Project not found' using errcode = 'P0002'; end if;
  if p_replaces is not null and p_replaces <> p_url then
    update public.project_field_values v
      set value = (select coalesce(jsonb_agg(item order by ord), '[]') from jsonb_array_elements(v.value) with ordinality as e(item, ord)
        where item->>'url' is distinct from p_replaces)
      from public.custom_fields f
      where v.project_id = p_project and f.id = v.field_id and f.type = 'files' and jsonb_typeof(v.value) = 'array'
        and v.value @> jsonb_build_array(jsonb_build_object('url', p_replaces));
  end if;
  if exists (select 1 from public.project_field_values v join public.custom_fields f on f.id = v.field_id
    where v.project_id = p_project and f.type = 'files' and jsonb_typeof(v.value) = 'array'
      and v.value @> jsonb_build_array(jsonb_build_object('url', p_url))) then return; end if;
  select id into field from public.custom_fields where workspace_id = ws and type = 'files' order by sort, id limit 1;
  if field is null then return; end if;
  insert into public.project_field_values as v (project_id, field_id, value)
    values (p_project, field, jsonb_build_array(jsonb_build_object('url', p_url, 'name', left(p_name, 200))))
    on conflict (project_id, field_id) do update
      set value = case when jsonb_typeof(v.value) = 'array' then v.value else '[]'::jsonb end || excluded.value;
end $$;
revoke all on function public.add_project_drive_link(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.add_project_drive_link(uuid, text, text, text) to service_role;

-- Makes a Drive folder the project's. The first caller wins; a later one gets the winner's folder back and removes its
-- own. p_replaces is the stored folder the caller found deleted in Drive.
create or replace function public.claim_project_drive_folder(p_workspace uuid, p_project uuid, p_folder text, p_url text, p_name text, p_replaces text default null)
returns table (folder_id text, folder_url text) language plpgsql security definer set search_path = '' as $$
declare p public.projects;
begin
  if nullif(btrim(p_folder), '') is null then raise exception 'No Drive folder'; end if;
  select * into p from public.projects where id = p_project and workspace_id = p_workspace for update;
  if not found then raise exception 'Project not found' using errcode = 'P0002'; end if;
  if p.drive_folder_id is null or p.drive_folder_id is not distinct from p_replaces then
    update public.projects set drive_folder_id = p_folder, drive_folder_url = p_url where id = p_project;
    perform public.add_project_drive_link(p_project, p_url, p_name, p.drive_folder_url);
    return query select p_folder, p_url;
  else
    return query select p.drive_folder_id, p.drive_folder_url;
  end if;
end $$;
revoke all on function public.claim_project_drive_folder(uuid, uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.claim_project_drive_folder(uuid, uuid, text, text, text, text) to service_role;

-- Duplicating a project copied every Files & media link. The original's own Drive folder is now left out; the rest is
-- unchanged from 20261130000100_duplicate_projects.sql.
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
         where item->>'url' ~* '^https?://' and not (item ?| array['asset_id','path'])
           -- The copy is a new video: it gets its own Drive folder on its first drop.
           and item->>'url' is distinct from src.drive_folder_url) end
      from public.project_field_values v join public.custom_fields f on f.id = v.field_id
      where v.project_id = src.id and f.workspace_id = src.workspace_id
      on conflict (project_id, field_id) do update set value = excluded.value;
    insert into public.project_checklist (project_id, label, sort)
      select new_id, label, sort from public.project_checklist where project_id = src.id;
    out_ids := out_ids || new_id;
  end loop;
  return out_ids;
end $$;
