-- SAG-02: the knowledge search (apps/platform-api/src/knowledge/retrieve.ts) as one function, so it can use the GIN
-- index `knowledge_chunks_tsv`.
--
-- Under row-level security PostgreSQL evaluates the org_isolation policy before any condition of the query that is not
-- leakproof, and `@@` (`ts_match_vq`) is not: the planner cannot make `tsv @@ query` an index condition and reads every
-- chunk of the organisation instead (about 130 ms for 50,000 chunks on the local stack; through the index, about
-- 8 ms). Marking `@@` leakproof needs a superuser, so the search runs as the function's owner, the migrating role, which
-- sees every row through the `platform_roles` policy, and the function applies org_isolation's own condition itself:
-- every row it reads, chunk and file, has `org_id = app.org_id` of the calling transaction (`Db.withOrg`). With no
-- organisation set it finds nothing. The caller still checks who may read which files first (knowledge.read, the
-- project and organisation scopes it passes in), exactly as before.
--
-- The function only reads, names its tables with their schema, fixes its search_path, and only the request role may
-- call it.

create function knowledge_search(
  p_query tsquery,
  p_org_files boolean,
  p_project_id uuid,
  p_prefer uuid[],
  p_hits_per_file integer,
  p_limit integer
) returns table (file_id uuid, name text, version integer, project_id uuid, heading_path text[], text text, score real)
language sql stable security definer set search_path = pg_catalog, public as $$
  with ranked as (
    select c.file_id, c.version, c.heading_path, c.text, ts_rank_cd(c.tsv, p_query) as score,
      row_number() over (partition by c.file_id order by ts_rank_cd(c.tsv, p_query) desc, c.ordinal) as n
    from public.knowledge_chunks c
    where c.org_id = nullif(current_setting('app.org_id', true), '')::uuid
      and c.tsv @@ p_query
      and ((p_org_files and c.project_id is null) or c.project_id = p_project_id)
  )
  select r.file_id, f.name, r.version, f.project_id, r.heading_path, r.text, r.score
  from ranked r
  join public.knowledge_files f on f.id = r.file_id and f.org_id = nullif(current_setting('app.org_id', true), '')::uuid
  where r.n <= p_hits_per_file and f.status in ('ready', 'uploading', 'processing')
  order by (r.file_id = any(p_prefer)) desc, r.score desc, r.file_id, r.n
  limit p_limit
$$;
revoke all on function knowledge_search(tsquery, boolean, uuid, uuid[], integer, integer) from public;
grant execute on function knowledge_search(tsquery, boolean, uuid, uuid[], integer, integer) to nexgile_app;
