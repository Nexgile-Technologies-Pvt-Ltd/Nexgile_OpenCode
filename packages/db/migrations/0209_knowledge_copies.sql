-- REG-2: near-copies of a knowledge file (apps/platform-api/src/knowledge/copies), and which of them counts.
--
-- knowledge_fingerprints: 128 numbers of a file's text and 64 made of them, by which near-copies are found
-- (copies/fingerprint.ts). The text cannot be read back from them. version: the version of the file they are of. A file
-- without a text, one of a few words and an image have none.
--
-- knowledge_similar_files: two files whose texts agree in 40 of 100 or more, once, the smaller id first. agreement: how
-- far, in percent. found_at: when that was seen first. kept_at: when a person said that both count; they are not shown
-- together then.
--
-- knowledge_files.superseded_by: the file that counts instead of this one, as a person said (superseded_at), and what
-- stood there before (superseded_before), for undo. compared_version: the version of the fingerprints the file was compared
-- with; 0: not since its text changed. The job `knowledge.compare` takes those files, so the files from before are compared
-- after this migration without another step.
--
-- Expand only: new tables and columns; the functions of the search get a parameter in functions beside the old ones, which
-- answer as before.
alter table knowledge_files add column superseded_by uuid check (superseded_by <> id);
alter table knowledge_files add column superseded_at timestamptz;
alter table knowledge_files add column superseded_before uuid;
alter table knowledge_files add column compared_version integer not null default 0;
alter table knowledge_files
  add constraint knowledge_files_superseded_by_fkey foreign key (org_id, superseded_by) references knowledge_files (org_id, id) on delete set null (superseded_by) not valid;
alter table knowledge_files validate constraint knowledge_files_superseded_by_fkey;

create table knowledge_fingerprints (
  file_id uuid primary key,
  org_id uuid not null references organizations (id) on delete cascade,
  version integer not null check (version >= 1),
  hashes integer[] not null check (cardinality(hashes) = 128),
  bands integer[] not null check (cardinality(bands) = 64),
  foreign key (org_id, file_id) references knowledge_files (org_id, id) on delete cascade
);
create index knowledge_fingerprints_org_id_idx on knowledge_fingerprints (org_id, file_id);
create index knowledge_fingerprints_bands_idx on knowledge_fingerprints using gin (bands);
alter table knowledge_fingerprints enable row level security;
alter table knowledge_fingerprints force row level security;
create policy org_isolation on knowledge_fingerprints
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on knowledge_fingerprints as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on knowledge_fingerprints as permissive for select to nexgile_backup using (true);

create table knowledge_similar_files (
  org_id uuid not null references organizations (id) on delete cascade,
  file_id uuid not null,
  other_id uuid not null check (file_id < other_id),
  agreement integer not null check (agreement between 0 and 100),
  found_at timestamptz not null default now(),
  kept_at timestamptz,
  primary key (file_id, other_id),
  foreign key (org_id, file_id) references knowledge_files (org_id, id) on delete cascade,
  foreign key (org_id, other_id) references knowledge_files (org_id, id) on delete cascade
);
create index knowledge_similar_files_org_id_file_idx on knowledge_similar_files (org_id, file_id);
create index knowledge_similar_files_org_id_other_idx on knowledge_similar_files (org_id, other_id);
alter table knowledge_similar_files enable row level security;
alter table knowledge_similar_files force row level security;
create policy org_isolation on knowledge_similar_files
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on knowledge_similar_files as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on knowledge_similar_files as permissive for select to nexgile_backup using (true);

-- The files that agree with a text in `p_least` of 100 or more, those of the same place first. A function as
-- `knowledge_search` is one: under row-level security the index cannot serve `&&`, which is not leakproof. It reads only
-- rows of this transaction's organisation. A project's file is compared with those of its project and the organisation's
-- own; one of the organisation's with all.
create function knowledge_similar(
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
      and (p_project_id is null or f.project_id is null or f.project_id = p_project_id)
  ) s
  where s.agreement >= p_least
  order by (s.project_id is not distinct from p_project_id) desc, s.agreement desc, s.file_id
  limit p_limit
$$;
revoke all on function knowledge_similar(uuid, uuid, integer[], integer[], integer, integer) from public;
grant execute on function knowledge_similar(uuid, uuid, integer[], integer[], integer, integer) to nexgile_app;

