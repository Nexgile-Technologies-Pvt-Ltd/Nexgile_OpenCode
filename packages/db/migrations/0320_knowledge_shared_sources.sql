-- SRC-8 (#911): one source for several projects (apps/platform-api/src/knowledge/shared, docs/specs/share-a-source.md).
--
-- knowledge_sources.shared: the source is the organisation's and its files are for the projects of `knowledge_source_projects`
-- alone, not for everyone in the organisation. Its files are there once and have no project (`project_id` null), as every
-- file of the organisation's. A shared source without a project is there for Owners and Admins, until they share it.
--
-- knowledge_source_projects: the projects a source is shared with. A project that is deleted takes its row with it.
--
-- knowledge_source_asks: what the Admin of a project asks the organisation's Owners and Admins for, in their own words. One a
-- project: the row goes when a source is shared with it, and when either side takes the question away.
--
-- The rule, in one place: `shared_sources_beside(null)` gives the shared sources that the transaction's reader
-- (`app.file_reader`) may not read, because they have no role on any of the projects; with a project it gives those that are
-- not shared with this one too, whoever reads. The policy `shared_with` asks it for every query of the app on a file, and what
-- a file says, its versions and its links follow the file (`source_readers`, 0269). The functions of the search ask it
-- themselves, with the project they search in. It only takes rows away: who may read a file at its source is asked as before.
--
--   Owners and Admins of the organisation read every shared source: they are Admin of every project. A role on a part of a
--   project (0293) reads none. A service token has no person's roles, and reads what is shared with a project that everyone
--   in the organisation reads. With nothing said about the reader, no shared file is there.
--
-- A list in the policy, and no sub-select over it: that made the plan of a list of files take 100 ms longer to find.
--
-- An attachment of an email has no source of its own; `attached_in_sources` finds those of the emails of some sources.
--
-- Expand only: a column with a default, two new tables; the functions of the search keep what they take and give.
alter table knowledge_sources add column shared boolean not null default false;
alter table knowledge_sources add constraint knowledge_sources_shared_place check (not shared or (project_id is null and kind <> 'api')) not valid;
alter table knowledge_sources validate constraint knowledge_sources_shared_place;
create index knowledge_sources_shared on knowledge_sources (org_id, id) where shared;

create table knowledge_source_projects (
  org_id uuid not null references organizations (id) on delete cascade,
  source_id uuid not null,
  project_id uuid not null,
  shared_by uuid references users (id) on delete set null,
  shared_at timestamptz not null default now(),
  primary key (org_id, source_id, project_id),
  foreign key (org_id, source_id) references knowledge_sources (org_id, id) on delete cascade,
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create index knowledge_source_projects_project on knowledge_source_projects (org_id, project_id, source_id);
create index knowledge_source_projects_shared_by on knowledge_source_projects (shared_by) where shared_by is not null;
alter table knowledge_source_projects enable row level security;
alter table knowledge_source_projects force row level security;
create policy org_isolation on knowledge_source_projects
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on knowledge_source_projects as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on knowledge_source_projects as permissive for select to nexgile_backup using (true);
create policy area_limit on knowledge_source_projects as restrictive for select to nexgile_app
  using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));

create table knowledge_source_asks (
  org_id uuid not null references organizations (id) on delete cascade,
  project_id uuid not null,
  note text not null check (char_length(note) between 1 and 500),
  asked_by uuid references users (id) on delete set null,
  asked_at timestamptz not null default now(),
  primary key (org_id, project_id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create index knowledge_source_asks_asked_by on knowledge_source_asks (asked_by) where asked_by is not null;
alter table knowledge_source_asks enable row level security;
alter table knowledge_source_asks force row level security;
create policy org_isolation on knowledge_source_asks
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on knowledge_source_asks as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on knowledge_source_asks as permissive for select to nexgile_backup using (true);
create policy area_limit on knowledge_source_asks as restrictive for select to nexgile_app
  using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));

