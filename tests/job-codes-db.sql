\set ON_ERROR_STOP on
-- Run against a disposable database built by tests/completion-bootstrap.py.
begin;
create function pg_temp.ok(value boolean, message text) returns void
language plpgsql as $$ begin if not coalesce(value, false) then raise exception 'FAIL: %', message; end if; end $$;

\set ws '20000000-0000-0000-0000-000000000001'
\set admin '10000000-0000-0000-0000-000000000001'
\set channel '92000000-0000-0000-0000-000000000001'
\set brand '92000000-0000-0000-0000-000000000002'
\set sponsor '92000000-0000-0000-0000-000000000003'
\set sponsor_brand '92000000-0000-0000-0000-000000000004'
\set renamed '92000000-0000-0000-0000-000000000005'

-- The Master Client Registry, then codes from the name.
select pg_temp.ok(app.client_code(name) = code, 'codes ' || name || ' as ' || code || ', got ' || app.client_code(name))
  from (values ('JohnXSantos','JXS'), ('Promocut','PCUT'), ('Completeful','CMPL'), ('POD HUT','PODH'), ('Genresports','GNRS'),
    ('StreetCrafter','SCRF'), ('From The Ground Up','FTGU'), ('Completeful Brand','CBRN'), ('HTSLEGOODS','HTSL'), ('ZZMEDIA','ZZMD'),
    ('The Print Lab','PLB'), ('Acme','ACME'), ('Aeiou','AEIO'), ('  ',''), ('Über Café 9','BERC')) as t(name, code);
select pg_temp.ok(app.client_code(null) = '', 'a missing name has no code');

-- The same types tests/job-code.test.cjs checks against typeLetter.
select pg_temp.ok(app.job_type_letter(k, l) = x, 'types ' || coalesce(l, 'nothing') || ' as ' || x || ', got ' || app.job_type_letter(k, l))
  from (values ('shortform','Shortform','S'), ('youtube_video','YouTube Video','Y'), ('youtube_live','YouTube Live','Y'),
    ('ad_promo','Ad / Promo','A'), ('youtube_shorts','YouTube Shorts','S'), ('blog','Blog Post','B'), ('upload','Upload','U'),
    (null,null,'X')) as t(k, l, x);

select to_char(statement_timestamp() at time zone coalesce((select timezone from public.workspace_settings where workspace_id = :'ws'), 'America/Chicago'), 'YYMM') as m \gset

insert into public.channels(id, workspace_id, name) values (:'channel', :'ws', 'POD HUT'), (:'renamed', :'ws', 'Promocut');
insert into public.accounts(id, workspace_id, name, type) values (:'sponsor', :'ws', 'Completeful', 'sponsor');
select pg_temp.ok((select job_prefix from public.channels where id = :'channel') = 'PODH', 'a new channel gets its registry code');
select pg_temp.ok((select job_prefix from public.accounts where id = :'sponsor') = 'CMPL', 'a new account gets its registry code');
update public.channels set name = 'Promocut Studio' where id = :'renamed';
select pg_temp.ok((select job_prefix from public.channels where id = :'renamed') = 'PCUT', 'a rebrand keeps the code');
update public.channels set job_prefix = ' pcx ' where id = :'renamed';
select pg_temp.ok((select job_prefix from public.channels where id = :'renamed') = 'PCX', 'a typed code is trimmed and uppercased');
do $$ begin
  update public.channels set job_prefix = 'TOOLONG' where id = '92000000-0000-0000-0000-000000000005';
  raise exception 'FAIL: a five-letter code was accepted';
exception when check_violation then null;
end $$;

-- Registry rule 2: a code belongs to one client. A made-up code moves to a free one, a typed duplicate is refused,
-- and the account of the same client shares its channel's code.
insert into public.channels(id, workspace_id, name) values ('92000000-0000-0000-0000-000000000006', :'ws', 'Pod Hutch');
select pg_temp.ok((select job_prefix from public.channels where id = '92000000-0000-0000-0000-000000000006') = 'PODA', 'a made-up code that is taken moves to a free one');
do $$ begin
  update public.channels set job_prefix = 'PODH' where id = '92000000-0000-0000-0000-000000000005';
  raise exception 'FAIL: a duplicate client code was accepted';
exception when unique_violation then null;
end $$;
insert into public.accounts(id, workspace_id, name, type) values ('92000000-0000-0000-0000-000000000007', :'ws', 'pod hut', 'client');
select pg_temp.ok((select job_prefix from public.accounts where id = '92000000-0000-0000-0000-000000000007') = 'PODH', 'the same client''s account shares the channel code');

