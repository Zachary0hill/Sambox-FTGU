-- An "Approved" project status at the end of Post Production (Dev Note: 'Status update here should say "approved"
-- when in post production, once its approved it goes to publishing'). The board went Editing -> Sponsor Review ->
-- Scheduled with nothing to say "the cut is signed off, ready to schedule".
--
-- Added to every workspace that has no status of that name, right after its last Post Production status. It is an
-- ordinary status (not built in), so a Super Admin can rename, recolor, move or delete it in Workspace Settings.
-- Moving a project on to Scheduled still queues the Buffer draft (20261124000200_buffer_drafts.sql).
do $$
declare w record; at_sort int;
begin
  for w in select id from public.workspaces loop
    if exists (select 1 from public.project_statuses where workspace_id = w.id and lower(btrim(label)) = 'approved') then continue; end if;
    select max(sort) into at_sort from public.project_statuses where workspace_id = w.id and stage = 'post_production';
    if at_sort is null then continue; end if;
    update public.project_statuses set sort = sort + 1 where workspace_id = w.id and sort > at_sort;
    insert into public.project_statuses (workspace_id, label, stage, sort, color_token, is_system, editors_can_set)
      values (w.id, 'Approved', 'post_production', at_sort + 1, 'green', false, false);
  end loop;
end $$;
