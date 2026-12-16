\set ON_ERROR_STOP on
-- Board -> Frame.io status (supabase/migrations/20261216000200_frame_status_push.sql) against the seeded
-- completion-bootstrap database: what queues a push, claims and leases, finishing (including a change made while a
-- push was in flight), retries, the echo check, clean-up and access.
begin;
create function pg_temp.ok(value boolean, message text) returns void
language plpgsql as $$ begin if not coalesce(value,false) then raise exception 'FAIL: %',message; end if; end $$;
\set ws '20000000-0000-0000-0000-000000000001'
\set admin '10000000-0000-0000-0000-000000000001'
\set editor '10000000-0000-0000-0000-000000000002'
\set proj '30000000-0000-0000-0000-000000000001'
\set proj2 '30000000-0000-0000-0000-000000000002'
\set proj3 '30000000-0000-0000-0000-000000000003'
\set fp 'f0000000-0000-4000-8000-000000000001'
\set f1 'f1000000-0000-4000-8000-000000000001'
\set f2 'f1000000-0000-4000-8000-000000000002'
\set folder 'f3000000-0000-4000-8000-000000000001'

insert into public.project_edits(project_id,editor_id,edit_status) values(:'proj',:'editor','assigned')
  on conflict (project_id) do update set editor_id=excluded.editor_id, edit_status=excluded.edit_status, draft_version=0;
insert into public.project_edits(project_id,edit_status) values(:'proj2','assigned')
  on conflict (project_id) do update set edit_status=excluded.edit_status;
update public.projects set frame_project_id=:'fp', frame_asset_id=:'f1' where id=:'proj';
update public.projects set frame_project_id=:'fp', frame_asset_id=:'folder' where id=:'proj3';
update public.integrations set status='disconnected' where workspace_id=:'ws' and provider='frame';
delete from public.frame_push_queue;
delete from public.frame_sync_events;

-- ---------- What queues a push ----------
update public.project_edits set edit_status='editing' where project_id=:'proj';
select pg_temp.ok(count(*)=0,'nothing queues while Frame.io is disconnected') from public.frame_push_queue;

set local role authenticated;
set local request.jwt.claims='{"role":"authenticated","aal":"aal1"}';
select set_config('request.jwt.claim.sub', :'admin', true);
select public.set_integration_secret(:'ws','frame','{"clientId":"id","clientSecret":"shh"}'::jsonb,'shh',null);
-- A member's own board change queues the push through the trigger, whatever the member may read.
update public.project_edits set edit_status='in_review' where project_id=:'proj';
reset role;
select set_config('request.jwt.claim.sub', '', true);
select pg_temp.ok(count(*)=1 and bool_and(workspace_id=:'ws' and edit_status='in_review' and revision=1 and attempts=0 and next_attempt_at<=now()),
  'a board change on a linked project queues one push') from public.frame_push_queue where project_id=:'proj';

update public.project_edits set edit_status='needs_revision' where project_id=:'proj';
select pg_temp.ok(count(*)=1 and bool_and(edit_status='needs_revision' and revision=2),'a second change updates the same row') from public.frame_push_queue;
update public.project_edits set edit_due=current_date where project_id=:'proj';
update public.project_edits set edit_status='needs_revision' where project_id=:'proj';
select pg_temp.ok(revision=2,'other columns and an unchanged status queue nothing') from public.frame_push_queue where project_id=:'proj';
update public.project_edits set draft_version=draft_version+1 where project_id=:'proj';
select pg_temp.ok(revision=3,'a new draft queues a push, so the new cut gets the status') from public.frame_push_queue where project_id=:'proj';
update public.project_edits set edit_status='editing' where project_id=:'proj2';
select pg_temp.ok(not exists(select 1 from public.frame_push_queue where project_id=:'proj2'),'an unlinked project queues nothing');
update public.project_edits set edit_status=null where project_id=:'proj';
select pg_temp.ok(revision=3,'clearing the status queues nothing') from public.frame_push_queue where project_id=:'proj';
update public.project_edits set edit_status='editing' where project_id=:'proj';

