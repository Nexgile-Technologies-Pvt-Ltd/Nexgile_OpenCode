-- SRC-3.2, #1712: which of the passages with the same score come first (apps/platform-api/src/knowledge/retrieve.ts).
--
-- A question that needs only one of its words (`a | b | c`, an agent's) gives every passage with one word, once, the same score. The oldest
-- file came first among them, so ten older files with a word that is everywhere filled the page before the one passage with the word that
-- is nowhere else. Now the passage with the word that the fewest of them have comes first, within its file too, and the oldest file after
-- that. The scores stay as they are.
--
-- Only passages that share a score of the page are looked at again. Every other question is asked with the statement of 0333, unchanged.
-- The function is in plpgsql, so that a connection plans each of the two once, and not at every search.
create or replace function knowledge_search_languages(
  p_english tsquery,
  p_configs text[],
  p_queries tsquery[],
  p_org_files boolean,
  p_project_id uuid,
  p_prefer uuid[],
  p_hits_per_file integer,
  p_limit integer,
  p_aside text[],
  p_standing text
) returns table (file_id uuid, name text, version integer, project_id uuid, heading_path text[], text text, score real)
language plpgsql volatile security definer set search_path = pg_catalog, public set plan_cache_mode = force_generic_plan set jit = off as $$
#variable_conflict use_column
declare
  -- One of several words? Not when a bar stands inside brackets or a quoted word (as in knowledge_search_passages)
  v_several constant boolean := exists (select 1 from unnest(array[p_english] || p_queries) q where q::text like '% | %') and not exists (
    select 1 from unnest(array[p_english] || p_queries) q cross join lateral unnest(string_to_array(q::text, ' | ')) p
    where length(replace(p, '(', '')) <> length(replace(p, ')', '')) or length(replace(p, '''', '')) % 2 <> length(p) % 2);
begin
  if not v_several then
    return query
    with looked as materialized (
      select l.only_these, l.files from public.knowledge_search_files(p_org_files, p_project_id, p_aside, p_standing) l
    ),
    matched as (
      select m.id, m.file_id, m.ordinal, m.score, 0::bigint as n
      from looked k
      cross join lateral public.knowledge_search_passages(null, p_english, p_configs is not null, p_org_files, p_project_id, p_prefer, k.only_these, k.files) m
      where p_english is not null
      union all
      select m.id, m.file_id, m.ordinal, m.score, l.n
      from looked k
      cross join unnest(p_configs, p_queries) with ordinality as l(config, query, n)
      cross join lateral public.knowledge_search_passages(l.config, l.query, false, p_org_files, p_project_id, p_prefer, k.only_these, k.files) m
    ),
    -- each passage once; one of several languages is scored by the first of them that finds it
    once as (
      select distinct on (m.id) m.id, m.file_id, m.ordinal, m.score from matched m order by m.id, m.n
    ),
    ranked as (
      select o.*, row_number() over (partition by o.file_id order by o.score desc, o.ordinal) as n from once o
    ),
    -- the texts are read for the hits alone: a common word matches tens of thousands of passages
    page as (
      select r.*, f.name, f.project_id, coalesce(r.file_id = any(p_prefer), false) as preferred
      from ranked r
      join public.knowledge_files f on f.id = r.file_id and f.org_id = nullif(current_setting('app.org_id', true), '')::uuid
      where r.n <= p_hits_per_file and f.status in ('ready', 'uploading', 'processing', 'held')
        -- once more: a file may have come, or been closed, since the list above was made
        and (f.access_state = 'open' or (select current_setting('app.file_reader', true)) = 'platform' or (f.access_state = 'mirrored' and f.readers_id in (select public.knowledge_readable())))
        and (f.source_id is null or f.source_id <> all ((select public.shared_sources_beside(p_project_id))::uuid[])) and (f.attached_to is null or f.id <> all ((select public.attached_in_sources(public.shared_sources_beside(p_project_id)))::uuid[]))
        and f.id <> all ((select public.hidden_knowledge_files())::uuid[]) and (f.attached_to is null or f.attached_to <> all ((select public.hidden_knowledge_files())::uuid[]))
        and not public.labels_among(f.label_id, f.source_label_ids, f.inner_label_ids, (select public.kept_labels())) and (f.attached_to is null or f.id <> all ((select public.attached_in_labels(public.kept_labels()))::uuid[]))
      order by preferred desc, r.score desc, r.file_id, r.n
      limit p_limit
    )
    select p.file_id, p.name, c.version, p.project_id, c.heading_path, c.text, p.score
    from page p
    join public.knowledge_chunks c on c.id = p.id and c.org_id = nullif(current_setting('app.org_id', true), '')::uuid
    order by p.preferred desc, p.score desc, p.file_id, p.n;
    return;
  end if;
  return query
  with looked as materialized (
    select l.only_these, l.files from public.knowledge_search_files(p_org_files, p_project_id, p_aside, p_standing) l
  ),
  matched as (
    select m.id, m.file_id, m.ordinal, m.score, 0::bigint as n
    from looked k
    cross join lateral public.knowledge_search_passages(null, p_english, p_configs is not null, p_org_files, p_project_id, p_prefer, k.only_these, k.files) m
    where p_english is not null
    union all
    select m.id, m.file_id, m.ordinal, m.score, l.n
    from looked k
    cross join unnest(p_configs, p_queries) with ordinality as l(config, query, n)
    cross join lateral public.knowledge_search_passages(l.config, l.query, false, p_org_files, p_project_id, p_prefer, k.only_these, k.files) m
  ),
  -- each passage once; one of several languages is scored by the first of them that finds it
  once as materialized (
    select distinct on (m.id) m.id, m.file_id, m.ordinal, m.score, m.n as language from matched m order by m.id, m.n
  ),
  files as materialized (
    select f.id, f.name, f.project_id, coalesce(f.id = any(p_prefer), false) as preferred
    from public.knowledge_files f
    where f.id in (select o.file_id from once o) and f.org_id = nullif(current_setting('app.org_id', true), '')::uuid
      and f.status in ('ready', 'uploading', 'processing', 'held')
      -- once more: a file may have come, or been closed, since the list above was made
      and (f.access_state = 'open' or (select current_setting('app.file_reader', true)) = 'platform' or (f.access_state = 'mirrored' and f.readers_id in (select public.knowledge_readable())))
      and (f.source_id is null or f.source_id <> all ((select public.shared_sources_beside(p_project_id))::uuid[])) and (f.attached_to is null or f.id <> all ((select public.attached_in_sources(public.shared_sources_beside(p_project_id)))::uuid[]))
      and f.id <> all ((select public.hidden_knowledge_files())::uuid[]) and (f.attached_to is null or f.attached_to <> all ((select public.hidden_knowledge_files())::uuid[]))
      and not public.labels_among(f.label_id, f.source_label_ids, f.inner_label_ids, (select public.kept_labels())) and (f.attached_to is null or f.id <> all ((select public.attached_in_labels(public.kept_labels()))::uuid[]))
  ),
  -- the lowest score of the page
  least as (
    select min(s.score) as score
    from (
      select r.score
      from (select o.*, row_number() over (partition by o.file_id order by o.score desc) as n from once o) r
      join files f on f.id = r.file_id
      where r.n <= p_hits_per_file
      order by f.preferred desc, r.score desc
      limit p_limit
    ) s
  ),
  words as materialized (
    select q.language, w.word::tsquery as word, row_number() over () as i
    from (select 0::bigint as language, p_english as query union all select l.n, l.query from unnest(p_queries) with ordinality as l(query, n)) q
    cross join lateral unnest(string_to_array(q.query::text, ' | ')) w(word)
  ),
  -- what can be on the page, in whichever order those of one score come, and which of the words each has
  near as materialized (
    select a.id, a.file_id, a.ordinal, a.score, array(select w.i from words w where w.language = a.language and a.words @@ w.word) as has
    from (
      select o.*, case when o.language = 0 then c.tsv else c.search_words end as words
      from once o
      join public.knowledge_chunks c on c.id = o.id and c.org_id = nullif(current_setting('app.org_id', true), '')::uuid
      where o.score >= (select l.score from least l) and o.file_id in (select f.id from files f)
      offset 0
    ) a
  ),
  -- in how many of them each word is, at its place
  counts as materialized (
    select array(
      select coalesce(n.passages, 0)
      from words w left join (select h.i, count(*) as passages from near a cross join unnest(a.has) h(i) group by h.i) n on n.i = w.i
      order by w.i
    ) as passages
  ),
  ranked as (
    select r.*, row_number() over (partition by r.file_id order by r.score desc, r.rarest, r.ordinal) as n
    from (select a.*, (select min(k.passages[h.i]) from counts k cross join unnest(a.has) h(i)) as rarest from near a) r
  ),
  page as (
    select r.*, f.name, f.project_id, f.preferred
    from ranked r join files f on f.id = r.file_id
    where r.n <= p_hits_per_file
    order by f.preferred desc, r.score desc, r.rarest, r.file_id, r.n
    limit p_limit
  )
  select p.file_id, p.name, c.version, p.project_id, c.heading_path, c.text, p.score
  from page p
  join public.knowledge_chunks c on c.id = p.id and c.org_id = nullif(current_setting('app.org_id', true), '')::uuid
  order by p.preferred desc, p.score desc, p.rarest, p.file_id, p.n;
end
$$;
