-- Master Client Registry rules from the Santos Studios numbering doc:
--   a client code is unique across the workspace, and Workspace Settings > Client codes is where it is set.
-- A channel and the account of the same client (same name, or the channel's owner account) share one code.

-- The other client already holding p_code, or null. p_table/p_id name the row being written.
create or replace function app.client_code_holder(p_ws uuid, p_code text, p_table text, p_id uuid, p_name text, p_owner uuid) returns text
language sql stable security definer set search_path = '' as $$
  select name from (
    select c.name from public.channels c
      where c.workspace_id = p_ws and c.job_prefix = p_code and lower(c.name) <> lower(p_name)
        and not (p_table = 'channels' and c.id = p_id)
        and not (p_table = 'accounts' and c.owner_account_id is not distinct from p_id)
    union all
    select a.name from public.accounts a
      where a.workspace_id = p_ws and a.job_prefix = p_code and lower(a.name) <> lower(p_name)
        and not (p_table = 'accounts' and a.id = p_id)
        and not (p_table = 'channels' and a.id is not distinct from p_owner)
  ) as x limit 1 $$;
revoke all on function app.client_code_holder(uuid, text, text, uuid, text, uuid) from public, anon, authenticated;

-- A blank code takes the same client's existing code, else one made from the name, moved to a free one if taken.
-- A typed code that another client holds is refused. GEN is the shared fallback for names with no letters.
create or replace function app.default_job_prefix() returns trigger
language plpgsql security definer set search_path = '' as $$
declare owner uuid := nullif(to_jsonb(new)->>'owner_account_id', '')::uuid; made text; pick text; holder text; i int;
begin
  new.job_prefix := nullif(upper(btrim(coalesce(new.job_prefix, ''))), '');
  if new.job_prefix is null then
    new.job_prefix := coalesce(
      (select a.job_prefix from public.accounts a where tg_table_name = 'channels' and a.workspace_id = new.workspace_id
         and (a.id = owner or lower(a.name) = lower(new.name)) and a.job_prefix is not null order by (a.id = owner) desc nulls last limit 1),
      (select c.job_prefix from public.channels c where tg_table_name = 'accounts' and c.workspace_id = new.workspace_id
         and (c.owner_account_id = new.id or lower(c.name) = lower(new.name)) and c.job_prefix is not null limit 1));
    if new.job_prefix is not null then return new; end if;
    made := coalesce((select c from (select app.client_code(new.name)) as x(c) where length(c) >= 2), 'GEN');
    pick := made;
    i := 0;
    while pick <> 'GEN' and app.client_code_holder(new.workspace_id, pick, tg_table_name, new.id, new.name, owner) is not null loop
      i := i + 1;
      if i > 26 then pick := 'GEN'; exit; end if;
      pick := left(made, 3) || chr(64 + i);
    end loop;
    new.job_prefix := pick;
    return new;
  end if;
  if new.job_prefix <> 'GEN' and coalesce(current_setting('app.client_code_bulk', true), '') <> '1'
     and (tg_op = 'INSERT' or new.job_prefix is distinct from old.job_prefix) then
    perform pg_advisory_xact_lock(hashtextextended(new.workspace_id::text || ':client-code:' || new.job_prefix, 0));
    holder := app.client_code_holder(new.workspace_id, new.job_prefix, tg_table_name, new.id, new.name, owner);
    if holder is not null then
      raise exception 'Client code % is already used by %', new.job_prefix, holder using errcode = '23505';
    end if;
  end if;
  return new;
end $$;
revoke all on function app.default_job_prefix() from public, anon, authenticated;

-- Changes a client's code on every channel and account that carries it, in one step.
-- Runs as the caller, so the channel and account policies decide who may do it. Existing project numbers keep the old code.
create or replace function public.set_client_code(p_ws uuid, p_old text, p_new text) returns int
language plpgsql set search_path = '' as $$
declare old_code text := upper(btrim(coalesce(p_old, ''))); new_code text := upper(btrim(coalesce(p_new, ''))); holder text; n int; m int;
begin
  if new_code !~ '^[A-Z]{3,4}$' then raise exception 'A client code is 3 or 4 letters' using errcode = '22023'; end if;
  if new_code = old_code then return 0; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_ws::text || ':client-code:' || new_code, 0));
  holder := coalesce((select name from public.channels where workspace_id = p_ws and job_prefix = new_code limit 1),
                     (select name from public.accounts where workspace_id = p_ws and job_prefix = new_code limit 1));
  if holder is not null then raise exception 'Client code % is already used by %', new_code, holder using errcode = '23505'; end if;
  perform set_config('app.client_code_bulk', '1', true);
  update public.channels set job_prefix = new_code where workspace_id = p_ws and job_prefix = old_code;
  get diagnostics n = row_count;
  update public.accounts set job_prefix = new_code where workspace_id = p_ws and job_prefix = old_code;
  get diagnostics m = row_count;
  perform set_config('app.client_code_bulk', '', true);
  if n + m = 0 then raise exception 'No client you can edit uses the code %', old_code using errcode = '42501'; end if;
  return n + m;
end $$;
revoke all on function public.set_client_code(uuid, text, text) from public, anon;
grant execute on function public.set_client_code(uuid, text, text) to authenticated;
