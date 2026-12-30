\set ON_ERROR_STOP on
-- Projects > table selection: status, editor and deadline for many projects. Run on the disposable completion-bootstrap database.
begin;
\set ws '20000000-0000-0000-0000-000000000001'
\set admin '10000000-0000-0000-0000-000000000001'
\set editor '10000000-0000-0000-0000-000000000002'
\set manager '10000000-0000-0000-0000-000000000003'
\set second '10000000-0000-0000-0000-0000000000e2'
create function pg_temp.ok(p boolean, msg text) returns void language plpgsql as $$
begin if p is not true then raise exception 'FAIL: %',msg; end if; end $$;
create function pg_temp.expect_error(q text, msg text) returns void language plpgsql as $$
begin
  begin execute q; exception when others then if position(msg in sqlerrm)=0 then raise; end if; return; end;
  raise exception 'Expected failure: %',msg;
end $$;
insert into public.channels(workspace_id,name) values(:'ws','Bulk fixture') returning id as channel \gset
insert into public.workspaces(name,slug) values('Other studio','bulk-other-studio') returning id as other_ws \gset
select id as editing from public.project_statuses where workspace_id=:'ws' and stage='post_production' order by sort limit 1 \gset
select id as scheduled from public.project_statuses where workspace_id=:'ws' and label='Scheduled' \gset
select id as short from public.content_types where workspace_id=:'ws' and key='shortform' \gset
insert into auth.users(id,email) values(:'second','second-editor@example.test') on conflict do nothing;
insert into public.workspace_members(workspace_id,user_id,role,status) values(:'ws',:'second','editor','active');
select jsonb_agg(jsonb_build_object('title','Bulk '||n,'brief','','channel',:'channel','type',:'short','due',null) order by n) as rows from generate_series(1,5) n \gset
select gen_random_uuid() as req \gset
set local role authenticated;
set local request.jwt.claims='{"role":"authenticated","aal":"aal1"}';
select set_config('request.jwt.claim.sub',:'admin',true);
select public.import_board_projects(:'ws',:'req',:'rows',:'editing') as made \gset
reset role;
select (:'made'::uuid[])[1] as p1,(:'made'::uuid[])[2] as p2 \gset
delete from public.notifications; update public.email_outbox set status='sent';

-- Deadline: creates missing edit rows without inventing an edit status, and tells nobody.
set local role authenticated;
select pg_temp.ok(cardinality(public.bulk_edit_projects(:'ws',:'made','edit_due','2027-01-05'))=5,'five deadlines set');
select pg_temp.ok(public.bulk_edit_projects(:'ws',:'made','edit_due','2027-01-05')='{}','a retry changes nothing');
select pg_temp.ok(public.bulk_edit_projects(:'ws',array[:'p1',:'p1']::uuid[],'edit_due','2027-01-09')=array[:'p1']::uuid[],'a repeated ID counts once');
reset role;
select pg_temp.ok((select bool_and(edit_status is null and edit_due=case when project_id=:'p1' then date '2027-01-09' else '2027-01-05' end) from public.project_edits where project_id=any(:'made'::uuid[])),'deadlines stored');
select pg_temp.ok(not exists(select from public.notifications),'a deadline notifies nobody');
select pg_temp.ok((select count(*)=1 from public.activity_log where project_id=:'p2' and action='set Edit Deadline to Jan 5 on'),'each project has its own history');

-- Editor: replaces another editor, keeps progress, one email and one notification.
update public.project_edits set editor_id=:'second',edit_status='editing' where project_id=:'p2';
update public.email_outbox set status='sent'; delete from public.notifications;
set local role authenticated;
select pg_temp.ok(cardinality(public.bulk_edit_projects(:'ws',:'made','editor',:'editor'))=5,'editor set on five');
select pg_temp.ok(public.bulk_edit_projects(:'ws',:'made','editor',:'editor')='{}','the same editor again changes nothing');
reset role;
select pg_temp.ok((select bool_and(editor_id=:'editor' and edit_status=case when project_id=:'p2' then 'editing' else 'assigned' end::public.edit_status) from public.project_edits where project_id=any(:'made'::uuid[])),'progress kept');
select pg_temp.ok((select count(*)=1 and bool_and(jsonb_array_length(data->'batch')=5 and not data ? 'due' and data->'batch'->0->>'due'='2027-01-09')
  from public.email_outbox where user_id=:'editor' and project_id=any(:'made'::uuid[]) and status='queued'),'one email lists all five');