-- The search by words with `p_replaced`: null: every file; false: only files that count; true: only those another one
-- replaces. Otherwise as before.
create function knowledge_search_languages(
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
language sql stable security definer set search_path = pg_catalog, public as $$
  with languages as materialized (
    select l.config, l.query, l.n from unnest(p_configs, p_queries) with ordinality as l(config, query, n)
  ),
  -- a file is replaced while the one that counts can be found where it can
  replaced as materialized (
    select f.id
    from public.knowledge_files f
    join public.knowledge_files w on w.id = f.superseded_by and w.org_id = f.org_id
      and w.status in ('ready', 'uploading', 'processing', 'held') and (w.project_id is null or w.project_id = f.project_id)
    where p_replaced is not null and f.superseded_by is not null and f.org_id = nullif(current_setting('app.org_id', true), '')::uuid
  ),
  matched as (
    select c.id, c.file_id, c.ordinal, ts_rank_cd(c.tsv, p_english) as score
    from public.knowledge_chunks c
    where c.org_id = nullif(current_setting('app.org_id', true), '')::uuid
      and c.tsv @@ p_english
      and (p_configs is null or c.search_words is null)
      and ((p_org_files and c.project_id is null) or c.project_id = p_project_id)
      and (p_replaced is null or p_replaced = (c.file_id in (select r.id from replaced r)))
    union all
    select c.id, c.file_id, c.ordinal, ts_rank_cd(c.search_words, l.query) as score
    from languages l
    join public.knowledge_chunks c on c.search_words @@ l.query
    where c.org_id = nullif(current_setting('app.org_id', true), '')::uuid
      and l.config = any(c.search_configs)
      and ((p_org_files and c.project_id is null) or c.project_id = p_project_id)
      and (p_replaced is null or p_replaced = (c.file_id in (select r.id from replaced r)))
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
    where r.n <= p_hits_per_file and f.status in ('ready', 'uploading', 'processing', 'held')
    order by preferred desc, r.score desc, r.file_id, r.n
    limit p_limit
  )
  select p.file_id, p.name, c.version, p.project_id, c.heading_path, c.text, p.score
  from page p
  join public.knowledge_chunks c on c.id = p.id and c.org_id = nullif(current_setting('app.org_id', true), '')::uuid
  order by p.preferred desc, p.score desc, p.file_id, p.n
$$;
revoke all on function knowledge_search_languages(tsquery, text[], tsquery[], boolean, uuid, uuid[], integer, integer, boolean) from public;
grant execute on function knowledge_search_languages(tsquery, text[], tsquery[], boolean, uuid, uuid[], integer, integer, boolean) to nexgile_app;

-- The one before, for the release that still asks it.
create or replace function knowledge_search_languages(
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
  select * from public.knowledge_search_languages(p_english, p_configs, p_queries, p_org_files, p_project_id, p_prefer, p_hits_per_file, p_limit, null::boolean)
$$;

-- The same of the search by meaning.
create function knowledge_search_meaning(
  p_model text,
  p_question real[],
  p_org_files boolean,
  p_project_id uuid,
  p_nearest integer,
  p_least real,
  p_replaced boolean,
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
  -- as `knowledge_search_languages` has it: whether the one that counts instead of the file can be found where it can
  v_replaced constant text := $r$(f.superseded_by is not null and exists (
    select 1 from public.knowledge_files w
    where w.id = f.superseded_by and w.org_id = $2 and w.status in ('ready', 'uploading', 'processing', 'held') and (w.project_id is null or w.project_id = f.project_id)))$r$;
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
        offset 0
      ) c
      join public.knowledge_chunk_vectors v on v.chunk_id = c.id and v.model = $5
      where v.org_id = $2 and cardinality(v.embedding) = %2$s
      order by 2 limit $6
    $q$, v_type, v_length, v_status, v_replaced);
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
        )
      order by v.embedding::%1$s <=> $1::%1$s limit $6
    $q$, v_type, v_length, v_status, v_replaced);
  end if;
  return query execute format($q$
    with near as materialized (%s)
    select f.id, f.name, c.version, f.project_id, c.heading_path, c.text, (1 - n.distance)::real
    from near n
    join public.knowledge_chunks c on c.id = n.chunk_id and c.org_id = $2
    join public.knowledge_files f on f.id = c.file_id and f.org_id = $2
    where 1 - n.distance >= $7
    order by n.distance, c.id
  $q$, v_near) using p_question, v_org, p_org_files, p_project_id, p_model, p_nearest, p_least, p_replaced;
exception when others then
  raise warning 'knowledge_search_meaning: % (%)', sqlerrm, sqlstate;
end
$$;
revoke all on function knowledge_search_meaning(text, real[], boolean, uuid, integer, real, boolean, integer) from public;
grant execute on function knowledge_search_meaning(text, real[], boolean, uuid, integer, real, boolean, integer) to nexgile_app;

create or replace function knowledge_search_meaning(
  p_model text,
  p_question real[],
  p_org_files boolean,
  p_project_id uuid,
  p_nearest integer,
  p_least real,
  p_exact integer default 10000
) returns table (file_id uuid, name text, version integer, project_id uuid, heading_path text[], text text, similarity real)
language sql volatile security definer set search_path = pg_catalog, public as $$
  select * from public.knowledge_search_meaning(p_model, p_question, p_org_files, p_project_id, p_nearest, p_least, null::boolean, p_exact)
$$;
