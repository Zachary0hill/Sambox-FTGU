-- Thumbnail designers in Finance > Videos to pay. The first approval of a video credits its thumbnail designer on the
-- same date and in the same month as its editor. Editor contracts, statements and credit decisions are untouched.
create table public.thumbnail_approval_entries (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces on delete cascade,
  -- Snapshots, like the editor ledger: deleting a project or a profile keeps what is owed.
  project_id uuid not null unique,
  job_code text not null,
  project_title text not null,
  designer_id uuid not null,
  designer_name text,
  content_type_key text,
  approved_at timestamptz not null,
  billing_month date not null check (extract(day from billing_month) = 1),
  timezone text not null,
  payout_id uuid,
  settled_by uuid,
  settled_at timestamptz,
  -- Deleting the payout returns its thumbnails to unpaid.
  foreign key(workspace_id,designer_id,payout_id) references public.payouts(workspace_id,user_id,id) on delete set null (payout_id)
);
create index thumbnail_monthly_approvals on public.thumbnail_approval_entries(workspace_id,billing_month,designer_id);
create index thumbnail_payout on public.thumbnail_approval_entries(payout_id);

-- What a designer earns in one month: an amount per approved thumbnail, a fixed monthly amount, or both.
create table public.designer_monthly_terms (
  workspace_id uuid not null references public.workspaces on delete cascade,
  designer_id uuid not null,
  billing_month date not null check (extract(day from billing_month) = 1),
  retainer_cents integer not null default 0 check (retainer_cents >= 0),
  rate_cents integer not null default 0 check (rate_cents >= 0),
  confirmed_by uuid not null default auth.uid(),
  confirmed_at timestamptz not null default now(),
  primary key (workspace_id,designer_id,billing_month),
  check (retainer_cents + rate_cents > 0)
);

alter table public.thumbnail_approval_entries enable row level security;
alter table public.designer_monthly_terms enable row level security;
revoke all on public.thumbnail_approval_entries,public.designer_monthly_terms from public,anon,authenticated;
grant select on public.thumbnail_approval_entries,public.designer_monthly_terms to authenticated;
create policy finance_read on public.thumbnail_approval_entries for select to authenticated
  using (app.is_admin(workspace_id) and app.mfa_satisfied());
create policy finance_read on public.designer_monthly_terms for select to authenticated
  using (app.is_admin(workspace_id) and app.mfa_satisfied());

-- Credits or re-credits one project. While a thumbnail is unpaid its credit follows the assigned designer, so a wrong
-- assignment can be corrected on the project. Once it is on a payout it never moves.
create function app.credit_thumbnail(p_project uuid) returns void
language sql security definer set search_path='' as $$
  insert into public.thumbnail_approval_entries(workspace_id,project_id,job_code,project_title,designer_id,designer_name,
    content_type_key,approved_at,billing_month,timezone)
  select e.workspace_id,e.project_id,e.job_code,e.project_title,t.designer_id,p.full_name,
    e.content_type_key,e.approved_at,e.billing_month,e.timezone
  from public.editor_approval_entries e
  join public.project_thumbnails t on t.project_id=e.project_id and t.designer_id is not null
  left join public.profiles p on p.id=t.designer_id
  -- Designer pay is tracked here from December 2026. Earlier months were settled outside the dashboard.
  where e.project_id=p_project and e.kind='first' and e.billing_month >= date '2026-12-01'
  on conflict (project_id) do update set designer_id=excluded.designer_id,designer_name=excluded.designer_name
    where thumbnail_approval_entries.payout_id is null and thumbnail_approval_entries.designer_id<>excluded.designer_id;
$$;
revoke all on function app.credit_thumbnail(uuid) from public,anon,authenticated;

create function app.credit_thumbnail_on_approval() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  perform app.credit_thumbnail(new.project_id);
  return new;
end $$;
revoke all on function app.credit_thumbnail_on_approval() from public,anon,authenticated;
create trigger credit_thumbnail after insert on public.editor_approval_entries
  for each row when (new.kind='first') execute function app.credit_thumbnail_on_approval();

-- A designer assigned or changed after approval. The credit keeps the original approval date.
create function app.credit_thumbnail_on_assignment() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.designer_id is not null then
    perform app.credit_thumbnail(new.project_id);
  elsif tg_op='UPDATE' and exists(select 1 from public.profiles where id=old.designer_id) then
    -- Unassigned by hand. A deleted profile also clears the assignment, and that must not erase what is owed.
    delete from public.thumbnail_approval_entries where project_id=new.project_id and payout_id is null;
  end if;
  return new;
