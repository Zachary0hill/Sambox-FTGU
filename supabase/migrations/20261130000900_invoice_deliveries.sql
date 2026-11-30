create table app.invoice_deliveries (
  id uuid primary key default gen_random_uuid(), invoice_id uuid not null references public.invoices on delete cascade,
  previous_receipt text not null, reminder boolean not null, message jsonb not null, actor_id uuid,
  created_at timestamptz not null default now(), receipt text, unique(invoice_id, previous_receipt)
);
revoke all on app.invoice_deliveries from public, anon, authenticated;

create function public.reserve_invoice_delivery(p_workspace uuid, p_invoice uuid, p_previous text, p_reminder boolean,
  p_message jsonb, p_actor uuid, p_updated timestamptz) returns jsonb language plpgsql security definer set search_path='' as $$
declare i public.invoices; delivery app.invoice_deliveries;
begin
  select * into strict i from public.invoices where id=p_invoice and workspace_id=p_workspace for update;
  select * into delivery from app.invoice_deliveries where invoice_id=i.id and previous_receipt=p_previous;
  if found and delivery.reminder<>p_reminder then raise exception 'Another delivery was requested. Refresh this invoice.'; end if;
  if delivery.receipt is null then
    if i.status='paid' then raise exception 'This invoice is already paid.'; end if;
    if coalesce(i.delivery_id,'') is distinct from p_previous then raise exception 'The invoice delivery changed. Refresh this invoice.'; end if;
    if delivery.id is null then
      if i.updated_at is distinct from p_updated then raise exception 'The invoice changed. Review it before sending.'; end if;
      insert into app.invoice_deliveries(invoice_id,previous_receipt,reminder,message,actor_id)
        values(i.id,p_previous,p_reminder,p_message,p_actor) returning * into delivery;
    elsif delivery.created_at <= clock_timestamp() - interval '23 hours' then
      raise exception 'Delivery is unconfirmed. Check the provider receipt before sending again.';
    end if;
  end if;
  return jsonb_build_object('id',delivery.id,'receipt',delivery.receipt,'message',delivery.message);
end $$;

create function public.finish_invoice_delivery(p_workspace uuid, p_invoice uuid, p_delivery uuid, p_receipt text, p_error text)
returns void language plpgsql security definer set search_path='' as $$
declare i public.invoices; d app.invoice_deliveries;
begin
  select * into strict i from public.invoices where id=p_invoice and workspace_id=p_workspace for update;
  select * into strict d from app.invoice_deliveries where id=p_delivery and invoice_id=i.id for update;
  if d.receipt is not null then return; end if;
  if p_receipt is null then
    update public.invoices set delivery_error=p_error where id=i.id;
    return;
  end if;
  update app.invoice_deliveries set receipt=p_receipt where id=d.id;
  update public.invoices set status=case when status='paid' then status when d.reminder then 'reminder_sent'::public.invoice_status else 'sent'::public.invoice_status end,
    reminded_at=case when d.reminder then now() else reminded_at end,
    sent_at=case when d.reminder then sent_at else now() end, delivery_id=p_receipt, delivery_error=null
    where id=i.id;
  insert into public.activity_log(workspace_id,actor_id,actor_label,category,action,target_label,target_id,target_type)
    values(p_workspace,d.actor_id,coalesce((select full_name from public.profiles where id=d.actor_id),'Team'),'admin',
      case when d.reminder then 'emailed a payment reminder for' else 'emailed invoice' end,
      i.number||' to '||(d.message->>'to'),i.id,'invoice');
end $$;
revoke all on function public.reserve_invoice_delivery(uuid,uuid,text,boolean,jsonb,uuid,timestamptz), public.finish_invoice_delivery(uuid,uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.reserve_invoice_delivery(uuid,uuid,text,boolean,jsonb,uuid,timestamptz), public.finish_invoice_delivery(uuid,uuid,uuid,text,text) to service_role;
