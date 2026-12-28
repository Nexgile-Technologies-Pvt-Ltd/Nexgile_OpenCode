-- KNW-3 (#1942): an area only for one person, in a project (apps/platform-api/src/specs/private-areas/, docs/specs/private-area.md,
-- docs/adr/0036-private-areas.md).
--
-- A private area is a hidden project of its own (`spec_projects.kind` `private`), as the organisation's knowledge project of 0105 is:
-- its pages, files, folders and recordings have this project's id and not the id of the project it belongs to, so whatever reads "the
-- project" (its lists, counts, searches, exports, jobs, releases) leaves them out without knowing of them.
--   private_of: the project it belongs to; it goes with that project.
--   private_to: whose area it is. Null once their account is gone: then nobody opens it, and the next sweep deletes it.
--   private_left_at: since when its person has had no role on the project any more. It is deleted 30 days later; whoever comes
--     back before finds it as it was.
--
-- The rule in the database: the setting `app.private_reader` says whose areas a transaction shows: a person's, `platform` for
-- the work that scripts/__tests__/private-area-readers.test.ts lists, or nobody's. A release that does not know the setting
-- sees no area at all. The policy `private_area` asks it on every table that can hold something of an area; the functions of the
-- search, which read as their owner, ask it themselves. It is restrictive: it only takes rows away.
--
-- knowledge_files.only_opened_by: who added the file, while nobody else has opened it: it can still be kept private. Null: somebody
-- else has, or it is not known (all rows of before).
--
-- Expand only: nullable columns, wider checks, new functions and policies; the functions of the search keep what they take and give.
alter table spec_projects drop constraint if exists spec_projects_kind_check;
alter table spec_projects add constraint spec_projects_kind_check check (kind in ('project', 'org_knowledge', 'programme', 'private')) not valid;
alter table spec_projects validate constraint spec_projects_kind_check;
alter table spec_projects
  add column private_of uuid,
  add column private_to uuid references users (id) on delete set null,
  add column private_left_at timestamptz;
alter table spec_projects add constraint spec_projects_private_check
  check ((kind = 'private') = (private_of is not null) and (kind = 'private' or (private_to is null and private_left_at is null)) and (kind <> 'private' or visibility = 'private')) not valid;
alter table spec_projects validate constraint spec_projects_private_check;
alter table spec_projects
  add constraint spec_projects_private_of_fkey foreign key (org_id, private_of) references spec_projects (org_id, id) on delete cascade not valid;
alter table spec_projects validate constraint spec_projects_private_of_fkey;
-- Their indexes are built concurrently in the next migration.

alter table knowledge_files add column only_opened_by uuid references users (id) on delete set null;

-- Whether the area `p_project` is shut to the reader of this transaction. False for every other project, and for null.
create function private_area_shut(p_project uuid) returns boolean
language sql stable parallel safe security definer set search_path = pg_catalog, public as $$
  select exists (
    select 1 from public.spec_projects p
    where p.id = p_project and p.kind = 'private' and coalesce(current_setting('app.private_reader', true), '') <> 'platform'
      and p.private_to::text is distinct from nullif(current_setting('app.private_reader', true), ''))
$$;

-- The organisation of a transaction, a guest's too.
create function private_area_org() returns uuid
language sql stable parallel safe set search_path = pg_catalog, public as $$
  select coalesce(nullif(current_setting('app.org_id', true), ''), nullif(current_setting('app.guest_org_id', true), ''))::uuid
$$;

-- Whether no area of the organisation is shut to the reader: the first look of each policy, once a statement.
create function private_areas_open() returns boolean
language plpgsql stable parallel safe security definer set search_path = pg_catalog, public cost 1 as $$
declare
  v_reader constant text := coalesce(current_setting('app.private_reader', true), '');
begin
  if v_reader = 'platform' then return true; end if;
  return not exists (select 1 from public.spec_projects p where p.org_id = public.private_area_org() and p.kind = 'private' and p.private_to::text is distinct from v_reader);
end
$$;

-- The areas that are shut to the reader.
create function private_areas_shut() returns setof uuid
language sql stable parallel safe security definer set search_path = pg_catalog, public cost 1 rows 100 as $$
  select p.id from public.spec_projects p
  where p.org_id = public.private_area_org() and p.kind = 'private' and coalesce(current_setting('app.private_reader', true), '') <> 'platform'
    and p.private_to::text is distinct from nullif(current_setting('app.private_reader', true), '')
