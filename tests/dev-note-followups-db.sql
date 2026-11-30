\set ON_ERROR_STOP on
-- Run against a disposable database built by tests/completion-bootstrap.py.
-- Covers 20261130000100_duplicate_projects, 20261130000200_mention_first_names and 20261130000300_approved_status.
begin;
create function pg_temp.ok(value boolean, message text) returns void
language plpgsql as $$ begin if not coalesce(value, false) then raise exception 'FAIL: %', message; end if; end $$;

\set ws '20000000-0000-0000-0000-000000000001'
\set admin '10000000-0000-0000-0000-000000000001'
\set editor '10000000-0000-0000-0000-000000000002'
\set manager '10000000-0000-0000-0000-000000000003'
\set editor2 '10000000-0000-0000-0000-000000000004'
\set channel '93000000-0000-0000-0000-000000000001'
\set sponsor '93000000-0000-0000-0000-000000000002'
\set src '93000000-0000-0000-0000-000000000003'
\set field '93000000-0000-0000-0000-000000000004'

-- ---------- Approved status ----------
select pg_temp.ok((select array_agg(label order by sort) from public.project_statuses where workspace_id = :'ws')
  = array['Scripting','Filming','Editing','Sponsor Review','Approved','Scheduled','Live'], 'Approved sits after Sponsor Review and before Scheduled');
select pg_temp.ok((select stage = 'publishing' and not is_system from public.project_statuses where workspace_id = :'ws' and label = 'Approved'),
  'Approving moves a project into Publishing before scheduling');
insert into public.workspaces(name,slug) values ('New board','new-board-approval-test') returning id as fresh_ws \gset
select app.seed_workspace(:'fresh_ws');
select pg_temp.ok((select array_agg(label order by sort) from public.project_statuses where workspace_id=:'fresh_ws' and stage='publishing')
  = array['Approved','Scheduled','Live'], 'new boards include the same approval handoff');

-- ---------- Duplicate projects ----------
select to_char(statement_timestamp() at time zone coalesce((select timezone from public.workspace_settings where workspace_id = :'ws'), 'America/Chicago'), 'YYMM') as m \gset
update public.profiles set full_name = 'Jerald Balite' where id = :'manager';
update public.profiles set full_name = 'Himanshu Gautam' where id = :'editor';
insert into public.channels(id, workspace_id, name) values (:'channel', :'ws', 'POD HUT');
insert into public.accounts(id, workspace_id, name, type) values (:'sponsor', :'ws', 'Completeful', 'sponsor');
insert into public.custom_fields(id, workspace_id, label, type) values (:'field', :'ws', 'Hook', 'text');
insert into public.projects(id, workspace_id, job_code, title, channel_id, content_type_id, status_id, film_date, publish_date, link_url, brief, idea_package, created_by)
  select :'src', :'ws', 'PODH-S' || :'m' || '-07', 'Pizza Print', :'channel',
    (select id from public.content_types where workspace_id = :'ws' and key = 'shortform'),
    (select id from public.project_statuses where workspace_id = :'ws' and label = 'Scheduled'),
    current_date, current_date + 3, 'https://example.test/v', 'The brief', '{"script":"Line one"}'::jsonb, :'admin';
insert into public.project_edits(project_id, editor_id, edit_status) values (:'src', :'editor', 'approved');
insert into public.sponsorships(project_id, account_id, approval_status, deliverables) values (:'src', :'sponsor', 'approved', 'One reel');
insert into public.project_field_values(project_id, field_id, value) values (:'src', :'field', '"Open on the press"');
insert into public.custom_fields(workspace_id,label,type) values (:'ws','Research files','files') returning id as files_field \gset
insert into public.project_field_values(project_id,field_id,value) values (:'src', :'files_field',
  '[{"asset_id":"original","path":"original/cut.mov","name":"Cut"},{"url":"https://example.test/brief","name":"Brief"}]');
insert into public.project_checklist(project_id, label, sort, done_at) values (:'src', 'Film', 10, now()), (:'src', 'Cut', 20, null);
insert into public.comments(project_id, author_id, body, internal) values (:'src', :'admin', 'old thread', true);

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","aal":"aal1"}';
select set_config('request.jwt.claim.sub', :'admin', true);
select (public.duplicate_projects(array[:'src']::uuid[]))[1] as copy \gset
reset role;

