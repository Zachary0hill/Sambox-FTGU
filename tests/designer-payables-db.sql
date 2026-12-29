\set ON_ERROR_STOP on
-- Transactional acceptance against the seeded completion-bootstrap database.
begin;
create function pg_temp.ok(value boolean,message text) returns void language plpgsql as $$
begin if not coalesce(value,false) then raise exception 'FAIL: %',message; end if; end $$;
\set ws '20000000-0000-0000-0000-000000000001'
\set admin '10000000-0000-0000-0000-000000000001'
\set editor '10000000-0000-0000-0000-000000000002'
\set designer '10000000-0000-0000-0000-0000000000d1'
\set second '10000000-0000-0000-0000-0000000000d2'
\set p1 '30000000-0000-0000-0000-000000000001'
\set p2 '30000000-0000-0000-0000-000000000002'
\set p3 '30000000-0000-0000-0000-000000000003'
select date_trunc('month',now() at time zone 'America/Chicago')::date as month \gset
insert into auth.users(id,email) values(:'designer','designer@example.test'),(:'second','designer2@example.test');
insert into public.workspace_members(workspace_id,user_id,role,status) values
  (:'ws',:'designer','designer','active'),(:'ws',:'second','designer','active');
delete from public.project_thumbnails where project_id in (:'p1',:'p2',:'p3');
insert into public.project_edits(project_id) select p.id from public.projects p
  where p.workspace_id=:'ws' and not exists(select 1 from public.project_edits e where e.project_id=p.id);
update public.project_edits set editor_id=:'editor',edit_status=null where project_id in (:'p1',:'p2',:'p3');
insert into public.project_thumbnails(project_id,designer_id,thumb_status) values(:'p1',:'designer','done'),(:'p2',:'designer','in_design');
select pg_temp.ok(count(*)=0,'nothing is credited before approval') from public.thumbnail_approval_entries;

-- Approval credits the designer on the editor's date; a project without one waits for an assignment.
update public.project_edits set edit_status='approved' where project_id in (:'p1',:'p2',:'p3');
select pg_temp.ok(count(*)=2 and bool_and(t.designer_id=:'designer' and t.approved_at=e.approved_at and t.billing_month=:'month'),
  'approval credits both assigned thumbnails on the editor date')
  from public.thumbnail_approval_entries t join public.editor_approval_entries e on e.project_id=t.project_id and e.kind='first';
select pg_temp.ok(not exists(select 1 from public.thumbnail_approval_entries where project_id=:'p3'),'no designer means no credit');
update public.project_edits set edit_status='needs_revision' where project_id=:'p1';
update public.project_edits set edit_status='approved' where project_id=:'p1';
select pg_temp.ok(count(*)=1,'approving again adds no second credit') from public.thumbnail_approval_entries where project_id=:'p1';

-- Assigned late: the original approval date, not today's.
update public.editor_approval_entries set approved_at=approved_at-interval '1 minute' where project_id=:'p3' and kind='first';
insert into public.project_thumbnails(project_id,designer_id) values(:'p3',:'second');
select pg_temp.ok(t.approved_at=e.approved_at and t.designer_id=:'second','a late designer is credited on the original approval date')
  from public.thumbnail_approval_entries t join public.editor_approval_entries e on e.project_id=t.project_id and e.kind='first' where t.project_id=:'p3';
update public.project_thumbnails set designer_id=:'designer' where project_id=:'p3';
select pg_temp.ok(count(*)=1 and bool_and(designer_id=:'designer'),'correcting the designer moves the unpaid credit')
  from public.thumbnail_approval_entries where project_id=:'p3';
update public.project_thumbnails set designer_id=null where project_id=:'p3';
select pg_temp.ok(count(*)=0,'unassigning removes the unpaid credit') from public.thumbnail_approval_entries where project_id=:'p3';
update public.project_thumbnails set designer_id=:'designer' where project_id=:'p3';
select pg_temp.ok(count(*)=1,'assigning again restores it') from public.thumbnail_approval_entries where project_id=:'p3';

-- Months before December 2026 are not tracked for designers.
savepoint old_month;
delete from public.thumbnail_approval_entries where project_id=:'p3';
update public.editor_approval_entries set billing_month='2026-11-01' where project_id=:'p3' and kind='first';
select app.credit_thumbnail(:'p3');
select pg_temp.ok(count(*)=0,'a November approval is not credited') from public.thumbnail_approval_entries where project_id=:'p3';
rollback to old_month;
-- Deleting a designer's profile clears the assignment but keeps what is owed.
savepoint gone;
delete from public.profiles where id=:'designer';
select pg_temp.ok(count(*)=3 and bool_and(designer_id=:'designer'),'a deleted profile keeps its unpaid credits') from public.thumbnail_approval_entries;
rollback to gone;

set local role authenticated;
set local request.jwt.claims='{"role":"authenticated","aal":"aal1"}';
select set_config('request.jwt.claim.sub',:'admin',true);
select pg_temp.ok(count(*)=3 and bool_and(pay_state='blocked' and amount_cents is null and billing_reason='Awaiting rate'),
  'thumbnails without a rate are listed but not priced') from public.designer_payable_lines where billing_month=:'month';
select pg_temp.ok(count(*) filter (where thumb_done)=1 and count(*) filter (where not thumb_done)=2,'unfinished thumbnails are flagged')
  from public.designer_payable_lines where billing_month=:'month';
