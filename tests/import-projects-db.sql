\set ON_ERROR_STOP on
-- Projects > Import videos. Run on the disposable completion-bootstrap database.
begin;
\set ws '20000000-0000-0000-0000-000000000001'
\set admin '10000000-0000-0000-0000-000000000001'
\set editor '10000000-0000-0000-0000-000000000002'
\set manager '10000000-0000-0000-0000-000000000003'
create function pg_temp.ok(p boolean, msg text) returns void language plpgsql as $$
begin if p is not true then raise exception 'FAIL: %',msg; end if; end $$;
create function pg_temp.expect_error(q text, msg text) returns void language plpgsql as $$
begin
  begin execute q; exception when others then if position(msg in sqlerrm)=0 then raise; end if; return; end;
  raise exception 'Expected failure: %',msg;
end $$;
insert into public.channels(workspace_id,name) values(:'ws','Import fixture') returning id as channel \gset
insert into public.workspaces(name,slug) values('Other studio','import-other-studio') returning id as other_ws \gset
insert into public.channels(workspace_id,name) values(:'other_ws','Foreign channel') returning id as foreign_channel \gset
select id as editing from public.project_statuses where workspace_id=:'ws' and stage='post_production' order by sort limit 1 \gset
select id as publishing from public.project_statuses where workspace_id=:'ws' and stage='publishing' order by sort limit 1 \gset
select id as short from public.content_types where workspace_id=:'ws' and key='shortform' \gset
select id as long from public.content_types where workspace_id=:'ws' and key='youtube_video' \gset
-- John's example: ten shorts, all due the 15th.
select jsonb_agg(jsonb_build_object('title','Import '||lpad(n::text,2,'0'),'brief',case when n=1 then 'Film notes' else '' end,'channel',:'channel','type',:'short','due','2026-12-15') order by n) as rows
  from generate_series(1,10) n \gset
select jsonb_build_array(jsonb_build_object('title','Mixed A','channel',:'channel','type',:'short','due','2026-12-15'),
  jsonb_build_object('title','Mixed B','channel',:'channel','type',:'long','due','2026-12-20'),
  jsonb_build_object('title','Mixed C','channel',:'channel','type',:'long','due',null)) as mixed \gset
select jsonb_build_array(jsonb_build_object('title','Plain','channel',:'channel','type',:'short')) as plain \gset
select jsonb_build_array(jsonb_build_object('title','Fine','channel',:'channel','type',:'short'),
  jsonb_build_object('title','Foreign','channel',:'foreign_channel','type',:'short')) as foreign_rows \gset
select gen_random_uuid() as req \gset

set local role authenticated;
set local request.jwt.claims='{"role":"authenticated","aal":"aal1"}';
select set_config('request.jwt.claim.sub',:'admin',true);
select public.import_board_projects(:'ws',:'req',:'rows',:'editing',:'editor') as made \gset
select pg_temp.ok(public.import_board_projects(:'ws',:'req',:'rows',:'editing',:'editor')=:'made'::uuid[],'a retry returns the same projects');
select pg_temp.expect_error(format('select public.import_board_projects(%L,%L,%L,%L,%L)',:'ws',:'req',:'plain',:'editing',:'editor'),'different inputs');
reset role;
select pg_temp.ok((select count(*)=10 and count(distinct p.job_code)=10 and bool_and(p.job_code ~ '-S[0-9]{4}-[0-9]+$')
    and bool_and(p.status_id=:'editing' and p.content_type_id=:'short' and p.channel_id=:'channel' and p.created_by=:'admin')
    and bool_and(e.editor_id=:'editor' and e.edit_status='assigned' and e.edit_due='2026-12-15')
  from public.projects p join public.project_edits e on e.project_id=p.id where p.title like 'Import %'),'ten shortform projects in Editing, assigned and due');
select pg_temp.ok((select bool_and(p.title='Import '||lpad(n::text,2,'0')) from unnest(:'made'::uuid[]) with ordinality m(id,n) join public.projects p on p.id=m.id),'projects keep the pasted order');
select pg_temp.ok((select count(*)=1 from public.projects where id=any(:'made'::uuid[]) and brief='Film notes')
  and (select count(*)=9 from public.projects where id=any(:'made'::uuid[]) and brief is null),'descriptions become the brief');