$$;
do $$
declare f text;
begin
  foreach f in array array['private_area_shut(uuid)', 'private_area_org()', 'private_areas_open()', 'private_areas_shut()'] loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to nexgile_app', f);
  end loop;
end $$;

create policy private_area on spec_projects as restrictive for select to nexgile_app
  using (kind <> 'private' or (select current_setting('app.private_reader', true)) = 'platform' or private_to::text = (select current_setting('app.private_reader', true)));

do $$
declare r record;
begin
  -- What has the id of the project it is in.
  for r in select unnest(array[
    'spec_documents', 'spec_document_versions', 'spec_document_links', 'spec_document_mentions', 'spec_document_files', 'spec_past_versions',
    'spec_comment_threads', 'spec_suggestions', 'spec_activity', 'spec_attachments', 'spec_search_chunks', 'spec_agent_chats', 'spec_held_texts',
    'agent_jobs', 'requirement_sources', 'requirement_source_files', 'source_questions', 'knowledge_files', 'knowledge_chunks', 'knowledge_folders', 'knowledge_removals',
    'knowledge_removal_places'
  ]) as name loop
    execute format('create policy private_area on %I as restrictive for select to nexgile_app using ((select public.private_areas_open()) or project_id is null or project_id not in (select public.private_areas_shut()))', r.name);
  end loop;
  -- What hangs on one of those is shown with it.
  for r in select * from (values
    ('spec_comments', 'spec_comment_threads', 'thread_id'),
    ('spec_comment_reads', 'spec_comment_threads', 'thread_id'),
    ('spec_document_updates', 'spec_documents', 'document_id'),
    ('spec_document_snapshots', 'spec_documents', 'document_id'),
    ('spec_doc_clients', 'spec_documents', 'document_id'),
    ('spec_collab_tickets', 'spec_documents', 'document_id'),
    ('spec_document_link_checks', 'spec_documents', 'document_id'),
    ('spec_document_link_repository_checks', 'spec_documents', 'document_id'),
    ('document_restricted_sources', 'spec_documents', 'document_id'),
    ('document_mark_removals', 'spec_documents', 'document_id'),
    ('spec_agent_chat_messages', 'spec_agent_chats', 'chat_id'),
    ('spec_agent_chat_steps', 'spec_agent_chat_messages', 'message_id'),
    ('spec_agent_chat_attachments', 'spec_agent_chats', 'chat_id'),
    ('knowledge_versions', 'knowledge_files', 'file_id'),
    ('knowledge_version_texts', 'knowledge_files', 'file_id'),
    ('knowledge_parts', 'knowledge_files', 'file_id'),
    ('knowledge_pages', 'knowledge_files', 'file_id'),
    ('knowledge_passages', 'knowledge_files', 'file_id'),
    ('knowledge_chapters', 'knowledge_files', 'file_id'),
    ('knowledge_fingerprints', 'knowledge_files', 'file_id'),
    ('knowledge_picture_descriptions', 'knowledge_files', 'file_id'),
    ('knowledge_similar_files', 'knowledge_files', 'file_id'),
    ('knowledge_reads', 'knowledge_files', 'file_id'),
    ('knowledge_links', 'knowledge_files', 'file_id'),
    ('knowledge_recordings', 'knowledge_files', 'file_id'),
    ('knowledge_recording_parts', 'knowledge_files', 'file_id'),
    ('knowledge_chunk_vectors', 'knowledge_chunks', 'chunk_id'),
    ('program_given_files', 'knowledge_files', 'file_id')
  ) v(name, parent, link) loop
    execute format('create policy private_area on %I as restrictive for select to nexgile_app using ((select public.private_areas_open())%s or exists (select 1 from public.%I parent where parent.org_id = %I.org_id and parent.id = %I.%I))',
      r.name,
      (select case when a.attnotnull then '' else format(' or %I is null', r.link) end from pg_attribute a where a.attrelid = r.name::regclass and a.attname = r.link),
      r.parent, r.name, r.name, r.link);
  end loop;
end $$;
-- A pair of files that say the same is shown to who sees both.
create policy private_area_other on knowledge_similar_files as restrictive for select to nexgile_app
  using ((select public.private_areas_open()) or exists (select 1 from public.knowledge_files other where other.org_id = knowledge_similar_files.org_id and other.id = knowledge_similar_files.other_id));

