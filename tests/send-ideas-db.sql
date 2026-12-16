\set ON_ERROR_STOP on
-- Bulk send from Ideas to production. Run on the disposable completion-bootstrap database.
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
insert into public.channels(workspace_id,name) values(:'ws','Pod hut fixture') returning id as channel \gset
insert into public.brand_kits(workspace_id,name,kind,channel_id) values(:'ws','Pod hut fixture','channel',:'channel') returning id as brand \gset
insert into public.brand_kits(workspace_id,name,kind) values(:'ws','Unlinked sponsor fixture','sponsor') returning id as sponsor_brand \gset
select id as filming from public.project_statuses where workspace_id=:'ws' and stage='in_production' order by sort limit 1 \gset
select id as editing from public.project_statuses where workspace_id=:'ws' and stage='post_production' order by sort limit 1 \gset
select id as publishing from public.project_statuses where workspace_id=:'ws' and stage='publishing' order by sort limit 1 \gset
select id as short from public.content_types where workspace_id=:'ws' and key='shortform' \gset
-- Six inbox ideas with no notes: the Rules checklist refuses every one of them on the normal path.
insert into public.ideas(workspace_id,brand_id,title,author_id,stage)
  select :'ws',:'brand','Bulk '||n,:'admin','inbox' from generate_series(1,6) n;
select array_agg(id order by title) as ideas from public.ideas where title like 'Bulk %' \gset
insert into public.ideas(workspace_id,brand_id,title,author_id,stage,format) values(:'ws',:'brand','Format idea',:'admin','research','reel') returning id as reel \gset
insert into public.ideas(workspace_id,brand_id,title,author_id,stage) values(:'ws',:'sponsor_brand','Broken sponsor',:'admin','inbox') returning id as broken \gset
insert into public.ideas(workspace_id,brand_id,title,author_id,stage) values(:'ws',:'brand','Good beside broken',:'admin','inbox') returning id as beside \gset
insert into public.automations(workspace_id,name,trigger,actions,enabled,is_draft)
  values(:'ws','Bulk approval notice','{"key":"idea_stage","value":"approved"}','[{"key":"idea_todo_owner"}]',true,false) returning id as flow \gset
select gen_random_uuid() as req \gset

set local role authenticated;
set local request.jwt.claims='{"role":"authenticated","aal":"aal1"}';
select set_config('request.jwt.claim.sub',:'admin',true);
select pg_temp.expect_error(format('select public.approve_idea_project(%L)',(:'ideas'::uuid[])[1]),'Move the idea to Ready');
select public.send_ideas_to_production(:'ws',:'req',:'ideas',:'editing',:'short','2026-12-15',:'editor') as made \gset
select pg_temp.ok(public.send_ideas_to_production(:'ws',:'req',:'ideas',:'editing',:'short','2026-12-15',:'editor')=:'made'::uuid[],'a retry returns the same projects');
select pg_temp.expect_error(format('select public.send_ideas_to_production(%L,%L,%L,%L)',:'ws',:'req',:'ideas',:'filming'),'different inputs');
select pg_temp.expect_error(format('select public.send_ideas_to_production(%L,gen_random_uuid(),%L,%L)',:'ws',:'ideas',:'filming'),'"Bulk 1": This idea already has a project');
reset role;
select pg_temp.ok((select count(*)=6 and count(distinct p.job_code)=6 and bool_and(p.job_code ~ '-S[0-9]{4}-[0-9]+$')
    and bool_and(p.status_id=:'editing' and p.content_type_id=:'short' and p.channel_id=:'channel' and p.created_by=:'admin')
    and bool_and(e.editor_id=:'editor' and e.edit_status='assigned' and e.edit_due='2026-12-15')
  from public.projects p join public.project_edits e on e.project_id=p.id where p.title like 'Bulk %'),'six shortform projects in Editing, assigned and due');
select pg_temp.ok((select bool_and(i.stage='approved' and i.archived_at is not null and i.project_id=(:'made'::uuid[])[n] and i.approved_by=:'admin' and p.idea_package->>'ideaId'=i.id::text)
  from unnest(:'ideas'::uuid[]) with ordinality x(id,n) join public.ideas i on i.id=x.id join public.projects p on p.id=i.project_id),'each idea links to its own project, in order');