select pg_temp.ok((select count(*)=1 and bool_and(event='assign' and target_label='5 projects' and project_id is null) from public.notifications where user_id=:'editor'),'one notification for the editor');
select pg_temp.ok(not exists(select from public.notifications where user_id=:'admin'),'the person who did it is not notified');
set local role authenticated;
select pg_temp.ok(cardinality(public.bulk_edit_projects(:'ws',:'made','editor',null))=5,'editor cleared');
reset role;
select pg_temp.ok((select bool_and(editor_id is null and edit_status is not distinct from case when project_id=:'p2' then 'editing'::public.edit_status end) from public.project_edits where project_id=any(:'made'::uuid[])),'only the automatic Assigned is undone');

-- Status: all or nothing when a sponsor has not approved.
insert into public.accounts(workspace_id,name,type) values(:'ws','Bulk sponsor','sponsor') returning id as sponsor \gset
insert into public.sponsorships(project_id,account_id) values(:'p2',:'sponsor');
update public.workspace_settings set require_sponsor_approval=true where workspace_id=:'ws';
delete from public.notifications;
set local role authenticated;
select pg_temp.expect_error(format('select public.bulk_edit_projects(%L,%L,%L,%L)',:'ws',:'made','status',:'scheduled'),'Bulk 2: Sponsor approval is required');
reset role;
select pg_temp.ok((select bool_and(status_id=:'editing') from public.projects where id=any(:'made'::uuid[])),'nothing moved after a refusal');
update public.sponsorships set approval_status='approved' where project_id=:'p2';
delete from public.notifications;
select set_config('request.jwt.claim.sub',:'manager',true);
set local role authenticated;
select pg_temp.ok(cardinality(public.bulk_edit_projects(:'ws',:'made','status',:'scheduled'))=5,'a manager moves five');
reset role;
select pg_temp.ok((select count(*)=1 and bool_and(text='set Status to Scheduled on') from public.notifications where user_id=:'admin' and event='status'),'one notification for the admin');

-- Refusals.
set local role authenticated;
select pg_temp.expect_error(format('select public.bulk_edit_projects(%L,%L,%L,%L)',:'ws',:'made','title','x'),'cannot be changed in bulk');
select pg_temp.expect_error(format('select public.bulk_edit_projects(%L,%L,%L,%L)',:'ws','{}','edit_due','2027-01-05'),'Choose 1–100 projects');
select pg_temp.expect_error(format('select public.bulk_edit_projects(%L,%L,%L,null)',:'ws',:'made','status'),'Choose a current status');
select pg_temp.expect_error(format('select public.bulk_edit_projects(%L,%L,%L,%L)',:'ws',:'made','editor',:'manager'),'Choose an active editor');
select pg_temp.expect_error(format('select public.bulk_edit_projects(%L,array[gen_random_uuid()],%L,null)',:'ws','edit_due'),'not available');
select pg_temp.expect_error(format('select public.bulk_edit_projects(%L,%L,%L,null)',:'other_ws',:'made','edit_due'),'cannot change');
reset role;
delete from public.role_permissions where workspace_id=:'ws' and role='manager' and resource='edits' and action='edit';
set local role authenticated;
select pg_temp.expect_error(format('select public.bulk_edit_projects(%L,%L,%L,null)',:'ws',:'made','edit_due'),'cannot change');
select pg_temp.ok(cardinality(public.bulk_edit_projects(:'ws',:'made','status',:'editing'))=5,'status only needs project editing');
select set_config('request.jwt.claim.sub',:'editor',true);
select pg_temp.expect_error(format('select public.bulk_edit_projects(%L,%L,%L,%L)',:'ws',:'made','status',:'editing'),'cannot change');
reset role;
select set_config('request.jwt.claim.sub',:'admin',true);
update public.projects set archived_at=now() where id=:'p1';
set local role authenticated;
select pg_temp.expect_error(format('select public.bulk_edit_projects(%L,%L,%L,null)',:'ws',:'made','edit_due'),'not available');
rollback;
\echo bulk edit ok