end $$;
revoke all on function app.credit_thumbnail_on_assignment() from public,anon,authenticated;
create trigger credit_thumbnail_insert after insert on public.project_thumbnails
  for each row when (new.designer_id is not null) execute function app.credit_thumbnail_on_assignment();
create trigger credit_thumbnail_change after update of designer_id on public.project_thumbnails
  for each row when (old.designer_id is distinct from new.designer_id) execute function app.credit_thumbnail_on_assignment();

create view public.designer_payable_lines with (security_invoker=true) as
select e.id,e.workspace_id,e.project_id,e.job_code,e.project_title,e.content_type_key,e.approved_at,e.timezone,e.billing_month,
  e.designer_id,e.designer_name,
  case when t.designer_id is null then 'Awaiting rate' else 'Counted' end as billing_reason,
  t.rate_cents::bigint as amount_cents,
  -- Null when the project is gone. Shown as a note on the row; it never blocks payment.
  (select coalesce(pt.thumb_status='done',false) from public.project_thumbnails pt where pt.project_id=e.project_id) as thumb_done,
  p.id as payout_id,p.status as payout_status,p.pay_date,
  case when p.status='paid' then 'paid' when p.id is not null then 'on_payout'
       when t.designer_id is null then 'blocked' else 'unpaid' end as pay_state
from public.thumbnail_approval_entries e
left join public.designer_monthly_terms t on t.workspace_id=e.workspace_id and t.designer_id=e.designer_id and t.billing_month=e.billing_month
left join public.payouts p on p.id=e.payout_id;
revoke all on public.designer_payable_lines from public,anon,authenticated;
grant select on public.designer_payable_lines to authenticated;

-- One row per designer month with a rate: what is owed against the payouts recorded for it.
create view public.designer_payable_months with (security_invoker=true) as
select t.workspace_id,t.designer_id,t.billing_month,t.retainer_cents,t.rate_cents,u.units,
  t.retainer_cents::bigint + u.units * t.rate_cents::bigint as owed_cents,
  pp.paid_cents,pp.on_payout_cents,u.settled > 0 as retainer_settled
from public.designer_monthly_terms t
cross join lateral (select count(*) as units,count(e.payout_id) as settled from public.thumbnail_approval_entries e
  where e.workspace_id=t.workspace_id and e.designer_id=t.designer_id and e.billing_month=t.billing_month) u
cross join lateral (
  select coalesce(sum(p.amount_cents) filter (where p.status='paid'),0)::bigint as paid_cents,
    coalesce(sum(p.amount_cents) filter (where p.status<>'paid'),0)::bigint as on_payout_cents
  from public.payouts p where p.workspace_id=t.workspace_id and p.id in (
    select e.payout_id from public.thumbnail_approval_entries e
      where e.workspace_id=t.workspace_id and e.designer_id=t.designer_id and e.billing_month=t.billing_month)
) pp;
revoke all on public.designer_payable_months from public,anon,authenticated;
grant select on public.designer_payable_months to authenticated;

-- Sets a month's rate. It can be corrected until the first payout of that month is recorded.
create function public.set_designer_rate(p_workspace uuid,p_designer uuid,p_month date,p_rate_cents integer,p_retainer_cents integer)
returns void language plpgsql security definer set search_path='' as $$
begin
  perform app.require_verified_session();
  if auth.uid() is null or not coalesce(app.is_admin(p_workspace),false) then raise exception 'Finance access required' using errcode='42501'; end if;
  if coalesce(p_rate_cents,-1)<0 or coalesce(p_retainer_cents,-1)<0 or p_rate_cents::bigint+p_retainer_cents=0 then
    raise exception 'Enter an amount per thumbnail, a monthly amount, or both'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_workspace::text||p_designer::text||p_month::text,3));
  if not exists(select 1 from public.workspace_members where workspace_id=p_workspace and user_id=p_designer and role='designer')
    and not exists(select 1 from public.thumbnail_approval_entries where workspace_id=p_workspace and designer_id=p_designer and billing_month=p_month)
    then raise exception 'Choose a designer in this workspace'; end if;
  if exists(select 1 from public.thumbnail_approval_entries where workspace_id=p_workspace and designer_id=p_designer
    and billing_month=p_month and payout_id is not null)
    then raise exception 'This month already has a payout. Delete the payout before changing the rate.'; end if;
  insert into public.designer_monthly_terms(workspace_id,designer_id,billing_month,rate_cents,retainer_cents)
    values(p_workspace,p_designer,p_month,p_rate_cents,p_retainer_cents)
    on conflict(workspace_id,designer_id,billing_month) do update set rate_cents=excluded.rate_cents,
      retainer_cents=excluded.retainer_cents,confirmed_by=auth.uid(),confirmed_at=now();
