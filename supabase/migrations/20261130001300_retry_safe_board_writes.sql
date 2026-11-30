-- The receipt and all of a request's writes commit together. The old one-argument
-- duplication RPC remains available to dashboard tabs opened before this release.
create table app.board_write_receipts (
  workspace_id uuid not null references public.workspaces on delete cascade,
  actor_id uuid not null references public.profiles on delete cascade,
  operation text not null,
  request_id uuid not null,
  input jsonb not null,
  result_ids uuid[] not null,
  primary key (workspace_id, actor_id, operation, request_id)
);
revoke all on app.board_write_receipts from public, anon, authenticated;

create function app.prior_board_write(ws uuid, operation_name text, request uuid, payload jsonb)
returns uuid[] language plpgsql set search_path='' as $$
declare
  receipt app.board_write_receipts;
begin
  if request is null then raise exception 'A request ID is required'; end if;
  perform pg_advisory_xact_lock(hashtextextended(concat_ws('/', ws, auth.uid(), operation_name, request), 0));
  select * into receipt from app.board_write_receipts
    where workspace_id=ws and actor_id=auth.uid() and operation=operation_name and request_id=request;
  if found and receipt.input <> payload then raise exception 'This request ID was already used for different inputs'; end if;
  return receipt.result_ids;
end $$;
revoke all on function app.prior_board_write(uuid,text,uuid,jsonb) from public, anon, authenticated;

create function public.duplicate_board_projects(p_workspace uuid, p_request uuid, p_ids uuid[])
returns uuid[] language plpgsql security definer set search_path='' as $$
declare
  sources uuid[];
  copies uuid[];
begin
  if auth.uid() is null or not app.mfa_satisfied() or not coalesce(app.can_manage(p_workspace,'projects','create'),false) then
    raise exception 'Project duplication is unavailable' using errcode='42501';
  end if;
  if p_ids is null or cardinality(p_ids) not between 1 and 50 then raise exception 'Choose 1–50 projects'; end if;
  select array_agg(id order by id) into sources from public.projects
    where workspace_id=p_workspace and id=any(p_ids) and app.has_project_access(id);
  if coalesce(cardinality(sources),0) <> cardinality(p_ids) then
    raise exception 'Choose distinct, accessible projects in this workspace' using errcode='42501';
  end if;
  copies := app.prior_board_write(p_workspace,'duplicate',p_request,to_jsonb(sources));
  if copies is not null then return copies; end if;

  copies := public.duplicate_projects(p_ids);
  perform public.log_activity(p_category=>'project',
    p_action=>'duplicated ' || cardinality(copies) || case when cardinality(copies)=1 then ' project' else ' projects' end,
    p_target_label=>(select string_agg(p.title, ', ' order by s.n) from unnest(p_ids) with ordinality s(id,n)
      join public.projects p on p.id=s.id where s.n<=5), p_project=>p_ids[1]);
  insert into app.board_write_receipts values(p_workspace,auth.uid(),'duplicate',p_request,to_jsonb(sources),copies);
  return copies;
end $$;
revoke all on function public.duplicate_board_projects(uuid,uuid,uuid[]) from public, anon;
grant execute on function public.duplicate_board_projects(uuid,uuid,uuid[]) to authenticated;

create function public.create_board_brand(p_workspace uuid, p_request uuid, p_name text, p_kind public.brand_kind,
  p_account uuid default null, p_new_sponsor boolean default false)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  brand_name text := btrim(p_name);
  payload jsonb := jsonb_build_array(brand_name,p_kind,p_account,p_new_sponsor);
  prior uuid[];
  ch uuid;
  acct uuid;
  kit uuid;
begin
  if auth.uid() is null or not app.mfa_satisfied() or not coalesce(app.can_manage(p_workspace,'brands','create'),false)
    or not coalesce(app.has_perm(p_workspace,'brands','view'),false) then
    raise exception 'Brand creation is unavailable' using errcode='42501';
  end if;
  if nullif(brand_name,'') is null or p_kind is null or p_new_sponsor is null then raise exception 'Choose a brand name and kind'; end if;
  if (p_kind='channel' and (p_account is not null or p_new_sponsor)) or (p_account is not null and p_new_sponsor) then
    raise exception 'Choose one sponsor account option';
  end if;
  if (p_account is not null or p_new_sponsor) and not coalesce(app.has_perm(p_workspace,'clients','view'),false)
    and not exists(select 1 from app.my_account_ids() a where a=p_account) then
    raise exception 'Sponsor account is unavailable' using errcode='42501';
  end if;

  prior := app.prior_board_write(p_workspace,'brand',p_request,payload);
  if prior is not null then return prior[1]; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_workspace::text || '/brand/' || lower(brand_name),0));
  if exists(select from public.brand_kits where workspace_id=p_workspace and lower(name)=lower(brand_name)) then
    raise exception 'A brand with that name already exists';
  end if;
  if p_kind='channel' then
    select id into ch from public.channels where workspace_id=p_workspace and lower(name)=lower(brand_name)
      order by (name=brand_name) desc,id limit 1;
    if ch is null then
      if not coalesce(app.can_manage(p_workspace,'clients','create'),false) then raise exception 'Channel creation is unavailable' using errcode='42501'; end if;
      insert into public.channels(workspace_id,name,sort) select p_workspace,brand_name,coalesce(max(sort),0)+100
        from public.channels where workspace_id=p_workspace returning id into ch;
    end if;
  elsif p_new_sponsor then
    select id into acct from public.accounts where workspace_id=p_workspace and type='sponsor' and lower(name)=lower(brand_name)
      order by (name=brand_name) desc,id limit 1;
    if acct is null then
      if not coalesce(app.can_manage(p_workspace,'clients','create'),false) then raise exception 'Sponsor creation is unavailable' using errcode='42501'; end if;
      insert into public.accounts(workspace_id,name,type,portal_status,allow_portal,allow_approve)
        values(p_workspace,brand_name,'sponsor','off',false,true) returning id into acct;
    end if;
  else
    acct := p_account;
  end if;
  if acct is not null then
    perform 1 from public.accounts where id=acct and workspace_id=p_workspace and type='sponsor' for update;
    if not found then raise exception 'Choose a sponsor from this workspace'; end if;
    if exists(select from public.brand_kits where workspace_id=p_workspace and account_id=acct) then
      raise exception 'This sponsor is already linked to a brand';
    end if;
  end if;

  insert into public.brand_kits(workspace_id,name,kind,channel_id,account_id)
    values(p_workspace,brand_name,p_kind,ch,acct) returning id into kit;
  insert into public.activity_log(workspace_id,actor_id,actor_label,category,action,target_type,target_id,target_label)
    select p_workspace,id,coalesce(nullif(split_part(full_name,' ',1),''),email,''),'admin','added the brand','brand',kit,brand_name
    from public.profiles where id=auth.uid();
  insert into app.board_write_receipts values(p_workspace,auth.uid(),'brand',p_request,payload,array[kit]);
  return kit;
end $$;
revoke all on function public.create_board_brand(uuid,uuid,text,public.brand_kind,uuid,boolean) from public, anon;
grant execute on function public.create_board_brand(uuid,uuid,text,public.brand_kind,uuid,boolean) to authenticated;