create function shared_sources_beside(p_project_id uuid) returns uuid[]
language sql stable security definer set search_path = pg_catalog, public as $$
  with asks as materialized (
    select nullif(current_setting('app.org_id', true), '')::uuid as org_id,
      coalesce(current_setting('app.file_reader', true), '') = 'platform' as reads_all,
      nullif(nullif(current_setting('app.file_reader', true), ''), 'platform')::uuid as user_id,
      coalesce(current_setting('app.file_reader', true), '') = '' and coalesce(current_setting('app.service_token', true), '') = 'on' as is_service
  )
  select coalesce(array_agg(s.id), '{}')
  from asks a join public.knowledge_sources s on s.org_id = a.org_id and s.shared
  where (p_project_id is not null and not exists (
      select 1 from public.knowledge_source_projects g where g.org_id = s.org_id and g.source_id = s.id and g.project_id = p_project_id))
    or not (a.reads_all
      or exists (select 1 from public.memberships m where m.org_id = s.org_id and m.user_id = a.user_id and m.role in ('owner', 'admin'))
      or exists (
        select 1 from public.knowledge_source_projects g join public.spec_projects p on p.org_id = g.org_id and p.id = g.project_id and p.archived_at is null
        where g.org_id = s.org_id and g.source_id = s.id
          and case when p.visibility = 'organisation' then a.is_service or exists (select 1 from public.memberships m where m.org_id = s.org_id and m.user_id = a.user_id)
            else exists (select 1 from public.spec_project_members w join public.memberships m on m.org_id = w.org_id and m.user_id = w.user_id where w.org_id = s.org_id and w.project_id = p.id and w.user_id = a.user_id) end))
$$;
revoke all on function shared_sources_beside(uuid) from public;
grant execute on function shared_sources_beside(uuid) to nexgile_app;

create function attached_in_sources(p_sources uuid[]) returns uuid[]
language sql stable security definer set search_path = pg_catalog, public as $$
  with recursive below (id) as (
    select a.id from public.knowledge_files a join public.knowledge_files m on m.org_id = a.org_id and m.id = a.attached_to
    where cardinality(p_sources) > 0 and a.org_id = nullif(current_setting('app.org_id', true), '')::uuid and a.attached_to is not null and m.source_id = any (p_sources)
    union
    select a.id from below b join public.knowledge_files a on a.org_id = nullif(current_setting('app.org_id', true), '')::uuid and a.attached_to = b.id
  )
  select coalesce(array_agg(id), '{}') from below
$$;
revoke all on function attached_in_sources(uuid[]) from public;
grant execute on function attached_in_sources(uuid[]) to nexgile_app;

create policy shared_with on knowledge_files as restrictive for select to nexgile_app
  using ((source_id is null or source_id <> all ((select public.shared_sources_beside(null))::uuid[]))
    and (attached_to is null or id <> all ((select public.attached_in_sources(public.shared_sources_beside(null)))::uuid[])));

-- The functions of the search and of near-copies as 0269 and 0274 have them, with the rule above.
create or replace function knowledge_search(
  p_query tsquery,
  p_org_files boolean,
  p_project_id uuid,
  p_prefer uuid[],
  p_hits_per_file integer,
  p_limit integer
) returns table (file_id uuid, name text, version integer, project_id uuid, heading_path text[], text text, score real)
language sql stable security definer set search_path = pg_catalog, public as $$
  with found as materialized (
    select f.id, f.name, f.project_id
    from public.knowledge_files f
    where f.org_id = nullif(current_setting('app.org_id', true), '')::uuid and f.status in ('ready', 'uploading', 'processing', 'held')
      and ((p_org_files and f.project_id is null) or f.project_id = p_project_id)
      and (f.access_state = 'open' or (select current_setting('app.file_reader', true)) = 'platform' or (f.access_state = 'mirrored' and f.readers_id in (select public.knowledge_readable())))
      and (f.source_id is null or f.source_id <> all ((select public.shared_sources_beside(p_project_id))::uuid[])) and (f.attached_to is null or f.id <> all ((select public.attached_in_sources(public.shared_sources_beside(p_project_id)))::uuid[]))
  ),
  ranked as (
    select c.file_id, c.version, c.heading_path, c.text, ts_rank_cd(c.tsv, p_query) as score,
      row_number() over (partition by c.file_id order by ts_rank_cd(c.tsv, p_query) desc, c.ordinal) as n
    from public.knowledge_chunks c
    where c.org_id = nullif(current_setting('app.org_id', true), '')::uuid
      and c.tsv @@ p_query
      and ((p_org_files and c.project_id is null) or c.project_id = p_project_id)
      and c.file_id in (select f.id from found f)
  )
  select r.file_id, f.name, r.version, f.project_id, r.heading_path, r.text, r.score
  from ranked r
  join found f on f.id = r.file_id
  where r.n <= p_hits_per_file
  order by (r.file_id = any(p_prefer)) desc, r.score desc, r.file_id, r.n
  limit p_limit
