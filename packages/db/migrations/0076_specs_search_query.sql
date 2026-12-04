-- SPC-14: the query of the search in Specs (apps/platform-api/src/specs/search/query.ts) as one function, so it can use
-- the GIN index `spec_search_chunks_tsv`.
--
-- As SAG-02's knowledge_search (0072) explains: under row-level security PostgreSQL checks the org_isolation policy
-- before any condition that is not leakproof, and `@@` is not, so `tsv @@ query` cannot be an index condition and every
-- chunk of the organisation would be read. The function runs as its owner (the migrating role, which sees every row
-- through the `platform_roles` policy) and applies org_isolation's own condition itself: every row it reads (chunk,
-- document, work item) has `org_id = app.org_id` of the calling transaction (`Db.withOrg`). With no organisation set it
-- finds nothing.
--
-- The caller decides who may read what before it calls: `p_projects` are the projects the person can view (SPC-01's
-- effective role, computed in the same transaction), and only their chunks are read. The filters of the search box
-- (`in:`, `spec:`, `kind:`, `status:`, `assignee:me`, `is:open|resolved`) are the other parameters; null means "any".
--
-- Order: the work item whose key is the query (`p_key`), then the documents of the spec whose slug is the query
-- (`p_slug_specs`; their first chunk is found even without the word), then chunks whose heading path or item title
-- holds the words, then `ts_rank_cd`. The page's snippets come from `ts_headline` with two private-use characters
-- (U+E000, U+E001, removed from chunk text when it is indexed) around each matched word; the caller turns them into
-- ranges, so no HTML ever leaves the database.
--
-- Speed (the issue's target: 300 ms at the 95th percentile with 200,000 chunks in one organisation). A word in many
-- chunks (a product name) is ranked in every chunk that holds it, so what each matched row costs decides the time:
-- - `tsv` stays in the row (`main`: compressed in place only when the row is still too large), and `text`, read only
--   for the snippets of the page, leaves the row first (`external`, not compressed). With `tsv` in the TOAST table (the
--   default for a row this size), a word in a fifth of 200,000 chunks was slower in every measurement, each matched
--   row's `tsv` read through the TOAST index. Rows written before this migration keep their layout
--   until they are written again (the table is new: it holds nothing yet where 0075 has just run).
-- - The organisation is read once (`org`), the heading test is `@@` with the query's words limited to weight A (the
--   heading path) instead of a second ranking, the slug's opening chunks are a second branch that runs only when
--   `p_slug_specs` is given (an `or` in one condition would read an index of every document chunk on each search),
--   and the GIN index is the only index the main branch reads.
-- A SQL function's statement is planned without its parameter values (a generic plan): `Bitmap Index Scan on
-- spec_search_chunks_tsv` there; search.integration.ts prints it with 200,000 chunks.
--
-- The function only reads, names its tables with their schema, fixes its search_path, and only the request role may
-- call it.

alter table spec_search_chunks alter column tsv set storage main, alter column text set storage external;

create function spec_search(
  p_query tsquery,
  p_projects uuid[],
  p_types text[],
  p_spec_ids uuid[],
  p_kinds text[],
  p_statuses text[],
  p_assignee uuid,
  p_resolved boolean,
  p_key text,
  p_slug_specs uuid[],
  p_limit integer,
  p_offset integer
) returns table (
  id bigint,
  object_type text,
  object_id uuid,
  project_id uuid,
  document_id uuid,
  spec_id uuid,
  heading_path text,
  anchor jsonb,
  snippet text,
  updated_at timestamptz
)
language sql stable security definer set search_path = pg_catalog, public as $$
  with org as materialized (
    select nullif(current_setting('app.org_id', true), '')::uuid as id
  ),
  -- the query with each word limited to weight A, the heading path: `'lock' & 'account'` becomes
  -- `'lock':A & 'account':A` (websearch_to_tsquery writes every word quoted, with no weight or prefix of its own)
  q as materialized (
    select regexp_replace(p_query::text, '(''(?:[^''\\]|''''|\\.)*'')', '\1:A', 'g')::tsquery as heading
  ),
  -- `is true` keeps the organisation and project conditions out of the index scan: combined with the GIN scan they
  -- would read every entry of the organisation in spec_search_chunks_org_id_project_id_idx on each search (15 ms at
  -- 200,000 chunks, more as it grows); as filters they cost nothing
  matched as (
    select c.id, c.object_type, c.object_id, c.document_id, c.spec_id, c.anchor, c.text, c.tsv
    from public.spec_search_chunks c
    where c.tsv @@ p_query and (c.org_id = (select org.id from org)) is true and (c.project_id = any(p_projects)) is true
    union all
    select c.id, c.object_type, c.object_id, c.document_id, c.spec_id, c.anchor, c.text, c.tsv
    from public.spec_search_chunks c
    where p_slug_specs is not null and c.org_id = (select org.id from org) and c.spec_id = any(p_slug_specs)
      and c.object_type = 'document' and c.chunk_index = 0 and c.project_id = any(p_projects) and not (c.tsv @@ p_query)
  ),
  hits as (
    select m.id,
      coalesce(p_key is not null and m.object_type = 'work_item' and m.anchor ->> 'key' = p_key, false) as key_hit,
      coalesce(m.spec_id = any(p_slug_specs), false) as slug_hit,
      (m.tsv @@ (select q.heading from q)
        or (m.object_type = 'work_item' and to_tsvector('english', split_part(m.text, E'\n', 1)) @@ p_query)) as title_hit,
      ts_rank_cd(m.tsv, p_query) as score
    from matched m
    where (p_types is null or m.object_type = any(p_types))
      and (p_spec_ids is null or m.spec_id = any(p_spec_ids))
      and (p_resolved is null or (m.object_type = 'comment' and (m.anchor ->> 'resolved')::boolean = p_resolved))
      and (p_kinds is null or exists (
        select 1 from public.spec_documents d
        where d.org_id = (select org.id from org) and d.id = m.document_id and d.kind = any(p_kinds)))
      and ((p_statuses is null and p_assignee is null) or (m.object_type = 'work_item' and exists (
        select 1 from public.work_items w
        where w.org_id = (select org.id from org) and w.id = m.object_id
          and (p_statuses is null or w.status = any(p_statuses))
          and (p_assignee is null or w.assignee_user_id = p_assignee))))
  ),
  page as (
    select * from hits
    order by key_hit desc, slug_hit desc, title_hit desc, score desc, id
    limit p_limit offset p_offset
  )
  select c.id, c.object_type, c.object_id, c.project_id, c.document_id, c.spec_id, c.heading_path, c.anchor,
    ts_headline('english', c.text, p_query,
      'MaxFragments=2, MaxWords=24, MinWords=8, ShortWord=2, FragmentDelimiter=" … ", StartSel="' || chr(57344)
        || '", StopSel="' || chr(57345) || '"') as snippet,
    c.updated_at
  from page p
  join public.spec_search_chunks c on c.id = p.id and c.org_id = (select org.id from org)
  order by p.key_hit desc, p.slug_hit desc, p.title_hit desc, p.score desc, p.id
$$;
revoke all on function spec_search(tsquery, uuid[], text[], uuid[], text[], text[], uuid, boolean, text, uuid[], integer, integer) from public;
grant execute on function spec_search(tsquery, uuid[], text[], uuid[], text[], text[], uuid, boolean, text, uuid[], integer, integer) to nexgile_app;
