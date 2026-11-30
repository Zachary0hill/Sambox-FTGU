\set ON_ERROR_STOP on
-- Frame.io review sync (supabase/migrations/20261130000400_frame_sync.sql) against the seeded completion-bootstrap
-- database: linking, the status mapping, replays, unlinked and cross-workspace events, side effects and RLS.
begin;
create function pg_temp.ok(value boolean, message text) returns void
language plpgsql as $$ begin if not coalesce(value,false) then raise exception 'FAIL: %',message; end if; end $$;
-- apply_frame_event's outcome, called the way the webhook does.
create function pg_temp.ev(ws uuid, id text, kind text, fp uuid, res uuid, ids uuid[] default '{}', sibs uuid[] default '{}', stack uuid default null, label text default null)
returns text language sql as $$ select public.apply_frame_event(ws, id, kind, fp, res, ids, sibs, stack, label) ->> 'outcome' $$;
\set ws '20000000-0000-0000-0000-000000000001'
\set ws2 '20000000-0000-0000-0000-0000000000f2'
\set admin '10000000-0000-0000-0000-000000000001'
\set editor '10000000-0000-0000-0000-000000000002'
\set proj '30000000-0000-0000-0000-000000000001'
\set proj2 '30000000-0000-0000-0000-000000000002'
\set proj3 '30000000-0000-0000-0000-000000000003'
\set projx '30000000-0000-0000-0000-0000000000f2'
\set fp 'f0000000-0000-4000-8000-000000000001'
\set fp2 'f0000000-0000-4000-8000-000000000002'
\set fpx 'f0000000-0000-4000-8000-00000000000f'
\set f1 'f1000000-0000-4000-8000-000000000001'
\set f2 'f1000000-0000-4000-8000-000000000002'
\set f9 'f1000000-0000-4000-8000-000000000009'
\set stack 'f2000000-0000-4000-8000-000000000001'
\set folder 'f3000000-0000-4000-8000-000000000001'
\set comment 'f4000000-0000-4000-8000-000000000001'

insert into public.project_edits(project_id,editor_id,edit_status) values(:'proj',:'editor','editing')
  on conflict (project_id) do update set editor_id=excluded.editor_id, edit_status=excluded.edit_status, draft_version=0;
delete from public.editor_approval_entries where project_id=:'proj';
delete from public.activity_log where project_id=:'proj';
insert into public.workspaces(id,name,slug) values(:'ws2','Other studio','other-studio');
select app.seed_workspace(:'ws2');
insert into public.projects(id,workspace_id,job_code,title,status_id)
  select :'projx',:'ws2','OT-1','Other one',id from public.project_statuses where workspace_id=:'ws2' order by sort limit 1;
update public.projects set frame_project_id=:'fpx' where id=:'projx';
delete from public.email_outbox;
delete from public.notifications;

-- ---------- Linking ----------
select pg_temp.ok((select (frame_project_id,frame_asset_id,kind)=(:'fp'::uuid,:'f1'::uuid,'file') from app.parse_frame_url('https://next.frame.io/project/' || :'fp' || '/view/' || :'f1' || '?share=1'))
  and (select (frame_asset_id,kind)=(:'folder'::uuid,'folder') from app.parse_frame_url('  https://next.frame.io/project/' || :'fp' || '/' || :'folder' || '/ '))
  and (select frame_asset_id is null and kind='project' from app.parse_frame_url('https://next.frame.io/project/' || :'fp2' || '/'))
  and not exists(select 1 from app.parse_frame_url('https://app.frame.io/player/' || :'f1'))
  and not exists(select 1 from app.parse_frame_url('https://evil.example/project/' || :'fp'))
  and not exists(select 1 from app.parse_frame_url('https://notframe.io/project/' || :'fp')),
  'file, folder and project links parse; legacy and foreign links do not');

set local role authenticated;
set local request.jwt.claims='{"role":"authenticated","aal":"aal1"}';
select set_config('request.jwt.claim.sub', :'editor', true);
do $$ begin
  begin
    perform public.set_frame_link('30000000-0000-0000-0000-000000000001','https://next.frame.io/project/f0000000-0000-4000-8000-000000000001');
    raise exception 'an editor linked a project to Frame.io';
  exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub', :'admin', true);