-- The functions of the search as before, with the check.
create or replace function knowledge_search_files(p_org_files boolean, p_project_id uuid, p_aside text[], p_standing text) returns table (only_these boolean, files uuid[])
language plpgsql volatile set search_path = pg_catalog, public as $$
declare
  v_org constant uuid := nullif(current_setting('app.org_id', true), '')::uuid;
  v_all constant boolean := coalesce(current_setting('app.file_reader', true), '') = 'platform';
  -- the files of limited lists this person is not on (0257), and what is attached to one
  v_limited uuid[] := public.hidden_knowledge_files();
  v_mine uuid[] := '{}';
  -- SRC-8: the shared sources that are not for this person, or not for this project
  v_beside uuid[] := public.shared_sources_beside(p_project_id);
  -- SRC-15: the labels that keep a file from the model this is read for; none when a person searches
  v_kept uuid[] := public.kept_labels();
  -- null: not looked at, because all of the place's files are open to everyone in it
  v_open uuid[];
  v_closed uuid[] := '{}';
  v_aside uuid[] := '{}';
begin
  -- KNW-3: a private area is searched by its person alone
  if public.private_area_shut(p_project_id) then
    return query select true, '{}'::uuid[];
    return;
  end if;
  -- Most places have no file that not everyone reads. The organisation's are asked for in any case: one of them can count in place of
  -- a project's. Here and below each half comes from the index knowledge_files_access alone.
  if (p_org_files and cardinality(v_beside) > 0) or (not v_all and (
    exists (select 1 from public.knowledge_files f where f.org_id = v_org and f.project_id = p_project_id and f.access_state in ('mirrored', 'unknown'))
    or exists (select 1 from public.knowledge_files f where f.org_id = v_org and f.project_id is null and f.access_state in ('mirrored', 'unknown'))
  )) then
    if not v_all then
      v_mine := array(select public.knowledge_readable());
    end if;
    if cardinality(v_beside) = 0 then
      select coalesce(array_agg(r.id) filter (where r.readable), '{}'), coalesce(array_agg(r.id) filter (where not r.readable), '{}') into v_open, v_closed
      from (
        select f.id, v_all or f.access_state = 'open' or (f.access_state = 'mirrored' and coalesce(f.readers_id in (select unnest(v_mine)), false)) as readable
        from (
          select i.id, i.access_state, i.readers_id from public.knowledge_files i where i.org_id = v_org and i.project_id = p_project_id
          union all
          select i.id, i.access_state, i.readers_id from public.knowledge_files i where i.org_id = v_org and i.project_id is null and p_org_files
        ) f
        offset 0
      ) r;
    else
      -- the same with the source of each file, which that index does not have
      select coalesce(array_agg(r.id) filter (where r.readable), '{}'), coalesce(array_agg(r.id) filter (where not r.readable), '{}') into v_open, v_closed
      from (
        select f.id, (v_all or f.access_state = 'open' or (f.access_state = 'mirrored' and coalesce(f.readers_id in (select unnest(v_mine)), false)))
          and (f.source_id is null or f.source_id not in (select unnest(v_beside))) as readable
        from (
          select i.id, i.access_state, i.readers_id, i.source_id from public.knowledge_files i where i.org_id = v_org and i.project_id = p_project_id
          union all
          select i.id, i.access_state, i.readers_id, i.source_id from public.knowledge_files i where i.org_id = v_org and i.project_id is null and p_org_files
        ) f
        offset 0
      ) r;
    end if;
  end if;
  if cardinality(v_limited) > 0 then
    v_limited := v_limited || array(select f.id from public.knowledge_files f where f.org_id = v_org and f.attached_to = any (v_limited));
  end if;
  if cardinality(v_beside) > 0 then
    v_limited := v_limited || public.attached_in_sources(v_beside);
  end if;
  if cardinality(v_kept) > 0 then
    v_limited := v_limited || public.attached_in_labels(v_kept) || array(
      select f.id from public.knowledge_files f
      where f.org_id = v_org and (f.label_id is not null or f.source_label_ids <> '{}' or f.inner_label_ids <> '{}') and public.labels_among(f.label_id, f.source_label_ids, f.inner_label_ids, v_kept));
  end if;
  if cardinality(v_limited) > 0 then
    if v_open is not null then
      v_open := array(select o.id from unnest(v_open) o(id) except select l.id from unnest(v_limited) l(id));
    end if;
    v_closed := array(select c.id from unnest(v_closed) c(id) union select l.id from unnest(v_limited) l(id));
  end if;
  if p_standing is not null then
    -- the files that decide what `p_standing` leaves out, or finds alone (0249). A file is replaced while the one that counts can be found
    -- where it can (0209), by this reader; one that is replaced and withdrawn is an older copy
    v_aside := array(
      select f.id
      from (
        select i.id, i.project_id, i.superseded_by, i.source_state from public.knowledge_files i where i.org_id = v_org and i.superseded_by is not null
        union all
        select i.id, i.project_id, i.superseded_by, i.source_state from public.knowledge_files i where i.org_id = v_org and i.superseded_by is null and i.source_state = 'withdrawn'
      ) f
      left join public.knowledge_files w on 'replaced' = any(p_aside) and w.id = f.superseded_by and w.org_id = v_org
        and w.status in ('ready', 'uploading', 'processing', 'held') and (w.project_id is null or w.project_id = f.project_id)
        and (w.access_state = 'open' or v_all or (w.access_state = 'mirrored' and w.readers_id in (select unnest(v_mine))))
        and w.id not in (select unnest(v_limited)) and (w.source_id is null or w.source_id not in (select unnest(v_beside)))
      where case p_standing
        when 'replaced' then w.id is not null
        when 'withdrawn' then w.id is null and f.source_state = 'withdrawn' and 'withdrawn' = any(p_aside)
        else w.id is not null or (f.source_state = 'withdrawn' and 'withdrawn' = any(p_aside)) end);
  end if;
  if p_standing <> 'counts' then
    return query select true, array(select a.id from unnest(v_aside) a(id) except select c.id from unnest(v_closed) c(id));
  elsif cardinality(v_open) < cardinality(v_closed) then
    return query select true, case when cardinality(v_aside) = 0 then v_open else array(select o.id from unnest(v_open) o(id) except select a.id from unnest(v_aside) a(id)) end;
  else
    return query select case when cardinality(v_closed || v_aside) > 0 then false end, v_closed || v_aside;
  end if;
