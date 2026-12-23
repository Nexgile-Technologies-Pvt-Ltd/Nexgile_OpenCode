-- SRC-3.2 (#899): the search by words over a million passages (docs/specs/knowledge.md, apps/platform-api/src/knowledge/retrieve.ts).
-- A connected library brings tens of thousands of files, and `knowledge_search_languages` (0160, 0209) ranked every passage that
-- matches a question: 200,000 of them for two common words of which one is enough, which took seconds.
--
-- While the files a person may read have no more than 10,000 passages, every match is ranked, as before, so what those
-- organisations find, and its order, stay as they are. Above that at most 10,000 passages are ranked for each language:
--
-- - A question that asks for one of several words is narrowed when its words are common: to all passages with its rarest
--   words, and to those that have several of the common ones. The score is still that of the whole question.
-- - Of what is left, the passages nearest to the start of their files are ranked, the newest first: a document that is
--   about something says so there.
-- - The files that a ticket or a document names (`p_prefer`) are always searched in full.
-- - Files that another one replaces (REG-2, `p_replaced`) are left out, or searched alone, before anything is narrowed.
--
-- How common a word is comes from the planner's statistics, and from counting where they say little (right after a large copy
-- they may be old). The queries are built when they run, so that each is planned for its own words and organisation, and run
-- without `jit`, which took three times as long to compile the plan as the plan took to run.

-- Kept in the row, compressed, as 0076 and 0160 do with the words of the other passages: reading them from elsewhere for every
-- passage that is ranked was half the time of a search. It is so for the passages written from now on.
alter table knowledge_chunks alter column tsv set storage main;

-- The rows the planner expects of `p_from`. For the function below alone.
create function search_rows_expected(p_from text) returns float8
language plpgsql volatile set search_path = pg_catalog, public as $$
declare
  v_plan json;
begin
  execute 'explain (format json) select 1 ' || p_from into v_plan;
  return (v_plan -> 0 -> 'Plan' ->> 'Plan Rows')::float8;
end
$$;

-- The passages with their scores: those of the generated column `tsv` when `p_config` is null (`p_unread`: only the ones that
-- no language was found for), those read with the configuration `p_config` otherwise. `p_replaced`: true: only those of the
-- files `p_files`, false: only those of the other files, null: all.
create function knowledge_search_passages(
  p_config text,
  p_query tsquery,
  p_unread boolean,
  p_org_files boolean,
  p_project_id uuid,
  p_prefer uuid[],
  p_replaced boolean,
  p_files uuid[]
) returns table (id bigint, file_id uuid, ordinal integer, score real)
language plpgsql volatile set search_path = pg_catalog, public set jit = off set work_mem = '16MB' as $$
declare
  c_ranked constant integer := 10000;
  -- a bound for one word that is nearly everywhere
  c_looked_at constant integer := 20000;
  -- a word that is in no more passages is rare
  c_rare constant integer := 2000;
  -- up to here the planner may only know that a word is none of the most common, so its passages are counted
  c_unsure constant integer := 10000;
  -- a narrowed question that finds fewer is widened again
  c_enough constant integer := 200;
  v_words constant text := case when p_config is null then 'tsv' else 'search_words' end;
  v_readable text;
  v_match text;
  -- which files; the planner is asked without it, because a few files among many change little
  v_files text := '';
  v_found bigint;
  v_many boolean := false;
  v_part text;
  v_rows float8;
  v_sum integer := 0;
  v_parts text[] := string_to_array(p_query::text, ' | ');
  v_rare text[] := '{}';
  v_common text[] := '{}';
  v_with integer;
  v_query tsquery := p_query;
