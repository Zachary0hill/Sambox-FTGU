-- Frame.io two-way status, board -> Frame.io (Phase 1 of docs/frameio-two-way-sync-build-plan-2026-12-16.md).
-- The other direction is 20261130000400_frame_sync.sql.
--
-- A change to a linked project's Edit Status, or a new draft, queues one push per project. The server
-- (lib/integrations/providers/frame-push.ts) claims due pushes, reads the newest cut's Frame.io Status and, unless that
-- status already maps to the board's, writes the matching option. Changes that came from Frame.io queue too: a new
-- upload sets In Review on the board, and the push then marks the new cut Needs Review in Frame.io. When Frame.io
-- already agrees, nothing is written.
--
-- Frame.io answers a write with metadata.value.updated. The webhook asks frame_push_echo first, so a push that
-- arrives after the board has moved on cannot move the board back.

-- ---------- Ledger direction ----------
alter table public.frame_sync_events add column if not exists direction text not null default 'in';
alter table public.frame_sync_events drop constraint if exists frame_sync_events_direction_check;
alter table public.frame_sync_events add constraint frame_sync_events_direction_check check (direction in ('in', 'out'));
create index if not exists frame_sync_events_resource_idx on public.frame_sync_events (workspace_id, resource_id, created_at desc);

-- ---------- Queue ----------
-- One row per project with a push waiting. `revision` goes up with every new change, so a push that finishes after the
-- board moved again leaves the row for the next run instead of deleting it.
create table if not exists public.frame_push_queue (
  project_id uuid primary key references public.projects(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  edit_status public.edit_status,
  revision bigint not null default 1,
  queued_at timestamptz not null default now(),
  attempts int not null default 0,
  next_attempt_at timestamptz not null default now(),
  last_error text
);
create index if not exists frame_push_queue_due_idx on public.frame_push_queue (next_attempt_at);

alter table public.frame_push_queue enable row level security;
drop policy if exists frame_push_select on public.frame_push_queue;
create policy frame_push_select on public.frame_push_queue for select to authenticated
  using ((select app.is_admin(workspace_id)) and (select app.mfa_satisfied()));
revoke all on public.frame_push_queue from anon, authenticated;
grant select on public.frame_push_queue to authenticated;
grant all on public.frame_push_queue to service_role;

create or replace function app.queue_frame_push()
returns trigger
language plpgsql security definer set search_path = '' as $$
declare proj public.projects;
begin
  if new.edit_status is null then return null; end if;
  if tg_op = 'UPDATE' and new.edit_status is not distinct from old.edit_status and new.draft_version <= old.draft_version then
    return null;
  end if;
  select * into proj from public.projects where id = new.project_id;
  if not found or proj.frame_project_id is null or proj.archived_at is not null then return null; end if;
  if not exists (select 1 from public.integrations i
                  where i.workspace_id = proj.workspace_id and i.provider = 'frame' and i.status = 'connected') then
    return null;
  end if;
  insert into public.frame_push_queue (project_id, workspace_id, edit_status)
    values (new.project_id, proj.workspace_id, new.edit_status)
  on conflict (project_id) do update
    set edit_status = excluded.edit_status, revision = public.frame_push_queue.revision + 1, queued_at = now(),
        attempts = 0, next_attempt_at = now(), last_error = null;
  return null;
end $$;
revoke all on function app.queue_frame_push() from public, anon, authenticated;

drop trigger if exists queue_frame_push on public.project_edits;
create trigger queue_frame_push after insert or update of edit_status, draft_version on public.project_edits
for each row execute function app.queue_frame_push();

-- ---------- Server calls (service_role only) ----------
-- The workspace's effective mapping, Frame.io label -> Edit Status (null = Ignore). The server reads a cut's current
-- label through it, and picks the label to write for an Edit Status from it.
create or replace function public.frame_status_pairs(p_workspace uuid)
returns table (signal text, status public.edit_status)
language sql stable security definer set search_path = '' as $$
  select m.signal, m.status from app.frame_status_map(p_workspace) m order by m.signal
$$;
revoke all on function public.frame_status_pairs(uuid) from public, anon, authenticated;
grant execute on function public.frame_status_pairs(uuid) to service_role;

-- Due pushes, leased for three minutes so two runs never take the same project. Rows whose project was unlinked or
-- archived, or whose workspace disconnected Frame.io, are dropped first. `last_file` is the newest cut Frame.io
-- reported for the project, which is where a folder or whole-project link writes.
create or replace function public.claim_frame_pushes(p_workspace uuid default null, p_limit int default 25)
returns table (project_id uuid, workspace_id uuid, revision bigint, attempts int, edit_status public.edit_status,
  frame_project_id uuid, frame_asset_id uuid, last_file uuid)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
begin
  delete from public.frame_push_queue q
   where (p_workspace is null or q.workspace_id = p_workspace)
     and (not exists (select 1 from public.projects p
                       where p.id = q.project_id and p.frame_project_id is not null and p.archived_at is null)
          or not exists (select 1 from public.integrations i
                          where i.workspace_id = q.workspace_id and i.provider = 'frame' and i.status = 'connected'));
  return query
  with due as (
    select q.project_id from public.frame_push_queue q
     where (p_workspace is null or q.workspace_id = p_workspace) and q.next_attempt_at <= now()
     order by q.next_attempt_at, q.queued_at
     limit greatest(1, least(coalesce(p_limit, 25), 100))
     for update skip locked
  ), leased as (
    update public.frame_push_queue q set next_attempt_at = now() + interval '3 minutes'
      from due where q.project_id = due.project_id
    returning q.project_id, q.workspace_id, q.revision, q.attempts
  )
  select l.project_id, l.workspace_id, l.revision, l.attempts, e.edit_status, p.frame_project_id, p.frame_asset_id,
    (select ev.resource_id from public.frame_sync_events ev
      where ev.workspace_id = l.workspace_id and ev.project_id = l.project_id and ev.direction = 'in'
        and ev.event_type in ('file.upload.completed', 'file.versioned') and ev.outcome = 'updated'
      order by ev.created_at desc limit 1)
  from leased l
  join public.projects p on p.id = l.project_id
  left join public.project_edits e on e.project_id = l.project_id;
end $$;
revoke all on function public.claim_frame_pushes(uuid, int) from public, anon, authenticated;
grant execute on function public.claim_frame_pushes(uuid, int) to service_role;

-- What became of a claimed push.
--   pushed     the label was written to p_file
--   in_sync    Frame.io already shows a status that maps to the board's
--   no_option  the board's status has no Frame.io option to write (Assigned, or a missing option); p_error says which
--   no_file    nothing to write to yet (a folder link before the first upload)
--   no_field   the cut has no Status field, or it is read-only
--   skipped    the project has no Edit Status any more
--   retry      a passing fault; tried again after p_retry_seconds or a growing wait, and given up after 8 tries
--   failed     Frame.io refused the write; kept with its error until the next change
-- Everything but in_sync, skipped and a plain retry goes in the ledger. A newer change that arrived meanwhile keeps
-- the row and makes it due now.
create or replace function public.finish_frame_push(
  p_project uuid, p_revision bigint, p_outcome text, p_label text default null, p_file uuid default null,
  p_error text default null, p_retry_seconds int default null
) returns text
language plpgsql security definer set search_path = '' as $$
declare
  q public.frame_push_queue;
  res text := p_outcome;
  tries int;
  err text := left(nullif(btrim(coalesce(p_error, '')), ''), 500);
begin
  if p_outcome is null or p_outcome not in ('pushed', 'in_sync', 'no_option', 'no_file', 'no_field', 'skipped', 'retry', 'failed') then
    raise exception 'Unknown push outcome %', p_outcome using errcode = '22023';
  end if;
  select * into q from public.frame_push_queue where project_id = p_project for update;
  if not found then return 'gone'; end if;
  tries := q.attempts + 1;

  if p_outcome = 'retry' and q.revision = p_revision then
    if tries >= 8 then
      res := 'failed';
      update public.frame_push_queue set attempts = tries, last_error = err, next_attempt_at = 'infinity' where project_id = p_project;
    else
      update public.frame_push_queue
         set attempts = tries, last_error = err,
             next_attempt_at = now() + make_interval(secs => coalesce(p_retry_seconds, least(3600, 60 * (2 ^ (tries - 1))::int)))
       where project_id = p_project;
      return 'retry';
    end if;
  elsif q.revision <> p_revision then
    update public.frame_push_queue set attempts = 0, next_attempt_at = now() where project_id = p_project;
    if p_outcome = 'retry' then return 'requeued'; end if;
  elsif p_outcome = 'failed' then
    update public.frame_push_queue set attempts = tries, last_error = err, next_attempt_at = 'infinity' where project_id = p_project;
  else
    delete from public.frame_push_queue where project_id = p_project;
  end if;

  if res in ('pushed', 'no_option', 'no_file', 'no_field', 'failed') then
    insert into public.frame_sync_events (workspace_id, event_id, event_type, direction, frame_project_id, resource_id,
      project_id, label, outcome, edit_status)
    select q.workspace_id, 'push:' || p_project || ':' || p_revision || ':' || res || ':' || tries, 'status.push', 'out',
           p.frame_project_id, p_file, p_project, coalesce(nullif(btrim(coalesce(p_label, '')), ''), err), res, e.edit_status
      from public.projects p left join public.project_edits e on e.project_id = p.id
     where p.id = p_project
    on conflict (workspace_id, event_id) do nothing;
  end if;
  return res;
end $$;
revoke all on function public.finish_frame_push(uuid, bigint, text, text, uuid, text, int) from public, anon, authenticated;
grant execute on function public.finish_frame_push(uuid, bigint, text, text, uuid, text, int) to service_role;

-- Called by the webhook before apply_frame_event for a Status change. True when the newest thing the ledger knows about
-- this cut is a push of this same label in the last three minutes, so the event is Frame.io answering our own write;
-- it is recorded as an echo and the board is left alone. A change someone made in Frame.io after the push is never an
-- echo, even back to the pushed label, because the change between them is newer than the push.
create or replace function public.frame_push_echo(
  p_workspace uuid, p_event_id text, p_frame_project uuid, p_resource uuid, p_file uuid, p_label text
) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  lbl text := lower(regexp_replace(btrim(coalesce(p_label, '')), '\s+', ' ', 'g'));
  last public.frame_sync_events;
begin
  if lbl = '' or p_file is null or p_event_id is null then return false; end if;
  select * into last from public.frame_sync_events e
   where e.workspace_id = p_workspace and e.resource_id = p_file
     and ((e.direction = 'out' and e.outcome = 'pushed') or (e.direction = 'in' and e.outcome = 'updated'))
   order by e.created_at desc limit 1;
  if not found or last.direction <> 'out' or last.created_at < now() - interval '3 minutes'
     or lower(regexp_replace(btrim(coalesce(last.label, '')), '\s+', ' ', 'g')) <> lbl then
    return false;
  end if;
  insert into public.frame_sync_events (workspace_id, event_id, event_type, frame_project_id, resource_id, project_id, label, outcome)
    values (p_workspace, p_event_id, 'metadata.value.updated', p_frame_project, p_resource, last.project_id, btrim(p_label), 'echo')
  on conflict (workspace_id, event_id) do nothing;
  return true;
end $$;
revoke all on function public.frame_push_echo(uuid, text, uuid, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.frame_push_echo(uuid, text, uuid, uuid, uuid, text) to service_role;

-- ---------- Schedule ----------
-- The board drains its own workspace's pushes after each change; this covers changes made with nobody's board open
-- (Frame.io uploads, automations) and retries. It only calls the app when something is due.
select cron.schedule('ftgu-frame-push', '* * * * *',
  $$select app.cron_call('/api/integrations/frame/push') where exists (select 1 from public.frame_push_queue where next_attempt_at <= now())$$);

update public.integrations
   set description = 'Review in Frame.io: uploads and the Status field move the board''s Edit Status, and board changes update the Frame.io Status.'
 where provider = 'frame';
