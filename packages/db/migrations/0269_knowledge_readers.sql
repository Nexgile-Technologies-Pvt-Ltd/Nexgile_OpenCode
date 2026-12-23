-- SRC-6 (#908): who may read a file that was copied from a document system
-- (apps/platform-api/src/knowledge/readers, docs/adr/0026-who-may-read-a-copied-file.md).
--
-- knowledge_sources.readers_rule: `source` (the people who may open the file there), `people` (the ones an Admin chose) or
-- `everyone` (who may read the place it is copied to). Null: a script's source, whose files everyone of the place reads.
--
-- knowledge_files.access_state: `open`: everyone of its place, as every file a person added; `mirrored`: the people of the
-- list `readers_id`; `unknown`: nobody, because the permissions are not known (access_reason: why). A `mirrored` file
-- without a list has no readers either.
--
-- knowledge_principals: a person or a group of a source: the id there, and for a person the address and the sign-in name,
-- by which people here are matched (never by a name, which is not kept). user_id: a person of this organisation whom an
-- Admin chose (`people`). `name` is a group's. members_read_at: when a group's people were read.
-- knowledge_principal_members: who is in a group; a group may be in another.
--
-- knowledge_reader_lists: one set of readers, which every file of the source with the same readers names, so 50,000 files
-- with the same readers have one. A reader needs a place in each of its `layers`: a page of Confluence is read by who may
-- see the space and is let in by each restriction above it (ADR 0026). A list never changes; a file gets another one.
-- `digest` is the SHA-256 of what is in it. knowledge_list_readers: who is in which layer.
--
-- The check, in one place: `knowledge_readable()` gives the lists that the transaction's reader is in
-- (`app.file_reader`, `FileReader` in packages/db/src/db.ts). The policy `source_readers` asks it for every query of the
-- app on a file or its text, and the functions of the search ask it themselves, because they run as their owner. It is
-- restrictive: it only ever takes rows away from what `org_isolation` lets through. With nothing said about the reader,
-- the files that everyone may read are there and no other.
--
-- It stands beside `limited_people` (0257): a copied file of a list for named people is read by who may open it there and is on
-- the list. The functions below keep to both.
--
-- Expand only: new tables, nullable columns and one with a default; the functions of the search keep what they take and give.
create table knowledge_principals (
  id uuid not null,
  org_id uuid not null references organizations (id) on delete cascade,
  source_id uuid not null,
  external_id text not null check (char_length(external_id) between 1 and 500),
  kind text not null check (kind ~ '^[a-z][a-z0-9_]{0,39}$'),
  user_id uuid references users (id) on delete cascade,
  name text check (char_length(name) between 1 and 500),
  address citext check (length(address) between 1 and 320),
  sign_in citext check (length(sign_in) between 1 and 320),
  members_read_at timestamptz,
  primary key (org_id, id),
  foreign key (org_id, source_id) references knowledge_sources (org_id, id) on delete cascade
);
create unique index knowledge_principals_external on knowledge_principals (org_id, source_id, external_id);
create index knowledge_principals_address on knowledge_principals (org_id, address) where address is not null;
create index knowledge_principals_sign_in on knowledge_principals (org_id, sign_in) where sign_in is not null;
create index knowledge_principals_user on knowledge_principals (user_id, org_id) where user_id is not null;
alter table knowledge_principals enable row level security;
alter table knowledge_principals force row level security;
create policy org_isolation on knowledge_principals
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on knowledge_principals as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on knowledge_principals as permissive for select to nexgile_backup using (true);

create table knowledge_principal_members (
  org_id uuid not null references organizations (id) on delete cascade,
  group_id uuid not null,
  member_id uuid not null,
  primary key (org_id, group_id, member_id),
  foreign key (org_id, group_id) references knowledge_principals (org_id, id) on delete cascade,
  foreign key (org_id, member_id) references knowledge_principals (org_id, id) on delete cascade
);
create index knowledge_principal_members_member on knowledge_principal_members (org_id, member_id);
alter table knowledge_principal_members enable row level security;
alter table knowledge_principal_members force row level security;
create policy org_isolation on knowledge_principal_members
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on knowledge_principal_members as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on knowledge_principal_members as permissive for select to nexgile_backup using (true);

create table knowledge_reader_lists (
  id uuid not null,
  org_id uuid not null references organizations (id) on delete cascade,
  source_id uuid not null,
  digest bytea not null check (octet_length(digest) = 32),
  layers smallint not null check (layers between 1 and 200),
  created_at timestamptz not null default now(),
  primary key (org_id, id),
  foreign key (org_id, source_id) references knowledge_sources (org_id, id) on delete cascade
);
create unique index knowledge_reader_lists_digest on knowledge_reader_lists (org_id, source_id, digest);
alter table knowledge_reader_lists enable row level security;
alter table knowledge_reader_lists force row level security;
create policy org_isolation on knowledge_reader_lists
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on knowledge_reader_lists as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on knowledge_reader_lists as permissive for select to nexgile_backup using (true);

create table knowledge_list_readers (
  org_id uuid not null references organizations (id) on delete cascade,
  list_id uuid not null,
  layer smallint not null check (layer between 1 and 200),
  principal_id uuid not null,
  primary key (org_id, list_id, layer, principal_id),
  foreign key (org_id, list_id) references knowledge_reader_lists (org_id, id) on delete cascade,
  foreign key (org_id, principal_id) references knowledge_principals (org_id, id) on delete cascade
);
create index knowledge_list_readers_principal on knowledge_list_readers (org_id, principal_id, list_id);
alter table knowledge_list_readers enable row level security;
alter table knowledge_list_readers force row level security;
create policy org_isolation on knowledge_list_readers
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on knowledge_list_readers as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on knowledge_list_readers as permissive for select to nexgile_backup using (true);

alter table knowledge_sources add column readers_rule text check (readers_rule in ('source', 'people', 'everyone'));
alter table knowledge_files add column access_state text not null default 'open' check (access_state in ('open', 'mirrored', 'unknown'));
alter table knowledge_files add column readers_id uuid;
alter table knowledge_files add column access_reason text check (access_reason ~ '^[a-z][a-z0-9_]{0,59}$');
alter table knowledge_files
  add constraint knowledge_files_readers_fkey foreign key (org_id, readers_id) references knowledge_reader_lists (org_id, id) on delete set null (readers_id) not valid;
alter table knowledge_files validate constraint knowledge_files_readers_fkey;

-- The connected sources there are were tried behind a switch: nobody chose who reads them, so nobody does until an Admin has.
update knowledge_sources set readers_rule = 'source' where kind <> 'api';
update knowledge_files f set access_state = 'unknown', access_reason = 'not_read_yet' from knowledge_sources s where s.org_id = f.org_id and s.id = f.source_id and s.kind <> 'api';

-- The lists of readers that the transaction's reader is in, in this organisation. A person is every principal with their
-- verified address or the one an Admin chose, and the groups these are in, however deep; a group in itself ends there.
create function knowledge_readable() returns setof uuid
language sql stable security definer rows 100 set search_path = pg_catalog, public as $$
  with recursive reader as (
    select u.id, case when u.email_verified then u.primary_email end as address, nullif(current_setting('app.org_id', true), '')::uuid as org_id
    from public.users u
    where u.id = nullif(nullif(current_setting('app.file_reader', true), ''), 'platform')::uuid and u.deleted_at is null and u.disabled_at is null
  ),
  mine (org_id, id) as (
    (
      select p.org_id, p.id from reader r join public.knowledge_principals p on p.org_id = r.org_id and p.address = r.address
      union
      select p.org_id, p.id from reader r join public.knowledge_principals p on p.org_id = r.org_id and p.sign_in = r.address
      union
      select p.org_id, p.id from reader r join public.knowledge_principals p on p.org_id = r.org_id and p.user_id = r.id
    )
    union
    select g.org_id, g.group_id from mine m join public.knowledge_principal_members g on g.org_id = m.org_id and g.member_id = m.id
  )
  select l.list_id
  from mine m
  join public.knowledge_list_readers l on l.org_id = m.org_id and l.principal_id = m.id
  group by l.org_id, l.list_id
  having count(distinct l.layer) = (select r.layers from public.knowledge_reader_lists r where r.org_id = l.org_id and r.id = l.list_id)
$$;
revoke all on function knowledge_readable() from public;
grant execute on function knowledge_readable() to nexgile_app;

-- How many people of the organisation are in a list, by the same rules as above, for the page of a file ("5 people").
create function knowledge_list_people(p_list_id uuid) returns integer
language sql stable security definer set search_path = pg_catalog, public as $$
  with recursive org (id) as (select nullif(current_setting('app.org_id', true), '')::uuid),
  inside (layer, id) as (
    select l.layer, l.principal_id from org join public.knowledge_list_readers l on l.org_id = org.id and l.list_id = p_list_id
    union
    select i.layer, g.member_id from org, inside i join public.knowledge_principal_members g on g.group_id = i.id where g.org_id = org.id
  ),
  person (layer, address, user_id) as (
    select i.layer, a.address, p.user_id
    from org, inside i join public.knowledge_principals p on p.id = i.id, lateral (values (p.address), (p.sign_in)) as a (address)
    where p.org_id = org.id and (a.address is not null or p.user_id is not null)
  ),
  readers as (
    select ms.user_id, count(distinct p.layer) as layers
    from org join public.memberships ms on ms.org_id = org.id
      join public.users u on u.id = ms.user_id and u.deleted_at is null and u.disabled_at is null
      join person p on p.user_id = u.id or (u.email_verified and p.address = u.primary_email)
    group by ms.user_id
  )
  select count(*)::integer from org join public.knowledge_reader_lists r on r.org_id = org.id and r.id = p_list_id join readers d on d.layers = r.layers
$$;
revoke all on function knowledge_list_people(uuid) from public;
grant execute on function knowledge_list_people(uuid) to nexgile_app;

create policy source_readers on knowledge_files as restrictive for select to nexgile_app
  using (
    access_state = 'open'
    or (select current_setting('app.file_reader', true)) = 'platform'
    or (access_state = 'mirrored' and readers_id in (select knowledge_readable()))
  );

-- What a file says, and its versions: with the file, or not at all.
create policy source_readers on knowledge_versions as restrictive for select to nexgile_app
  using ((select current_setting('app.file_reader', true)) = 'platform'
    or exists (select 1 from knowledge_files f where f.org_id = knowledge_versions.org_id and f.id = knowledge_versions.file_id));
create policy source_readers on knowledge_chunks as restrictive for select to nexgile_app
  using ((select current_setting('app.file_reader', true)) = 'platform'
    or exists (select 1 from knowledge_files f where f.org_id = knowledge_chunks.org_id and f.id = knowledge_chunks.file_id));
create policy source_readers on knowledge_pages as restrictive for select to nexgile_app
  using ((select current_setting('app.file_reader', true)) = 'platform'
    or exists (select 1 from knowledge_files f where f.org_id = knowledge_pages.org_id and f.id = knowledge_pages.file_id));
create policy source_readers on knowledge_parts as restrictive for select to nexgile_app
  using ((select current_setting('app.file_reader', true)) = 'platform'
    or exists (select 1 from knowledge_files f where f.org_id = knowledge_parts.org_id and f.id = knowledge_parts.file_id));
create policy source_readers on knowledge_picture_descriptions as restrictive for select to nexgile_app
  using ((select current_setting('app.file_reader', true)) = 'platform'
    or exists (select 1 from knowledge_files f where f.org_id = knowledge_picture_descriptions.org_id and f.id = knowledge_picture_descriptions.file_id));
create policy source_readers on knowledge_similar_files as restrictive for select to nexgile_app
  using ((select current_setting('app.file_reader', true)) = 'platform'
    or (exists (select 1 from knowledge_files f where f.org_id = knowledge_similar_files.org_id and f.id = knowledge_similar_files.file_id)
      and exists (select 1 from knowledge_files f where f.org_id = knowledge_similar_files.org_id and f.id = knowledge_similar_files.other_id)));
create policy source_readers on knowledge_version_texts as restrictive for select to nexgile_app
  using ((select current_setting('app.file_reader', true)) = 'platform'
    or exists (select 1 from knowledge_files f where f.org_id = knowledge_version_texts.org_id and f.id = knowledge_version_texts.file_id));
-- TRC-6: the sentences that answers of the agent cite.
create policy source_readers on knowledge_passages as restrictive for select to nexgile_app
  using ((select current_setting('app.file_reader', true)) = 'platform'
    or exists (select 1 from knowledge_files f where f.org_id = knowledge_passages.org_id and f.id = knowledge_passages.file_id));
-- TRC-8: what an agent wrote of a file's chapters, and which parts of a file it read.
create policy source_readers on knowledge_chapters as restrictive for select to nexgile_app
  using ((select current_setting('app.file_reader', true)) = 'platform'
    or exists (select 1 from knowledge_files f where f.org_id = knowledge_chapters.org_id and f.id = knowledge_chapters.file_id));
create policy source_readers on knowledge_reads as restrictive for select to nexgile_app
  using ((select current_setting('app.file_reader', true)) = 'platform'
    or exists (select 1 from knowledge_files f where f.org_id = knowledge_reads.org_id and f.id = knowledge_reads.file_id));
-- TRC-2: the words before are the file's, and the words now may be another file's.
create policy source_readers on requirement_source_files as restrictive for select to nexgile_app
  using ((select current_setting('app.file_reader', true)) = 'platform'
    or (exists (select 1 from knowledge_files f where f.org_id = requirement_source_files.org_id and f.id = requirement_source_files.file_id)
      and (now_file_id is null or exists (select 1 from knowledge_files f where f.org_id = requirement_source_files.org_id and f.id = requirement_source_files.now_file_id))));
create policy source_readers on knowledge_links as restrictive for select to nexgile_app
  using ((select current_setting('app.file_reader', true)) = 'platform'
    or exists (select 1 from knowledge_files f where f.org_id = knowledge_links.org_id and f.id = knowledge_links.file_id));

-- The functions of the search and of near-copies, as before with the check. The next one is asked by no code any more; it stays
-- for a release that still has it.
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

-- Which files a search looks in: `p_files` alone (`only_these`), all of the place but these, or all of it (null). `p_aside`
-- and `p_standing` as `knowledge_search_languages` has them (0249). Asked before a passage is ranked, so nothing about a file that this reader may not
-- read decides what is found, and given as the shorter of the two lists: few files are closed to a reader, or few are open.
create function knowledge_search_files(p_org_files boolean, p_project_id uuid, p_aside text[], p_standing text) returns table (only_these boolean, files uuid[])
language plpgsql volatile set search_path = pg_catalog, public as $$
declare
  v_org constant uuid := nullif(current_setting('app.org_id', true), '')::uuid;
  v_all constant boolean := coalesce(current_setting('app.file_reader', true), '') = 'platform';
  -- the files of limited lists this person is not on (0257), and what is attached to one
  v_limited uuid[] := public.hidden_knowledge_files();
  v_mine uuid[] := '{}';
  -- null: not looked at, because all of the place's files are open to everyone in it
  v_open uuid[];
  v_closed uuid[] := '{}';
  v_aside uuid[] := '{}';
begin
  -- Most places have no file that not everyone reads. The organisation's are asked for in any case: one of them can count in place of
  -- a project's. Here and below each half comes from the index knowledge_files_access alone.
  if not v_all and (
    exists (select 1 from public.knowledge_files f where f.org_id = v_org and f.project_id = p_project_id and f.access_state in ('mirrored', 'unknown'))
    or exists (select 1 from public.knowledge_files f where f.org_id = v_org and f.project_id is null and f.access_state in ('mirrored', 'unknown'))
  ) then
    v_mine := array(select public.knowledge_readable());
    select coalesce(array_agg(r.id) filter (where r.readable), '{}'), coalesce(array_agg(r.id) filter (where not r.readable), '{}') into v_open, v_closed
    from (
      select f.id, f.access_state = 'open' or (f.access_state = 'mirrored' and coalesce(f.readers_id in (select unnest(v_mine)), false)) as readable
      from (
        select i.id, i.access_state, i.readers_id from public.knowledge_files i where i.org_id = v_org and i.project_id = p_project_id
        union all
        select i.id, i.access_state, i.readers_id from public.knowledge_files i where i.org_id = v_org and i.project_id is null and p_org_files
      ) f
      offset 0
    ) r;
  end if;
  if cardinality(v_limited) > 0 then
    v_limited := v_limited || array(select f.id from public.knowledge_files f where f.org_id = v_org and f.attached_to = any (v_limited));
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
        and w.id <> all (v_limited)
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
revoke all on function knowledge_search_files(boolean, uuid, text[], text) from public;

-- As 0230 has it, for lists of many files too. The passages with their scores: those of the generated column `tsv` when `p_config` is null (`p_unread`: only the ones that
-- no language was found for), those read with the configuration `p_config` otherwise. `p_replaced`: true: only those of the
-- files `p_files`, false: only those of the other files, null: all.
create or replace function knowledge_search_passages(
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
  c_few constant integer := 500;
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
    -- of a few files the index on them is the way. Of many, each statement below would be planned for every one of them, and
    -- the index asked for every one: a list that is looked up for the passages that match is faster then
    v_files := case
      when cardinality(p_files) <= c_few then case when p_replaced then ' and c.file_id = any ($3)' else ' and c.file_id <> all ($3)' end
      else ' and (c.file_id in (select unnest($3))) is ' || case when p_replaced then 'true' else 'not true' end
    end;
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

-- As 0257 has it, over the files of `knowledge_search_files`.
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
    cross join (select public.hidden_knowledge_files() as ids) h
    where r.n <= p_hits_per_file and f.status in ('ready', 'uploading', 'processing', 'held')
      -- once more: a file may have come, or been closed, since the list above was made
      and (f.access_state = 'open' or (select current_setting('app.file_reader', true)) = 'platform' or (f.access_state = 'mirrored' and f.readers_id in (select public.knowledge_readable())))
      and f.id <> all (h.ids) and (f.attached_to is null or f.attached_to <> all (h.ids))
    order by preferred desc, r.score desc, r.file_id, r.n
    limit p_limit
  )
  select p.file_id, p.name, c.version, p.project_id, c.heading_path, c.text, p.score
  from page p
  join public.knowledge_chunks c on c.id = p.id and c.org_id = nullif(current_setting('app.org_id', true), '')::uuid
  order by p.preferred desc, p.score desc, p.file_id, p.n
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
        and w.id <> all ($10) and (w.attached_to is null or w.attached_to <> all ($10))) then 'replaced'
    when 'withdrawn' = any($9) and f.source_state = 'withdrawn' then 'withdrawn' else 'counts' end)$r$;
  v_limited uuid[] := public.hidden_knowledge_files();
  -- as the policies `source_readers` and `limited_people` of knowledge_files have it
  v_readable constant text := $a$(f.access_state = 'open' or (select current_setting('app.file_reader', true)) = 'platform' or (f.access_state = 'mirrored' and f.readers_id in (select public.knowledge_readable())))
          and f.id <> all ($10) and (f.attached_to is null or f.attached_to <> all ($10))$a$;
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
  $q$, v_near) using p_question, v_org, p_org_files, p_project_id, p_model, p_nearest, p_least, p_standing, p_aside, v_limited;
