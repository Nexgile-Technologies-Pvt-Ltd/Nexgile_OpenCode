-- LNG-2: knowledge passages and Search in Specs are read, and asked, with the word rules of the language each passage is
-- written in ("Rechnung" finds "Rechnungen"), and Chinese, Japanese, Korean and Thai by pairs of characters
-- (apps/platform-api/src/text-search/).
--
-- search_configs: the text search configurations the passage is read with (as text: a regconfig column would stop
-- pg_upgrade); null for a passage not looked at yet, which is searched as before until the job `search.languages` reads
-- it. search_words: its words in those configurations. It is null, and the generated column `tsv` is searched as before,
-- for a passage that is English alone, so an English-only organisation keeps its results, their order and its index as
-- they are. `tsv` stays for the others too: the release before this one searches it, and so does this one while the
-- kill switch `specs.search_languages` is off.
--
-- organizations.search_configs: the configurations its passages use beside `english`, which a question is asked in.
-- knowledge_files.languages: the languages found in the file; language: the one a person chose instead, null for none.
--
-- Expand only: nullable columns and constant defaults, so no table is rewritten; the checks on the two large tables are
-- not validated, since every row they are added to is null there. The indexes are built in 0161, concurrently.
alter table organizations add column search_configs text[] not null default '{}'
  check (search_configs <@ array['simple', 'german', 'french', 'spanish', 'italian', 'dutch', 'portuguese']);

alter table knowledge_files add column languages text[] not null default '{}'
  check (languages <@ array['en', 'de', 'fr', 'es', 'it', 'nl', 'pt', 'ja', 'zh', 'ko', 'th']);
alter table knowledge_files add column language text
  check (language in ('en', 'de', 'fr', 'es', 'it', 'nl', 'pt', 'ja', 'zh', 'ko', 'th'));

alter table knowledge_chunks add column search_configs text[];
alter table knowledge_chunks add column search_words tsvector;
alter table knowledge_chunks add constraint knowledge_chunks_search_configs_check
  check (search_configs <@ array['simple', 'english', 'german', 'french', 'spanish', 'italian', 'dutch', 'portuguese'] and cardinality(search_configs) >= 1) not valid;
alter table spec_search_chunks add column search_configs text[];
alter table spec_search_chunks add column search_words tsvector;
alter table spec_search_chunks add constraint spec_search_chunks_search_configs_check
  check (search_configs <@ array['simple', 'english', 'german', 'french', 'spanish', 'italian', 'dutch', 'portuguese'] and cardinality(search_configs) >= 1) not valid;

-- Kept in the row, compressed, as 0076 does with spec_search_chunks.tsv: a passage in Chinese or Japanese has a word for
-- each character, and reading those from elsewhere for every passage a question matches doubled the time of the search.
alter table knowledge_chunks alter column search_words set storage main;
alter table spec_search_chunks alter column search_words set storage main;

-- The words of a text in each configuration, one after the other.
create function search_words(p_configs text[], p_text text) returns tsvector
language plpgsql stable set search_path = pg_catalog, public as $$
declare
  words tsvector := '';
  config text;
begin
  foreach config in array p_configs loop
    words := words || to_tsvector(config::regconfig, p_text);
  end loop;
  return words;
end
$$;

-- A Specs passage's words with the weights its `tsv` has: the heading path as written (A), the text in its languages (B)
-- and as written (C). The pairs of its runs come first, so their positions stay those `runVector` counted.
create function spec_search_words(p_heading text, p_text text, p_configs text[], p_heading_runs text, p_runs text) returns tsvector
language sql stable set search_path = pg_catalog, public as $$
  select setweight(coalesce(p_runs, '')::tsvector, 'C')
    || setweight(coalesce(p_heading_runs, '')::tsvector || to_tsvector('simple', coalesce(p_heading, '')), 'A')
    || setweight(public.search_words(p_configs, p_text), 'B')
    || setweight(to_tsvector('simple', p_text), 'C')
$$;