select pg_temp.ok((select value from public.project_field_values where project_id=:'copy' and field_id=:'files_field')
  = '[{"url":"https://example.test/brief","name":"Brief"}]'::jsonb, 'a copy keeps references and leaves uploaded files with their owner');
select pg_temp.ok((select title = 'Pizza Print (copy)' and job_code = 'PODH-S' || :'m' || '-08' and channel_id = :'channel' and brief = 'The brief'
  and idea_package = '{"script":"Line one"}'::jsonb and created_by = :'admin' from public.projects where id = :'copy'),
  'the copy keeps the concept and takes the next number');
select pg_temp.ok((select film_date is null and publish_date is null and link_url is null and archived_at is null
  and status_id = (select id from public.project_statuses where workspace_id = :'ws' order by sort limit 1) from public.projects where id = :'copy'),
  'the copy starts in the first status with no dates or link');
select pg_temp.ok(not exists (select 1 from public.project_edits where project_id = :'copy' and editor_id is not null), 'the copy has no editor');
select pg_temp.ok((select approval_status = 'pending' and deliverables = 'One reel' from public.sponsorships where project_id = :'copy'),
  'the sponsor carries over and must approve again');
select pg_temp.ok((select value = '"Open on the press"'::jsonb from public.project_field_values where project_id = :'copy' and field_id = :'field'),
  'custom column values carry over');
select pg_temp.ok((select count(*) = 2 and count(done_at) = 0 from public.project_checklist where project_id = :'copy'), 'checklist steps carry over unticked');
select pg_temp.ok(not exists (select 1 from public.comments where project_id = :'copy'), 'comments stay with the original');
update public.projects set brief = 'Tailored' where id = :'copy';
select pg_temp.ok((select brief = 'The brief' from public.projects where id = :'src'), 'editing the copy leaves the original alone');

-- An editor cannot create projects, so cannot duplicate one, even their own assignment.
set local role authenticated;
select set_config('request.jwt.claim.sub', :'editor', true);
do $$ begin
  perform public.duplicate_projects(array['93000000-0000-0000-0000-000000000003']::uuid[]);
  raise exception 'FAIL: an editor duplicated a project';
exception when insufficient_privilege then null; end $$;
do $$ begin
  perform public.duplicate_projects('{}'::uuid[]);
  raise exception 'FAIL: an empty selection was accepted';
exception when raise_exception then if sqlerrm like 'FAIL:%' then raise; end if; end $$;
reset role;

-- ---------- First-name mentions ----------
delete from public.notifications where project_id = :'src';
set local role authenticated;
select set_config('request.jwt.claim.sub', :'admin', true);
insert into public.comments(project_id, author_id, body, internal) values
  (:'src', :'admin', '@jerald the caption should be challenging', true),
  (:'src', :'admin', 'mail jerald@example.test or @jeraldine', true);
reset role;
-- Now the assigned editor is a Jerald too, so the first name alone is ambiguous.
update public.profiles set full_name = 'Jerald Stone' where id = :'editor';
set local role authenticated;
select set_config('request.jwt.claim.sub', :'admin', true);
insert into public.comments(project_id, author_id, body, internal) values
  (:'src', :'admin', 'ask @Jerald about the cut', true),
  (:'src', :'admin', '@Jerald Stone please recut', true);
reset role;

select pg_temp.ok((select mentions = array[:'manager']::uuid[] from public.comments where project_id = :'src' and body like '@jerald the%'),
  'a lone first name mentions the one person who has it');
select pg_temp.ok((select mentions = '{}' from public.comments where project_id = :'src' and body like 'ask @Jerald%'),
  'a first name two people share mentions nobody');
select pg_temp.ok((select mentions = array[:'editor']::uuid[] from public.comments where project_id = :'src' and body like '@Jerald Stone%'),
  'the full name still picks one of them');
select pg_temp.ok((select mentions = '{}' from public.comments where project_id = :'src' and body like 'mail %'),
  'an email address or a longer word is not a mention');
select pg_temp.ok((select count(*) = 1 from public.notifications where project_id = :'src' and user_id = :'manager' and event = 'mention'),
  'the first-name mention notifies them once');

rollback;
\echo dev-note-followups-db: ok