-- ---------- Access ----------
set local role authenticated;
select set_config('request.jwt.claim.sub', :'editor', true);
select pg_temp.ok(count(*)=0,'an editor cannot read the push queue') from public.frame_push_queue;
do $$ begin
  begin
    insert into public.frame_push_queue(project_id,workspace_id) values('30000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000001');
    raise exception 'a member queued a push directly';
  exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub', :'admin', true);
select pg_temp.ok(count(*)=1,'a Super Admin reads their workspace''s queue') from public.frame_push_queue;
do $$ begin
  begin
    delete from public.frame_push_queue;
    raise exception 'a member deleted from the push queue';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
select set_config('request.jwt.claim.sub', '', true);
select pg_temp.ok(not has_function_privilege('authenticated','public.claim_frame_pushes(uuid,int)','execute')
  and not has_function_privilege('authenticated','public.finish_frame_push(uuid,bigint,text,text,uuid,text,int)','execute')
  and not has_function_privilege('authenticated','public.frame_push_echo(uuid,text,uuid,uuid,uuid,text)','execute')
  and not has_function_privilege('authenticated','public.frame_status_pairs(uuid)','execute')
  and not has_function_privilege('anon','public.claim_frame_pushes(uuid,int)','execute')
  and has_function_privilege('service_role','public.claim_frame_pushes(uuid,int)','execute')
  and has_function_privilege('service_role','public.finish_frame_push(uuid,bigint,text,text,uuid,text,int)','execute')
  and has_function_privilege('service_role','public.frame_push_echo(uuid,text,uuid,uuid,uuid,text)','execute'),
  'only the server claims, finishes and checks echoes');

-- ---------- The server's calls ----------
set local role service_role;
select pg_temp.ok((select status='editing' from public.frame_status_pairs(:'ws') where signal='in progress')
  and (select status='needs_revision' from public.frame_status_pairs(:'ws') where signal='changes requested')
  and (select status='approved' from public.frame_status_pairs(:'ws') where signal='delivered'),
  'the effective mapping is readable for choosing labels');

create temp table c1 as select * from public.claim_frame_pushes(:'ws', 10);
select pg_temp.ok(count(*)=1 and bool_and(project_id=:'proj' and edit_status='editing' and frame_project_id=:'fp' and frame_asset_id=:'f1'
    and revision=4 and last_file is null),'a claim returns the current status and the link') from c1;
select pg_temp.ok(count(*)=0,'a claimed push is leased and not handed out twice') from public.claim_frame_pushes(:'ws', 10);
select pg_temp.ok(count(*)=0,'another workspace''s claim sees none of it') from public.claim_frame_pushes('20000000-0000-0000-0000-0000000000f2', 10);
select pg_temp.ok(public.finish_frame_push(:'proj',4,'pushed','In Progress',:'f1')='pushed','a push finishes');
select pg_temp.ok(not exists(select 1 from public.frame_push_queue where project_id=:'proj'),'a finished push leaves the queue');
select pg_temp.ok(count(*)=1 and bool_and(direction='out' and event_type='status.push' and outcome='pushed' and label='In Progress'
    and resource_id=:'f1' and frame_project_id=:'fp' and edit_status='editing'),'the ledger records the push') from public.frame_sync_events where project_id=:'proj';
select pg_temp.ok(public.finish_frame_push(:'proj',4,'pushed')='gone','finishing twice is harmless');

-- A change while the push was in flight: the row stays and is due at once.
reset role;
update public.project_edits set edit_status='in_review' where project_id=:'proj';
set local role service_role;
create temp table c2 as select * from public.claim_frame_pushes(:'ws', 10);
reset role;
update public.project_edits set edit_status='approved' where project_id=:'proj';
set local role service_role;
select pg_temp.ok(public.finish_frame_push(:'proj',(select revision from c2),'pushed','Needs Review',:'f1')='pushed','the in-flight push still finishes');
select pg_temp.ok(revision=(select revision from c2)+1 and next_attempt_at<=now() and edit_status='approved','the newer change is waiting and due')
  from public.frame_push_queue where project_id=:'proj';