-- A question (`readQuestion`) in one configuration: `p_groups` are the alternatives (`or`), each with the words and
-- phrases as websearch_to_tsquery reads them, the excluded ones apart, and the runs as tsquery literals. With
-- `p_as_written` each word may also be there as it was typed. Null when there is no word to look for: nothing but stop
-- words of the configuration, or excluded words.
create function search_query(p_config text, p_groups jsonb, p_as_written boolean) returns tsquery
language plpgsql stable set search_path = pg_catalog, public as $$
declare
  config regconfig := p_config::regconfig;
  answer tsquery;
  part tsquery;
  term tsquery;
  item jsonb;
  words text;
  found boolean := false;
begin
  for item in select value from jsonb_array_elements(p_groups) loop
    part := websearch_to_tsquery(config, item ->> 'words');
    found := found or numnode(part) > 0 or item ->> 'runs' is not null;
    if p_as_written then
      part := part || websearch_to_tsquery('simple', item ->> 'words');
    end if;
    if item ->> 'runs' is not null then
      part := part && (item ->> 'runs')::tsquery;
    end if;
    for words in select value from jsonb_array_elements_text(item -> 'not') loop
      term := websearch_to_tsquery(config, words);
      if numnode(term) > 0 then
        part := part && !!term;
      end if;
    end loop;
    for words in select value from jsonb_array_elements_text(item -> 'not_runs') loop
      part := part && !!(words::tsquery);
    end loop;
    if numnode(part) > 0 then
      answer := case when answer is null then part else answer || part end;
    end if;
  end loop;
  return case when found and querytree(answer) <> 'T' then answer end;
end
$$;

revoke all on function search_words(text[], text) from public;
revoke all on function spec_search_words(text, text, text[], text, text) from public;
revoke all on function search_query(text, jsonb, boolean) from public;
grant execute on function search_words(text[], text) to nexgile_app;
grant execute on function spec_search_words(text, text, text[], text, text) to nexgile_app;
grant execute on function search_query(text, jsonb, boolean) to nexgile_app;

-- 0072's knowledge_search for passages of several languages. `p_english` is asked of the passages `tsv` serves, and each
-- of `p_queries` of the passages read with its configuration in `p_configs`; a passage read with several is found once,
-- by the first that matches. `p_configs` null (the kill switch is off): every passage by `tsv`, exactly 0072's search.
create function knowledge_search_languages(
  p_english tsquery,
  p_configs text[],
  p_queries tsquery[],
  p_org_files boolean,
  p_project_id uuid,
  p_prefer uuid[],
  p_hits_per_file integer,
  p_limit integer
) returns table (file_id uuid, name text, version integer, project_id uuid, heading_path text[], text text, score real)
language sql stable security definer set search_path = pg_catalog, public as $$
  with languages as materialized (
    select l.config, l.query, l.n from unnest(p_configs, p_queries) with ordinality as l(config, query, n)
  ),
  matched as (
    select c.id, c.file_id, c.ordinal, ts_rank_cd(c.tsv, p_english) as score
    from public.knowledge_chunks c
    where c.org_id = nullif(current_setting('app.org_id', true), '')::uuid
      and c.tsv @@ p_english
      and (p_configs is null or c.search_words is null)
      and ((p_org_files and c.project_id is null) or c.project_id = p_project_id)
    union all
    select c.id, c.file_id, c.ordinal, ts_rank_cd(c.search_words, l.query) as score
    from languages l
    join public.knowledge_chunks c on c.search_words @@ l.query
    where c.org_id = nullif(current_setting('app.org_id', true), '')::uuid
      and l.config = any(c.search_configs)
      and ((p_org_files and c.project_id is null) or c.project_id = p_project_id)
      and (cardinality(c.search_configs) = 1 or not exists (
        select 1 from languages b where b.n < l.n and b.config = any(c.search_configs) and c.search_words @@ b.query))
  ),
  ranked as (
    select m.*, row_number() over (partition by m.file_id order by m.score desc, m.ordinal) as n from matched m
  ),
  -- the texts are read for the hits alone: a common word matches tens of thousands of passages
  page as (
    select r.*, f.name, f.project_id, coalesce(r.file_id = any(p_prefer), false) as preferred
    from ranked r
    join public.knowledge_files f on f.id = r.file_id and f.org_id = nullif(current_setting('app.org_id', true), '')::uuid
    where r.n <= p_hits_per_file and f.status in ('ready', 'uploading', 'processing')
    order by preferred desc, r.score desc, r.file_id, r.n
    limit p_limit
  )
  select p.file_id, p.name, c.version, p.project_id, c.heading_path, c.text, p.score
  from page p
  join public.knowledge_chunks c on c.id = p.id and c.org_id = nullif(current_setting('app.org_id', true), '')::uuid
  order by p.preferred desc, p.score desc, p.file_id, p.n