end
$$;

create or replace function knowledge_search_meaning(
  p_model text,
  p_question real[],
  p_org_files boolean,
  p_project_id uuid,
  p_nearest integer,
  p_least real,
  p_aside text[],
  p_standing text,
  p_exact integer default 10000
) returns table (file_id uuid, name text, version integer, project_id uuid, heading_path text[], text text, similarity real)
language plpgsql volatile security definer set search_path = pg_catalog, public as $$
declare
  v_org uuid := nullif(current_setting('app.org_id', true), '')::uuid;
  v_length integer := cardinality(p_question);
  v_type text := format('halfvec(%s)', cardinality(p_question));
  v_passages integer;
  -- as `knowledge_search_languages` has them: a file being deleted is found no more
  v_status constant text := $l$'ready', 'uploading', 'processing', 'held'$l$;
  -- as `knowledge_search_languages` has it: how the file stands, for this reader
  v_standing constant text := $r$(case
    when 'replaced' = any($9) and f.superseded_by is not null and exists (
      select 1 from public.knowledge_files w
      where w.id = f.superseded_by and w.org_id = $2 and w.status in ('ready', 'uploading', 'processing', 'held') and (w.project_id is null or w.project_id = f.project_id)
        and (w.access_state = 'open' or (select current_setting('app.file_reader', true)) = 'platform' or (w.access_state = 'mirrored' and w.readers_id in (select public.knowledge_readable())))
        and w.id <> all ($10) and (w.attached_to is null or w.attached_to <> all ($10))
        and (w.source_id is null or w.source_id <> all ($11)) and (w.attached_to is null or w.id <> all ($12))) then 'replaced'
    when 'withdrawn' = any($9) and f.source_state = 'withdrawn' then 'withdrawn' else 'counts' end)$r$;
  v_limited uuid[] := public.hidden_knowledge_files();
  -- SRC-8: the shared sources that are not for this person or not for this project, and what is attached to their emails
  v_beside uuid[] := public.shared_sources_beside(p_project_id);
  v_attached uuid[] := public.attached_in_sources(v_beside) || public.attached_in_labels(public.kept_labels());
  -- SRC-15: the labels that keep a file from the model this is read for
  v_kept uuid[] := public.kept_labels();
  -- as the policies `source_readers`, `limited_people`, `shared_with` and `kept_from_model` of knowledge_files have it
  v_readable constant text := $a$(f.access_state = 'open' or (select current_setting('app.file_reader', true)) = 'platform' or (f.access_state = 'mirrored' and f.readers_id in (select public.knowledge_readable())))
          and f.id <> all ($10) and (f.attached_to is null or f.attached_to <> all ($10))
          and (f.source_id is null or f.source_id <> all ($11)) and (f.attached_to is null or f.id <> all ($12))
          and not public.labels_among(f.label_id, f.source_label_ids, f.inner_label_ids, $13)$a$;
  v_near text;
