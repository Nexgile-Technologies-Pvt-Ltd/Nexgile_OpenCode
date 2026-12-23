-- SRC-6 (#908): the search asks once which files of limited lists are hidden (apps/platform-api/src/knowledge/retrieve.ts).
--
-- The two functions below are as 0269 has them, but for how they ask `hidden_knowledge_files()` (0257). As a joined subquery the
-- planner put the function into the condition of each file, and a search that found 1,000 passages asked it 1,000 times (0.5 s of
-- a search over 50,000 files). As a value of its own it is asked once for a statement, as the policies ask it.
--
-- Expand only: nothing else of the functions changes.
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
language sql volatile security definer set search_path = pg_catalog, public as $$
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
      and f.id <> all ((select public.hidden_knowledge_files())::uuid[]) and (f.attached_to is null or f.attached_to <> all ((select public.hidden_knowledge_files())::uuid[]))
    order by preferred desc, r.score desc, r.file_id, r.n
    limit p_limit
  )
  select p.file_id, p.name, c.version, p.project_id, c.heading_path, c.text, p.score
  from page p
  join public.knowledge_chunks c on c.id = p.id and c.org_id = nullif(current_setting('app.org_id', true), '')::uuid
  order by p.preferred desc, p.score desc, p.file_id, p.n
$$;

create or replace function knowledge_file_matches(
  p_english tsquery,
  p_configs text[],
  p_queries tsquery[],
  p_org_files boolean,
  p_project_id uuid,
  p_files uuid[],
  p_per_file integer
) returns table (id bigint, file_id uuid, ordinal integer, matches integer)
language sql volatile security definer set search_path = pg_catalog, public as $$
  with looked as materialized (
    select array_agg(f.id) as files
    from public.knowledge_files f
    where f.org_id = nullif(current_setting('app.org_id', true), '')::uuid and f.id = any (p_files)
      and (f.access_state = 'open' or (select current_setting('app.file_reader', true)) = 'platform' or (f.access_state = 'mirrored' and f.readers_id in (select public.knowledge_readable())))
      and f.id <> all ((select public.hidden_knowledge_files())::uuid[]) and (f.attached_to is null or f.attached_to <> all ((select public.hidden_knowledge_files())::uuid[]))
  ),
  matched as (
    select distinct on (m.file_id, m.ordinal) m.id, m.file_id, m.ordinal
    from (
      select w.id, w.file_id, w.ordinal
      from looked k
      cross join lateral public.knowledge_search_passages(null, p_english, p_configs is not null, p_org_files, p_project_id, null, true, k.files) w
      where p_english is not null
      union all
      select w.id, w.file_id, w.ordinal
      from looked k
      cross join unnest(p_configs, p_queries) as l(config, query)
      cross join lateral public.knowledge_search_passages(l.config, l.query, false, p_org_files, p_project_id, null, true, k.files) w
    ) m
    order by m.file_id, m.ordinal
  )
  select n.id, n.file_id, n.ordinal, n.matches
  from (
    select m.*, row_number() over (partition by m.file_id order by m.ordinal) as place, (count(*) over (partition by m.file_id))::integer as matches from matched m
  ) n
  where n.place <= p_per_file
  order by n.file_id, n.ordinal
$$;