select pg_temp.ok((select count(*)=1 and bool_and(jsonb_array_length(data->'batch')=10 and data->>'due'='2026-12-15' and not (data->'batch'->0) ? 'due')
  from public.email_outbox where user_id=:'editor' and project_id=any(:'made'::uuid[])),'the editor gets one email for the import');
select pg_temp.ok((select count(*)=10 from public.activity_log where project_id=any(:'made'::uuid[]) and action='created the project'),'each project is in the activity log');
select pg_temp.ok(not exists(select from public.editor_payable_lines where project_id=any(:'made'::uuid[])),'nothing imported is billable yet');

set local role authenticated;
select public.import_board_projects(:'ws',gen_random_uuid(),:'mixed',:'editing',:'editor') as mix \gset
select public.import_board_projects(:'ws',gen_random_uuid(),:'plain',:'editing') as bare \gset
reset role;
select pg_temp.ok((select not data ? 'due' and data->'batch'->0->>'due'='2026-12-15' and data->'batch'->1->>'due'='2026-12-20' and not (data->'batch'->2) ? 'due'
  from public.email_outbox where project_id=(:'mix'::uuid[])[1] and kind='edit_assigned'),'mixed deadlines are listed per project');
select pg_temp.ok(not exists(select from public.project_edits where project_id=(:'bare'::uuid[])[1]),'no editor or deadline writes no edit row');

set local role authenticated;
-- One bad row stops the whole import and is named.
select pg_temp.expect_error(format('select public.import_board_projects(%L,gen_random_uuid(),%L,%L)',:'ws',:'foreign_rows',:'editing'),'Video 2 "Foreign": Choose a current channel');
select pg_temp.ok(not exists(select from public.projects where title='Fine'),'a failed import leaves nothing behind');
select pg_temp.expect_error(format('select public.import_board_projects(%L,gen_random_uuid(),%L,%L)',:'ws','[{"title":" "}]',:'editing'),'Use a title');
select pg_temp.expect_error(format('select public.import_board_projects(%L,gen_random_uuid(),%L,%L)',:'ws','[]',:'editing'),'Choose 1–100 videos');
select pg_temp.expect_error(format('select public.import_board_projects(%L,gen_random_uuid(),%L,%L)',:'ws',:'plain',:'publishing'),'Refresh the project options');
select pg_temp.expect_error(format('select public.import_board_projects(%L,gen_random_uuid(),%L,%L,%L)',:'ws',:'plain',:'editing',:'manager'),'Choose an active editor');
select pg_temp.expect_error(format('select public.import_board_projects(%L,gen_random_uuid(),%L,%L)',:'other_ws',:'plain',:'editing'),'cannot import');

-- A manager needs project creation, and edit permission to set a deadline or editor.
reset role;
insert into public.role_permissions(workspace_id,role,resource,action,allowed) values(:'ws','manager','projects','create',false),(:'ws','manager','projects','edit',false),(:'ws','manager','edits','edit',false)
  on conflict(workspace_id,role,resource,action) do update set allowed=excluded.allowed;
set local role authenticated;
select set_config('request.jwt.claim.sub',:'manager',true);
select pg_temp.expect_error(format('select public.import_board_projects(%L,gen_random_uuid(),%L,%L)',:'ws',:'plain',:'editing'),'cannot import');
reset role;
update public.role_permissions set allowed=true where workspace_id=:'ws' and role='manager' and resource='projects' and action='create';
set local role authenticated;
select pg_temp.expect_error(format('select public.import_board_projects(%L,gen_random_uuid(),%L,%L)',:'ws',:'mixed',:'editing'),'cannot assign editors');
select pg_temp.expect_error(format('select public.import_board_projects(%L,gen_random_uuid(),%L,%L,%L)',:'ws',:'plain',:'editing',:'editor'),'cannot assign editors');
select pg_temp.ok(cardinality(public.import_board_projects(:'ws',gen_random_uuid(),jsonb_set(:'plain','{0,brief}','"Notes"'),:'editing'))=1,'a permitted manager can import with a description');
select set_config('request.jwt.claim.sub',:'editor',true);
select pg_temp.expect_error(format('select public.import_board_projects(%L,%L,%L,%L,%L)',:'ws',:'req',:'rows',:'editing',:'editor'),'cannot import');
rollback;
\echo import projects ok