$$;
revoke all on function knowledge_search_languages(tsquery, text[], tsquery[], boolean, uuid, uuid[], integer, integer) from public;
grant execute on function knowledge_search_languages(tsquery, text[], tsquery[], boolean, uuid, uuid[], integer, integer) to nexgile_app;

-- 0096's spec_search for passages of several languages, asked as above. A passage's snippet is marked with the
-- configuration that found it; one with runs of characters without spaces, and every one when `p_whole` (the question
-- has such runs), comes back whole and unmarked (`whole`), since ts_headline takes a run for one word: highlight.ts
-- marks it. Everything else is 0096's function unchanged.
create function spec_search_languages(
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
    select c.id, c.object_type, c.object_id, c.document_id, c.spec_id, c.anchor, c.text, c.tsv as words, 'tsv' as config
    from public.spec_search_chunks c
    where c.tsv @@ p_english and (p_configs is null or c.search_words is null)
      and (c.org_id = (select org.id from org)) is true and (c.project_id = any(p_projects)) is true
    union all
    select c.id, c.object_type, c.object_id, c.document_id, c.spec_id, c.anchor, c.text, c.search_words, l.config
    from languages l
    join public.spec_search_chunks c on c.search_words @@ l.query
    where l.config = any(c.search_configs)
      and (c.org_id = (select org.id from org)) is true and (c.project_id = any(p_projects)) is true
      and (cardinality(c.search_configs) = 1 or not exists (
        select 1 from languages b where b.n < l.n and b.config = any(c.search_configs) and c.search_words @@ b.query))
    union all
    -- a spec's slug, and an item's key, typed alone: found whatever the words
    select c.id, c.object_type, c.object_id, c.document_id, c.spec_id, c.anchor, c.text, coalesce(c.search_words, c.tsv), 'tsv'
    from public.spec_search_chunks c
    where p_slug_specs is not null and c.org_id = (select org.id from org) and c.spec_id = any(p_slug_specs)
      and c.object_type = 'document' and c.chunk_index = 0 and c.project_id = any(p_projects)
      and not coalesce(c.tsv @@ p_english and (p_configs is null or c.search_words is null), false)
      and not exists (select 1 from languages l where l.config = any(c.search_configs) and c.search_words @@ l.query)
    union all
    select c.id, c.object_type, c.object_id, c.document_id, c.spec_id, c.anchor, c.text, coalesce(c.search_words, c.tsv), 'tsv'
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
      coalesce(m.words @@ a.heading
        or (m.object_type in ('work_item', 'test_case')
          and to_tsvector((case m.config when 'tsv' then 'english' else m.config end)::regconfig, split_part(m.text, E'\n', 1)) @@ a.query), false) as title_hit,
      coalesce(ts_rank_cd(m.words, a.query), 0) as score
    from matched m
    join asked a on a.config = m.config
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
  order by p.key_hit desc, p.slug_hit desc, p.title_hit desc, p.score desc, p.id
$$;
revoke all on function spec_search_languages(tsquery, text[], tsquery[], boolean, uuid[], text[], uuid[], text[], text[], uuid, boolean, text, uuid[], integer, integer) from public;
grant execute on function spec_search_languages(tsquery, text[], tsquery[], boolean, uuid[], text[], uuid[], text[], text[], uuid, boolean, text, uuid[], integer, integer) to nexgile_app;
