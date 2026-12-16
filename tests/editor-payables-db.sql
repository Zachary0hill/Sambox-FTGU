\set ON_ERROR_STOP on
-- Transactional acceptance against the seeded completion-bootstrap database.
begin;
create function pg_temp.ok(value boolean,message text) returns void language plpgsql as $$
begin if not coalesce(value,false) then raise exception 'FAIL: %',message; end if; end $$;
\set ws '20000000-0000-0000-0000-000000000001'
\set editor '10000000-0000-0000-0000-000000000002'
\set other '10000000-0000-0000-0000-000000000004'
\set admin '10000000-0000-0000-0000-000000000001'
\set p1 '30000000-0000-0000-0000-000000000001'
\set p2 '30000000-0000-0000-0000-000000000002'
\set p3 '30000000-0000-0000-0000-000000000003'
select date_trunc('month',now() at time zone 'America/Chicago')::date as month \gset
insert into public.project_edits(project_id) select p.id from public.projects p
  where p.workspace_id=:'ws' and not exists(select 1 from public.project_edits e where e.project_id=p.id);
update public.project_edits set editor_id=:'editor',edit_status=null where project_id in (:'p1',:'p2',:'p3');
update public.project_edits set edit_status='approved' where project_id=:'p1';
update public.project_edits set edit_status='approved' where project_id=:'p2';
update public.project_edits set edit_status='approved' where project_id=:'p3';

set local role authenticated;
set local request.jwt.claims='{"role":"authenticated","aal":"aal1"}';
select set_config('request.jwt.claim.sub',:'admin',true);
select pg_temp.ok(count(*)=3 and bool_and(pay_state='blocked' and amount_cents is null and billing_reason='Awaiting contract terms'),
  'approved videos without contract terms are listed but cannot be priced') from public.editor_payable_lines where billing_month=:'month';
insert into public.editor_monthly_terms(workspace_id,editor_id,billing_month,included_units,retainer_cents,overage_cents,content_type_key)
  values(:'ws',:'editor',:'month',1,10000,1250,'*');
select pg_temp.ok(array_agg(amount_cents order by unit_no)=array[0,1250,1250]::bigint[] and bool_and(pay_state='unpaid'),
  'the first video sits inside the retainer and later ones cost the overage rate') from public.editor_payable_lines where billing_month=:'month';
select pg_temp.ok(units=3 and owed_cents=12500 and paid_cents=0 and on_payout_cents=0 and not retainer_settled,'month owes retainer plus two overage videos')
  from public.editor_payable_months where editor_id=:'editor' and billing_month=:'month';

select array_agg(id order by unit_no) as first_two from public.editor_payable_lines where billing_month=:'month' and unit_no<=2 \gset
select id as third from public.editor_payable_lines where billing_month=:'month' and unit_no=3 \gset
do $$ declare ids uuid[]; begin
  select array_agg(id) into ids from public.editor_payable_lines where unit_no<=2;
  begin perform public.settle_editor_payables('20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002',
      date_trunc('month',now() at time zone 'America/Chicago')::date,ids,1250,'paid',null);
    raise exception 'stale amount accepted'; exception when raise_exception then
    if sqlerrm not like 'The amount changed%' then raise; end if; end;
end $$;
select public.settle_editor_payables(:'ws',:'editor',:'month',:'first_two'::uuid[],11250,'scheduled',null) as payout \gset
select pg_temp.ok(public.settle_editor_payables(:'ws',:'editor',:'month',:'first_two'::uuid[],11250,'scheduled',null)=:'payout','a retried payment returns the same payout');
select pg_temp.ok(count(*)=1 and bool_and(amount_cents=11250 and status='scheduled' and role='editor' and user_id=:'editor'
  and jsonb_array_length(line_items)=3),'one payout carries the retainer and both videos') from public.payouts where workspace_id=:'ws';
select pg_temp.ok(count(*) filter (where pay_state='on_payout')=2 and count(*) filter (where pay_state='unpaid')=1,
  'scheduled videos leave the unpaid list') from public.editor_payable_lines where billing_month=:'month';
select pg_temp.ok(on_payout_cents=11250 and paid_cents=0 and retainer_settled,'a scheduled payout is not yet paid')
  from public.editor_payable_months where editor_id=:'editor' and billing_month=:'month';
do $$ declare ids uuid[]; begin
  select array_agg(id) into ids from public.editor_payable_lines where unit_no>=2;
  begin perform public.settle_editor_payables('20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002',
      date_trunc('month',now() at time zone 'America/Chicago')::date,ids,2500,'paid',null);
    raise exception 'a video was paid twice'; exception when raise_exception then
    if sqlerrm not like 'Some of these videos are already on a payout%' then raise; end if; end;
end $$;
select public.settle_editor_payables(:'ws',:'editor',:'month',array[:'third']::uuid[],1250,'paid',current_date) as second \gset
select pg_temp.ok(amount_cents=1250 and status='paid' and pay_date=current_date,'a later payout carries the video without a second retainer')
  from public.payouts where id=:'second';
update public.payouts set status='paid' where id=:'payout';
select pg_temp.ok(bool_and(pay_state='paid'),'marking the payout paid marks its videos paid') from public.editor_payable_lines where billing_month=:'month';
select pg_temp.ok(owed_cents=12500 and paid_cents=12500 and on_payout_cents=0,'the month balances to zero once both payouts are paid')
  from public.editor_payable_months where editor_id=:'editor' and billing_month=:'month';
delete from public.payouts where id=:'second';
select pg_temp.ok(pay_state='unpaid' and settled_payout_id is null,'deleting a payout returns its videos to unpaid')
  from public.editor_payable_lines where id=:'third';
select pg_temp.ok(not has_table_privilege('authenticated','public.editor_payable_settlements','insert')
  and not has_table_privilege('authenticated','public.editor_payable_settlements','delete'),'settlements allow only the guarded RPC');

select set_config('request.jwt.claim.sub',:'editor',true);
select pg_temp.ok(count(*)=0,'editors cannot read settlements') from public.editor_payable_settlements;
select pg_temp.ok(count(*)=0,'editors cannot read payable videos') from public.editor_payable_lines;
select pg_temp.ok(count(*)=0,'editors cannot read month balances') from public.editor_payable_months;
do $$ begin
  begin perform public.settle_editor_payables('20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002',
      current_date,array[gen_random_uuid()],0,'paid',null);
    raise exception 'editor recorded a payout'; exception when insufficient_privilege then null; end;
end $$;
rollback;