do $$ declare ids uuid[]; m date := date_trunc('month',now() at time zone 'America/Chicago')::date; begin
  select array_agg(id) into ids from public.designer_payable_lines;
  begin perform public.settle_designer_payables('20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-0000000000d1',m,ids,0,'paid',null);
    raise exception 'paid without a rate'; exception when raise_exception then
    if sqlerrm not like 'Set this designer%' then raise; end if; end;
  begin perform public.set_designer_rate('20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-0000000000d1',m,0,0);
    raise exception 'empty rate accepted'; exception when raise_exception then
    if sqlerrm not like 'Enter an amount%' then raise; end if; end;
  begin perform public.set_designer_rate('20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002',m,100,0);
    raise exception 'an editor was given a designer rate'; exception when raise_exception then
    if sqlerrm not like 'Choose a designer%' then raise; end if; end;
end $$;
select public.set_designer_rate(:'ws',:'designer',:'month',9999,0);
select public.set_designer_rate(:'ws',:'designer',:'month',2500,10000);
select pg_temp.ok(units=3 and owed_cents=17500 and paid_cents=0 and not retainer_settled,'a corrected rate prices the month')
  from public.designer_payable_months where designer_id=:'designer' and billing_month=:'month';

select array_agg(id) as two from public.designer_payable_lines where project_id in (:'p1',:'p2') \gset
select id as third from public.designer_payable_lines where project_id=:'p3' \gset
do $$ declare ids uuid[]; begin
  select array_agg(id) into ids from public.designer_payable_lines;
  begin perform public.settle_designer_payables('20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-0000000000d1',
      date_trunc('month',now() at time zone 'America/Chicago')::date,ids,7500,'paid',null);
    raise exception 'stale amount accepted'; exception when raise_exception then
    if sqlerrm not like 'The amount changed%' then raise; end if; end;
end $$;
select public.settle_designer_payables(:'ws',:'designer',:'month',:'two'::uuid[],15000,'scheduled',null) as payout \gset
select pg_temp.ok(public.settle_designer_payables(:'ws',:'designer',:'month',:'two'::uuid[],15000,'scheduled',null)=:'payout','a retried payment returns the same payout');
select pg_temp.ok(count(*)=1 and bool_and(amount_cents=15000 and status='scheduled' and role='designer' and user_id=:'designer'
  and jsonb_array_length(line_items)=3),'one designer payout carries the monthly amount and both thumbnails') from public.payouts where workspace_id=:'ws';
select pg_temp.ok(on_payout_cents=15000 and paid_cents=0 and retainer_settled,'a scheduled payout is not yet paid')
  from public.designer_payable_months where designer_id=:'designer' and billing_month=:'month';
do $$ declare ids uuid[]; m date := date_trunc('month',now() at time zone 'America/Chicago')::date; begin
  select array_agg(id) into ids from public.designer_payable_lines;
  begin perform public.settle_designer_payables('20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-0000000000d1',m,ids,7500,'paid',null);
    raise exception 'a thumbnail was paid twice'; exception when raise_exception then
    if sqlerrm not like 'Some of these thumbnails are already on a payout%' then raise; end if; end;
  begin perform public.set_designer_rate('20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-0000000000d1',m,1,0);
    raise exception 'rate changed after a payout'; exception when raise_exception then
    if sqlerrm not like 'This month already has a payout%' then raise; end if; end;
end $$;
select public.settle_designer_payables(:'ws',:'designer',:'month',array[:'third']::uuid[],2500,'paid',current_date) as last \gset
update public.payouts set status='paid' where id=:'payout';
select pg_temp.ok(owed_cents=17500 and paid_cents=17500 and on_payout_cents=0,'the month balances once both payouts are paid')
  from public.designer_payable_months where designer_id=:'designer' and billing_month=:'month';
-- The editor side of the same three videos is untouched.
select pg_temp.ok(count(*)=3 and bool_and(payout_id is null),'paying a designer pays no editor') from public.editor_payable_lines where billing_month=:'month';
update public.project_thumbnails set designer_id=:'second' where project_id=:'p1';
select pg_temp.ok(designer_id=:'designer' and pay_state='paid','a paid credit never moves') from public.designer_payable_lines where project_id=:'p1';
delete from public.payouts where id=:'last';
select pg_temp.ok(pay_state='unpaid' and payout_id is null,'deleting a payout returns its thumbnail to unpaid') from public.designer_payable_lines where id=:'third';

select pg_temp.ok(not has_table_privilege('authenticated','public.thumbnail_approval_entries','insert')
  and not has_table_privilege('authenticated','public.thumbnail_approval_entries','update')
  and not has_table_privilege('authenticated','public.designer_monthly_terms','insert')
  and not has_function_privilege('authenticated','app.credit_thumbnail(uuid)','execute'),'the ledger and rates change only through the guarded functions');
select set_config('request.jwt.claim.sub',:'designer',true);
select pg_temp.ok((select count(*) from public.designer_payable_lines)=0 and (select count(*) from public.designer_payable_months)=0
  and (select count(*) from public.designer_monthly_terms)=0,'designers cannot read finance rows');
select pg_temp.ok((select count(*) from public.editor_payable_lines)=0 and (select count(*) from public.editor_payable_months)=0,'a designer cannot read editor rows');
do $$ begin
  begin perform public.settle_designer_payables('20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-0000000000d1',
      current_date,array[gen_random_uuid()],0,'paid',null);
    raise exception 'designer recorded a payout'; exception when insufficient_privilege then null; end;
  begin perform public.set_designer_rate('20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-0000000000d1',current_date,1,0);
    raise exception 'designer set a rate'; exception when insufficient_privilege then null; end;
end $$;
rollback;
