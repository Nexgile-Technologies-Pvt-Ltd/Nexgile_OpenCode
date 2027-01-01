-- EAS-5 (#2279): one search with a tab for each kind (apps/platform-api/src/specs/search/everywhere, docs/specs/search.md).
--
-- 1. Messages of Feedback are passages of the search in Specs too: one each, of its key, its title and its text. Their languages are read
--    in the program, so the job `specs.search.verify` writes those that were there before. The release before this one asks for all types
--    at once, meets them, and leaves them out, since it knows no page for them.
-- 2. `spec_search_everywhere` counts what every tab has and gives the best passages of each, or a page of one.
-- 3. `knowledge_search_places` does the same with the passages of Knowledge, which stay where they are.
--
-- Both functions read past the policies, as those they come from do (0417, 0387), and ask for themselves who may see what. They answer one
-- jsonb: the counts are there also when a page is empty. Expand only.

alter table spec_search_chunks drop constraint spec_search_chunks_object_type_check;
alter table spec_search_chunks add constraint spec_search_chunks_object_type_check
  check (object_type in ('document', 'comment', 'work_item', 'test_case', 'open_point', 'feedback')) not valid;
alter table spec_search_chunks validate constraint spec_search_chunks_object_type_check;
alter table spec_search_chunks drop constraint spec_search_chunks_check;
alter table spec_search_chunks add constraint spec_search_chunks_check
  check ((object_type in ('work_item', 'test_case', 'open_point', 'feedback')) = (document_id is null)) not valid;
alter table spec_search_chunks validate constraint spec_search_chunks_check;

create function feedback_search_forget() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  delete from public.spec_search_chunks where org_id = old.org_id and object_type = 'feedback' and object_id = old.id;
  return null;
end
$$;
revoke all on function feedback_search_forget() from public;
create trigger feedback_items_search_forget after delete on feedback_items for each row execute function feedback_search_forget();

-- The passages of the search in Specs, by tab.
--
-- p_exact: the words as they were typed (weights A and C hold a passage's words as they stand there); what has them comes before what has
-- only another form of them. p_feedback: the projects whose messages this person may read. p_tab null: the first p_limit of every tab, with
-- no more than two of one page, comment thread or item among them before the others; else the page of that one tab. p_named: objects that
-- were found by their name; the best passage of each comes first, and those that have one are given back, so that nothing is counted twice.
--
-- The order within a tab: a key, a slug or a name that was typed, not a skill that every project is given, what holds today before what is retired,
-- canceled, dismissed or a duplicate, the exact words, words of a heading or a title, the rank.
create function spec_search_everywhere(
  p_english tsquery,
  p_configs text[],
  p_queries tsquery[],
  p_exact tsquery,
  p_whole boolean,
  p_projects uuid[],
  p_feedback uuid[],
  p_types text[],
  p_spec_ids uuid[],
  p_kinds text[],
  p_statuses text[],
  p_assignee uuid,
  p_resolved boolean,
  p_key text,
  p_slug_specs uuid[],
  p_since timestamptz,
  p_named uuid[],
  p_tab text,
  p_limit integer,
  p_offset integer
) returns jsonb
language sql stable security definer set search_path = pg_catalog, public set jit = off as $$
  with org as materialized (
    select nullif(current_setting('app.org_id', true), '')::uuid as id
  ),
  part as materialized (
    select public.area_open() as is_open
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
  -- 0417's passages: by the English words, by those of the other languages, and by a slug or a key that was typed alone
  matched as (
    select c.id, c.object_type, c.object_id, c.project_id, c.document_id, c.spec_id, c.anchor, c.updated_at, c.tsv as words, 'tsv' as config
    from public.spec_search_chunks c
    where c.tsv @@ p_english and array[c.org_id] @> array[(select org.id from org)] and (p_configs is null or c.search_words is null)
      and (c.org_id = (select org.id from org)) is true and (c.project_id = any(p_projects)) is true
    union all
    select c.id, c.object_type, c.object_id, c.project_id, c.document_id, c.spec_id, c.anchor, c.updated_at, c.search_words, l.config
    from languages l
    join public.spec_search_chunks c on c.search_words @@ l.query and array[c.org_id] @> array[(select org.id from org)]
    where l.config = any(c.search_configs)
      and (c.org_id = (select org.id from org)) is true and (c.project_id = any(p_projects)) is true
      and (cardinality(c.search_configs) = 1 or not exists (
        select 1 from languages b where b.n < l.n and b.config = any(c.search_configs) and c.search_words @@ b.query))
    union all
    select c.id, c.object_type, c.object_id, c.project_id, c.document_id, c.spec_id, c.anchor, c.updated_at, coalesce(c.search_words, c.tsv), 'tsv'
    from public.spec_search_chunks c
    where p_slug_specs is not null and c.org_id = (select org.id from org) and c.spec_id = any(p_slug_specs)
      and c.object_type = 'document' and c.chunk_index = 0 and c.project_id = any(p_projects)
      and not coalesce(c.tsv @@ p_english and (p_configs is null or c.search_words is null), false)
      and not exists (select 1 from languages l where l.config = any(c.search_configs) and c.search_words @@ l.query)
    union all
    select c.id, c.object_type, c.object_id, c.project_id, c.document_id, c.spec_id, c.anchor, c.updated_at, coalesce(c.search_words, c.tsv), 'tsv'
    from public.spec_search_chunks c
    where p_key is not null and c.org_id = (select org.id from org) and c.object_type = 'test_case'
      and c.anchor ->> 'key' = p_key and c.project_id = any(p_projects)
      and not coalesce(c.tsv @@ p_english and (p_configs is null or c.search_words is null), false)
      and not exists (select 1 from languages l where l.config = any(c.search_configs) and c.search_words @@ l.query)
  ),
  seen as (
    select m.*, d.kind as document_kind, d.retired_at is not null as is_retired, d.skill_source is not null as is_given
    from matched m
    -- one at a time: from an estimate of one row a join would compare every passage with every document
    left join lateral (
      select d.kind, d.retired_at, d.skill_source from public.spec_documents d where d.org_id = (select org.id from org) and d.id = m.document_id limit 1
    ) d on m.document_id is not null
    where (p_types is null or m.object_type = any(p_types))
      -- a message is as old as it came, or came once more; its passage may be written later
      and (p_since is null or case when m.object_type = 'feedback'
        then exists (select 1 from public.feedback_items f where f.org_id = (select org.id from org) and f.id = m.object_id and coalesce(f.last_at, f.created_at) >= p_since)
        else m.updated_at >= p_since end)
      and (m.object_type <> 'feedback' or m.project_id = any(p_feedback))
      -- 0417: a comment that only members read is no hit of a guest
      and (m.object_type <> 'comment' or (select public.no_guest()) or exists (
        select 1 from public.spec_comments sc join public.spec_comment_threads t on t.org_id = sc.org_id and t.id = sc.thread_id
        where sc.org_id = (select org.id from org) and sc.id = m.object_id and not t.members_only))
      -- SGN-7: of a project that they see parts of, those parts
      and ((select part.is_open from part) or m.project_id <> all ((select array(select public.area_projects()))::uuid[])
        or m.document_id in (select public.area_documents())
        or (m.object_type = 'work_item' and m.object_id in (select public.area_items()))
        or (m.object_type = 'test_case' and m.object_id in (select public.area_cases())))
      and (p_spec_ids is null or m.spec_id = any(p_spec_ids))
      and (p_resolved is null or (m.object_type = 'comment' and (m.anchor ->> 'resolved')::boolean = p_resolved))
      and (p_kinds is null or d.kind = any(p_kinds))
      and ((p_statuses is null and p_assignee is null) or (m.object_type = 'work_item' and exists (
        select 1 from public.work_items w
        where w.org_id = (select org.id from org) and w.id = m.object_id
          and (p_statuses is null or w.status = any(p_statuses))
          and (p_assignee is null or w.assignee_user_id = p_assignee))))
  ),
  hits as materialized (
    select m.id, m.config, m.object_type, m.object_id, m.document_id,
      case m.object_type
        when 'comment' then 'comments'
        when 'test_case' then 'tests'
        when 'feedback' then 'feedback'
        when 'document' then case
          when m.document_kind in ('design', 'system_design', 'contract') then 'designs'
          when m.document_kind = 'tasks' then 'work'
          when m.document_kind = 'skill' then 'skills'
          else 'requirements' end
        else 'work' end collate "C" as tab,
      coalesce(p_key is not null and m.object_type in ('work_item', 'test_case', 'open_point', 'feedback') and m.anchor ->> 'key' = p_key, false) as key_hit,
      coalesce(m.object_type = 'document' and m.spec_id = any(p_slug_specs), false) as slug_hit,
      coalesce(m.object_id = any(p_named), false) as is_named,
      (m.object_type = 'document' and coalesce(m.is_given, false)) as is_given,
      coalesce(m.is_retired, false) as is_retired,
      coalesce(m.words @@ p_exact, false) as exact_hit,
      coalesce(m.words @@ a.heading, false) as heading_hit,
      coalesce(ts_rank_cd(m.words, a.query), 0) as score
    from seen m
    join asked a on a.config = m.config
  ),
  counted as (
    select h.*, row_number() over (
      partition by h.tab order by h.key_hit desc, h.slug_hit desc, h.is_named desc, h.is_given, h.is_retired, h.exact_hit desc, h.heading_hit desc, h.score desc, h.id) as w
    from hits h where p_tab is null or h.tab = p_tab
  ),
  -- only of the best 400 of each kind is asked what has to be read elsewhere: whether it still counts, and whether its title has the words.
  -- The others come after them, in the order of what is known, on whichever page they are
  weighed as materialized (
    select h.*,
      case when h.w > 400 then h.is_retired else case h.object_type
        when 'work_item' then exists (select 1 from public.work_items w where w.org_id = (select org.id from org) and w.id = h.object_id and w.status = 'canceled')
        when 'test_case' then exists (select 1 from public.test_cases t where t.org_id = (select org.id from org) and t.id = h.object_id and t.status = 'deprecated')
        when 'open_point' then exists (select 1 from public.open_points o where o.org_id = (select org.id from org) and o.id = h.object_id and o.state in ('dismissed', 'wrong'))
        when 'feedback' then exists (select 1 from public.feedback_items f where f.org_id = (select org.id from org) and f.id = h.object_id and f.status = 'duplicate')
        else h.is_retired end end as is_past,
      h.heading_hit or (h.w <= 400 and h.object_type in ('work_item', 'test_case', 'open_point', 'feedback') and coalesce((
        select to_tsvector((case h.config when 'tsv' then 'english' else h.config end)::regconfig, split_part(c.text, E'\n', 1)) @@ a.query
        from public.spec_search_chunks c join asked a on a.config = h.config where c.id = h.id and c.org_id = (select org.id from org)), false)) as title_hit
    from counted h where h.w <= greatest(400, p_offset + p_limit)
  ),
  placed as (
    select h.*, row_number() over (
      partition by h.tab, coalesce(h.document_id, h.object_id) order by h.key_hit desc, h.slug_hit desc, h.exact_hit desc, h.title_hit desc, h.score desc, h.id) as of_object
    from weighed h
  ),
  ranked as (
    select p.*, row_number() over (
      partition by p.tab
      order by (p_tab is null and p.of_object > 2), p.key_hit desc, p.slug_hit desc, (p.is_named and p.of_object = 1) desc, (p.w > 400), p.is_given, p.is_past, p.exact_hit desc, p.title_hit desc, p.score desc, p.id) as n
    from placed p
  ),
  page as materialized (
    select r.* from ranked r where r.n > p_offset and r.n <= p_offset + p_limit
  ),
  shown as (
    select p.tab, p.n, jsonb_build_object(
      'tab', p.tab, 'id', c.id::text, 'objectType', c.object_type, 'objectId', c.object_id, 'projectId', c.project_id, 'documentId', c.document_id, 'specId', c.spec_id,
      'headingPath', c.heading_path, 'anchor', c.anchor, 'updatedAt', c.updated_at, 'whole', s.whole,
      'snippet', case when s.whole or a.query is null then c.text else
        ts_headline((case p.config when 'tsv' then 'english' else p.config end)::regconfig, c.text, a.query,
          'MaxFragments=2, MaxWords=24, MinWords=8, ShortWord=2, FragmentDelimiter=" … ", StartSel="' || chr(57344)
            || '", StopSel="' || chr(57345) || '"') end,
      'isNamed', p.key_hit or p.slug_hit or (p.is_named and p.of_object = 1), 'isPast', p.is_past, 'exactHit', p.exact_hit, 'titleHit', p.title_hit) as hit
    from page p
    join asked a on a.config = p.config
    join public.spec_search_chunks c on c.id = p.id and c.org_id = (select org.id from org)
    cross join lateral (select p_whole or coalesce('simple' = any(c.search_configs), false) as whole) s
  )
  select jsonb_build_object(
    'counts', coalesce((select jsonb_object_agg(t.tab, t.n) from (select h.tab, count(*) as n from hits h group by h.tab) t), '{}'),
    'named', coalesce((select jsonb_agg(distinct h.object_id) from hits h where h.is_named), '[]'),
    'hits', coalesce((select jsonb_agg(s.hit order by s.tab, s.n) from shown s), '[]'))
$$;
revoke all on function spec_search_everywhere(tsquery, text[], tsquery[], tsquery, boolean, uuid[], uuid[], text[], uuid[], text[], text[], uuid, boolean, text, uuid[], timestamptz, uuid[], text, integer, integer) from public;
grant execute on function spec_search_everywhere(tsquery, text[], tsquery[], tsquery, boolean, uuid[], uuid[], text[], uuid[], text[], text[], uuid, boolean, text, uuid[], timestamptz, uuid[], text, integer, integer) to nexgile_app;

-- The passages of Knowledge in several places, counted and in one list.
--
-- p_org_files and p_projects: the places, each as `knowledge_search_languages` takes one: the organisation's own files, a project's, or both
-- together. Which files of a place this reader finds is asked place by place of `knowledge_search_files` (0429), and only where a passage
-- matches. At most p_hits_per_file passages of a file count and are shown. p_aside: the kinds of files that are set aside (`replaced`,
-- `withdrawn`); they come after the others, and before them those that do not hold on p_today (null: that is not asked). Of the 300 best
-- passages, those with the words as they were typed (p_exact) come first.
--
-- `stale`: how many passages count of the files whose source was not asked for p_stale_minutes who may read them (SRC-6.3): who asks takes
-- away those that it could not ask about.
create function knowledge_search_places(
  p_english tsquery,
  p_configs text[],
  p_queries tsquery[],
  p_exact tsquery,
  p_org_files boolean[],
  p_projects uuid[],
  p_aside text[],
  p_today date,
  p_since timestamptz,
  p_named uuid[],
  p_stale_minutes integer,
  p_hits_per_file integer,
  p_limit integer,
  p_offset integer
) returns jsonb
language plpgsql volatile security definer set search_path = pg_catalog, public set jit = off as $$
#variable_conflict use_column
declare
  c_exact constant integer := 300;
  v_org constant uuid := nullif(current_setting('app.org_id', true), '')::uuid;
  v_all constant boolean := coalesce(current_setting('app.file_reader', true), '') = 'platform';
  v_hidden constant uuid[] := public.hidden_knowledge_files();
  v_kept constant uuid[] := public.kept_labels();
  v_answer jsonb;
begin
  with languages as materialized (
    select l.config, l.query, l.n from unnest(p_configs, p_queries) with ordinality as l(config, query, n)
  ),
  -- where anything matches at all; null: the organisation's own files
  found as materialized (
    select distinct c.project_id from public.knowledge_chunks c
    where c.org_id = v_org and c.tsv @@ p_english and (p_configs is null or c.search_words is null)
    union
    select distinct c.project_id from languages l join public.knowledge_chunks c on c.org_id = v_org and c.search_words @@ l.query
    where l.config = any(c.search_configs)
  ),
  places as materialized (
    select p.org_files, p.project_id, p.n from unnest(p_org_files, p_projects) with ordinality as p(org_files, project_id, n)
    where exists (select 1 from found f where f.project_id = p.project_id or (p.org_files and f.project_id is null))
  ),
  looked as materialized (
    select p.*, l.only_these, l.files, b.beside, public.attached_in_sources(b.beside) as attached
    from places p
    cross join lateral public.knowledge_search_files(p.org_files, p.project_id, '{}', null) l
    cross join lateral (select public.shared_sources_beside(p.project_id) as beside) b
  ),
  matched as (
    select m.id, m.file_id, m.ordinal, m.score, 0::bigint as n, k.n as place
    from looked k
    cross join lateral public.knowledge_search_passages(null, p_english, p_configs is not null, k.org_files, k.project_id, '{}', k.only_these, k.files) m
    where p_english is not null
    union all
    select m.id, m.file_id, m.ordinal, m.score, l.n, k.n
    from looked k
    cross join languages l
    cross join lateral public.knowledge_search_passages(l.config, l.query, false, k.org_files, k.project_id, '{}', k.only_these, k.files) m
  ),
  -- each passage once; one of several languages is scored by the first of them that finds it
  once as materialized (
    select distinct on (m.id) m.id, m.file_id, m.ordinal, m.score, m.place from matched m order by m.id, m.n, m.place
  ),
  files as materialized (
    select f.id, f.name, f.project_id, o.place, o.passages, d.changed_at,
      f.access_state = 'mirrored' and (f.access_checked_at is null or f.access_checked_at < now() - make_interval(mins => p_stale_minutes)) as is_stale,
      f.superseded_by is not null or f.source_state = 'withdrawn' as may_be_aside,
      p_today is not null and (coalesce(f.valid_to < p_today, false) or coalesce(f.valid_from > p_today, false)) as is_past
    from (select o.file_id, min(o.place) as place, count(*)::integer as passages from once o group by o.file_id) o
    join looked k on k.n = o.place
    join public.knowledge_files f on f.id = o.file_id and f.org_id = v_org
    left join public.knowledge_versions v on v.org_id = v_org and v.file_id = f.id and v.version = f.current_version
    cross join lateral (select coalesce(v.source_modified_at, v.uploaded_at, f.updated_at) as changed_at) d
    where f.status in ('ready', 'uploading', 'processing', 'held')
      and (p_since is null or d.changed_at >= p_since)
      -- once more, as in 0387: a file may have come, or been closed, since the lists above were made
      and (f.access_state = 'open' or v_all or (f.access_state = 'mirrored' and f.readers_id in (select public.knowledge_readable())))
      and (f.source_id is null or f.source_id <> all (k.beside)) and (f.attached_to is null or f.id <> all (k.attached))
      and f.id <> all (v_hidden) and (f.attached_to is null or f.attached_to <> all (v_hidden))
      and not public.labels_among(f.label_id, f.source_label_ids, f.inner_label_ids, v_kept) and (f.attached_to is null or f.id <> all (public.attached_in_labels(v_kept)))
  ),
  aside as materialized (
    select a.id, max(a.standing) as standing
    from (select distinct f.place from files f where f.may_be_aside) w
    join looked k on k.n = w.place
    cross join lateral (
      select unnest(l.files) as id, 2 as standing from public.knowledge_search_files(k.org_files, k.project_id, p_aside, 'withdrawn') l where 'withdrawn' = any(p_aside)
      union all
      select unnest(l.files), 3 from public.knowledge_search_files(k.org_files, k.project_id, p_aside, 'replaced') l where 'replaced' = any(p_aside)
    ) a
    group by a.id
  ),
  standing as materialized (
    select f.*, coalesce(a.standing, case when f.is_past then 1 else 0 end) as standing from files f left join aside a on a.id = f.id
  ),
  exact as materialized (
    select b.id
    from (
      select o.id from once o join standing s on s.id = o.file_id where p_exact is not null order by s.standing, o.score desc, o.id limit c_exact
    ) b
    join public.knowledge_chunks c on c.id = b.id and c.org_id = v_org
    where to_tsvector('simple', c.heading_text || ' ' || c.text) @@ p_exact
  ),
  ranked as (
    select o.id, o.file_id, o.score, e.id is not null as is_exact,
      row_number() over (partition by o.file_id order by (e.id is not null) desc, o.score desc, o.ordinal) as of_file
    from once o left join exact e on e.id = o.id
  ),
  page as materialized (
    select r.*, s.name, s.project_id, s.standing, s.passages, s.changed_at,
      row_number() over (order by s.standing, (r.of_file = 1 and coalesce(r.file_id = any(p_named), false)) desc, r.is_exact desc, r.score desc, r.file_id, r.of_file) as n
    from ranked r join standing s on s.id = r.file_id
    where r.of_file <= p_hits_per_file
  )
  select jsonb_build_object(
    'count', coalesce((select sum(least(s.passages, p_hits_per_file)) from standing s), 0),
    'named', coalesce((select jsonb_agg(s.id) from standing s where s.id = any(p_named)), '[]'),
    'stale', coalesce((select jsonb_object_agg(s.id, least(s.passages, p_hits_per_file)) from (select * from standing s where s.is_stale order by s.id limit 1000) s), '{}'),
    'hits', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id::text, 'fileId', p.file_id, 'name', p.name, 'version', c.version, 'projectId', p.project_id, 'headingPath', c.heading_path, 'text', c.text,
        'score', p.score, 'changedAt', p.changed_at, 'passages', p.passages, 'isPast', p.standing > 0, 'exactHit', p.is_exact, 'isNamed', p.of_file = 1 and coalesce(p.file_id = any(p_named), false)) order by p.n)
      from page p join public.knowledge_chunks c on c.id = p.id and c.org_id = v_org
      where p.n > p_offset and p.n <= p_offset + p_limit), '[]'))
  into v_answer;
  return v_answer;
end
$$;
revoke all on function knowledge_search_places(tsquery, text[], tsquery[], tsquery, boolean[], uuid[], text[], date, timestamptz, uuid[], integer, integer, integer, integer) from public;
grant execute on function knowledge_search_places(tsquery, text[], tsquery[], tsquery, boolean[], uuid[], text[], date, timestamptz, uuid[], integer, integer, integer, integer) to nexgile_app;
