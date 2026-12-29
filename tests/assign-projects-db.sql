\set ON_ERROR_STOP on
-- One editor for every imported project. Run on the disposable completion-bootstrap database.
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
select jsonb_agg(jsonb_build_object('title','Import '||lpad(n::text,2,'0'),'brief',case when n=1 then 'Film notes' else '' end,'channel',:'channel','type',:'short','due','2026-12-15') order by n) as rows
  from generate_series(1,10) n \gset
select gen_random_uuid() as req \gset
set local role authenticated;
set local request.jwt.claims='{"role":"authenticated","aal":"aal1"}';
select set_config('request.jwt.claim.sub',:'admin',true);
select public.import_board_projects(:'ws',:'req',:'rows',:'editing') as made \gset
reset role;
-- One project already has someone and one has a different deadline.
update public.project_edits set edit_due='2026-12-20' where project_id=(:'made'::uuid[])[2];
insert into auth.users(id,email) values('10000000-0000-0000-0000-0000000000e2','second-editor@example.test') on conflict do nothing;
insert into public.workspace_members(workspace_id,user_id,role,status) values(:'ws','10000000-0000-0000-0000-0000000000e2','editor','active');
update public.project_edits set editor_id='10000000-0000-0000-0000-0000000000e2',edit_status='editing' where project_id=(:'made'::uuid[])[1];
update public.email_outbox set status='sent';
set local role authenticated;
select pg_temp.ok(public.assign_projects_editor(:'ws',:'made',:'editor')=9,'nine of ten get the editor');
select pg_temp.ok(public.assign_projects_editor(:'ws',:'made',:'editor')=0,'a retry assigns nobody again');
reset role;
select pg_temp.ok((select count(*)=9 and bool_and(edit_status='assigned') from public.project_edits where project_id=any(:'made'::uuid[]) and editor_id=:'editor'),'assigned');
select pg_temp.ok((select editor_id='10000000-0000-0000-0000-0000000000e2' and edit_status='editing' from public.project_edits where project_id=(:'made'::uuid[])[1]),'an editor already there is kept');
select pg_temp.ok((select count(*)=1 and bool_and(jsonb_array_length(data->'batch')=9 and not data ? 'due' and data->'batch'->0->>'due'='2026-12-20' and data->'batch'->1->>'due'='2026-12-15')
  from public.email_outbox where user_id=:'editor' and project_id=any(:'made'::uuid[]) and status='queued'),'one email lists every project with its deadline');
set local role authenticated;
select pg_temp.expect_error(format('select public.assign_projects_editor(%L,%L,%L)',:'ws',:'made',:'manager'),'Choose an active editor');
select pg_temp.expect_error(format('select public.assign_projects_editor(%L,%L,%L)',:'ws','{}',:'editor'),'Choose 1–100 projects');
select pg_temp.expect_error(format('select public.assign_projects_editor(%L,array[gen_random_uuid()],%L)',:'ws',:'editor'),'not available');
select pg_temp.expect_error(format('select public.assign_projects_editor(%L,%L,%L)',:'other_ws',:'made',:'editor'),'cannot assign');
select set_config('request.jwt.claim.sub',:'editor',true);
select pg_temp.expect_error(format('select public.assign_projects_editor(%L,%L,%L)',:'ws',:'made',:'editor'),'cannot assign');
rollback;
\echo assign projects ok
