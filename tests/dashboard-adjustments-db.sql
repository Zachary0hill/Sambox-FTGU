\set ON_ERROR_STOP on
begin;
\set ws '20000000-0000-0000-0000-000000000001'
\set admin '10000000-0000-0000-0000-000000000001'
\set editor '10000000-0000-0000-0000-000000000002'
\set manager '10000000-0000-0000-0000-000000000003'
create function pg_temp.ok(p boolean, msg text) returns void language plpgsql as $$begin if p is not true then raise exception 'Failed: %',msg; end if;end$$;
select id as status from project_statuses where workspace_id=:'ws' order by sort limit 1 \gset
insert into accounts(workspace_id,name,type) values(:'ws','QA sponsor','sponsor') returning id as sponsor \gset
insert into templates(workspace_id,name,steps,default_editor_id) values(:'ws','Board QA','["Check audio","Export"]',:'editor') returning id as template \gset
create function pg_temp.block_sponsor() returns trigger language plpgsql as $$begin raise exception 'QA child failure'; end$$;
create trigger qa_fail before insert on sponsorships for each row execute function pg_temp.block_sponsor();
set local role authenticated;
select set_config('request.jwt.claim.sub',:'admin',true);
select format('select public.create_board_project(%L,%L,%L,%L,null,null,%L,current_date,null,%L,%L)',:'ws','fixture-request','AUDIT-1','Board fixture',:'status',:'template',:'sponsor') as create_sql \gset
create function pg_temp.expected_child_failure(q text) returns boolean language plpgsql as $$begin execute q; return false; exception when others then if sqlerrm <> 'QA child failure' then raise; end if; return true; end$$;
select pg_temp.ok(pg_temp.expected_child_failure(:'create_sql'),'child failure reached');
select pg_temp.ok(not exists(select from projects where job_code='AUDIT-1'),'transaction rolled back');
reset role;
drop trigger qa_fail on sponsorships;
set local role authenticated;
:create_sql \gset
:create_sql ;
select pg_temp.ok(count(*)=1,'one project') from projects where id=:'create_board_project';
select pg_temp.ok(count(*)=2,'one copy of each checklist item') from project_checklist where project_id=:'create_board_project';
select pg_temp.ok(count(*)=1,'one editor assignment') from project_edits where project_id=:'create_board_project' and editor_id=:'editor';
select pg_temp.ok(count(*)=1,'sponsor persisted') from sponsorships where project_id=:'create_board_project';
select pg_temp.ok(count(*)=1,'one creation receipt') from activity_log where project_id=:'create_board_project' and action='created the project';

reset role;
select set_config('request.jwt.claim.sub','',true);
insert into integrations(workspace_id,provider,name,status) values(:'ws','buffer','Buffer','connected') on conflict(workspace_id,provider) do update set status='connected';
set local role authenticated;
select set_config('request.jwt.claim.sub',:'manager',true);
select pg_temp.ok(count(*)=1,'manager sees reporting status') from reporting_connections(:'ws') where provider='buffer' and status='connected';
select pg_temp.ok(count(*)=0,'manager cannot read credentials') from integrations;
select pg_temp.ok(count(*)=0,'foreign workspace') from reporting_connections(gen_random_uuid());
select set_config('request.jwt.claim.sub',:'editor',true);
select pg_temp.ok(count(*)=0,'reporting summary restricted') from reporting_connections(:'ws');

reset role;
insert into brand_kits(workspace_id,kind,name) values(:'ws','sponsor','File QA') returning id as kit \gset
select :'ws'||'/'||:'kit'||'/file/'||gen_random_uuid()||'/a.png' as path_a,
       :'ws'||'/'||:'kit'||'/file/'||gen_random_uuid()||'/b.png' as path_b,
       :'ws'||'/'||:'kit'||'/file/'||gen_random_uuid()||'/interrupted.png' as orphan \gset
insert into storage.objects(bucket_id,name) values('brand-assets',:'path_a'),('brand-assets',:'path_b'),('brand-assets',:'orphan');
set local role authenticated;
select set_config('request.jwt.claim.sub',:'admin',true);
select change_brand_asset(:'kit',:'path_a',jsonb_build_object('path',:'path_a','kind','file'));
select change_brand_asset(:'kit',:'path_b',jsonb_build_object('path',:'path_b','kind','file'));
select change_brand_asset(:'kit',:'path_a',jsonb_build_object('path',:'path_a','kind','file'));
select pg_temp.ok(jsonb_array_length(assets)=2,'both tabs retained, retry deduplicated') from brand_kits where id=:'kit';
select change_brand_asset(:'kit',:'path_a',null);
select pg_temp.ok(jsonb_array_length(assets)=1 and assets->0->>'path'=:'path_b','remove retains other tab upload') from brand_kits where id=:'kit';
reset role;
update app.brand_uploads set expires_at=now()-interval '1 minute' where path=:'orphan';
select queue_expired_brand_uploads(:'ws');
select pg_temp.ok(count(*)=2,'expired and explicitly removed files queued') from storage_cleanup where path in (:'orphan',:'path_a');
select pg_temp.ok(not exists(select from storage_cleanup where path=:'path_b'),'retained file never queued');