select pg_temp.ok(public.set_frame_link(:'proj','https://next.frame.io/project/' || :'fp' || '/view/' || :'f1') ->> 'kind'='file','a Super Admin links a file');
select pg_temp.ok(public.set_frame_link(:'proj2','https://next.frame.io/project/' || :'fp2') ->> 'kind'='project','a whole Frame.io project links');
select pg_temp.ok(public.set_frame_link(:'proj3','https://next.frame.io/project/' || :'fp' || '/' || :'folder') ->> 'kind'='folder','a folder links');
select pg_temp.ok(frame_project_id=:'fp' and frame_asset_id=:'f1','the ids are stored on the project') from public.projects where id=:'proj';
select pg_temp.ok(review_url like 'https://next.frame.io/project/%','the pasted link is kept as the review link') from public.project_edits where project_id=:'proj';
select pg_temp.ok(count(*)=1,'linking a project with no edit row creates one for the review link') from public.project_edits where project_id=:'proj3';
do $$ begin
  begin
    perform public.set_frame_link('30000000-0000-0000-0000-000000000003','https://next.frame.io/project/f0000000-0000-4000-8000-000000000002/');
    raise exception 'two projects linked to one Frame.io project';
  exception when unique_violation then null; end;
  begin
    perform public.set_frame_link('30000000-0000-0000-0000-000000000003','https://vimeo.com/123');
    raise exception 'a non Frame.io link was accepted';
  exception when invalid_parameter_value then null; end;
  begin
    update public.projects set frame_asset_id=null where id='30000000-0000-0000-0000-000000000003';
    raise exception 'the link columns were changed outside set_frame_link';
  exception when insufficient_privilege then null; end;
end $$;
select pg_temp.ok(frame_asset_id=:'folder','a refused link leaves the project as it was') from public.projects where id=:'proj3';
reset role;
select set_config('request.jwt.claim.sub', '', true);

-- ---------- The webhook's calls run as service_role ----------
set local role service_role;

