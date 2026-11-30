-- Selecting Approved hands a project to Publishing. Only the later Scheduled selection queues a Buffer draft.
-- Leave any existing workspace-defined Approved status and existing project selections intact.
do $$
declare w record; at_sort int; seed text; updated_seed text;
begin
  for w in select id from public.workspaces loop
    if exists (select 1 from public.project_statuses where workspace_id = w.id and lower(btrim(label)) = 'approved') then continue; end if;
    select coalesce(min(sort) filter (where stage = 'publishing'), max(sort) + 1, 1)
      into at_sort from public.project_statuses where workspace_id = w.id;
    update public.project_statuses set sort = sort + 1 where workspace_id = w.id and sort >= at_sort;
    insert into public.project_statuses (workspace_id, label, stage, sort, color_token, is_system, editors_can_set)
      values (w.id, 'Approved', 'publishing', at_sort, 'green', false, false);
  end loop;

  seed := pg_get_functiondef('app.seed_workspace(uuid)'::regprocedure);
  updated_seed := replace(seed, $old$(ws, 'Scheduled', 'publishing', 5, 'pink', true),
    (ws, 'Live', 'publishing', 6, 'green', true)$old$,
    $new$(ws, 'Approved', 'publishing', 5, 'green', false),
    (ws, 'Scheduled', 'publishing', 6, 'pink', true),
    (ws, 'Live', 'publishing', 7, 'green', true)$new$);
  if updated_seed = seed then raise exception 'Publishing seed defaults have changed'; end if;
  execute updated_seed;
end $$;
