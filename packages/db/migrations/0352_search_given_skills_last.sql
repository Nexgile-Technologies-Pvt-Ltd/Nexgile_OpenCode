-- The search in Specs (SPC-14, #1180): the passages of the skills that every project is given (`skill_source`, 0108) come
-- after everything else that holds the words. Forty of them stand in each project, so an organisation with ten projects got
-- ten copies of one built-in skill before its own first document. A skill that a team wrote itself ranks as before.
--
-- As in 0293, with `given`: read once from the partial index of 0109, some forty rows for each project searched.
create or replace function spec_search_languages(
  p_english tsquery,
  p_configs text[],
  p_queries tsquery[],
  p_whole boolean,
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
  whole boolean,
  updated_at timestamptz
)
language sql stable security definer set search_path = pg_catalog, public as $$
  with org as materialized (
    select nullif(current_setting('app.org_id', true), '')::uuid as id
  ),
  -- SGN-7: what somebody who sees parts of projects has in them; nobody else's search asks for more than the first
  part as materialized (
    select public.area_open() as is_open
  ),
  -- the skills that every project is given from the catalogue (0108): none of them is what the company wrote
  given as materialized (
    select d.id from public.spec_documents d
    where d.org_id = (select org.id from org) and d.project_id = any(p_projects) and d.skill_source is not null and d.deleted_at is null
  ),
  languages as materialized (
    select l.config, l.query, l.n from unnest(p_configs, p_queries) with ordinality as l(config, query, n)
  ),
  asked as materialized (
    select a.config, a.query,
      -- every word with weight A: a prefix (a question of one character) keeps its mark after the weight
      replace(regexp_replace(a.query::text, '(''(?:[^''\\]|''''|\\.)*'')', '\1:A', 'g'), ':A:*', ':*A')::tsquery as heading
    from (select 'tsv' as config, p_english as query union all select l.config, l.query from languages l) a
  ),
  matched as (
    select c.id, c.object_type, c.object_id, c.project_id, c.document_id, c.spec_id, c.anchor, c.text, c.tsv as words, 'tsv' as config
    from public.spec_search_chunks c
    where c.tsv @@ p_english and (p_configs is null or c.search_words is null)
      and (c.org_id = (select org.id from org)) is true and (c.project_id = any(p_projects)) is true
    union all
    select c.id, c.object_type, c.object_id, c.project_id, c.document_id, c.spec_id, c.anchor, c.text, c.search_words, l.config
    from languages l
    join public.spec_search_chunks c on c.search_words @@ l.query
    where l.config = any(c.search_configs)
      and (c.org_id = (select org.id from org)) is true and (c.project_id = any(p_projects)) is true
      and (cardinality(c.search_configs) = 1 or not exists (
        select 1 from languages b where b.n < l.n and b.config = any(c.search_configs) and c.search_words @@ b.query))
    union all
    -- a spec's slug, and an item's key, typed alone: found whatever the words
    select c.id, c.object_type, c.object_id, c.project_id, c.document_id, c.spec_id, c.anchor, c.text, coalesce(c.search_words, c.tsv), 'tsv'
    from public.spec_search_chunks c
    where p_slug_specs is not null and c.org_id = (select org.id from org) and c.spec_id = any(p_slug_specs)
      and c.object_type = 'document' and c.chunk_index = 0 and c.project_id = any(p_projects)
      and not coalesce(c.tsv @@ p_english and (p_configs is null or c.search_words is null), false)
      and not exists (select 1 from languages l where l.config = any(c.search_configs) and c.search_words @@ l.query)
    union all
    select c.id, c.object_type, c.object_id, c.project_id, c.document_id, c.spec_id, c.anchor, c.text, coalesce(c.search_words, c.tsv), 'tsv'
    from public.spec_search_chunks c
    where p_key is not null and c.org_id = (select org.id from org) and c.object_type = 'test_case'
      and c.anchor ->> 'key' = p_key and c.project_id = any(p_projects)
      and not coalesce(c.tsv @@ p_english and (p_configs is null or c.search_words is null), false)
      and not exists (select 1 from languages l where l.config = any(c.search_configs) and c.search_words @@ l.query)
  ),
  hits as (
    select m.id, m.config,
      coalesce(p_key is not null and m.object_type in ('work_item', 'test_case') and m.anchor ->> 'key' = p_key, false) as key_hit,
      coalesce(m.spec_id = any(p_slug_specs), false) as slug_hit,
      (m.object_type = 'document' and m.document_id in (select given.id from given)) as is_given,
      coalesce(m.words @@ a.heading
        or (m.object_type in ('work_item', 'test_case')
          and to_tsvector((case m.config when 'tsv' then 'english' else m.config end)::regconfig, split_part(m.text, E'\n', 1)) @@ a.query), false) as title_hit,
      coalesce(ts_rank_cd(m.words, a.query), 0) as score
    from matched m
    join asked a on a.config = m.config
    where (p_types is null or m.object_type = any(p_types))
      and ((select part.is_open from part) or m.project_id <> all ((select array(select public.area_projects()))::uuid[])
        or m.document_id in (select public.area_documents())
        or (m.object_type = 'work_item' and m.object_id in (select public.area_items()))
        or (m.object_type = 'test_case' and m.object_id in (select public.area_cases())))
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
    order by key_hit desc, slug_hit desc, is_given, title_hit desc, score desc, id
    limit p_limit offset p_offset
  )
  select c.id, c.object_type, c.object_id, c.project_id, c.document_id, c.spec_id, c.heading_path, c.anchor,
    case when s.whole then c.text else
      ts_headline((case p.config when 'tsv' then 'english' else p.config end)::regconfig, c.text, coalesce(a.query, ''::tsquery),
        'MaxFragments=2, MaxWords=24, MinWords=8, ShortWord=2, FragmentDelimiter=" … ", StartSel="' || chr(57344)
          || '", StopSel="' || chr(57345) || '"') end as snippet,
    s.whole,
    c.updated_at
  from page p
  join asked a on a.config = p.config
  join public.spec_search_chunks c on c.id = p.id and c.org_id = (select org.id from org)
  cross join lateral (select p_whole or coalesce('simple' = any(c.search_configs), false) as whole) s
  order by p.key_hit desc, p.slug_hit desc, p.is_given, p.title_hit desc, p.score desc, p.id
$$;
