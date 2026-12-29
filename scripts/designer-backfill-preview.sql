-- Read-only. Run before 20261229000100_designer_payables.sql to see the December thumbnails it will credit, and check
-- the list by hand. Designers are the ones assigned now: look for any changed since the video was approved.
select coalesce(pr.full_name, 'NO DESIGNER ASSIGNED') as designer,
  count(*) over (partition by t.designer_id) as designer_total,
  (e.approved_at at time zone e.timezone)::date as approved_on, e.job_code, e.project_title,
  coalesce(t.thumb_status::text, 'not set') as thumbnail_status
from public.editor_approval_entries e
left join public.project_thumbnails t on t.project_id = e.project_id
left join public.profiles pr on pr.id = t.designer_id
where e.kind = 'first' and e.billing_month >= date '2026-12-01'
order by pr.full_name nulls last, e.approved_at;