exception when others then
  raise warning 'knowledge_search_meaning: % (%)', sqlerrm, sqlstate;
end
$$;

-- What a service of the version before asks (0209, 0230), answered by the functions above.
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
  select * from public.knowledge_search_languages(p_english, p_configs, p_queries, p_org_files, p_project_id, p_prefer, p_hits_per_file, p_limit, '{replaced}'::text[], case p_replaced when true then 'replaced' when false then 'counts' end)
$$;
create or replace function knowledge_search_meaning(
  p_model text,
  p_question real[],
  p_org_files boolean,
  p_project_id uuid,
  p_nearest integer,
  p_least real,
  p_replaced boolean,
  p_exact integer default 10000
) returns table (file_id uuid, name text, version integer, project_id uuid, heading_path text[], text text, similarity real)
language sql volatile security definer set search_path = pg_catalog, public as $$
  select * from public.knowledge_search_meaning(p_model, p_question, p_org_files, p_project_id, p_nearest, p_least, '{replaced}'::text[], case p_replaced when true then 'replaced' when false then 'counts' end, p_exact)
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
      and (p_project_id is null or f.project_id is null or f.project_id = p_project_id)
  ) s
  where s.agreement >= p_least
  order by (s.project_id is not distinct from p_project_id) desc, s.agreement desc, s.file_id
  limit p_limit
$$;

-- As 0258 has it, in those of the files that this reader may read.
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
    from public.knowledge_files f cross join (select public.hidden_knowledge_files() as ids) h
    where f.org_id = nullif(current_setting('app.org_id', true), '')::uuid and f.id = any (p_files)
      and (f.access_state = 'open' or (select current_setting('app.file_reader', true)) = 'platform' or (f.access_state = 'mirrored' and f.readers_id in (select public.knowledge_readable())))
      and f.id <> all (h.ids) and (f.attached_to is null or f.attached_to <> all (h.ids))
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
