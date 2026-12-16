-- Finance settles approved videos against a contractor payout. One approval sits on at most one payout.
-- Deleting the payout removes its settlements, which returns those videos to unpaid.
create table public.editor_payable_settlements (
  entry_id uuid primary key references public.editor_approval_entries,
  workspace_id uuid not null references public.workspaces on delete cascade,
  editor_id uuid not null,
  billing_month date not null check (extract(day from billing_month) = 1),
  payout_id uuid not null,
  amount_cents bigint not null check (amount_cents >= 0),
  settled_by uuid not null,
  actor_name text not null,
  settled_at timestamptz not null default now(),
  foreign key(workspace_id,editor_id,payout_id) references public.payouts(workspace_id,user_id,id) on delete cascade
);
create index editor_settlement_month on public.editor_payable_settlements(workspace_id,editor_id,billing_month);
create index editor_settlement_payout on public.editor_payable_settlements(payout_id);
alter table public.editor_payable_settlements enable row level security;
revoke all on public.editor_payable_settlements from public,anon,authenticated;
grant select on public.editor_payable_settlements to authenticated;
create policy finance_settlements_read on public.editor_payable_settlements for select to authenticated
  using (app.is_admin(workspace_id) and app.mfa_satisfied());

-- One row per credited video. Counted videos are numbered in approval order: the first included_units fall inside
-- the retainer (0 cents each) and later ones cost the overage rate. A month-level invoice link covers every
-- video of that editor and month that has no settlement of its own.
create view public.editor_payable_lines with (security_invoker=true) as
select l.id,l.workspace_id,l.project_id,l.job_code,l.project_title,l.content_type_key,l.approved_at,l.timezone,l.billing_month,
  l.statement_editor_id as editor_id,
  case when l.statement_editor_id is not distinct from l.editor_id then l.editor_name end as editor_name,
  l.billing_reason,l.unit_no,
  case when l.unit_no is null then null when l.unit_no > t.included_units then t.overage_cents::bigint else 0 end as amount_cents,
  s.payout_id as settled_payout_id,p.id as payout_id,p.status as payout_status,p.pay_date,
  case when l.unit_no is null then 'blocked' when p.id is null then 'unpaid'
       when p.status='paid' then 'paid' else 'on_payout' end as pay_state
from (
  select b.*,case when b.billing_reason='Counted' then row_number() over (
      partition by b.workspace_id,b.statement_editor_id,b.billing_month,b.billing_reason order by b.approved_at,b.id) end as unit_no
  from public.editor_billing_lines b where b.is_winner
) l
left join public.editor_monthly_terms t on t.workspace_id=l.workspace_id and t.editor_id=l.statement_editor_id and t.billing_month=l.billing_month
left join public.editor_payable_settlements s on s.entry_id=l.id
left join public.editor_reconciliation_links k on k.workspace_id=l.workspace_id and k.editor_id=l.statement_editor_id and k.billing_month=l.billing_month
left join public.payouts p on p.id=coalesce(s.payout_id,k.payout_id);
revoke all on public.editor_payable_lines from public,anon,authenticated;
grant select on public.editor_payable_lines to authenticated;

-- One row per confirmed editor month: what the contract owes against the payouts recorded for it.
create view public.editor_payable_months with (security_invoker=true) as
select t.workspace_id,t.editor_id,t.billing_month,t.included_units,t.retainer_cents,t.overage_cents,t.content_type_key,u.units,
  t.retainer_cents::bigint + greatest(u.units - t.included_units,0) * t.overage_cents::bigint as owed_cents,
  pp.paid_cents,pp.on_payout_cents,
  exists(select 1 from public.editor_payable_settlements s where s.workspace_id=t.workspace_id and s.editor_id=t.editor_id
    and s.billing_month=t.billing_month) as retainer_settled
from public.editor_monthly_terms t
cross join lateral (select count(*) as units from public.editor_billing_lines b where b.workspace_id=t.workspace_id
  and b.statement_editor_id=t.editor_id and b.billing_month=t.billing_month and b.billing_reason='Counted') u
cross join lateral (
  select coalesce(sum(p.amount_cents) filter (where p.status='paid'),0)::bigint as paid_cents,
    coalesce(sum(p.amount_cents) filter (where p.status<>'paid'),0)::bigint as on_payout_cents
  from public.payouts p where p.workspace_id=t.workspace_id and p.id in (
    select s.payout_id from public.editor_payable_settlements s
      where s.workspace_id=t.workspace_id and s.editor_id=t.editor_id and s.billing_month=t.billing_month
    union
    select k.payout_id from public.editor_reconciliation_links k
      where k.workspace_id=t.workspace_id and k.editor_id=t.editor_id and k.billing_month=t.billing_month)
) pp;
revoke all on public.editor_payable_months from public,anon,authenticated;
grant select on public.editor_payable_months to authenticated;