select pg_temp.ok((select count(*)=6 from public.automation_runs where automation_id=:'flow'),'Approved workflows run once per idea');
select pg_temp.ok((select count(*)=6 from public.activity_log where idea_id=any(:'ideas'::uuid[]) and action='sent to production without review'),'each idea records the skipped review');
select pg_temp.ok((select count(*)=1 and bool_and(jsonb_array_length(data->'batch')=6 and data->>'due'='2026-12-15') from public.email_outbox where user_id=:'editor' and kind='edit_assigned'),'the editor gets one email for the batch');

set local role authenticated;
-- No type: the idea's own format decides, and nothing is written to project_edits without a deadline or editor.
select public.send_ideas_to_production(:'ws',gen_random_uuid(),array[:'reel']::uuid[],:'filming') as one \gset
select pg_temp.ok((select content_type_id=:'short' and status_id=:'filming' from public.projects where id=(:'one'::uuid[])[1])
  and not exists(select from public.project_edits where project_id=(:'one'::uuid[])[1]),'format decides the type');
-- One bad idea stops the whole send and is named.
select pg_temp.expect_error(format('select public.send_ideas_to_production(%L,gen_random_uuid(),array[%L,%L]::uuid[],%L)',:'ws',:'beside',:'broken',:'filming'),'"Broken sponsor": Link the selected sponsor brand');
select pg_temp.ok((select stage='inbox' and project_id is null and archived_at is null from public.ideas where id=:'beside')
  and not exists(select from public.projects where title='Good beside broken'),'a failed send leaves nothing behind');
select pg_temp.expect_error(format('select public.send_ideas_to_production(%L,gen_random_uuid(),array[%L]::uuid[],%L)',:'ws',:'beside',:'publishing'),'Refresh the project options');
select pg_temp.expect_error(format('select public.send_ideas_to_production(%L,gen_random_uuid(),array[%L]::uuid[],%L,null,null,%L)',:'ws',:'beside',:'filming',:'manager'),'Choose an active editor');
select pg_temp.expect_error(format('select public.send_ideas_to_production(%L,gen_random_uuid(),array[%L,%L]::uuid[],%L)',:'ws',:'beside',:'beside',:'filming'),'each idea once');
select pg_temp.expect_error(format('select public.send_ideas_to_production(%L,gen_random_uuid(),array[gen_random_uuid()],%L)',:'ws',:'filming'),'not available');
select pg_temp.expect_error(format('select public.send_ideas_to_production(gen_random_uuid(),gen_random_uuid(),array[%L]::uuid[],%L)',:'beside',:'filming'),'cannot send');

-- A manager needs both permissions, and edit permission to set the deadline.
reset role;
insert into public.role_permissions(workspace_id,role,resource,action,allowed) values
  (:'ws','manager','ideas','approve',true),(:'ws','manager','ideas','view',true),(:'ws','manager','projects','create',false),(:'ws','manager','edits','edit',false)
  on conflict(workspace_id,role,resource,action) do update set allowed=excluded.allowed;
set local role authenticated;
select set_config('request.jwt.claim.sub',:'manager',true);
select pg_temp.expect_error(format('select public.send_ideas_to_production(%L,gen_random_uuid(),array[%L]::uuid[],%L)',:'ws',:'beside',:'filming'),'cannot send');
reset role;
update public.role_permissions set allowed=true where workspace_id=:'ws' and role='manager' and resource='projects' and action='create';
set local role authenticated;
select pg_temp.expect_error(format('select public.send_ideas_to_production(%L,gen_random_uuid(),array[%L]::uuid[],%L,null,%L)',:'ws',:'beside',:'filming','2026-12-15'),'cannot assign editors');
select pg_temp.ok(cardinality(public.send_ideas_to_production(:'ws',gen_random_uuid(),array[:'beside']::uuid[],:'filming'))=1,'a permitted manager can send');
select set_config('request.jwt.claim.sub',:'editor',true);
select pg_temp.expect_error(format('select public.send_ideas_to_production(%L,%L,%L,%L,%L,%L,%L)',:'ws',:'req',:'ideas',:'editing',:'short','2026-12-15',:'editor'),'cannot send');
rollback;
\echo send ideas ok
