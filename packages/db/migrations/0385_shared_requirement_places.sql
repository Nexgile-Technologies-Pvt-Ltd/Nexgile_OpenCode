-- The places that use shared requirements (0312), with each table read once. Joined directly, PostgreSQL went through all sources of
-- the organisation again for each place while its statistics did not know rows that were just written, and asked
-- limited_list_org() for each pair: more than 15 seconds for 500 places, so the page answered with an error (#1710).
create or replace function shared_requirement_places(p_shared uuid[]) returns table (shared_id uuid, source_id uuid, project_id uuid, state text)
language sql stable security definer set search_path = pg_catalog, public as $$
  with used as materialized (
    select s.* from public.requirement_source_shared s where s.org_id = (select public.limited_list_org()) and s.shared_id = any (p_shared)
  ), sources as materialized (
    select r.id, r.document_id from public.requirement_sources r
    where r.org_id = (select public.limited_list_org()) and r.id = any (array(select u.source_id from used u))
      and r.activated_at is not null and r.removed_at is null and r.anchor_gone_at is null
  ), documents as materialized (
    select d.id from public.spec_documents d
    join public.spec_projects p on p.org_id = d.org_id and p.id = d.project_id and p.archived_at is null
    left join public.specs c on c.org_id = d.org_id and c.id = d.spec_id
    where d.org_id = (select public.limited_list_org()) and d.id = any (array(select r.document_id from sources r))
      and d.deleted_at is null and (d.spec_id is null or c.deleted_at is null)
  )
  select s.shared_id, s.source_id, s.project_id,
    case when q.withdrawn_at is not null then case when s.kept_of = q.changed_at then 'kept' else 'withdrawn' end
      when s.different_version = q.version then 'different' when s.version >= q.version then 'same' else 'changed' end
  from used s
  join public.shared_requirements q on q.org_id = s.org_id and q.id = s.shared_id
  join sources r on r.id = s.source_id
  join documents d on d.id = r.document_id
$$;