select pg_temp.ok(edit_status='approved','the next claim sends the newest status') from public.claim_frame_pushes(:'ws', 10);
create temp table rev as select revision from public.frame_push_queue where project_id=:'proj';

-- Retries: a growing wait, then given up after eight tries and kept with its error.
select pg_temp.ok(public.finish_frame_push(:'proj',(select revision from rev),'retry',null,null,'Frame.io took too long')='retry','a passing fault retries');
select pg_temp.ok(attempts=1 and last_error='Frame.io took too long' and next_attempt_at=now()+interval '60 seconds','the first retry waits a minute')
  from public.frame_push_queue where project_id=:'proj';
select pg_temp.ok(public.finish_frame_push(:'proj',(select revision from rev),'retry',null,null,'429',60)='retry','a rate limit retries');
select pg_temp.ok(attempts=2 and next_attempt_at=now()+interval '60 seconds','with the wait asked for') from public.frame_push_queue where project_id=:'proj';
select public.finish_frame_push(:'proj',(select revision from rev),'retry',null,null,'down') from generate_series(1,5);
select pg_temp.ok(attempts=7 and next_attempt_at=now()+interval '3600 seconds','the wait is capped at an hour') from public.frame_push_queue where project_id=:'proj';
select pg_temp.ok(public.finish_frame_push(:'proj',(select revision from rev),'retry',null,null,'still down')='failed','the eighth try gives up');
select pg_temp.ok(attempts=8 and next_attempt_at='infinity' and last_error='still down','a given-up push stays with its error')
  from public.frame_push_queue where project_id=:'proj';
select pg_temp.ok(count(*)=1,'and is in the ledger once') from public.frame_sync_events where project_id=:'proj' and outcome='failed';
select pg_temp.ok(count(*)=0,'a given-up push is not claimed again') from public.claim_frame_pushes(:'ws', 10);
reset role;
update public.project_edits set edit_status='needs_revision' where project_id=:'proj';
select pg_temp.ok(attempts=0 and last_error is null and next_attempt_at<=now(),'the next board change tries again') from public.frame_push_queue where project_id=:'proj';
set local role service_role;
create temp table c3 as select * from public.claim_frame_pushes(:'ws', 10);
select pg_temp.ok(public.finish_frame_push(:'proj',(select revision from c3),'no_option',null,:'f1','Add a "Changes Requested" option')='no_option','a missing option finishes');
select pg_temp.ok(not exists(select 1 from public.frame_push_queue where project_id=:'proj'),'and leaves the queue');
select pg_temp.ok(label='Add a "Changes Requested" option' and direction='out','with what to add in Frame.io') from public.frame_sync_events where project_id=:'proj' and outcome='no_option';
do $$ begin
  begin
    perform public.finish_frame_push('30000000-0000-0000-0000-000000000001',1,'done');
    raise exception 'an unknown outcome was accepted';
  exception when invalid_parameter_value then null; end;
end $$;

-- ---------- Echoes ----------
reset role;
update public.frame_sync_events set created_at=now()-interval '1 minute' where project_id=:'proj';
update public.frame_sync_events set created_at=now()-interval '2 minutes' where project_id=:'proj' and label='In Progress';
set local role service_role;
select pg_temp.ok(public.frame_push_echo(:'ws','e1',:'fp',:'f1',:'f1',' needs   review ') and public.frame_push_echo(:'ws','e1',:'fp',:'f1',:'f1','Needs Review'),
  'Frame.io answering the last push is an echo, however it is spaced, and a redelivery too');
