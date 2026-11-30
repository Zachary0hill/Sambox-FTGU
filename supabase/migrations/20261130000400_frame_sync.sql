-- Frame.io review sync (Dev Notes 2026-11-20 and 2026-11-26: "Frame.io should be the one place for review").
-- A project is linked once to a Frame.io project, folder or file by pasting its link in the project drawer. After
-- that the Frame.io webhook (app/api/webhooks/frame/route.ts) moves the board's Edit Status: a new upload or version
-- puts the edit In Review and bumps the draft version, an explicit Changes Requested status requests a revision, and the
-- Frame.io Status field maps to the edit status. The ordinary project_edits triggers do the rest (emails, digest,
-- automations, editor credit), exactly as for a change made on the board.
--
-- Frame.io V4 webhook payloads carry ids only (https://developer.frame.io/platform/v4/docs/guides/webhooks), so the
-- route reads the Status value and the file's parents from the API and passes them in. Everything that decides what
-- happens to the board lives here.

-- ---------- Link ----------
alter table public.projects
  add column if not exists frame_project_id uuid,
  add column if not exists frame_asset_id uuid;

comment on column public.projects.frame_project_id is 'Frame.io V4 project this board project is reviewed in.';
comment on column public.projects.frame_asset_id is 'Frame.io folder, file or version stack inside that project; null links the whole Frame.io project.';

-- One board project per Frame.io target, so an event always has one place to land.
create unique index if not exists projects_frame_link_key on public.projects
  (workspace_id, frame_project_id, coalesce(frame_asset_id, '00000000-0000-0000-0000-000000000000'::uuid))
  where frame_project_id is not null;

-- The ids change only through set_frame_link (or the server). Editors may update projects they can change the status
-- of, so the columns need their own guard, like the monday link.
create or replace function app.guard_frame_link()
returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null or current_setting('app.frame_link_rpc', true) = 'on' then return new; end if;
  if tg_op = 'INSERT' then
    if new.frame_project_id is not null or new.frame_asset_id is not null then
      raise exception 'Link a project to Frame.io from its drawer' using errcode = '42501';
    end if;
  elsif (new.frame_project_id, new.frame_asset_id) is distinct from (old.frame_project_id, old.frame_asset_id) then
    raise exception 'Link a project to Frame.io from its drawer' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function app.guard_frame_link() from public, anon, authenticated;

drop trigger if exists guard_frame_link on public.projects;
create trigger guard_frame_link before insert or update of frame_project_id, frame_asset_id on public.projects
for each row execute function app.guard_frame_link();

-- The Frame.io ids in a pasted link. V4 links look like https://next.frame.io/project/<project>/view/<file> and
-- https://next.frame.io/project/<project>/<folder> (view_url in the V4 API reference); a bare project link has no
-- second id. Returns no row for anything else.
create or replace function app.parse_frame_url(p_url text)
returns table (frame_project_id uuid, frame_asset_id uuid, kind text)
language sql immutable set search_path = '' as $$
  select m[1]::uuid, coalesce(m[2], m[3])::uuid,
         case when m[2] is not null then 'file' when m[3] is not null then 'folder' else 'project' end
  from regexp_match(btrim(coalesce(p_url, '')),
    '^https://(?:[a-z0-9-]+\.)*frame\.io/project/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:/view/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})|/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}))?/?(?:[?#].*)?$',
    'i') as m
  where m is not null
$$;
revoke all on function app.parse_frame_url(text) from public, anon;
grant execute on function app.parse_frame_url(text) to authenticated, service_role;

-- Links (or, with a blank link, unlinks) a project. Super Admins and managers who may edit edits. The link itself is
-- kept in project_edits.review_url, which is what the board opens.
create or replace function public.set_frame_link(p_project uuid, p_url text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  proj public.projects;
  link record;
  clash text;
  url text := nullif(btrim(coalesce(p_url, '')), '');
begin
  if not app.mfa_satisfied() then raise exception 'Complete sign in first' using errcode = '42501'; end if;
  select * into proj from public.projects where id = p_project for update;
  if not found or not app.can_manage(proj.workspace_id, 'edits', 'edit') or not app.has_project_access(p_project) then
    raise exception 'You need project access and permission to manage edits to link Frame.io' using errcode = '42501';
  end if;
  perform set_config('app.frame_link_rpc', 'on', true);
  if url is null then
    update public.projects set frame_project_id = null, frame_asset_id = null where id = p_project;
    update public.project_edits set review_url = null where project_id = p_project;
    perform set_config('app.frame_link_rpc', 'off', true);
    return jsonb_build_object('linked', false);
  end if;
  select * into link from app.parse_frame_url(url);
  if link.frame_project_id is null then
    raise exception 'Paste a Frame.io link that starts with https://next.frame.io/project/' using errcode = '22023';
  end if;
  select job_code into clash from public.projects
   where workspace_id = proj.workspace_id and id <> p_project and frame_project_id = link.frame_project_id
     and frame_asset_id is not distinct from link.frame_asset_id;
  if clash is not null then
    raise exception 'That Frame.io % is already linked to %', link.kind, clash using errcode = '23505';
  end if;
  update public.projects set frame_project_id = link.frame_project_id, frame_asset_id = link.frame_asset_id where id = p_project;
  insert into public.project_edits (project_id, review_url) values (p_project, url)
    on conflict (project_id) do update set review_url = excluded.review_url;
  perform set_config('app.frame_link_rpc', 'off', true);
  return jsonb_build_object('linked', true, 'kind', link.kind,
    'frame_project_id', link.frame_project_id, 'frame_asset_id', link.frame_asset_id);
end $$;
revoke all on function public.set_frame_link(uuid, text) from public, anon;
grant execute on function public.set_frame_link(uuid, text) to authenticated;

-- ---------- Mapping ----------
-- What each Frame.io signal does to the edit status. The defaults below apply to every workspace; a Super Admin
-- overrides or adds lines in Workspace Settings > Integrations > Frame.io > Status mapping
-- (integrations.config.statusMap, "Frame.io status=Edit status, ..."). "Ignore" on the right switches a line off.
-- Left side: a Frame.io Status label, or "New version" for uploads.
create or replace function app.frame_status_map(ws uuid)
returns table (signal text, status public.edit_status)
language sql stable security definer set search_path = '' as $$
  with src(ord, body) as (
    values (1, 'New version=In Review, Needs Review=In Review, In Progress=Editing, '
            || 'Changes Requested=Needs Revision, Approved=Approved, Delivered=Approved'),
           (2, (select config ->> 'statusMap' from public.integrations where workspace_id = ws and provider = 'frame'))
  ), pairs as (
    select s.ord, p.n,
           lower(regexp_replace(btrim(split_part(p.pair, '=', 1)), '\s+', ' ', 'g')) as signal,
           lower(regexp_replace(btrim(split_part(p.pair, '=', 2)), '[\s_]+', ' ', 'g')) as target
    from src s, regexp_split_to_table(coalesce(s.body, ''), '[,\n]+') with ordinality as p(pair, n)
    where position('=' in p.pair) > 0
  )
  select distinct on (signal) signal,
         case target when 'assigned' then 'assigned' when 'editing' then 'editing' when 'in review' then 'in_review'
           when 'needs revision' then 'needs_revision' when 'approved' then 'approved' end::public.edit_status
  from pairs
  where signal <> '' and target in ('assigned', 'editing', 'in review', 'needs revision', 'approved', 'ignore')
    and (signal = 'changes requested') = (target = 'needs revision')
  order by signal, ord desc, n desc
$$;
revoke all on function app.frame_status_map(uuid) from public, anon, authenticated;

-- ---------- Event ledger ----------
-- One row per Frame.io event the webhook accepted, with what it did. It is what makes a redelivered event a no-op,
-- and it answers "why did the board not move" for a Super Admin.
create table if not exists public.frame_sync_events (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  event_id text not null,
  event_type text not null,
  frame_project_id uuid,
  resource_id uuid,
  project_id uuid references public.projects(id) on delete set null,
  label text,
  outcome text not null,
  edit_status public.edit_status,
  created_at timestamptz not null default now(),
  primary key (workspace_id, event_id)
);
create index if not exists frame_sync_events_project_idx on public.frame_sync_events (project_id, created_at desc);

alter table public.frame_sync_events enable row level security;
drop policy if exists frame_events_select on public.frame_sync_events;
create policy frame_events_select on public.frame_sync_events for select to authenticated
  using ((select app.is_admin(workspace_id)) and (select app.mfa_satisfied()));
revoke all on public.frame_sync_events from anon, authenticated;
grant select on public.frame_sync_events to authenticated;
grant all on public.frame_sync_events to service_role;

-- ---------- Apply ----------
-- Called by the webhook with the secret-key client once the signature is verified.
--   p_event_type  file.upload.completed | file.versioned | metadata.value.updated
--   p_ids         the event's file followed by its parents (version stack, folders), nearest first
--   p_siblings    other files in the same version stack; a project linked to an older version follows the stack
--   p_stack       that version stack's id
--   p_label       the Frame.io Status value for metadata events
-- Returns {"outcome": ...}: updated, unchanged, duplicate, unlinked, archived, unmapped, ignored, skipped, no_status.
create or replace function public.apply_frame_event(
  p_workspace uuid,
  p_event_id text,
  p_event_type text,
  p_frame_project uuid,
  p_resource uuid default null,
  p_ids uuid[] default '{}',
  p_siblings uuid[] default '{}',
  p_stack uuid default null,
  p_label text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  ids uuid[] := array[p_resource] || coalesce(p_ids, '{}');
  sibs uuid[] := coalesce(p_siblings, '{}');
  proj public.projects;
  cur public.project_edits;
  sig text;
  mapped boolean := false;
  target public.edit_status;
  bump int := 0;
  was public.edit_status;
  label_to text;
  act text;
  res text;
  v int;
begin
  if p_event_id is null or btrim(p_event_id) = '' then raise exception 'An event id is required' using errcode = '22023'; end if;
  insert into public.frame_sync_events (workspace_id, event_id, event_type, frame_project_id, resource_id, label, outcome)
    values (p_workspace, p_event_id, p_event_type, p_frame_project, p_resource, nullif(btrim(coalesce(p_label, '')), ''), 'pending')
    on conflict (workspace_id, event_id) do nothing;
  if not found then return jsonb_build_object('outcome', 'duplicate'); end if;

  -- Only this workspace's projects are candidates, whatever ids the event names. The most specific link wins:
  -- the file or its nearest parent, then a sibling version, then the whole Frame.io project.
  select p.* into proj from public.projects p
   where p.workspace_id = p_workspace and p.frame_project_id = p_frame_project
     and (p.frame_asset_id is null or p.frame_asset_id = any (ids) or p.frame_asset_id = any (sibs))
   order by (p.frame_asset_id is null), array_position(ids, p.frame_asset_id) nulls last, p.created_at
   limit 1 for update;

  if not found then
    res := 'unlinked';
  elsif proj.archived_at is not null then
    res := 'archived';
  else
    if p_event_type in ('file.upload.completed', 'file.versioned') then sig := 'new version'; bump := 1;
    elsif p_event_type = 'metadata.value.updated' then sig := lower(regexp_replace(btrim(coalesce(p_label, '')), '\s+', ' ', 'g'));
    end if;
    select true, m.status into mapped, target from app.frame_status_map(p_workspace) m where m.signal = sig;
    mapped := coalesce(mapped, false);
    select * into cur from public.project_edits where project_id = proj.id for update;
    was := cur.edit_status;

    if sig is null then res := 'ignored';
    elsif sig = '' then res := 'no_status';
    elsif not mapped then res := 'unmapped';
    elsif target is null and bump = 0 then res := 'ignored';
    elsif bump = 0 and target is not distinct from was then res := 'unchanged';
    else
      target := coalesce(target, was);
      if cur.project_id is null then
        insert into public.project_edits (project_id, edit_status, draft_version) values (proj.id, target, bump)
          returning draft_version into v;
      else
        update public.project_edits set edit_status = target, draft_version = draft_version + bump
         where project_id = proj.id returning draft_version into v;
      end if;
      res := 'updated';
      label_to := initcap(replace(target::text, '_', ' '));
      act := case
        when bump = 1 and target is distinct from was then 'received draft v' || v || ' and set the edit to ' || label_to || ' on'
        when bump = 1 then 'received draft v' || v || ' on'
        else 'set the edit to ' || label_to || ' on' end;
      insert into public.activity_log (workspace_id, actor_label, category, action, target_type, target_id, target_label,
        project_id, source, diff)
      values (p_workspace, 'Frame.io', 'project', act, 'project', proj.id, proj.title, proj.id, 'api',
        jsonb_strip_nulls(jsonb_build_object(
          'editStatus', case when target is distinct from was then jsonb_build_object('from', was, 'to', target) end,
          'draftVersion', case when bump = 1 then jsonb_build_object('from', v - 1, 'to', v) end,
          'frame', jsonb_build_object('event', p_event_type, 'status', nullif(btrim(coalesce(p_label, '')), '')))));
      -- The in-app notice a board change sends (log_activity with event 'status'): Super Admins and the project's
      -- editor and designer.
      if target is distinct from was then
        insert into public.notifications (workspace_id, user_id, event, actor_label, text, target_label, project_id)
        select p_workspace, r.rid, 'status', 'Frame.io', act, proj.title, proj.id
        from (
          select m.user_id as rid from public.workspace_members m
           where m.workspace_id = p_workspace and m.status = 'active' and m.role = 'super_admin'
          union select e.editor_id from public.project_edits e where e.project_id = proj.id
          union select t.designer_id from public.project_thumbnails t where t.project_id = proj.id
        ) r
        where r.rid is not null and exists (select 1 from public.workspace_members m2
          where m2.workspace_id = p_workspace and m2.user_id = r.rid and m2.status = 'active');
      end if;
    end if;

    -- A project linked to one version of a file follows the version stack that file now belongs to.
    if p_stack is not null and proj.frame_asset_id is not null and proj.frame_asset_id <> p_stack
       and (proj.frame_asset_id = any (sibs) or proj.frame_asset_id = p_resource) then
      begin
        update public.projects set frame_asset_id = p_stack where id = proj.id;
      exception when unique_violation then null;
      end;
    end if;
  end if;

  update public.frame_sync_events
     set outcome = res, project_id = proj.id, edit_status = case when res = 'updated' then target end
   where workspace_id = p_workspace and event_id = p_event_id;
  return jsonb_strip_nulls(jsonb_build_object('outcome', res, 'project_id', proj.id,
    'edit_status', case when res = 'updated' then target end, 'draft_version', case when res = 'updated' then v end));
end $$;
revoke all on function public.apply_frame_event(uuid, text, text, uuid, uuid, uuid[], uuid[], uuid, text) from public, anon, authenticated;
grant execute on function public.apply_frame_event(uuid, text, text, uuid, uuid, uuid[], uuid[], uuid, text) to service_role;

-- ---------- Secrets ----------
-- Server only: merges keys into a connected integration's Vault secret and config. The Frame.io sync stores the
-- signing secret Frame.io returns once when the webhook is created, and a renewed refresh token.
create or replace function public.merge_integration_secret(p_workspace uuid, p_provider text, p_secret jsonb, p_config jsonb default null)
returns void
language plpgsql security definer set search_path = '' as $$
declare cur public.integrations; old jsonb;
begin
  select * into cur from public.integrations where workspace_id = p_workspace and provider = p_provider for update;
  if not found or cur.vault_secret_id is null or cur.status <> 'connected' then
    raise exception 'Integration % is not connected', p_provider using errcode = 'P0002';
  end if;
  if p_secret is not null and p_secret <> '{}'::jsonb then
    select decrypted_secret::jsonb into old from vault.decrypted_secrets where id = cur.vault_secret_id;
    perform vault.update_secret(cur.vault_secret_id, jsonb_strip_nulls(coalesce(old, '{}'::jsonb) || p_secret)::text);
  end if;
  if p_config is not null then
    update public.integrations set config = config || p_config where workspace_id = p_workspace and provider = p_provider;
  end if;
end $$;
revoke all on function public.merge_integration_secret(uuid, text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.merge_integration_secret(uuid, text, jsonb, jsonb) to service_role;

update public.integrations
   set description = 'Review in Frame.io: uploads and the Status field move the board''s Edit Status.'
 where provider = 'frame';
