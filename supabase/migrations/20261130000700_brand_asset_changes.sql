-- A new upload has an expiring reservation from the instant its storage object exists.
create table app.brand_uploads (
  path text primary key, workspace_id uuid not null, expires_at timestamptz not null default now() + interval '1 day'
);
revoke all on app.brand_uploads from public, anon, authenticated;
create function app.track_brand_upload() returns trigger language plpgsql security definer set search_path='' as $$
begin
  insert into app.brand_uploads(path, workspace_id) values(new.name, split_part(new.name,'/',1)::uuid);
  return new;
end $$;
create trigger track_brand_upload after insert on storage.objects for each row
  when (new.bucket_id='brand-assets' and new.name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/(logo|file)/[0-9a-f-]{36}/[^/]+$')
  execute function app.track_brand_upload();

create function public.change_brand_asset(p_brand uuid, p_path text, p_asset jsonb default null)
returns void language plpgsql security definer set search_path='' as $$
declare kit public.brand_kits;
begin
  select * into strict kit from public.brand_kits where id=p_brand for update;
  if not app.mfa_satisfied() or not coalesce(app.can_manage(kit.workspace_id,'brands','edit'),false)
    or not app.can_see_brand(p_brand) then raise exception 'Cannot edit this brand' using errcode='42501'; end if;
  if p_path is null or p_path not like kit.workspace_id::text||'/'||p_brand::text||'/%' then raise exception 'Invalid brand file'; end if;
  if p_asset is null then
    update public.brand_kits set assets=coalesce((select jsonb_agg(a order by n)
      from jsonb_array_elements(kit.assets) with ordinality f(a,n) where a->>'path' is distinct from p_path),'[]')
      where id=p_brand;
  else
    if p_asset->>'path' is distinct from p_path or p_asset->>'kind' is distinct from split_part(p_path,'/',3)
      then raise exception 'Invalid brand file'; end if;
    if kit.assets @> jsonb_build_array(jsonb_build_object('path',p_path)) then return; end if;
    delete from app.brand_uploads where path=p_path and workspace_id=kit.workspace_id and expires_at>clock_timestamp();
    if not found then raise exception 'Upload expired or missing. Upload this file again.'; end if;
    update public.brand_kits set assets=kit.assets || jsonb_build_array(p_asset) where id=p_brand;
  end if;
end $$;
revoke all on function public.change_brand_asset(uuid,text,jsonb) from public,anon;
grant execute on function public.change_brand_asset(uuid,text,jsonb) to authenticated;

create function public.queue_expired_brand_uploads(p_workspace uuid) returns void
language sql security definer set search_path='' as $$
  with expired as (delete from app.brand_uploads where expires_at<=clock_timestamp()
    and (p_workspace is null or workspace_id=p_workspace) returning *)
  insert into public.storage_cleanup(bucket,path,workspace_id) select 'brand-assets', path, workspace_id from expired
  on conflict(bucket,path) do update set completed_at=null, attempts=0, error=null
$$;
revoke all on function public.queue_expired_brand_uploads(uuid) from public,anon,authenticated;
grant execute on function public.queue_expired_brand_uploads(uuid) to service_role;
