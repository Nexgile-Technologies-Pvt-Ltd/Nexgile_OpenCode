-- SRC-15 (#918): what a confidentiality label lets happen to a knowledge file (apps/platform-api/src/knowledge/labels,
-- docs/specs/confidentiality-labels.md).
--
-- knowledge_labels: the labels of an organisation: its own (`own`), which people give, and those that a source sends, by the id
-- there (`microsoft`: Purview's sensitivity labels; `confluence`: the labels of a page that say how confidential it is, by their
-- name). `rule`: `no_copy`: neither the text nor the bytes of its files are here; `search_only`: people find and read them,
-- no model gets them; `connections`: only a model on one of `connections` gets them (ids of org_ai_connections, or `nexgile` for
-- Nexgile's own model); `allow`. Null: nobody decided yet, and the rule of knowledge_label_settings holds.
-- `position`: the organisation's order, from the strictest (0); null: nobody gave it a place yet, and it stands before the others.
-- `added`: a person added it; the others came with a file.
--
-- knowledge_label_settings: `default_rule`: what holds for a label without a rule, `search_only` without a row.
-- `every_confluence_label`: every label of a Confluence page counts, and not only the ones whose name speaks of confidentiality.
--
-- knowledge_files: the labels of a file come from three sides, and each of them holds:
--   label_id: what a person gave it (label_set_by, label_set_at); source_label_ids: what its source says of it;
--   inner_label_ids: what the bytes of its current version say (an Office document carries its label inside).
--
-- For which model a transaction reads: `app.model` (packages/db/src/reader.ts): empty: a person, or a job that sends nothing to a
-- model; `unknown`: a model behind a program we do not know; else one of the values of `connections`. `kept_labels()` gives the
-- labels that keep a file from this model, and the policy `kept_from_model` asks it for every query of the app on a file, on
-- its text and on what was made of it. The functions of the search ask it themselves, because they run as their owner. As
-- `source_readers` (0269) it only takes rows away. With `app.model` empty it costs one look at a setting a statement.
--
-- A file that is attached to one is kept with it (`attached_in_labels`).
--
-- Expand only: new tables, columns that are null or have a constant default; the functions of the search keep what they take
-- and give.
create table knowledge_labels (
  id uuid not null,
  org_id uuid not null references organizations (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 200),
  origin text not null check (origin in ('own', 'microsoft', 'confluence')),
  external_id text check (char_length(external_id) between 1 and 255),
  rule text check (rule in ('no_copy', 'search_only', 'connections', 'allow')),
  connections text[] not null default '{}' check (cardinality(connections) <= 100),
  position integer check (position >= 0),
  added boolean not null default false,
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  decided_by uuid references users (id) on delete set null,
  decided_at timestamptz,
  primary key (org_id, id),
  check (origin <> 'own' or (external_id is null and rule is not null)),
  check (rule is distinct from 'connections' or cardinality(connections) > 0)
);
create unique index knowledge_labels_external on knowledge_labels (org_id, origin, external_id) where external_id is not null;
-- A label known by its name alone stands here once; two of Microsoft's with an id each can have the same name.
create unique index knowledge_labels_by_name on knowledge_labels (org_id, origin, lower(name)) where external_id is null;
create index knowledge_labels_name on knowledge_labels (org_id, origin, lower(name)) where external_id is not null;
create index knowledge_labels_created_by on knowledge_labels (created_by) where created_by is not null;
create index knowledge_labels_decided_by on knowledge_labels (decided_by) where decided_by is not null;
alter table knowledge_labels enable row level security;
alter table knowledge_labels force row level security;
create policy org_isolation on knowledge_labels
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on knowledge_labels as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on knowledge_labels as permissive for select to nexgile_backup using (true);

create table knowledge_label_settings (
  org_id uuid primary key references organizations (id) on delete cascade,
  default_rule text not null default 'search_only' check (default_rule in ('no_copy', 'search_only', 'allow')),
  every_confluence_label boolean not null default false,
  updated_by uuid references users (id) on delete set null,
  updated_at timestamptz not null default now()
);
create index knowledge_label_settings_updated_by on knowledge_label_settings (updated_by) where updated_by is not null;
alter table knowledge_label_settings enable row level security;
alter table knowledge_label_settings force row level security;
create policy org_isolation on knowledge_label_settings
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on knowledge_label_settings as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on knowledge_label_settings as permissive for select to nexgile_backup using (true);

alter table knowledge_files add column label_id uuid;
alter table knowledge_files add column label_set_by uuid;
alter table knowledge_files add column label_set_at timestamptz;
alter table knowledge_files add column source_label_ids uuid[] not null default '{}';
alter table knowledge_files add column inner_label_ids uuid[] not null default '{}';
alter table knowledge_files add constraint knowledge_files_label_fkey foreign key (org_id, label_id) references knowledge_labels (org_id, id) not valid;
alter table knowledge_files validate constraint knowledge_files_label_fkey;
alter table knowledge_files add constraint knowledge_files_label_set_by_fkey foreign key (label_set_by) references users (id) on delete set null not valid;
alter table knowledge_files validate constraint knowledge_files_label_set_by_fkey;

-- The connection a session of an agent answers on, as `app.model` has it: its tools read for that model alone.
alter table oauth_tokens add column agent_model text check (char_length(agent_model) between 1 and 60);

-- The files that an answer, or a job, did not get because of their labels: people are told how many, and never which.
alter table spec_agent_chat_messages add column kept_files uuid[] not null default '{}';
alter table agent_jobs add column kept_files uuid[] not null default '{}';
-- And those whose words it did get, with the model it got them on: once one of them is kept from the model of a later question,
-- the session that read it is not used again, and what the answer said is not sent.
alter table spec_agent_chat_messages add column given_files uuid[] not null default '{}';
alter table spec_agent_chat_messages add column agent_model text check (char_length(agent_model) between 1 and 60);

-- The labels of a page of Confluence that say how confidential it is; null: the list does not say.
alter table knowledge_source_nodes add column labels text[];

-- A file of SharePoint names its label from the next full listing on: a marker for later changes asks without it.
update knowledge_sources set change_marker = null where kind = 'sharepoint' and change_marker is not null;

-- Whether one of a file's labels is among these. One use of each argument, so that it becomes part of the query.
create function labels_among(p_label uuid, p_source uuid[], p_inner uuid[], p_labels uuid[]) returns boolean
language sql immutable parallel safe as $$ select (p_source || p_inner || p_label) && p_labels $$;

create function kept_labels() returns uuid[]
language sql stable security definer set search_path = pg_catalog, public as $$
  select case when coalesce(current_setting('app.model', true), '') = '' then '{}'::uuid[] else (
    select coalesce(array_agg(l.id), '{}')
    from public.knowledge_labels l left join public.knowledge_label_settings s on s.org_id = l.org_id
    where l.org_id = nullif(current_setting('app.org_id', true), '')::uuid
      and not (coalesce(l.rule, s.default_rule, 'search_only') = 'allow' or (l.rule is not distinct from 'connections' and current_setting('app.model', true) = any (l.connections)))
  ) end
$$;
revoke all on function kept_labels() from public;
grant execute on function kept_labels() to nexgile_app;

-- What is attached to a file with one of these labels, however deep, and has none of them itself.
create function attached_in_labels(p_labels uuid[]) returns uuid[]
language sql stable security definer set search_path = pg_catalog, public as $$
  with recursive below (id) as (
    select a.id from public.knowledge_files m join public.knowledge_files a on a.org_id = m.org_id and a.attached_to = m.id
    where cardinality(p_labels) > 0 and m.org_id = nullif(current_setting('app.org_id', true), '')::uuid
      and (m.label_id is not null or m.source_label_ids <> '{}' or m.inner_label_ids <> '{}') and public.labels_among(m.label_id, m.source_label_ids, m.inner_label_ids, p_labels)
      and not public.labels_among(a.label_id, a.source_label_ids, a.inner_label_ids, p_labels)
    union
    select a.id from below b join public.knowledge_files a on a.org_id = nullif(current_setting('app.org_id', true), '')::uuid and a.attached_to = b.id
  )
  select coalesce(array_agg(id), '{}') from below
$$;
revoke all on function attached_in_labels(uuid[]) from public;
grant execute on function attached_in_labels(uuid[]) to nexgile_app;

-- Whether a label keeps this file from the model the transaction reads for: for the rows of other tables that hold words of it.
-- A file that the reader may not open is another matter: those tables say of it what they always said.
create function kept_file(p_file uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, public as $$
  select exists (
    select 1 from public.knowledge_files f
    where f.org_id = nullif(current_setting('app.org_id', true), '')::uuid and f.id = p_file
      and (public.labels_among(f.label_id, f.source_label_ids, f.inner_label_ids, public.kept_labels())
        or (f.attached_to is not null and f.id = any (public.attached_in_labels(public.kept_labels())))))
$$;
revoke all on function kept_file(uuid) from public;
grant execute on function kept_file(uuid) to nexgile_app;

create policy kept_from_model on knowledge_files as restrictive for select to nexgile_app
  using ((select coalesce(current_setting('app.model', true), '')) = ''
    or (not labels_among(label_id, source_label_ids, inner_label_ids, (select public.kept_labels()))
      and (attached_to is null or id <> all ((select public.attached_in_labels(public.kept_labels()))::uuid[]))));

create policy kept_from_model on knowledge_versions as restrictive for select to nexgile_app
  using ((select coalesce(current_setting('app.model', true), '')) = '' or exists (select 1 from knowledge_files f where f.org_id = knowledge_versions.org_id and f.id = knowledge_versions.file_id));
create policy kept_from_model on knowledge_chunks as restrictive for select to nexgile_app
  using ((select coalesce(current_setting('app.model', true), '')) = '' or exists (select 1 from knowledge_files f where f.org_id = knowledge_chunks.org_id and f.id = knowledge_chunks.file_id));
create policy kept_from_model on knowledge_pages as restrictive for select to nexgile_app
  using ((select coalesce(current_setting('app.model', true), '')) = '' or exists (select 1 from knowledge_files f where f.org_id = knowledge_pages.org_id and f.id = knowledge_pages.file_id));
create policy kept_from_model on knowledge_parts as restrictive for select to nexgile_app
  using ((select coalesce(current_setting('app.model', true), '')) = '' or exists (select 1 from knowledge_files f where f.org_id = knowledge_parts.org_id and f.id = knowledge_parts.file_id));
create policy kept_from_model on knowledge_picture_descriptions as restrictive for select to nexgile_app
  using ((select coalesce(current_setting('app.model', true), '')) = '' or exists (select 1 from knowledge_files f where f.org_id = knowledge_picture_descriptions.org_id and f.id = knowledge_picture_descriptions.file_id));
create policy kept_from_model on knowledge_version_texts as restrictive for select to nexgile_app
  using ((select coalesce(current_setting('app.model', true), '')) = '' or exists (select 1 from knowledge_files f where f.org_id = knowledge_version_texts.org_id and f.id = knowledge_version_texts.file_id));
create policy kept_from_model on knowledge_recordings as restrictive for select to nexgile_app
  using ((select coalesce(current_setting('app.model', true), '')) = '' or exists (select 1 from knowledge_files f where f.org_id = knowledge_recordings.org_id and f.id = knowledge_recordings.file_id));
create policy kept_from_model on knowledge_recording_parts as restrictive for select to nexgile_app
  using ((select coalesce(current_setting('app.model', true), '')) = '' or exists (select 1 from knowledge_files f where f.org_id = knowledge_recording_parts.org_id and f.id = knowledge_recording_parts.file_id));
create policy kept_from_model on knowledge_passages as restrictive for select to nexgile_app
  using ((select coalesce(current_setting('app.model', true), '')) = '' or exists (select 1 from knowledge_files f where f.org_id = knowledge_passages.org_id and f.id = knowledge_passages.file_id));
create policy kept_from_model on knowledge_chapters as restrictive for select to nexgile_app
  using ((select coalesce(current_setting('app.model', true), '')) = '' or exists (select 1 from knowledge_files f where f.org_id = knowledge_chapters.org_id and f.id = knowledge_chapters.file_id));
create policy kept_from_model on knowledge_links as restrictive for select to nexgile_app
  using ((select coalesce(current_setting('app.model', true), '')) = '' or exists (select 1 from knowledge_files f where f.org_id = knowledge_links.org_id and f.id = knowledge_links.file_id));
create policy kept_from_model on requirement_source_files as restrictive for select to nexgile_app
  using ((select coalesce(current_setting('app.model', true), '')) = '' or not (kept_file(file_id) or (now_file_id is not null and kept_file(now_file_id))));
-- What a requirement or an open point rests on is quoted.
create policy kept_from_model on requirement_sources as restrictive for select to nexgile_app
  using ((select coalesce(current_setting('app.model', true), '')) = '' or file_id is null or not kept_file(file_id));
create policy kept_from_model on open_point_sides as restrictive for select to nexgile_app
  using ((select coalesce(current_setting('app.model', true), '')) = '' or file_id is null or not kept_file(file_id));
-- A note that people write here is a document, and the search over documents has its words.
create policy kept_from_model on spec_documents as restrictive for select to nexgile_app
  using ((select coalesce(current_setting('app.model', true), '')) = '' or kind <> 'knowledge'
    or exists (select 1 from knowledge_files f where f.org_id = spec_documents.org_id and f.document_id = spec_documents.id));
-- A list of demands is the words of the files it was made from.
create policy kept_from_model on demand_lists as restrictive for select to nexgile_app
  using ((select coalesce(current_setting('app.model', true), '')) = '' or file_ids is null or not exists (select 1 from unnest(file_ids) n(id) where kept_file(n.id)));
create policy kept_from_model on demand_sections as restrictive for select to nexgile_app
  using ((select coalesce(current_setting('app.model', true), '')) = '' or file_id is null or not kept_file(file_id));
create policy kept_from_model on demands as restrictive for select to nexgile_app
  using ((select coalesce(current_setting('app.model', true), '')) = '' or file_id is null or not kept_file(file_id));
-- So are the rules of a company's standard.
create policy kept_from_model on design_standards as restrictive for select to nexgile_app
  using ((select coalesce(current_setting('app.model', true), '')) = '' or not kept_file(file_id));
create policy kept_from_model on design_standard_rules as restrictive for select to nexgile_app
  using ((select coalesce(current_setting('app.model', true), '')) = '' or exists (select 1 from design_standards s where s.org_id = design_standard_rules.org_id and s.id = design_standard_rules.standard_id));

-- The functions of the search as 0320 has them, with the labels.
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
      and not public.labels_among(f.label_id, f.source_label_ids, f.inner_label_ids, (select public.kept_labels())) and (f.attached_to is null or f.id <> all ((select public.attached_in_labels(public.kept_labels()))::uuid[]))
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
  $q$, v_near) using p_question, v_org, p_org_files, p_project_id, p_model, p_nearest, p_least, p_standing, p_aside, v_limited, v_beside, v_attached, v_kept;
exception when others then
  raise warning 'knowledge_search_meaning: % (%)', sqlerrm, sqlstate;
end
$$;
