create function public.search_workspace_activity(p_workspace uuid, p_query text, p_category text,
  p_before timestamptz default null, p_before_id uuid default null) returns jsonb
language sql stable security invoker set search_path='' as $$
  with matching as materialized (
    select l.id,l.created_at,l.actor_id,l.actor_label,l.category,l.action,l.target_label,l.source
    from public.activity_log l where l.workspace_id=p_workspace and app.is_admin(p_workspace)
      and app.mfa_satisfied() and (coalesce(p_query,'')='' or strpos(lower(concat_ws(' ',
        case when l.actor_id=auth.uid() then 'You' else null end, l.actor_label,l.action,l.target_label)),lower(trim(p_query)))>0)
  ), page as (
    select * from matching where (p_category='all' or category::text=p_category)
      and (p_before is null or (created_at,id)<(p_before,p_before_id)) order by created_at desc,id desc limit 401
  ), shown as (select * from page order by created_at desc,id desc limit 400)
  select jsonb_build_object('rows',coalesce((select jsonb_agg(shown order by created_at desc,id desc) from shown),'[]'),
    'more',(select count(*)>400 from page),
    'counts',(select coalesce(jsonb_object_agg(category,n),'{}') from (select category,count(*) n from matching group by category) counts))
$$;
revoke all on function public.search_workspace_activity(uuid,text,text,timestamptz,uuid) from public,anon;
grant execute on function public.search_workspace_activity(uuid,text,text,timestamptz,uuid) to authenticated;


do $$ begin
  if not exists(select from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='activity_log') then
    alter publication supabase_realtime add table public.activity_log;
  end if;
end $$;
