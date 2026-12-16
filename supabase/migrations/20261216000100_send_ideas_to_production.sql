-- Ideas > bulk bar > Send to production. Creates one project per idea, skipping review and the Rules checklist.
-- app.idea_project_handoff stays the only place an idea becomes a project, so a bulk send gets the same brief, script
-- package, client, sponsor and job number as a single approval. Its new last input is null for those.
--   direct: {"status": <project status id>, "type": <content type id, or null to follow the idea's format>}
drop function app.idea_project_handoff(uuid,boolean,text);
create function app.idea_project_handoff(p_idea uuid, preview boolean, expected_review text, direct jsonb default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare i public.ideas; b public.brand_kits; p public.projects; st uuid; ct public.content_types;
  role public.user_role; sponsor_account uuid; brief_text text; package jsonb; research_links text; job_owner text; destination jsonb; review_key text;
begin
  perform app.require_verified_session();
  if preview then
    select * into i from public.ideas where id=p_idea;
  else
    select * into i from public.ideas where id=p_idea for update;
  end if;
  if not found or auth.uid() is null or not app.can_see_idea(i.id) then
    raise exception 'Idea not available' using errcode='42501';
  end if;
  role := app.member_role(i.workspace_id);
  if not (app.is_admin(i.workspace_id)
    or (role='manager' and app.has_perm(i.workspace_id,'ideas','approve') and app.has_perm(i.workspace_id,'projects','create'))
    or (direct is null and role='designer' and i.author_id=auth.uid())
    or (direct is null and role in ('sponsor','client'))) then
    raise exception 'You cannot approve this idea' using errcode='42501';
  end if;
  if i.project_id is not null then
    if direct is not null then raise exception 'This idea already has a project'; end if;
    select * into p from public.projects where id=i.project_id and workspace_id=i.workspace_id;
    if not found or not (app.has_project_access(p.id) or coalesce(p.idea_package->>'ideaId'=i.id::text,false)) then raise exception 'Linked project is unavailable' using errcode='42501'; end if;
    if preview then raise exception 'This idea already has a project. Open the linked project to inspect it.'; end if;
    return jsonb_build_object('id',p.id,'job',p.job_code,'workspaceId',p.workspace_id,'package',case when p.idea_package->>'ideaId'=i.id::text then p.idea_package end,
      'created',false,'canOpen',app.has_project_access(p.id));
  end if;
  if direct is not null and i.archived_at is not null then raise exception 'Restore the idea from the archive first'; end if;
  if i.archived_at is not null or (direct is null and i.stage = 'inbox') then
    raise exception 'Move the idea to Ready before approving it';
  end if;
  select * into b from public.brand_kits where id=i.brand_id and workspace_id=i.workspace_id;
  -- A client is attached by its owned channel. A sponsor brand uses its own account;
  -- a channel brand can also carry the sponsor selected under Sponsor fit.
  if b.kind='channel' and b.account_id is not null and not exists (
    select 1 from public.channels where id=b.channel_id and workspace_id=i.workspace_id and owner_account_id=b.account_id
  ) then
    raise exception 'Link the idea''s client brand to its owned channel before approving';
  end if;
  if b.kind='sponsor' or i.sponsor_id is not null then
    select a.id into sponsor_account
      from public.brand_kits kit
      join public.accounts a on a.id=kit.account_id and a.workspace_id=kit.workspace_id and a.type='sponsor'
      where kit.id=case when b.kind='sponsor' then b.id else i.sponsor_id end
        and kit.workspace_id=i.workspace_id and kit.kind='sponsor';
    if sponsor_account is null then
      raise exception 'Link the selected sponsor brand to a sponsor account before approving';
    end if;
  end if;
  select id into st from public.project_statuses where workspace_id=i.workspace_id
    and case when direct is null then stage='in_production' else id=(direct->>'status')::uuid end order by sort, id limit 1;
  if st is null then raise exception 'Add an In Production status before approving ideas'; end if;
  select * into ct from public.content_types where workspace_id=i.workspace_id
    and case when direct->>'type' is not null then id=(direct->>'type')::uuid
      else key=case when i.format in ('short','reel','podcast_clip') then 'shortform' when i.format='livestream' then 'youtube_live' else 'youtube_video' end end limit 1;
  select string_agg(url, E'\n' order by url) into research_links
    from (
      select distinct source->>'url' as url
        from jsonb_array_elements(
          case when jsonb_typeof(i.research->'sources')='array' then i.research->'sources' else '[]'::jsonb end
          || case when jsonb_typeof(i.findings)='array' then i.findings else '[]'::jsonb end
        ) as source
        where source->>'url' ~* '^https?://' and length(source->>'url') <= 2000
          and not exists (select 1 from unnest(i.refs) ref where ref=source->>'url')
        order by url limit 10
    ) as links;
  package := jsonb_build_object('body',i.body,'hook',i.hook,'audience',i.audience,'promise',i.promise,'ideaId',i.id,'brand',b.name,'titleOptions',i.title_options,
    'thumbnailBrief',i.thumbnail_brief,'coverPath',i.cover_path,'references',i.refs,
    'script',i.script,'research',i.research,'findings',i.findings,'approvedAt',now());
  brief_text := concat_ws(E'\n\n', 'Approved idea: '||i.title, 'Brand: '||b.name,
    case when i.hook is not null then 'Hook: '||i.hook end,
    case when cardinality(i.title_options)>0 then 'Title options:'||E'\n'||array_to_string(i.title_options,E'\n') end,
    case when i.thumbnail_brief<>'' then 'Thumbnail direction:'||E'\n'||i.thumbnail_brief end,
    case when i.audience is not null then 'Audience: '||i.audience end,
    case when i.promise is not null then 'Viewer takeaway: '||i.promise end,
    array_to_string(i.body,E'\n\n'),
    case when cardinality(i.refs)>0 then 'References:'||E'\n'||array_to_string(i.refs,E'\n') end);
  -- The original brief and its limits still apply. The snapshot retains the full research.
  if length(brief_text) < 100000 and (nullif(btrim(i.research->>'summary'),'') is not null or research_links is not null) then
    brief_text := left(concat_ws(E'\n\n',brief_text,
      case when nullif(btrim(i.research->>'summary'),'') is not null then 'Research summary:'||E'\n'||left(i.research->>'summary',2000) end,
      case when research_links is not null then 'Research sources:'||E'\n'||research_links end
    ), 100000);
  end if;
  if preview or expected_review is not null then
    select jsonb_build_object('title',i.title,'client',a.name,'channel',c.name,'sponsor',
      (select name from public.accounts where id=sponsor_account), 'status',s.label, 'contentType',ct.label,
      'channelId',b.channel_id,'clientId',a.id,'sponsorId',sponsor_account,'statusId',st,'contentTypeId',ct.id)
      into destination from public.project_statuses s
      left join public.channels c on c.id=b.channel_id and c.workspace_id=i.workspace_id
      left join public.accounts a on a.id=c.owner_account_id and a.workspace_id=i.workspace_id
      where s.id=st;
    review_key := md5(jsonb_build_array(destination, package - 'approvedAt', brief_text)::text);
    if preview then
      return jsonb_build_object('destination',destination,'package',package - 'approvedAt','brief',brief_text,'reviewKey',review_key);
    end if;
    if expected_review is distinct from review_key then
      raise exception 'The idea or destination changed. Preview the editor package again before confirming.';
    end if;
  end if;
  -- The job number is named after the channel the video is for, else the sponsor, else the brand.
  job_owner := coalesce((select name from public.channels where id=b.channel_id),
    (select name from public.accounts where id=sponsor_account), b.name);
  insert into public.projects(workspace_id,job_code,title,channel_id,content_type_id,status_id,created_by,brief,idea_package)
    values(i.workspace_id,app.next_job_code(i.workspace_id,job_owner,ct.key,ct.label),i.title,b.channel_id,ct.id,st,auth.uid(),brief_text,package)
    returning * into p;
  if sponsor_account is not null then
    insert into public.sponsorships(project_id,account_id) values(p.id,sponsor_account);
  end if;
  update public.ideas set stage='approved',project_id=p.id,board_column_id=null,parked_at=null,
    approved_at=coalesce(approved_at,now()),approved_by=coalesce(approved_by,auth.uid()),
    converted=converted||jsonb_build_array(jsonb_build_object('kind','project','id',p.id,'label',p.title,'created_at',now())),
    -- A direct send archives in the same write, which app.gate_idea_stage lets through without the Rules checklist.
    archived_at=case when direct is not null then now() end
    where id=i.id;
  if direct is null then
    -- Complete the stage transition first so the Ready gate and Approved automations still run.
    -- Both writes commit with the project, sponsorship and production snapshot.
    update public.ideas set archived_at=now() where id=i.id;
  elsif i.stage <> 'approved' then
    -- app.auto_on_idea ignores archived ideas, so queue the Approved workflows here.
    perform app.queue_idea_automation(i.workspace_id,'idea_stage','approved',i.id,jsonb_build_object('from',i.stage::text,'to','approved'));
  end if;
  perform public.log_activity(p_category => 'idea', p_action => case when direct is null then 'approved and created the project'
    else 'sent to production without review' end, p_target_label => i.title, p_idea => i.id);
  return jsonb_build_object('id',p.id,'job',p.job_code,'workspaceId',p.workspace_id,'package',package,
    'created',true,'canOpen',app.has_project_access(p.id));
end $$;
revoke all on function app.idea_project_handoff(uuid,boolean,text,jsonb) from public,anon,authenticated;

-- All or nothing. An unchanged retry with the same request ID returns the projects the first one made.
create function public.send_ideas_to_production(p_workspace uuid, p_request uuid, p_ideas uuid[], p_status uuid,
  p_type uuid default null, p_edit_due date default null, p_editor uuid default null)
returns uuid[] language plpgsql security definer set search_path='' as $$
declare
  payload jsonb := jsonb_build_array(p_ideas,p_status,p_type,p_edit_due,p_editor);
  made uuid[];
  idea uuid;
  idea_title text;
  pid uuid;
  mail uuid;
begin
  if auth.uid() is null or not app.mfa_satisfied() or not coalesce(app.is_admin(p_workspace)
    or (app.member_role(p_workspace)='manager' and app.has_perm(p_workspace,'ideas','approve') and app.has_perm(p_workspace,'projects','create')),false) then
    raise exception 'You cannot send ideas to production' using errcode='42501';
  end if;
  if (p_edit_due is not null or p_editor is not null) and not coalesce(app.can_manage(p_workspace,'edits','edit'),false) then
    raise exception 'You cannot assign editors or set edit due dates' using errcode='42501';
  end if;
  if p_ideas is null or cardinality(p_ideas) not between 1 and 50 then raise exception 'Choose 1–50 ideas'; end if;
  if (select count(distinct x) from unnest(p_ideas) x) <> cardinality(p_ideas) then raise exception 'Choose each idea once'; end if;

  made := app.prior_board_write(p_workspace,'send_ideas',p_request,payload);
  if made is not null then return made; end if;

  -- Nothing past editing: an Approved project would be billed as finished work.
  if not exists(select from public.project_statuses where workspace_id=p_workspace and id=p_status and stage in ('in_production','post_production'))
    or (p_type is not null and not exists(select from public.content_types where workspace_id=p_workspace and id=p_type)) then
    raise exception 'Refresh the project options and try again';
  end if;
  if p_editor is not null and not exists(select from public.workspace_members
    where workspace_id=p_workspace and user_id=p_editor and role='editor' and status='active') then
    raise exception 'Choose an active editor';
  end if;

  -- Lock in one order, so two overlapping sends wait for each other instead of deadlocking.
  perform 1 from public.ideas where workspace_id=p_workspace and id=any(p_ideas) order by id for update;
  made := '{}';
  foreach idea in array p_ideas loop
    select title into idea_title from public.ideas where id=idea and workspace_id=p_workspace and app.can_see_idea(id);
    if not found then raise exception 'One of these ideas is not available' using errcode='42501'; end if;
    begin
      pid := (app.idea_project_handoff(idea,false,null,jsonb_build_object('status',p_status,'type',p_type))->>'id')::uuid;
    exception when others then
      raise exception '"%": %', idea_title, sqlerrm using errcode=sqlstate;
    end;
    if p_editor is not null or p_edit_due is not null then
      insert into public.project_edits(project_id,editor_id,edit_status,edit_due)
        values(pid,p_editor,case when p_editor is not null then 'assigned'::public.edit_status end,p_edit_due);
    end if;
    made := made || pid;
  end loop;

  -- One assignment email for the batch: keep the first queued row and list every project on it.
  if cardinality(made) > 1 then
    select id into mail from public.email_outbox where project_id=made[1] and user_id=p_editor and kind='edit_assigned';
    if mail is not null then
      update public.email_outbox set data=data||jsonb_build_object('batch',(select jsonb_agg(jsonb_build_object('job',p.job_code,'title',p.title) order by m.n)
        from unnest(made) with ordinality m(id,n) join public.projects p on p.id=m.id)) where id=mail;
      delete from public.email_outbox where project_id=any(made) and user_id=p_editor and kind='edit_assigned' and id<>mail;
    end if;
  end if;
  insert into app.board_write_receipts values(p_workspace,auth.uid(),'send_ideas',p_request,payload,made);
  return made;
end $$;
revoke all on function public.send_ideas_to_production(uuid,uuid,uuid[],uuid,uuid,date,uuid) from public, anon;
grant execute on function public.send_ideas_to_production(uuid,uuid,uuid[],uuid,uuid,date,uuid) to authenticated;
