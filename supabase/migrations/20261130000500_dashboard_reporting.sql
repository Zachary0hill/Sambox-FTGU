-- Read-only connection metadata for the two reporting pages.
create function public.reporting_connections(p_workspace uuid)
returns table(provider text, status text, last_synced_at timestamptz, needs_attention boolean)
language sql stable security definer set search_path = '' as $$
  select i.provider, i.status, i.last_synced_at, coalesce(i.last_error, '') <> ''
  from public.integrations i
  where i.workspace_id = p_workspace and i.provider in ('youtube', 'buffer', 'vidiq')
    and app.mfa_satisfied() and app.member_role(p_workspace) in ('manager', 'super_admin')
$$;
revoke all on function public.reporting_connections(uuid) from public, anon;
grant execute on function public.reporting_connections(uuid) to authenticated;