-- A first upload: In Review, draft v1, and the side effects of a board change.
select pg_temp.ok(pg_temp.ev(:'ws','version:' || :'f1','file.upload.completed',:'fp',:'f1')='updated','an upload on the linked file applies');
select pg_temp.ok(edit_status='in_review' and draft_version=1,'upload sets In Review and draft v1') from public.project_edits where project_id=:'proj';
select pg_temp.ok(count(*)=1 and bool_and(actor_id is null and actor_label='Frame.io' and source='api' and category='project'
    and diff #>> '{editStatus,to}'='in_review' and diff #>> '{editStatus,from}'='editing' and diff #>> '{draftVersion,to}'='1'),
  'the activity log names Frame.io as the actor') from public.activity_log where project_id=:'proj';
select pg_temp.ok(count(*)=1 and bool_and(user_id=:'admin' and kind='edit_review' and data ->> 'version'='1'),
  'the In Review email is queued for the Super Admin with the new version') from public.email_outbox where project_id=:'proj';
select pg_temp.ok(count(*)=2 and bool_and(event='status' and actor_label='Frame.io' and actor_id is null),
  'the Super Admin and the editor get the in-app status notice') from public.notifications where project_id=:'proj';
select pg_temp.ok(edit_status='in_review','the production digest sees the change')
  from public.production_edit_events where project_id=:'proj' order by id desc limit 1;

-- Replays.
select pg_temp.ok(pg_temp.ev(:'ws','version:' || :'f1','file.upload.completed',:'fp',:'f1')='duplicate','the same event again is a duplicate');
select pg_temp.ok(pg_temp.ev(:'ws','version:' || :'f1','file.versioned',:'fp',:'f1')='duplicate','file.versioned for an upload already counted is a duplicate');
select pg_temp.ok(draft_version=1,'a replay does not bump the draft version') from public.project_edits where project_id=:'proj';
select pg_temp.ok(count(*)=1,'a replay writes no second activity row') from public.activity_log where project_id=:'proj';
select pg_temp.ok(count(*)=1,'a replay queues no second email') from public.email_outbox where project_id=:'proj';

-- A new version in the stack the linked file now belongs to: found through its sibling, and the link follows the stack.
select pg_temp.ok(pg_temp.ev(:'ws','version:' || :'f2','file.versioned',:'fp',:'f2',array[:'stack']::uuid[],array[:'f1',:'f2']::uuid[],:'stack')='updated','a new version of the linked file applies');
select pg_temp.ok(edit_status='in_review' and draft_version=2,'a new version bumps the draft and stays In Review') from public.project_edits where project_id=:'proj';
select pg_temp.ok(frame_asset_id=:'stack','the link follows the version stack') from public.projects where id=:'proj';
select pg_temp.ok(count(*)=1 and bool_and(action='received draft v2 on'),'a bump with no status change is logged as a new draft')
  from public.activity_log where project_id=:'proj' and diff #>> '{draftVersion,to}'='2';

-- A reviewer must explicitly select Changes Requested. Comments never request edits.
select pg_temp.ok(pg_temp.ev(:'ws','plain-comment','comment.created',:'fp',:'comment',array[:'f2',:'stack']::uuid[])='ignored','a comment leaves the edit in review');
select pg_temp.ok(edit_status='in_review' and draft_version=2,'comment preserves edit status and version') from public.project_edits where project_id=:'proj';
select pg_temp.ok(count(*)=0,'no revision email for a comment') from public.email_outbox where project_id=:'proj' and kind='edit_revision';
select pg_temp.ok(pg_temp.ev(:'ws','requested','metadata.value.updated',:'fp',:'f2',array[:'stack']::uuid[],'{}',:'stack','Changes Requested')='updated','explicit review status requests edits');
select pg_temp.ok(edit_status='needs_revision' and draft_version=2,'explicit request puts the edit in the revision queue') from public.project_edits where project_id=:'proj';
select pg_temp.ok(count(*)=1,'the assigned editor receives one revision email') from public.email_outbox where project_id=:'proj' and kind='edit_revision' and user_id=:'editor';

-- The Frame.io Status field.
select pg_temp.ok(pg_temp.ev(:'ws','m1','metadata.value.updated',:'fp',:'f2',array[:'stack']::uuid[],'{}',:'stack','In Progress')='updated','In Progress applies');
select pg_temp.ok(edit_status='editing','In Progress is Editing') from public.project_edits where project_id=:'proj';
select pg_temp.ok(pg_temp.ev(:'ws','m2','metadata.value.updated',:'fp',:'f2',array[:'stack']::uuid[],'{}',:'stack','Needs Review')='updated','Needs Review applies');
select pg_temp.ok(edit_status='in_review' and draft_version=2,'Needs Review is In Review, without a bump') from public.project_edits where project_id=:'proj';
select pg_temp.ok(pg_temp.ev(:'ws','m3','metadata.value.updated',:'fp',:'f2',array[:'stack']::uuid[],'{}',:'stack','  approved ')='updated','labels match whatever the case or spacing');
select pg_temp.ok(edit_status='approved','Approved is Approved') from public.project_edits where project_id=:'proj';
select pg_temp.ok(count(*)=1 and bool_and(editor_id=:'editor' and kind='first'),'approval through Frame.io credits the editor once')
  from public.editor_approval_entries where project_id=:'proj';
select pg_temp.ok(count(*)=1,'the editor is emailed the approval') from public.email_outbox where project_id=:'proj' and kind='edit_approved' and user_id=:'editor';
select pg_temp.ok(pg_temp.ev(:'ws','m4','metadata.value.updated',:'fp',:'f2',array[:'stack']::uuid[],'{}',:'stack','Delivered')='unchanged','Delivered on an approved edit changes nothing');
select pg_temp.ok(count(*)=1,'and credits nobody twice') from public.editor_approval_entries where project_id=:'proj';
select pg_temp.ok(pg_temp.ev(:'ws','m5','metadata.value.updated',:'fp',:'f2',array[:'stack']::uuid[],'{}',:'stack','On Hold')='unmapped','an unknown status is left alone');
select pg_temp.ok(pg_temp.ev(:'ws','m6','metadata.value.updated',:'fp',:'f2',array[:'stack']::uuid[],'{}',:'stack',null)='no_status','a change to some other field is left alone');
select pg_temp.ok(pg_temp.ev(:'ws','d1','file.deleted',:'fp',:'f2',array[:'stack']::uuid[])='ignored','other events are ignored');
select pg_temp.ok(edit_status='approved' and draft_version=2,'none of those moved the edit') from public.project_edits where project_id=:'proj';

-- The most specific link wins; a whole-project link takes anything in its Frame.io project.
select pg_temp.ok(public.apply_frame_event(:'ws','version:' || :'f9','file.upload.completed',:'fp',:'f9',array[:'folder']::uuid[]) ->> 'project_id'=:'proj3','a file in the linked folder lands on that folder''s project');
select pg_temp.ok(edit_status='in_review' and draft_version=1 and editor_id is null,'an unassigned project still moves to In Review') from public.project_edits where project_id=:'proj3';
select pg_temp.ok(public.apply_frame_event(:'ws','version:f2-a','file.upload.completed',:'fp2','f1000000-0000-4000-8000-0000000000a1') ->> 'project_id'=:'proj2','any file in a linked Frame.io project lands on its project');

-- Unlinked and cross-workspace events.
select pg_temp.ok(pg_temp.ev(:'ws','version:u1','file.upload.completed','f0000000-0000-4000-8000-0000000000ee','f1000000-0000-4000-8000-0000000000e1')='unlinked','an event for a Frame.io project nobody linked is ignored');
select pg_temp.ok(pg_temp.ev(:'ws','version:u2','file.upload.completed',:'fp','f1000000-0000-4000-8000-0000000000e2',array['f3000000-0000-4000-8000-0000000000e2']::uuid[])='unlinked','a file outside every linked folder is ignored');
select pg_temp.ok(pg_temp.ev(:'ws','version:x1','file.upload.completed',:'fpx','f1000000-0000-4000-8000-0000000000e3')='unlinked','another workspace''s link is not reachable from this workspace''s webhook');
select pg_temp.ok(pg_temp.ev(:'ws2','version:x2','file.upload.completed',:'fp',:'f2',array[:'stack']::uuid[])='unlinked','and this workspace''s link is not reachable from theirs');
select pg_temp.ok(not exists(select 1 from public.project_edits where project_id=:'projx'),'the other workspace''s project is untouched');
select pg_temp.ok(pg_temp.ev(:'ws2','version:x3','file.upload.completed',:'fpx','f1000000-0000-4000-8000-0000000000e3')='updated','their own webhook does reach it');
select pg_temp.ok(count(*)=0,'no activity crossed workspaces') from public.activity_log where workspace_id=:'ws' and project_id=:'projx';

-- Archived projects stay as they are.
reset role;
update public.projects set archived_at=now() where id=:'proj3';
set local role service_role;
select pg_temp.ok(pg_temp.ev(:'ws','version:a1','file.upload.completed',:'fp','f1000000-0000-4000-8000-0000000000a9',array[:'folder']::uuid[])='archived','an archived project is not moved');
select pg_temp.ok(draft_version=1,'nor its draft bumped') from public.project_edits where project_id=:'proj3';

-- ---------- A Super Admin's mapping ----------
reset role;
update public.integrations set config = config || '{"statusMap":"Comment=Needs Revision, In Progress = Assigned,\nFinal Cut=Approved, New version=Ignore, nonsense, Approved=Sideways"}'::jsonb
  where workspace_id=:'ws' and provider='frame';
select pg_temp.ok((select status='assigned' from app.frame_status_map(:'ws') where signal='in progress')
  and (select status='approved' from app.frame_status_map(:'ws') where signal='final cut')
  and not exists (select from app.frame_status_map(:'ws') where signal='comment')
  and (select status='in_review' from app.frame_status_map(:'ws') where signal='needs review')
  and (select status='approved' from app.frame_status_map(:'ws') where signal='approved')
  and (select status='editing' from app.frame_status_map(:'ws2') where signal='in progress'),
  'workspace lines override the defaults, bad lines are skipped, other workspaces keep the defaults');
set local role service_role;
select pg_temp.ok(pg_temp.ev(:'ws','c1','metadata.value.updated',:'fp',:'f2',array[:'stack']::uuid[],'{}',:'stack','In Progress')='updated','a remapped status applies: outcome');
select pg_temp.ok(edit_status='assigned','a remapped status applies') from public.project_edits where project_id=:'proj';
select pg_temp.ok(pg_temp.ev(:'ws','c2','metadata.value.updated',:'fp',:'f2',array[:'stack']::uuid[],'{}',:'stack','Needs Review')='updated','back to review');
select pg_temp.ok(pg_temp.ev(:'ws','c3','comment.created',:'fp',:'comment',array[:'f2',:'stack']::uuid[])='ignored','a legacy comment mapping cannot request revisions');
select pg_temp.ok(edit_status='in_review','a signal mapped to Ignore does nothing') from public.project_edits where project_id=:'proj';
select pg_temp.ok(pg_temp.ev(:'ws','version:c4','file.versioned',:'fp','f1000000-0000-4000-8000-0000000000c4',array[:'stack']::uuid[])='updated','with New version ignored the draft still counts up: outcome');
select pg_temp.ok(edit_status='in_review' and draft_version=3,'with New version ignored the draft still counts up') from public.project_edits where project_id=:'proj';
select pg_temp.ok(pg_temp.ev(:'ws','c5','metadata.value.updated',:'fp',:'f2',array[:'stack']::uuid[],'{}',:'stack','final  cut')='updated','a status the workspace added applies: outcome');
select pg_temp.ok(edit_status='approved','a status the workspace added applies') from public.project_edits where project_id=:'proj';
select pg_temp.ok(count(*)=2 and count(*) filter (where kind='repeat')=1,'a second approval is a repeat credit, as on the board')
  from public.editor_approval_entries where project_id=:'proj';

-- ---------- Secrets ----------
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub', :'admin', true);
select public.set_integration_secret(:'ws','frame','{"clientId":"id","clientSecret":"shh"}'::jsonb,'shh',null);
reset role;
select set_config('request.jwt.claim.sub', '', true);
set local role service_role;
select public.merge_integration_secret(:'ws','frame','{"webhookSecret":"whsec"}'::jsonb,'{"webhook":{"id":"w1"}}'::jsonb);
select pg_temp.ok(public.integration_secret(:'ws','frame')=('{"clientId":"id","clientSecret":"shh","webhookSecret":"whsec"}')::jsonb,'the signing secret joins the saved credentials');
select pg_temp.ok(config #>> '{webhook,id}'='w1' and config ->> 'statusMap' like 'Comment=Needs Revision%','the webhook id is kept beside the mapping')
  from public.integrations where workspace_id=:'ws' and provider='frame';
do $$ begin
  begin
    perform public.merge_integration_secret('20000000-0000-0000-0000-0000000000f2','frame','{"webhookSecret":"x"}'::jsonb);
    raise exception 'a secret was merged into a disconnected integration';
  exception when no_data_found then null; end;
end $$;
reset role;

-- ---------- Access ----------
select pg_temp.ok(not has_function_privilege('authenticated','public.apply_frame_event(uuid,text,text,uuid,uuid,uuid[],uuid[],uuid,text)','execute')
  and not has_function_privilege('anon','public.apply_frame_event(uuid,text,text,uuid,uuid,uuid[],uuid[],uuid,text)','execute')
  and not has_function_privilege('authenticated','public.merge_integration_secret(uuid,text,jsonb,jsonb)','execute')
  and not has_function_privilege('anon','public.set_frame_link(uuid,text)','execute')
  and has_function_privilege('service_role','public.apply_frame_event(uuid,text,text,uuid,uuid,uuid[],uuid[],uuid,text)','execute'),
  'only the server applies events or merges secrets; signed-out callers cannot link');
select pg_temp.ok(not has_table_privilege('authenticated','public.frame_sync_events','insert')
  and not has_table_privilege('authenticated','public.frame_sync_events','update')
  and not has_table_privilege('authenticated','public.frame_sync_events','delete')
  and not has_table_privilege('anon','public.frame_sync_events','select'),'members cannot write or forge the event ledger');
set local role authenticated;
select set_config('request.jwt.claim.sub', :'editor', true);
select pg_temp.ok(count(*)=0,'an editor cannot read the event ledger') from public.frame_sync_events;
select set_config('request.jwt.claim.sub', :'admin', true);
select pg_temp.ok(count(*)>10 and bool_and(workspace_id=:'ws'),'a Super Admin reads their own workspace''s ledger only') from public.frame_sync_events;
select pg_temp.ok(count(*)=1,'with what each event did') from public.frame_sync_events where event_id='m5' and outcome='unmapped' and label='On Hold' and project_id=:'proj';

-- Unlinking stops the sync and clears the review link.
select pg_temp.ok(public.set_frame_link(:'proj','  ') ->> 'linked'='false','a blank link unlinks');
select pg_temp.ok(frame_project_id is null and frame_asset_id is null,'the ids are cleared') from public.projects where id=:'proj';
select pg_temp.ok(review_url is null and edit_status='approved','the review link is cleared and the edit status kept') from public.project_edits where project_id=:'proj';
reset role;
select set_config('request.jwt.claim.sub', '', true);
select pg_temp.ok(pg_temp.ev(:'ws','z1','metadata.value.updated',:'fp',:'f2',array[:'stack']::uuid[],'{}',:'stack','In Progress')='unlinked','an unlinked project no longer follows Frame.io');
rollback;
\echo frame-sync-db: all assertions passed