select pg_temp.ok(count(*)=1 and bool_and(outcome='echo' and direction='in' and project_id=:'proj'),'the echo is recorded once') from public.frame_sync_events where event_id='e1';
select pg_temp.ok(not public.frame_push_echo(:'ws','e2',:'fp',:'f1',:'f1','Approved'),'another label is a real change');
select pg_temp.ok(not public.frame_push_echo(:'ws','e3',:'fp',:'f2',:'f2','Needs Review'),'another cut is a real change');
select pg_temp.ok(not public.frame_push_echo(:'ws','e4',:'fp',:'f1',:'f1',''),'an empty status is never an echo');
-- Someone changes the status in Frame.io after the push, then back: that is their change, not an echo.
select pg_temp.ok(public.apply_frame_event(:'ws','m1','metadata.value.updated',:'fp',:'f1','{}','{}',null,'Approved') ->> 'outcome'='updated','a reviewer approves it');
reset role;
update public.frame_sync_events set created_at=now()-interval '30 seconds' where event_id='m1';
set local role service_role;
select pg_temp.ok(not public.frame_push_echo(:'ws','e5',:'fp',:'f1',:'f1','Needs Review'),'a change back after a reviewer''s change is not an echo');
reset role;
delete from public.frame_sync_events where event_id='m1';
delete from public.frame_push_queue where project_id=:'proj';
update public.frame_sync_events set created_at=now()-interval '4 minutes' where project_id=:'proj' and direction='out';
set local role service_role;
select pg_temp.ok(not public.frame_push_echo(:'ws','e6',:'fp',:'f1',:'f1','Needs Review'),'a push older than three minutes is no longer echoed');

-- ---------- Uploads queue a push; folder links write to the newest cut ----------
select pg_temp.ok(public.apply_frame_event(:'ws','version:' || :'f2','file.upload.completed',:'fp',:'f2',array[:'folder']::uuid[]) ->> 'outcome'='updated','an upload in a linked folder moves the board');
create temp table c4 as select * from public.claim_frame_pushes(:'ws', 10);
select pg_temp.ok(count(*)=1 and bool_and(project_id=:'proj3' and edit_status='in_review' and frame_asset_id=:'folder' and last_file=:'f2'),
  'and queues a push to the cut just uploaded') from c4;
select pg_temp.ok(public.finish_frame_push(:'proj3',(select revision from c4),'in_sync',null,:'f2')='in_sync','a cut that already agrees finishes quietly');
select pg_temp.ok(not exists(select 1 from public.frame_sync_events where project_id=:'proj3' and direction='out'),'with nothing in the ledger');

-- ---------- Clean-up ----------
reset role;
update public.project_edits set edit_status='editing' where project_id in (:'proj',:'proj3');
select pg_temp.ok(count(*)=2,'two pushes waiting') from public.frame_push_queue;
update public.projects set archived_at=now() where id=:'proj3';
select set_config('request.jwt.claim.sub', :'admin', true);
set local role authenticated;
select public.set_frame_link(:'proj','');
reset role;
select set_config('request.jwt.claim.sub', '', true);
set local role service_role;
select pg_temp.ok(count(*)=0,'unlinked and archived projects are not claimed') from public.claim_frame_pushes(:'ws', 10);
select pg_temp.ok(count(*)=0,'and their pushes are dropped') from public.frame_push_queue;
reset role;
update public.projects set archived_at=null where id=:'proj3';
update public.project_edits set edit_status='approved' where project_id=:'proj3';
select pg_temp.ok(count(*)=1,'a push is waiting again') from public.frame_push_queue;
update public.integrations set status='disconnected' where workspace_id=:'ws' and provider='frame';
set local role service_role;
select pg_temp.ok(count(*)=0,'nothing is claimed once Frame.io is disconnected') from public.claim_frame_pushes(null, 10);
select pg_temp.ok(not exists(select 1 from public.frame_push_queue),'and what was waiting is dropped');
reset role;
rollback;
\echo frame-push-db: all assertions passed
