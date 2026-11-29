-- Project numbers follow the Santos Studios numbering doc: [CLIENT]-[TYPE][YYMM]-[SEQ], e.g. JXS-S2611-01.
--   CLIENT  the client code stored on the channel (else the sponsor account): JXS, PCUT, CMPL, PODH ...
--   TYPE    S short-form, Y YouTube long-form, A ad/promo, from the content type
--   YYMM    the month the number is made, in the workspace timezone
--   SEQ     two digits or more, counted per client + type + month; a deleted project's number is never reused
-- lib/studio/job-code.js mirrors app.job_type_letter and the number layout for the New project dialog. Change both together.
-- Numbers made before this migration (CMP-RLS1, POD-LF3, ...) keep their old form.

-- ---------- Client codes ----------
-- The Master Client Registry first, then a code from the name:
-- 'Completeful' -> CMPL, 'POD HUT' -> PODH, 'JohnXSantos' -> JXS, 'StreetCrafter' -> SCRF, 'From The Ground Up' -> FTGU.
create or replace function app.client_code(p_name text) returns text
language plpgsql immutable set search_path = '' as $$
declare words text[]; w text; code text;
begin
  code := case upper(regexp_replace(coalesce(p_name, ''), '[^A-Za-z0-9]', '', 'g'))
    when 'JOHNXSANTOS' then 'JXS' when 'SANTOSSTUDIOS' then 'JXS' when 'PROMOCUT' then 'PCUT' when 'COMPLETEFUL' then 'CMPL' when 'PODHUT' then 'PODH'
    when 'GENRESPORTS' then 'GNRS' when 'STREETCRAFTER' then 'SCRF' when 'FROMTHEGROUNDUP' then 'FTGU' end;
  if code is not null then return code; end if;
  words := regexp_split_to_array(upper(btrim(regexp_replace(
    regexp_replace(regexp_replace(coalesce(p_name, ''), '([a-z0-9])([A-Z])', '\1 \2', 'g'), '([A-Z])([A-Z][a-z])', '\1 \2', 'g'),
    '[^A-Za-z]+', ' ', 'g'))), ' ');
  if words[1] = '' then return ''; end if;
  if cardinality(words) > 1 and words[1] = 'THE' then words := words[2:]; end if;
  w := words[1];
  if cardinality(words) >= 3 then
    code := (select string_agg(left(x, 1), '' order by n) from unnest(words[1:4]) with ordinality as t(x, n));
  elsif cardinality(words) = 2 then
    -- A short first word is the name people say (POD HUT -> PODH); otherwise its initial and the second word's consonants.
    code := case when length(w) between 2 and 3 then w || left(words[2], 4 - length(w))
      else left(w, 1) || left(regexp_replace(words[2], '[AEIOU]', '', 'g'), 3) end;
  elsif length(w) <= 4 then
    code := w;
  else
    code := left(w, 1) || left(regexp_replace(substr(w, 2), '[AEIOU]', '', 'g'), 3);
  end if;
  return case when length(code) < 3 then left(array_to_string(words, ''), 4) else code end;
end $$;

-- A code is set once, when the channel or account is made. Renaming the client keeps it (registry rule 3).
create or replace function app.default_job_prefix() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.job_prefix := nullif(upper(btrim(coalesce(new.job_prefix, ''))), '');
  if new.job_prefix is null then
    new.job_prefix := coalesce((select c from (select app.client_code(new.name)) as x(c) where length(c) >= 2), 'GEN');
  end if;
  return new;
end $$;

alter table public.channels add column if not exists job_prefix text;
alter table public.accounts add column if not exists job_prefix text;
create trigger default_job_prefix before insert or update of job_prefix on public.channels
  for each row execute function app.default_job_prefix();
create trigger default_job_prefix before insert or update of job_prefix on public.accounts
  for each row execute function app.default_job_prefix();
update public.channels set job_prefix = null where job_prefix is null;
update public.accounts set job_prefix = null where job_prefix is null;
alter table public.channels alter column job_prefix set not null,
  add constraint channels_job_prefix_format check (job_prefix ~ '^[A-Z]{2,4}$');