insert into invoices(workspace_id,account_id,number,amount_cents) values(:'ws',:'sponsor','QA-333',11111) returning id as inv, updated_at as ver \gset
select reserve_invoice_delivery(:'ws',:'inv','',false,'{"to":"qa@example.test"}',:'admin',:'ver') as intent \gset
select pg_temp.ok(reserve_invoice_delivery(:'ws',:'inv','',false,'{"to":"different@example.test"}',:'admin',:'ver')=:'intent'::jsonb,'retry uses same provider key and original payload');
update invoices set status='paid' where id=:'inv';
select finish_invoice_delivery(:'ws',:'inv',(:'intent'::jsonb->>'id')::uuid,'provider-1',null);
select finish_invoice_delivery(:'ws',:'inv',(:'intent'::jsonb->>'id')::uuid,'provider-1',null);
select pg_temp.ok(status='paid' and delivery_id='provider-1' and sent_at is not null,'concurrent payment preserved') from invoices where id=:'inv';
select pg_temp.ok(count(*)=1,'receipt logged once') from activity_log where target_id=:'inv' and target_type='invoice';

insert into automations(workspace_id,name) values(:'ws','QA approval') returning id as flow \gset
insert into automation_runs(workspace_id,automation_id,status,output) values(:'ws',:'flow','retry','{"waiting":true,"approval":{"stepId":"a","askedAt":"first"}}') returning id as run, output as first \gset
select pg_temp.ok(commit_automation_decision(:'ws',:'run','a','first',:'first','{}'),'first decision');
select pg_temp.ok(not commit_automation_decision(:'ws',:'run','a','first',:'first','{}'),'second reviewer rejected');
update automation_runs set status='retry',output='{"waiting":true,"approval":{"stepId":"b","askedAt":"second","expiresAt":"2001-01-01T00:00:00Z"}}' where id=:'run' returning output as second \gset
select pg_temp.ok(not commit_automation_decision(:'ws',:'run','a','first',:'first','{}'),'stale approval cannot decide next step');
select pg_temp.ok(not commit_automation_decision(:'ws',:'run','b','second',:'second','{}'),'expired step rejected');
-- A stale layout aborts the whole role change, including earlier grants.
insert into role_permissions(workspace_id,role,resource,action,allowed) values(:'ws','editor','ideas','edit',false) on conflict do nothing;
set local role authenticated;
select set_config('request.jwt.claim.sub',:'admin',true);
select jsonb_build_object('role','editor','kind','grant','resource','ideas','action','edit',
  'before',allowed,'after',not allowed) as grant_change from role_permissions where workspace_id=:'ws' and role='editor' and resource='ideas' and action='edit' \gset
select jsonb_build_object('role','editor','kind','columns','before','["old-tab"]'::jsonb,'after','["title"]'::jsonb) as stale_layout \gset
create function pg_temp.role_conflict(w uuid, changes jsonb) returns boolean language plpgsql as $$begin
  perform save_role_changes(w, changes); return false;
exception when others then if sqlerrm not like 'Board layout changed%' then raise; end if; return true; end$$;
select pg_temp.ok(pg_temp.role_conflict(:'ws', jsonb_build_array(:'grant_change'::jsonb,:'stale_layout'::jsonb)),'stale layout rejected');
select pg_temp.ok(allowed=(:'grant_change'::jsonb->>'before')::boolean,'grant rolled back') from role_permissions where workspace_id=:'ws' and role='editor' and resource='ideas' and action='edit';
select save_role_changes(:'ws', jsonb_build_array(:'grant_change'::jsonb));
select pg_temp.ok(allowed=(:'grant_change'::jsonb->>'after')::boolean,'requested grant changed') from role_permissions where workspace_id=:'ws' and role='editor' and resource='ideas' and action='edit';

reset role;
insert into activity_log(workspace_id,category,action,created_at)
  select :'ws','admin','qa-tied '||n,'2026-01-01' from generate_series(1,405) n;
set local role authenticated;
select search_workspace_activity(:'ws','qa-tied','all') as page1 \gset
select pg_temp.ok(jsonb_array_length(:'page1'::jsonb->'rows')=400 and (:'page1'::jsonb->>'more')::boolean,'full search finds older entries');
select search_workspace_activity(:'ws','qa-tied','all',(:'page1'::jsonb#>>'{rows,399,created_at}')::timestamptz,(:'page1'::jsonb#>>'{rows,399,id}')::uuid) as page2 \gset
select pg_temp.ok(jsonb_array_length(:'page2'::jsonb->'rows')=5 and not (:'page2'::jsonb->>'more')::boolean,'ties preserved across pages');
select pg_temp.ok(count(distinct item->>'id')=405,'no repeats across pages') from jsonb_array_elements((:'page1'::jsonb->'rows')||(:'page2'::jsonb->'rows')) item;

reset role;
insert into email_outbox(workspace_id,user_id,event,kind,status) values(:'ws',:'editor','approval','edit_review','sending') returning id as email \gset
select pg_temp.ok(notification_delivery_request(:'email','{"to":"me@example.test","subject":"original"}')->>'subject'='original','provider payload reserved');
select pg_temp.ok(notification_delivery_request(:'email','{"to":"me@example.test","subject":"changed"}')->>'subject'='original','retry keeps same message');
update email_outbox set status='failed',attempts=3 where id=:'email';
set local role authenticated;
select review_failed_email(:'ws',:'email',true);
reset role;
select pg_temp.ok(status='queued' and attempts=0,'operator retry queued once') from email_outbox where id=:'email';
update email_outbox set status='failed',delivery_started_at=now()-interval '25 hours' where id=:'email';
set local role authenticated;
create function pg_temp.expired_email(w uuid,e uuid) returns boolean language plpgsql as $$begin
  perform review_failed_email(w,e,true); return false; exception when others then if sqlerrm not like 'This email is outside%' then raise; end if; return true; end$$;
select pg_temp.ok(pg_temp.expired_email(:'ws',:'email'),'older delivery cannot be redriven');
select review_failed_email(:'ws',:'email',false);
reset role;
select pg_temp.ok(status='failed' and acknowledged_by=:'admin','historical failure kept after acknowledgement') from email_outbox where id=:'email';
rollback;