begin
  if p_replaced and coalesce(cardinality(p_files), 0) = 0 then
    return;
  elsif cardinality(p_files) > 0 and p_replaced is not null then
    v_files := case when p_replaced then ' and c.file_id = any ($3)' else ' and c.file_id <> all ($3)' end;
  end if;
  v_readable := format('from public.knowledge_chunks c where c.org_id = %L and %s', nullif(current_setting('app.org_id', true), '')::uuid,
    case
      when not coalesce(p_org_files, false) then format('c.project_id = %L', p_project_id)
      when p_project_id is null then 'c.project_id is null'
      else format('(c.project_id is null or c.project_id = %L)', p_project_id)
    end);
  v_match := v_readable
    || case when p_config is not null then format(' and %L = any(c.search_configs)', p_config) when p_unread then ' and c.search_words is null' else '' end
    || format(' and c.%I @@ ', v_words) || '%L::tsquery';

  -- one of several words, and more passages than are ranked have one? Not a list of alternatives when a bar stands inside
  -- brackets or a quoted word
  if cardinality(v_parts) > 1 and not exists (
    select 1 from unnest(v_parts) p
    where length(replace(p, '(', '')) <> length(replace(p, ')', '')) or length(replace(p, '''', '')) % 2 <> length(p) % 2)
  then
    execute format('select count(*) from (select 1 %s limit %s) s', v_readable || v_files, c_ranked + 1) into v_found using p_query, p_prefer, p_files;
    if v_found > c_ranked then
      v_many := search_rows_expected(format(v_match, p_query)) > c_ranked;
      if not v_many then
        execute format('select count(*) from (select 1 %s limit %s) s', format(v_match, p_query) || v_files, c_ranked + 1) into v_found using p_query, p_prefer, p_files;
        v_many := v_found > c_ranked;
      end if;
    end if;
  end if;
  if v_many then
    -- the rarest first, as many as can be ranked together
    for v_part, v_rows in
      select w.part, w.expected from (select distinct p.part, search_rows_expected(format(v_match, p.part)) as expected from unnest(v_parts) p(part)) w order by w.expected, w.part
    loop
      if v_rows <= c_unsure then
        execute format('select count(*) from (select 1 %s limit %s) s', format(v_match, v_part) || v_files, c_rare + 1) into v_rows using p_query, p_prefer, p_files;
      end if;
      if v_rows <= c_rare and v_sum + v_rows <= c_ranked then
        v_sum := v_sum + v_rows::integer;
        v_rare := v_rare || v_part;
      else
        v_common := v_common || format('(%s)', v_part);
      end if;
    end loop;
    v_query := null;
    if cardinality(v_common) > 0 then
      -- of the common ones, two, or as many together as it takes to have few enough; fewer again when that finds too little
      v_with := least(2, cardinality(v_common));
      while v_with < cardinality(v_common) and search_rows_expected(format(v_match, array_to_string(v_common[:v_with], ' & '))) > c_ranked loop
        v_with := v_with + 1;
      end loop;
      loop
        v_query := array_to_string(v_common[:v_with], ' & ')::tsquery;
        exit when v_with = 1 or v_sum >= c_enough;
        execute format('select count(*) from (select 1 %s limit %s) s', format(v_match, v_query) || v_files, c_enough) into v_found using p_query, p_prefer, p_files;
        exit when v_sum + v_found >= c_enough;
        v_with := v_with - 1;
      end loop;
    end if;
  end if;

  -- a passage may come from more than one of these
  if v_query is not null then
    return query execute format($q$
      select c.id, c.file_id, c.ordinal, ts_rank_cd(c.%I, $1)
      from (
        -- their places in the table alone are sorted: with their words they would not fit into the memory of a sort
        select m.at from (select c.ctid as at, c.id, c.ordinal %s limit %s) m order by m.ordinal, m.id desc limit %s
      ) s
      join public.knowledge_chunks c on c.ctid = s.at
    $q$, v_words, format(v_match, v_query) || v_files, c_looked_at, c_ranked - v_sum) using p_query, p_prefer, p_files;
  end if;
  if cardinality(v_rare) > 0 then
    return query execute format('select c.id, c.file_id, c.ordinal, ts_rank_cd(c.%I, $1) %s', v_words, format(v_match, array_to_string(v_rare, ' | ')) || v_files) using p_query, p_prefer, p_files;
  end if;
  if cardinality(p_prefer) > 0 then
    return query execute format('select c.id, c.file_id, c.ordinal, ts_rank_cd(c.%I, $1) %s and c.file_id = any ($2)', v_words, format(v_match, p_query) || v_files) using p_query, p_prefer, p_files;
  end if;
end
$$;

create or replace function knowledge_search_languages(
  p_english tsquery,
  p_configs text[],
  p_queries tsquery[],
  p_org_files boolean,
  p_project_id uuid,
  p_prefer uuid[],
  p_hits_per_file integer,
  p_limit integer,
  p_replaced boolean
) returns table (file_id uuid, name text, version integer, project_id uuid, heading_path text[], text text, score real)
language sql volatile security definer set search_path = pg_catalog, public as $$
  with replaced as materialized (
    -- a file is replaced while the one that counts can be found where it can (0209)
    select array_agg(f.id) as ids
    from public.knowledge_files f
    join public.knowledge_files w on w.id = f.superseded_by and w.org_id = f.org_id
      and w.status in ('ready', 'uploading', 'processing', 'held') and (w.project_id is null or w.project_id = f.project_id)
    where p_replaced is not null and f.superseded_by is not null and f.org_id = nullif(current_setting('app.org_id', true), '')::uuid
  ),
  matched as (
    select m.id, m.file_id, m.ordinal, m.score, 0::bigint as n
    from replaced r
    cross join lateral public.knowledge_search_passages(null, p_english, p_configs is not null, p_org_files, p_project_id, p_prefer, p_replaced, r.ids) m
    where p_english is not null
    union all
    select m.id, m.file_id, m.ordinal, m.score, l.n
    from replaced r
    cross join unnest(p_configs, p_queries) with ordinality as l(config, query, n)
    cross join lateral public.knowledge_search_passages(l.config, l.query, false, p_org_files, p_project_id, p_prefer, p_replaced, r.ids) m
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
    order by preferred desc, r.score desc, r.file_id, r.n
    limit p_limit
  )
  select p.file_id, p.name, c.version, p.project_id, c.heading_path, c.text, p.score
  from page p
  join public.knowledge_chunks c on c.id = p.id and c.org_id = nullif(current_setting('app.org_id', true), '')::uuid
  order by p.preferred desc, p.score desc, p.file_id, p.n
$$;

revoke all on function search_rows_expected(text) from public;
revoke all on function knowledge_search_passages(text, tsquery, boolean, boolean, uuid, uuid[], boolean, uuid[]) from public;

-- The one before `p_replaced` (0209), for the release that still asks it: what it calls is volatile now.
alter function knowledge_search_languages(tsquery, text[], tsquery[], boolean, uuid, uuid[], integer, integer) volatile;