alter table public.accounts alter column job_prefix set not null,
  add constraint accounts_job_prefix_format check (job_prefix ~ '^[A-Z]{2,4}$');

-- The code for the client a project is for: its channel, else its sponsor account, else a code from the name.
create or replace function app.client_code_for(p_ws uuid, p_name text) returns text
language sql stable set search_path = '' as $$
  select coalesce(
    (select job_prefix from public.channels where workspace_id = p_ws and name = p_name),
    (select job_prefix from public.accounts where workspace_id = p_ws and name = p_name),
    (select c from (select app.client_code(p_name)) as x(c) where length(c) >= 2),
    'GEN') $$;

-- ---------- Type letter ----------
-- S short-form, A ad/promo, Y YouTube long-form; any other type uses its first letter.
create or replace function app.job_type_letter(p_key text, p_label text) returns text
language sql immutable set search_path = '' as $$
  select case
    when t ~ '(short|reel|clip|tiktok)' then 'S'
    when t ~ '(^|[^a-z])(ad|ads|advert|advertisement|promo|promotion|commercial)([^a-z]|$)' then 'A'
    when t ~ '(youtube|long|live|video|podcast|episode)' then 'Y'
    when t ~ '[a-z]' then upper(substring(t from '[a-z]'))
    else 'X' end
  from (select lower(coalesce(p_key, '') || ' ' || coalesce(p_label, ''))) as s(t) $$;

-- ---------- Retired numbers ----------
-- The highest SEQ ever used per series, so deleting a project never frees its number for reuse.
create table if not exists public.job_number_series (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  prefix text not null,
  last_seq int not null,
  primary key (workspace_id, prefix)
);
alter table public.job_number_series enable row level security;
create policy jns_select on public.job_number_series for select to authenticated using ((select app.is_internal(workspace_id)));

create or replace function app.track_job_number() returns trigger
language plpgsql security definer set search_path = '' as $$
declare m text[];
begin
  m := regexp_match(upper(new.job_code), '^([A-Z]{1,4}-[A-Z][0-9]{4}-)([0-9]{1,6})$');
  if m is not null then
    insert into public.job_number_series(workspace_id, prefix, last_seq) values (new.workspace_id, m[1], m[2]::int)
      on conflict (workspace_id, prefix) do update set last_seq = greatest(public.job_number_series.last_seq, excluded.last_seq);
  end if;
  return null;
end $$;
revoke all on function app.track_job_number() from public, anon, authenticated;
create trigger track_job_number after insert or update of job_code on public.projects
  for each row execute function app.track_job_number();

-- ---------- Generator ----------
-- Same signature as before, so approve_idea_project and the idea handoff keep calling it with the owner's name.
-- The lock holds until the caller's insert commits.
create or replace function app.next_job_code(p_ws uuid, p_name text, p_type_key text, p_type_label text) returns text
language plpgsql set search_path = '' as $$
declare base text; zone text; n int;
begin
  zone := coalesce((select timezone from public.workspace_settings where workspace_id = p_ws), 'America/Chicago');
  base := app.client_code_for(p_ws, p_name) || '-' || app.job_type_letter(p_type_key, p_type_label)
    || to_char(statement_timestamp() at time zone zone, 'YYMM') || '-';
  perform pg_advisory_xact_lock(hashtextextended(p_ws::text || ':' || base, 0));
  n := greatest(
    coalesce((select last_seq from public.job_number_series where workspace_id = p_ws and prefix = base), 0),
    coalesce((select max(substr(job_code, length(base) + 1)::int) from public.projects
      where workspace_id = p_ws and upper(job_code) ~ ('^' || base || '[0-9]{1,6}$')), 0)) + 1;
  return base || lpad(n::text, greatest(2, length(n::text)), '0');
end $$;
revoke execute on function app.next_job_code(uuid, text, text, text) from public, anon, authenticated;

drop function if exists app.job_abbrev(text);
