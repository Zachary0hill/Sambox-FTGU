\set ON_ERROR_STOP on
begin;
\set ws '20000000-0000-0000-0000-000000000001'
\set admin '10000000-0000-0000-0000-000000000001'
\set manager '10000000-0000-0000-0000-000000000003'
create function pg_temp.ok(p boolean, msg text) returns void language plpgsql as $$
begin if p is not true then raise exception 'FAIL: %',msg; end if; end $$;
create function pg_temp.expect_error(q text, msg text) returns void language plpgsql as $$
begin
  begin execute q; exception when others then if position(msg in sqlerrm)=0 then raise; end if; return; end;
  raise exception 'Expected failure: %',msg;
end $$;
insert into projects(workspace_id,title,job_code,status_id)
  select :'ws','Retry fixture','RETRY-QA',id from project_statuses where workspace_id=:'ws' order by sort limit 1
  returning id as src \gset
insert into accounts(workspace_id,name,type) values(:'ws','Existing sponsor fixture','sponsor') returning id as sponsor \gset
select gen_random_uuid() as dup,gen_random_uuid() as ch,gen_random_uuid() as sp \gset
-- A failure after creating the related record must roll back the entire attempt.
create function pg_temp.fail_brand() returns trigger language plpgsql as $$
begin if new.name like 'Fail fixture%' then raise exception 'Simulated kit failure'; end if; return new; end $$;
create trigger fail_brand before insert on public.brand_kits for each row execute function pg_temp.fail_brand();
set local role authenticated;
select set_config('request.jwt.claim.sub',:'admin',true);
select public.duplicate_board_projects(:'ws',:'dup',array[:'src']::uuid[]) as copies \gset
select pg_temp.ok(public.duplicate_board_projects(:'ws',:'dup',array[:'src']::uuid[])=:'copies'::uuid[],'retry returned original copies');
select pg_temp.ok(public.duplicate_board_projects(:'ws',gen_random_uuid(),array[:'src']::uuid[])<>:'copies'::uuid[],'intentional second copy');
select pg_temp.expect_error(format('select public.duplicate_board_projects(%L,%L,%L::uuid[])',:'ws',:'dup',:'copies'),'different inputs');
select pg_temp.expect_error(format('select public.create_board_brand(%L,%L,%L,%L)',:'ws',:'ch','Fail fixture channel','channel'),'Simulated kit failure');
select pg_temp.expect_error(format('select public.create_board_brand(%L,%L,%L,%L,null,true)',:'ws',:'sp','Fail fixture sponsor','sponsor'),'Simulated kit failure');
select pg_temp.ok(not exists(select from channels where name='Fail fixture channel'),'orphan channel');
select pg_temp.ok(not exists(select from accounts where name='Fail fixture sponsor'),'orphan account');
select public.create_board_brand(:'ws',:'ch','Retry fixture channel','channel') as channel_kit \gset
select pg_temp.ok(public.create_board_brand(:'ws',:'ch','Retry fixture channel','channel')=:'channel_kit','brand retry');
select pg_temp.expect_error(format('select public.create_board_brand(%L,%L,%L,%L)',:'ws',:'ch','Other fixture channel','channel'),'different inputs');
select public.create_board_brand(:'ws',:'sp','Retry fixture sponsor','sponsor',null,true) as sponsor_kit \gset
select pg_temp.ok(exists(select from accounts a join brand_kits b on b.account_id=a.id where b.id=:'sponsor_kit' and not a.allow_portal and a.portal_status='off'),'new sponsor portal stays off');
select pg_temp.ok(public.create_board_brand(:'ws',:'sp','Retry fixture sponsor','sponsor',null,true)=:'sponsor_kit','sponsor retry');
select public.create_board_brand(:'ws',gen_random_uuid(),'Linked fixture','sponsor',:'sponsor') as linked \gset
select pg_temp.expect_error(format('select public.create_board_brand(%L,gen_random_uuid(),%L,%L,%L)',:'ws','Second linked fixture','sponsor',:'sponsor'),'already linked');
select public.create_board_brand(:'ws',gen_random_uuid(),'Unlinked fixture','sponsor') as unlinked \gset
select pg_temp.ok(exists(select from brand_kits where id=:'unlinked' and account_id is null and channel_id is null),'unlinked sponsor');
select pg_temp.ok((select count(*)=1 from activity_log where target_id=:'channel_kit' and action='added the brand'),'one audit entry per brand');
select pg_temp.ok((select count(*)=2 from activity_log where project_id=:'src' and action='duplicated 1 project'),'one audit entry per intentional copy');
select set_config('request.jwt.claim.sub',:'manager',true);
reset role;
insert into public.role_permissions(workspace_id,role,resource,action,allowed)
  values(:'ws','manager','brands','create',true),(:'ws','manager','brands','view',true),(:'ws','manager','clients','create',false)
  on conflict(workspace_id,role,resource,action) do update set allowed=excluded.allowed;
set local role authenticated;
select pg_temp.expect_error(format('select public.create_board_brand(%L,gen_random_uuid(),%L,%L)',:'ws','Restricted channel','channel'),'Channel creation is unavailable');
select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000002',true);
select pg_temp.expect_error(format('select public.duplicate_board_projects(%L,%L,array[%L]::uuid[])',:'ws',:'dup',:'src'),'duplication is unavailable');
select pg_temp.expect_error(format('select public.create_board_brand(%L,%L,%L,%L)',:'ws',:'ch','Retry fixture channel','channel'),'Brand creation is unavailable');
rollback;