begin
  -- KNW-3: a private area is searched by its person alone
  if v_org is null or v_length is null or to_regtype('halfvec') is null or public.private_area_shut(p_project_id) then
    return;
  end if;
  select count(*) into v_passages from (
    select 1 from public.knowledge_chunks c
    where c.org_id = v_org and ((p_org_files and c.project_id is null) or c.project_id = p_project_id)
    limit p_exact + 1
  ) s;
  if v_passages <= p_exact then
    -- `+ 0`: with the plain distance the planner may still take the index and stop before it has reached every passage
    v_near := format($q$
      select v.chunk_id, (v.embedding::%1$s <=> $1::%1$s) + 0 as distance
      from (
        select c.id from public.knowledge_chunks c join public.knowledge_files f on f.id = c.file_id and f.org_id = $2
        where c.org_id = $2 and (($3 and c.project_id is null) or c.project_id = $4) and f.status in (%3$s)
          and ($8 is null or $8 = %4$s)
          and %5$s
        offset 0
      ) c
      join public.knowledge_chunk_vectors v on v.chunk_id = c.id and v.model = $5
      where v.org_id = $2 and cardinality(v.embedding) = %2$s
      order by 2 limit $6
    $q$, v_type, v_length, v_status, v_standing, v_readable);
  else
    if not exists (
      select 1 from pg_index i join pg_class k on k.oid = i.indexrelid
      where i.indrelid = 'public.knowledge_chunk_vectors'::regclass and k.relname = 'knowledge_chunk_vectors_near_' || v_length and i.indisvalid
    ) then
      return;
    end if;
    perform set_config('hnsw.iterative_scan', 'relaxed_order', true), set_config('hnsw.ef_search', '100', true), set_config('hnsw.max_scan_tuples', '40000', true);
    v_near := format($q$
      select v.chunk_id, v.embedding::%1$s <=> $1::%1$s as distance
      from public.knowledge_chunk_vectors v
      where v.org_id = $2 and v.model = $5 and cardinality(v.embedding) = %2$s
        and exists (
          select 1 from public.knowledge_chunks c join public.knowledge_files f on f.id = c.file_id and f.org_id = $2
          where c.id = v.chunk_id and c.org_id = $2 and (($3 and c.project_id is null) or c.project_id = $4) and f.status in (%3$s)
            and ($8 is null or $8 = %4$s)
            and %5$s
        )
      order by v.embedding::%1$s <=> $1::%1$s limit $6
    $q$, v_type, v_length, v_status, v_standing, v_readable);
  end if;
  return query execute format($q$
    with near as materialized (%s)
    select f.id, f.name, c.version, f.project_id, c.heading_path, c.text, (1 - n.distance)::real
    from near n
    join public.knowledge_chunks c on c.id = n.chunk_id and c.org_id = $2
    join public.knowledge_files f on f.id = c.file_id and f.org_id = $2
    where 1 - n.distance >= $7
    order by n.distance, c.id
  $q$, v_near) using p_question, v_org, p_org_files, p_project_id, p_model, p_nearest, p_least, p_standing, p_aside, v_limited, v_beside, v_attached, v_kept;
exception when others then
  raise warning 'knowledge_search_meaning: % (%)', sqlerrm, sqlstate;