insert into public.brand_kits(id, workspace_id, name, kind, channel_id, account_id) values
  (:'brand', :'ws', 'POD HUT', 'channel', :'channel', null),
  (:'sponsor_brand', :'ws', 'Completeful', 'sponsor', null, :'sponsor');
insert into public.ideas(id, workspace_id, brand_id, title, author_id, stage, body, format) values
  ('92000000-0000-0000-0000-000000000011', :'ws', :'brand', 'Long one', :'admin', 'ready', array['x'], 'long_form'),
  ('92000000-0000-0000-0000-000000000012', :'ws', :'brand', 'Long two', :'admin', 'ready', array['x'], 'long_form'),
  ('92000000-0000-0000-0000-000000000013', :'ws', :'brand', 'Reel one', :'admin', 'ready', array['x'], 'reel'),
  ('92000000-0000-0000-0000-000000000014', :'ws', :'sponsor_brand', 'Sponsor reel', :'admin', 'ready', array['x'], 'reel');
-- A number typed by hand in the same series is counted, whatever its case or padding. Old-style numbers are not.
insert into public.projects(workspace_id, job_code, title, status_id)
  select :'ws', code, 'Typed by hand', (select id from public.project_statuses where workspace_id = :'ws' limit 1)
    from (values ('podh-y' || :'m' || '-4'), ('POD-LF9'), ('PODH-S' || :'m' || '-07')) as t(code);
-- Deleting a project retires its number.
delete from public.projects where workspace_id = :'ws' and job_code = 'PODH-S' || :'m' || '-07';
select pg_temp.ok((select last_seq from public.job_number_series where workspace_id = :'ws' and prefix = 'PODH-S' || :'m' || '-') = 7, 'the series remembers the deleted number');

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","aal":"aal1"}';
select set_config('request.jwt.claim.sub', :'admin', true);
select pg_temp.ok((public.approve_idea_project('92000000-0000-0000-0000-000000000011')->>'job') = ('PODH-Y' || :'m' || '-05'), 'long form continues the channel series');
select pg_temp.ok((public.approve_idea_project('92000000-0000-0000-0000-000000000012')->>'job') = ('PODH-Y' || :'m' || '-06'), 'the next approval takes the next number');
select pg_temp.ok((public.approve_idea_project('92000000-0000-0000-0000-000000000013')->>'job') = ('PODH-S' || :'m' || '-08'), 'shorts count on their own and skip the retired number');
select pg_temp.ok((public.approve_idea_project('92000000-0000-0000-0000-000000000014')->>'job') = ('CMPL-S' || :'m' || '-01'), 'a sponsor brand without a channel uses the sponsor code');
select pg_temp.ok((public.approve_idea_project('92000000-0000-0000-0000-000000000011')->>'job') = ('PODH-Y' || :'m' || '-05'), 'a retry keeps the number');
select pg_temp.ok((select last_seq from public.job_number_series where workspace_id = :'ws' and prefix = 'PODH-Y' || :'m' || '-') = 6, 'members read the series');
select pg_temp.ok(not has_function_privilege('authenticated', 'app.next_job_code(uuid,text,text,text)', 'execute'), 'the generator is not callable from the API');
select pg_temp.ok(not exists(select 1 from pg_policies where tablename = 'job_number_series' and cmd <> 'SELECT'), 'only the trigger writes the series');

-- Workspace Settings > Client codes changes a code on every channel and account that carries it.
select pg_temp.ok(public.set_client_code(:'ws', 'podh', ' phut ') = 2, 'a code change reaches the channel and its account');
select pg_temp.ok((select job_prefix from public.accounts where id = '92000000-0000-0000-0000-000000000007') = 'PHUT', 'the account follows');
select pg_temp.ok((public.approve_idea_project('92000000-0000-0000-0000-000000000011')->>'job') = ('PODH-Y' || :'m' || '-05'), 'existing numbers keep the old code');
do $$ begin
  perform public.set_client_code('20000000-0000-0000-0000-000000000001', 'PHUT', 'CMPL');
  raise exception 'FAIL: a code another client holds was accepted';
exception when unique_violation then null;
end $$;
do $$ begin
  perform public.set_client_code('20000000-0000-0000-0000-000000000001', 'PHUT', 'P1');
  raise exception 'FAIL: a malformed code was accepted';
exception when invalid_parameter_value then null;
end $$;
do $$ begin
  perform public.set_client_code('20000000-0000-0000-0000-000000000001', 'NOPE', 'ZZZZ');
  raise exception 'FAIL: changing a code nobody has was accepted';
exception when insufficient_privilege then null;
end $$;
select pg_temp.ok(not has_function_privilege('anon', 'public.set_client_code(uuid,text,text)', 'execute'), 'signed-out callers cannot change codes');
rollback;