end $$;
revoke all on function public.set_designer_rate(uuid,uuid,date,integer,integer) from public,anon;
grant execute on function public.set_designer_rate(uuid,uuid,date,integer,integer) to authenticated;

-- Records one payout for the chosen unpaid thumbnails of one designer and month. The first payout of a month also
-- carries the monthly amount. No money moves: this is the same record Contractor payouts keeps.
create function public.settle_designer_payables(p_workspace uuid,p_designer uuid,p_month date,p_entries uuid[],
  p_expected_cents bigint,p_status text,p_pay_date date)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  wanted uuid[];
  t public.designer_monthly_terms%rowtype;
  done_count integer;
  done_payout uuid;
  line_count integer;
  items jsonb;
  retainer bigint := 0;
  total bigint;
  made uuid;
begin
  perform app.require_verified_session();
  if auth.uid() is null or not coalesce(app.is_admin(p_workspace),false) then raise exception 'Finance access required' using errcode='42501'; end if;
  select array_agg(distinct x) into wanted from unnest(p_entries) x where x is not null;
  if wanted is null then raise exception 'Choose at least one thumbnail to pay'; end if;
  if p_status is null or p_status not in ('scheduled','paid') then raise exception 'Record the payout as scheduled or paid'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_workspace::text||p_designer::text||p_month::text,3));
  -- Hold the chosen rows so a designer change cannot move a credit while it is being paid.
  perform 1 from public.thumbnail_approval_entries where id=any(wanted) order by id for update;

  -- A retry of a request that already succeeded returns the payout it created.
  select count(*),min(payout_id::text)::uuid into done_count,done_payout
    from public.thumbnail_approval_entries where id=any(wanted) and payout_id is not null;
  if done_count=cardinality(wanted)
    and not exists(select 1 from public.thumbnail_approval_entries e where (e.id=any(wanted) or e.payout_id=done_payout)
      and (e.id<>all(wanted) or e.payout_id<>done_payout or e.settled_by<>auth.uid() or e.workspace_id<>p_workspace
        or e.designer_id<>p_designer or e.billing_month<>p_month))
    then return done_payout; end if;
  if done_count>0 then raise exception 'Some of these thumbnails are already on a payout. Refresh before paying.'; end if;

  select * into t from public.designer_monthly_terms where workspace_id=p_workspace and designer_id=p_designer and billing_month=p_month;
  if not found then raise exception 'Set this designer''s rate for the month first'; end if;
  select count(*),jsonb_agg(jsonb_build_object('entry_id',id,'job_code',job_code,'title',project_title,'amount_cents',t.rate_cents)
      order by approved_at,id) into line_count,items
    from public.thumbnail_approval_entries
    where workspace_id=p_workspace and designer_id=p_designer and billing_month=p_month and id=any(wanted);
  if line_count<>cardinality(wanted) then raise exception 'These thumbnails changed. Refresh before paying.'; end if;
  if not exists(select 1 from public.thumbnail_approval_entries where workspace_id=p_workspace and designer_id=p_designer
    and billing_month=p_month and payout_id is not null) then retainer:=t.retainer_cents; end if;
  total := retainer + line_count * t.rate_cents::bigint;
  if total is distinct from p_expected_cents then raise exception 'The amount changed. Refresh before paying.'; end if;

  insert into public.payouts(workspace_id,user_id,role,description,amount_cents,status,pay_date,line_items)
    values(p_workspace,p_designer,'designer',
      to_char(p_month,'FMMonth YYYY')||' · '||line_count||case when line_count=1 then ' thumbnail' else ' thumbnails' end,
      total,p_status::public.payout_status,p_pay_date,
      case when retainer>0 then jsonb_build_array(jsonb_build_object('kind','retainer','amount_cents',retainer)) else '[]'::jsonb end || items)
    returning id into made;
  update public.thumbnail_approval_entries set payout_id=made,settled_by=auth.uid(),settled_at=now() where id=any(wanted);
  return made;
end $$;
revoke all on function public.settle_designer_payables(uuid,uuid,date,uuid[],bigint,text,date) from public,anon;
grant execute on function public.settle_designer_payables(uuid,uuid,date,uuid[],bigint,text,date) to authenticated;

-- December so far: existing approval dates and each project's current designer. Nothing is priced or paid here.
select app.credit_thumbnail(e.project_id) from public.editor_approval_entries e
  where e.kind='first' and e.billing_month >= date '2026-12-01';
