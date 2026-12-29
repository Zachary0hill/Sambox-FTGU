\set ON_ERROR_STOP on
-- Project Drive folders (supabase/migrations/20261229000200_project_drive_folders.sql) against the seeded
-- completion-bootstrap database: the claim, the Files & media link, the column guard and duplicating.
begin;
create function pg_temp.ok(value boolean, message text) returns void
language plpgsql as $$ begin if not coalesce(value,false) then raise exception 'FAIL: %',message; end if; end $$;
\set ws '20000000-0000-0000-0000-000000000001'
\set admin '10000000-0000-0000-0000-000000000001'
\set proj '30000000-0000-0000-0000-000000000001'
\set u1 'https://drive.google.com/drive/folders/first'
\set u2 'https://drive.google.com/drive/folders/second'
\set day 'https://drive.google.com/drive/folders/broll'
delete from public.project_field_values where project_id=:'proj' and field_id in (select id from public.custom_fields where type='files');
delete from public.custom_fields where workspace_id=:'ws' and type='files';

-- Without a Files & media column the folder is still claimed.
select pg_temp.ok(folder_id='zero','claims without a files column') from public.claim_project_drive_folder(:'ws',:'proj','zero','https://drive.google.com/drive/folders/zero','Name');
update public.projects set drive_folder_id=null, drive_folder_url=null where id=:'proj';
insert into public.custom_fields(workspace_id,label,type,sort) values(:'ws','Files & media','files',900) returning id as field \gset
insert into public.project_field_values(project_id,field_id,value) values(:'proj',:'field','[{"url":"https://example.com","name":"kept"}]')
  on conflict (project_id,field_id) do update set value=excluded.value;

select pg_temp.ok(folder_id='first' and folder_url=:'u1','the first drop claims the folder') from public.claim_project_drive_folder(:'ws',:'proj','first',:'u1','QA-1 Title');
select pg_temp.ok(folder_id='first' and folder_url=:'u1','a second drop gets the first folder') from public.claim_project_drive_folder(:'ws',:'proj','second',:'u2','QA-1 Title');
select pg_temp.ok(value=jsonb_build_array(jsonb_build_object('url','https://example.com','name','kept'),jsonb_build_object('url',:'u1','name','QA-1 Title')),'the link is added once beside what was there')
  from public.project_field_values where project_id=:'proj' and field_id=:'field';
select pg_temp.ok(folder_id='second','a deleted folder is replaced') from public.claim_project_drive_folder(:'ws',:'proj','second',:'u2','QA-1 Title','first');
select pg_temp.ok(folder_id='second','a late report about the old folder changes nothing') from public.claim_project_drive_folder(:'ws',:'proj','third','https://drive.google.com/drive/folders/third','x','first');
select public.add_project_drive_link(:'proj',:'day','Shared B-roll 2026-12-16'), public.add_project_drive_link(:'proj',:'day','Shared B-roll 2026-12-16');
select pg_temp.ok((select array_agg(x->>'url' order by n) from jsonb_array_elements(value) with ordinality e(x,n))=array['https://example.com',:'u2',:'day'],'the old link is replaced and B-roll is linked once')
  from public.project_field_values where project_id=:'proj' and field_id=:'field';
do $$ begin
  begin perform public.claim_project_drive_folder(gen_random_uuid(),'30000000-0000-0000-0000-000000000001','x','https://drive.google.com/drive/folders/x','x');
    raise exception 'another workspace claimed the project'; exception when no_data_found then null; end;
  begin perform public.add_project_drive_link('30000000-0000-0000-0000-000000000001','https://evil.example/x','x');
    raise exception 'a foreign link was added'; exception when raise_exception then if sqlerrm<>'Not a Google Drive link' then raise; end if; end;
end $$;

select pg_temp.ok(not has_function_privilege('authenticated','public.claim_project_drive_folder(uuid,uuid,text,text,text,text)','execute')
  and not has_function_privilege('anon','public.add_project_drive_link(uuid,text,text,text)','execute')
  and has_function_privilege('service_role','public.claim_project_drive_folder(uuid,uuid,text,text,text,text)','execute'),'only the server claims folders');

set local role authenticated;
set local request.jwt.claims='{"role":"authenticated","aal":"aal1"}';
select set_config('request.jwt.claim.sub',:'admin',true);
do $$ begin
  begin update public.projects set drive_folder_id='mine' where id='30000000-0000-0000-0000-000000000001';
    raise exception 'a member changed the Drive folder'; exception when insufficient_privilege then null; end;
end $$;
update public.projects set title='Renamed' where id=:'proj';
select pg_temp.ok(title='Renamed' and drive_folder_id='second','other edits still save') from public.projects where id=:'proj';
select (public.duplicate_projects(array[:'proj']::uuid[]))[1] as copy \gset
select pg_temp.ok(drive_folder_id is null and drive_folder_url is null,'a copy starts without a folder') from public.projects where id=:'copy';
select pg_temp.ok((select array_agg(x->>'url' order by n) from jsonb_array_elements(value) with ordinality e(x,n))=array['https://example.com',:'day'],'a copy keeps other links but not the original''s folder')
  from public.project_field_values where project_id=:'copy' and field_id=:'field';
rollback;
