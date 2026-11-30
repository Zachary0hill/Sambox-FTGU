alter table public.email_outbox add column delivery_started_at timestamptz,
  add column provider_receipt text, add column acknowledged_at timestamptz, add column acknowledged_by uuid;
create table app.notification_requests (
  outbox_id uuid primary key references public.email_outbox on delete cascade, message jsonb not null
);
revoke all on app.notification_requests from public,anon,authenticated;

create function public.notification_delivery_request(p_id uuid,p_message jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare event public.email_outbox; original jsonb;
begin
  select * into strict event from public.email_outbox where id=p_id for update;
  if event.status<>'sending' or event.provider_receipt is not null then return null; end if;
  if event.delivery_started_at is null then
    insert into app.notification_requests values(p_id,p_message);
    update public.email_outbox set delivery_started_at=clock_timestamp() where id=p_id;
    return p_message;
  end if;
  if event.delivery_started_at <= clock_timestamp()-interval '23 hours' then return null; end if;
  select message into strict original from app.notification_requests where outbox_id=p_id;
  if original->>'to' is distinct from p_message->>'to' then return null; end if;
  return original;
end $$;
revoke all on function public.notification_delivery_request(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.notification_delivery_request(uuid,jsonb) to service_role;

create function public.review_failed_email(p_workspace uuid,p_id uuid,p_retry boolean) returns void
language plpgsql security definer set search_path='' as $$
declare event public.email_outbox;
begin
  if not app.mfa_satisfied() or not coalesce(app.is_admin(p_workspace),false) then raise exception 'Super Admin access required' using errcode='42501'; end if;
  select * into strict event from public.email_outbox where workspace_id=p_workspace and id=p_id for update;
  if event.status<>'failed' or event.acknowledged_at is not null then raise exception 'This failure was already reviewed. Refresh Operations.'; end if;
  if p_retry then
    if event.delivery_started_at is null or event.delivery_started_at<=clock_timestamp()-interval '23 hours'
      or event.created_at<=clock_timestamp()-interval '48 hours' or event.provider_receipt is not null
      then raise exception 'This email is outside the retry window or already has a receipt.'; end if;
    update public.email_outbox set status='queued',attempts=0,claimed_at=null where id=p_id;
  else
    update public.email_outbox set acknowledged_at=now(),acknowledged_by=auth.uid() where id=p_id;
  end if;
  perform public.log_activity(p_category=>'admin',p_action=>case when p_retry then 'requeued a failed email' else 'acknowledged a failed email' end,
    p_target_label=>event.kind,p_target_type=>'email',p_target_id=>p_id);
end $$;
revoke all on function public.review_failed_email(uuid,uuid,boolean) from public,anon;
grant execute on function public.review_failed_email(uuid,uuid,boolean) to authenticated;
