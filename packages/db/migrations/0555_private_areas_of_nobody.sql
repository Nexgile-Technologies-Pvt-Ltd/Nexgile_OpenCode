-- QAL (#1865): a private area whose person's account is gone is shut to everybody until the sweep deletes it, also to work that has no reader.
--
-- `private_to` is null then, and the setting `app.private_reader` is empty for a transaction that reads for nobody (a job, an export of the
-- organisation). 0429 made null of the empty setting and compared the two: null and null are the same, so such an area was open to that
-- work for up to a day, and an export of the organisation held its pages. The setting stays an empty text now, which is nobody's id.
create or replace function private_area_shut(p_project uuid) returns boolean
language sql stable parallel safe security definer set search_path = pg_catalog, public as $$
  select exists (
    select 1 from public.spec_projects p
    where p.id = p_project and p.kind = 'private' and coalesce(current_setting('app.private_reader', true), '') <> 'platform'
      and p.private_to::text is distinct from coalesce(current_setting('app.private_reader', true), ''))
$$;

create or replace function private_areas_shut() returns setof uuid
language sql stable parallel safe security definer set search_path = pg_catalog, public cost 1 rows 100 as $$
  select p.id from public.spec_projects p
  where p.org_id = public.private_area_org() and p.kind = 'private' and coalesce(current_setting('app.private_reader', true), '') <> 'platform'
    and p.private_to::text is distinct from coalesce(current_setting('app.private_reader', true), '')
$$;
