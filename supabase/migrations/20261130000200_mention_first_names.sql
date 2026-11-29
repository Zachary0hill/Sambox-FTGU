-- "@jerald the caption should be ..." notified nobody (Dev Note: "when i tag someone in comments, is there a way for
-- them to be notified?"). The trigger only matched the whole name the picker inserts ("@Jerald Balite"), so a first
-- name typed by hand resolved to no one, silently.
--
-- A first name now counts when exactly one person who can read the comment has it. Two Johns on a project still need
-- the full name (the picker), so a mention never reaches the wrong person. Matching stays case-insensitive and
-- bounded by non-alphanumerics: an email address is not a mention and @Sam does not match @Samantha.
-- lib/studio/vals.js (bodyParts) draws the same chips.
create or replace function app.comment_mentions()
returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.mentions := '{}';
  if position('@' in new.body) = 0 then return new; end if;
  with people as (
    select pf.id, app.mention_label(pf) as label, lower(split_part(btrim(app.mention_label(pf)), ' ', 1)) as first
    from public.projects pr
    join public.workspace_members m on m.workspace_id = pr.workspace_id and m.status = 'active'
    join public.profiles pf on pf.id = m.user_id
    where pr.id = new.project_id and pf.id is distinct from new.author_id
      and app.can_mention(new.project_id, pf.id, new.internal)
  )
  select coalesce(array_agg(p.id), '{}') into new.mentions
  from people p
  where new.body ~* ('(^|[^[:alnum:]])@' || regexp_replace(p.label, '([^[:alnum:][:space:]])', '\\\1', 'g') || '($|[^[:alnum:]])')
    or (length(p.first) >= 2
      and (select count(*) from people q where q.first = p.first) = 1
      and new.body ~* ('(^|[^[:alnum:]])@' || regexp_replace(p.first, '([^[:alnum:][:space:]])', '\\\1', 'g') || '($|[^[:alnum:]])'));
  return new;
end $$;
revoke execute on function app.comment_mentions() from public, anon, authenticated;