-- Records one payout for the chosen unpaid videos of one editor and month. The first payout of a month also
-- carries the retainer. No money moves: this is the same record Contractor payouts keeps.
create function public.settle_editor_payables(p_workspace uuid,p_editor uuid,p_month date,p_entries uuid[],
  p_expected_cents bigint,p_status text,p_pay_date date)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  wanted uuid[];
  done_count integer;
  done_payouts integer;
  done_payout uuid;
  t public.editor_monthly_terms%rowtype;
  line_count integer;
  line_cents bigint;
  items jsonb;
  retainer bigint := 0;
  made uuid;
begin
  perform app.require_verified_session();
  if auth.uid() is null or not coalesce(app.is_admin(p_workspace),false) then raise exception 'Finance access required' using errcode='42501'; end if;
  select array_agg(distinct x) into wanted from unnest(p_entries) x where x is not null;
  if wanted is null then raise exception 'Choose at least one video to pay'; end if;
  if p_status is null or p_status not in ('scheduled','paid') then raise exception 'Record the payout as scheduled or paid'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_workspace::text||p_editor::text||p_month::text,2));

  -- A retry of a request that already succeeded returns the payout it created.
  select count(*),count(distinct payout_id),min(payout_id::text)::uuid into done_count,done_payouts,done_payout
    from public.editor_payable_settlements where entry_id=any(wanted);
  if done_count=cardinality(wanted) and done_payouts=1
    and not exists(select 1 from public.editor_payable_settlements s where s.payout_id=done_payout
      and (s.entry_id<>all(wanted) or s.settled_by<>auth.uid() or s.workspace_id<>p_workspace or s.editor_id<>p_editor or s.billing_month<>p_month))
    then return done_payout; end if;
  if done_count>0 then raise exception 'Some of these videos are already on a payout. Refresh before paying.'; end if;

  select * into t from public.editor_monthly_terms where workspace_id=p_workspace and editor_id=p_editor and billing_month=p_month;
  if not found then raise exception 'Confirm monthly contract terms first'; end if;
  select count(*),coalesce(sum(amount_cents),0),jsonb_agg(jsonb_build_object('entry_id',id,'job_code',job_code,
      'title',project_title,'amount_cents',amount_cents) order by unit_no)
    into line_count,line_cents,items
    from public.editor_payable_lines
    where workspace_id=p_workspace and editor_id=p_editor and billing_month=p_month and id=any(wanted) and pay_state='unpaid';
  if line_count<>cardinality(wanted) then raise exception 'These videos changed. Refresh before paying.'; end if;
  if not exists(select 1 from public.editor_payable_settlements where workspace_id=p_workspace and editor_id=p_editor and billing_month=p_month)
    then retainer:=t.retainer_cents; end if;
  if line_cents+retainer is distinct from p_expected_cents then raise exception 'The amount changed. Refresh before paying.'; end if;

  insert into public.payouts(workspace_id,user_id,role,description,amount_cents,status,pay_date,line_items)
    values(p_workspace,p_editor,'editor',
      to_char(p_month,'FMMonth YYYY')||' · '||line_count||case when line_count=1 then ' video' else ' videos' end,
      line_cents+retainer,p_status::public.payout_status,p_pay_date,
      case when retainer>0 then jsonb_build_array(jsonb_build_object('kind','retainer','amount_cents',retainer)) else '[]'::jsonb end || items)
    returning id into made;
  insert into public.editor_payable_settlements(entry_id,workspace_id,editor_id,billing_month,payout_id,amount_cents,settled_by,actor_name)
    select (item->>'entry_id')::uuid,p_workspace,p_editor,p_month,made,(item->>'amount_cents')::bigint,auth.uid(),
      coalesce((select nullif(full_name,'') from public.profiles where id=auth.uid()),auth.uid()::text)
    from jsonb_array_elements(items) item;
  return made;
end $$;
revoke all on function public.settle_editor_payables(uuid,uuid,date,uuid[],bigint,text,date) from public,anon;
grant execute on function public.settle_editor_payables(uuid,uuid,date,uuid[],bigint,text,date) to authenticated;