$$;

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
  -- null: not looked at, because all of the place's files are open to everyone in it
  v_open uuid[];
  v_closed uuid[] := '{}';
  v_aside uuid[] := '{}';
begin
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
        and w.id <> all (v_limited) and (w.source_id is null or w.source_id not in (select unnest(v_beside)))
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
      and (f.source_id is null or f.source_id <> all ((select public.shared_sources_beside(p_project_id))::uuid[])) and (f.attached_to is null or f.id <> all ((select public.attached_in_sources(public.shared_sources_beside(p_project_id)))::uuid[]))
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
      and (f.source_id is null or f.source_id <> all ((select public.shared_sources_beside(p_project_id))::uuid[])) and (f.attached_to is null or f.id <> all ((select public.attached_in_sources(public.shared_sources_beside(p_project_id)))::uuid[]))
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
  v_attached uuid[] := public.attached_in_sources(v_beside);
  -- as the policies `source_readers`, `limited_people` and `shared_with` of knowledge_files have it
  v_readable constant text := $a$(f.access_state = 'open' or (select current_setting('app.file_reader', true)) = 'platform' or (f.access_state = 'mirrored' and f.readers_id in (select public.knowledge_readable())))
          and f.id <> all ($10) and (f.attached_to is null or f.attached_to <> all ($10))
          and (f.source_id is null or f.source_id <> all ($11)) and (f.attached_to is null or f.id <> all ($12))$a$;
  v_near text;
begin
  if v_org is null or v_length is null or to_regtype('halfvec') is null then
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
  $q$, v_near) using p_question, v_org, p_org_files, p_project_id, p_model, p_nearest, p_least, p_standing, p_aside, v_limited, v_beside, v_attached;
exception when others then
  raise warning 'knowledge_search_meaning: % (%)', sqlerrm, sqlstate;
end
$$;

create or replace function knowledge_similar(
  p_file_id uuid,
  p_project_id uuid,
  p_hashes integer[],
  p_bands integer[],
  p_least integer,
  p_limit integer
) returns table (file_id uuid, agreement integer)
language sql stable security definer set search_path = pg_catalog, public as $$
  select s.file_id, s.agreement
  from (
    select o.file_id, f.project_id, (100 * (select count(*) from unnest(o.hashes, p_hashes) as h (theirs, ours) where h.theirs = h.ours) / cardinality(p_hashes))::integer as agreement
    from public.knowledge_fingerprints o
    join public.knowledge_files f on f.id = o.file_id and f.org_id = o.org_id
    where o.org_id = nullif(current_setting('app.org_id', true), '')::uuid
      and o.bands && p_bands
      and o.file_id <> p_file_id
      and f.status <> 'deleted'
      and (f.access_state = 'open' or (select current_setting('app.file_reader', true)) = 'platform' or (f.access_state = 'mirrored' and f.readers_id in (select public.knowledge_readable())))
      and (f.source_id is null or f.source_id <> all ((select public.shared_sources_beside(p_project_id))::uuid[])) and (f.attached_to is null or f.id <> all ((select public.attached_in_sources(public.shared_sources_beside(p_project_id)))::uuid[]))
      and (p_project_id is null or f.project_id is null or f.project_id = p_project_id)
  ) s
  where s.agreement >= p_least
  order by (s.project_id is not distinct from p_project_id) desc, s.agreement desc, s.file_id
  limit p_limit
$$;