end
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
      and not public.private_area_shut(p_project_id) -- KNW-3
      and (f.access_state = 'open' or (select current_setting('app.file_reader', true)) = 'platform' or (f.access_state = 'mirrored' and f.readers_id in (select public.knowledge_readable())))
      and (f.source_id is null or f.source_id <> all ((select public.shared_sources_beside(p_project_id))::uuid[])) and (f.attached_to is null or f.id <> all ((select public.attached_in_sources(public.shared_sources_beside(p_project_id)))::uuid[]))
      and f.id <> all ((select public.hidden_knowledge_files())::uuid[]) and (f.attached_to is null or f.attached_to <> all ((select public.hidden_knowledge_files())::uuid[]))
      and not public.labels_among(f.label_id, f.source_label_ids, f.inner_label_ids, (select public.kept_labels())) and (f.attached_to is null or f.id <> all ((select public.attached_in_labels(public.kept_labels()))::uuid[]))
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

-- Which files a text rests on that not everybody may read (0342), with the files of private areas.
create or replace function restricted_files(p_files uuid[], p_project uuid, p_people uuid[]) returns table (file_id uuid, label_id uuid, readers uuid[])
language sql stable security definer set search_path = pg_catalog, public as $$
  with recursive org (id) as (select public.limited_list_org()),
  file as materialized (
    select f.id, f.access_state, f.readers_id, f.attached_to, f.label_id, f.source_label_ids, f.inner_label_ids,
      -- KNW-3: a file of somebody's private area is read by that person alone
      p.id is not null as is_private, p.private_to,
      f.project_id is null and p_project is not null and exists (
        select 1 from public.knowledge_sources s
        where s.org_id = f.org_id and s.shared
          and s.id = coalesce(f.source_id, (select m.source_id from public.knowledge_files m where m.org_id = f.org_id and m.id = f.attached_to))
          and not exists (select 1 from public.knowledge_source_projects g where g.org_id = f.org_id and g.source_id = s.id and g.project_id = p_project)) as elsewhere
    from org join public.knowledge_files f on f.org_id = org.id and f.id = any (p_files)
      left join public.spec_projects p on p.id = f.project_id and p.org_id = f.org_id and p.kind = 'private'
  ),
  up (file, label_id, source_label_ids, inner_label_ids, attached_to, depth) as (
    select id, label_id, source_label_ids, inner_label_ids, attached_to, 0 from file
    union all
    select up.file, o.label_id, o.source_label_ids, o.inner_label_ids, o.attached_to, up.depth + 1
    from org, up join public.knowledge_files o on o.id = up.attached_to where o.org_id = org.id and up.depth < 10
  ),
  strictest as (
    select distinct on (up.file) up.file, l.id
    from org, up cross join lateral unnest(up.source_label_ids || up.inner_label_ids || up.label_id) n(id) join public.knowledge_labels l on l.id = n.id
    where l.org_id = org.id and l.asks
    order by up.file, l.position nulls first, lower(l.name), l.id
  ),
  nobody (ids) as materialized (select public.hidden_knowledge_files_of('00000000-0000-0000-0000-000000000000'::uuid)),
  closed as materialized (
    select file.*, file.id = any (nobody.ids) or coalesce(file.attached_to = any (nobody.ids), false) as is_limited from file, nobody
    where file.access_state <> 'open' or file.elsewhere or file.is_private or file.id = any (nobody.ids) or file.attached_to = any (nobody.ids)
  ),
  list as materialized (
    select l.id, array(select public.knowledge_list_readers_among(l.id, p_people)) as people
    from (select distinct readers_id as id from closed where access_state = 'mirrored' and not elsewhere) l
  ),
  person as materialized (
    select p.id, public.hidden_knowledge_files_of(p.id) as hidden from unnest(p_people) p(id) where exists (select 1 from closed where is_limited)
  ),
  read_by as (
    select c.id, case
      when c.is_private then array(select p.id from unnest(p_people) p(id) where p.id = c.private_to)
      when c.elsewhere or c.access_state not in ('open', 'mirrored') then '{}'::uuid[]
      when c.is_limited then array(
        select p.id from person p where c.id <> all (p.hidden) and (c.attached_to is null or c.attached_to <> all (p.hidden))
          and (c.access_state = 'open' or p.id = any (select unnest(l.people) from list l where l.id = c.readers_id)))
      else coalesce((select l.people from list l where l.id = c.readers_id), '{}')
    end as people
    from closed c
  )
  select file.id, s.id, r.people
  from file left join strictest s on s.file = file.id
    left join read_by r on r.id = file.id and cardinality(r.people) < cardinality(p_people)
  where s.id is not null or r.id is not null
$$;
