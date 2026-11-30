create function public.save_role_changes(p_workspace uuid, p_changes jsonb) returns void
language plpgsql security invoker set search_path='' as $$
declare c jsonb; r public.user_role; res public.perm_resource; act public.perm_action; previous jsonb;
begin
  if not app.mfa_satisfied() or not coalesce(app.is_admin(p_workspace),false) then
    raise exception 'Only a Super Admin can change role settings' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('role-settings/'||p_workspace::text,0));
  for c in select * from jsonb_array_elements(p_changes) loop
    r := (c->>'role')::public.user_role;
    if r='super_admin' then raise exception 'Super Admin access is fixed'; end if;
    if c->>'kind'='grant' then
      res := (c->>'resource')::public.perm_resource;
      act := (c->>'action')::public.perm_action;
      insert into public.role_permissions(workspace_id,role,resource,action,allowed)
        values(p_workspace,r,res,act,false) on conflict do nothing;
      select to_jsonb(allowed) into strict previous from public.role_permissions
        where workspace_id=p_workspace and role=r and resource=res and action=act for update;
      if previous is distinct from c->'before' then raise exception 'Role settings changed. Discard your draft and review the current settings.'; end if;
      update public.role_permissions set allowed=(c->>'after')::boolean where workspace_id=p_workspace and role=r and resource=res and action=act;
    elsif c->>'kind' in ('views','columns') then
      select to_jsonb(rc)->(c->>'kind') into strict previous from public.role_board_config rc where workspace_id=p_workspace and role=r for update;
      if previous is distinct from c->'before' then raise exception 'Board layout changed. Discard your draft and review the current settings.'; end if;
      if c->>'kind'='views' then
        if jsonb_array_length(c->'after')=0 then raise exception 'Each role needs at least one view'; end if;
        update public.role_board_config set views=array(select jsonb_array_elements_text(c->'after')::public.view_kind) where workspace_id=p_workspace and role=r;
      else
        update public.role_board_config set columns=array(select jsonb_array_elements_text(c->'after')) where workspace_id=p_workspace and role=r;
      end if;
    else raise exception 'Unknown role setting'; end if;
  end loop;
  perform public.log_activity(p_category=>'admin',p_action=>'updated permissions and board layout for',p_target_label=>'workspace roles');
end $$;
revoke all on function public.save_role_changes(uuid,jsonb) from public,anon;
grant execute on function public.save_role_changes(uuid,jsonb) to authenticated;
